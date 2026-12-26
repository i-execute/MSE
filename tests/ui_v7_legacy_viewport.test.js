'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');
const url='https://example.org/course/view.php?id=17';
const cases=[['responsive','<meta name="viewport" content="width=device-width, initial-scale=1">'],['no-viewport',''],['fixed-980','<meta name="viewport" content="width=980">'],['fixed-1200','<meta name="viewport" content="width=1200">']];
const html=meta=>'<!doctype html><html>'+meta+'<style>body{margin:0;background:#f4f3f1;color:#262624;font:16px/1.5 system-ui}header{font-weight:600;background:white;border-bottom:1px solid #ccc;padding:16px 24px}main{max-width:680px;margin:auto;padding:28px 24px}h1{font-size:30px;letter-spacing:-.04em}p{color:#565652}</style><header>Workspace &nbsp; / &nbsp; Courses</header><main><h1>Introduction to design</h1><p>Browse the course outline and weekly materials.</p><hr><p>01 &nbsp; Course introduction</p><hr><p>02 &nbsp; Foundational concepts</p></main>';
async function inspect(page){
  return page.evaluate(()=>{
    const r=window.__mse.root(),p=r.querySelector('.pill'),pop=r.querySelector('.pop.in'),vv=visualViewport,box=e=>{const b=e.getBoundingClientRect();return {left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height};};
    const pill=box(p);
    return {vp:{left:vv.offsetLeft,top:vv.offsetTop,width:vv.width,height:vv.height},scale:vv.scale,layout:document.documentElement.clientWidth,hostZoom:r.style.zoom,coarse:matchMedia('(pointer:coarse)').matches,pageWidth:innerWidth,screen:[screen.width,screen.height],pill,panel:box(pop),pointWidth:pill.width*vv.scale,pointHeight:pill.height*vv.scale};
  });
}
async function settle(page){await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
test('legacy fixed-width course pages keep a readable extension without changing document scale or disabling pinch', {timeout:140000},async()=>{
  const engine=process.env.SS_BROWSER||'webkit',b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const platform=engine==='webkit'?'iOS/mse.user.js':'Android/content.js',script=instrumentShell(fs.readFileSync(path.join(__dirname,'../Extensions',platform),'utf8'));
  const dir=process.env.MSE_IOS_EVIDENCE;
  if(dir)fs.mkdirSync(dir,{recursive:true});
  const report={engine,version:b.version(),platform,records:[],failures:[]};
  const guard=(ok,id,issue)=>{if(!ok)report.failures.push({id,issue});};
  try{
    for(const [id,meta] of cases){
      const p=await b.newPage({...((engine==='webkit'?devices['iPhone 14 Pro Max']:devices['Pixel 7'])),viewport:{width:430,height:932},screen:{width:430,height:932},deviceScaleFactor:3,reducedMotion:'reduce'});
      const blocked=[],errors=[];
      p.on('pageerror',e=>errors.push(e.message));
      try{
        await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:html(meta)});blocked.push(r.request().url());return r.abort();});
        await p.goto(url);
        await settle(p);
        const pageState=()=>({meta:document.querySelector('meta[name="viewport"]')?.content||null,scale:visualViewport.scale,rootZoom:document.documentElement.style.zoom,bodyZoom:document.body.style.zoom});
        const before=await p.evaluate(pageState);
        await p.evaluate(()=>{window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',status:()=>({}),debugEnabled:()=>false};});
        await p.addScriptTag({content:script});
        await p.waitForFunction(()=>window.__mse?.root().querySelector('.pill'));
        await p.evaluate(()=>{window.__mse.open();window.MSEBridge.url=()=>'https://example.org/local-gateway';window.__coreVisualFixture.questions([{type:'multichoice',text:'Choose a view for reading.',options:['List','Grid']}],0,false,null);window.__coreVisualFixture.modelInfo({state:'active',modelGateway:window.MSEBridge.url(),modelObservation:1,configuredModel:'fixture/relay'},null);});
        await p.waitForFunction(()=>window.__mse.root().querySelector('.pop.in'));
        await settle(p);
        const initial=await inspect(p);
        const after=await p.evaluate(pageState);
        guard(before.meta===after.meta&&Math.abs(before.scale-after.scale)<.001&&before.rootZoom===after.rootZoom&&before.bodyZoom===after.bodyZoom,id,'host page changed');
        guard(Math.abs(initial.pointWidth-44)<1.2&&Math.abs(initial.pointHeight-44)<1.2,id,'launcher is not 44 display points at initial page fit');
        guard(Math.abs(initial.panel.width*initial.scale-300)<2,id,'panel is not 300 display points at initial page fit');
        guard(initial.panel.bottom<=initial.pill.top-4/initial.scale,id,'less than four display points between sheet and launcher');
        if(dir)await p.screenshot({path:path.join(dir,engine+'-'+id+'-device.png'),scale:'device',animations:'disabled'});
        const pinch=[];
        if(engine==='chromium'){
          const cdp=await p.context().newCDPSession(p);
          for(const scale of [before.scale*1.5,before.scale*2,before.scale]){
            await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:scale});await settle(p);
            const f=await inspect(p);
            guard(Math.abs(f.scale-scale)<.04,id,'pinch scale did not apply');
            guard(Math.abs(f.pill.width-initial.pill.width)<2,id,'extension cancelled user magnification');
            guard(f.pill.left>=f.vp.left-1&&f.pill.right<=f.vp.left+f.vp.width+1&&f.pill.bottom<=f.vp.top+f.vp.height+1,id,'launcher outside magnified viewport');
            pinch.push(f);
          }
          await cdp.detach();
        }
        guard(!blocked.length&&!errors.length,id,'unexpected egress/error');
        report.records.push({id,before,after,initial,pinch,blocked,errors});
      }finally{await p.close();}
    }
  }finally{await b.close();if(dir)fs.writeFileSync(path.join(dir,engine+'-legacy-viewport.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({engine,cases:report.records.length,failures:report.failures}));}
  if(process.env.MSE_IOS_COLLECT!=='1')assert.deepEqual(report.failures,[]);
});
