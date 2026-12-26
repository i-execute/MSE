'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');

const url='https://example.org/course/preview';
const fixture='<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>html{background:#f5f4f1;color:#242422;font:16px/1.5 system-ui}body{margin:0}header{position:sticky;top:0;padding:16px 22px;background:#fff;border-bottom:1px solid #ccc;font-weight:600}main{max-width:680px;margin:auto;padding:20px}section{display:grid;align-content:center;min-height:32vh;border-bottom:1px solid #ccc}small{color:#777}h2{font-size:23px;margin:6px 0}</style><header>Workspace &nbsp; / &nbsp; Courses</header><main>'+Array.from({length:12},(_,i)=>'<section><small>Course materials</small><h2>Section '+(i+1)+'</h2><p>Local scrolling fixture.</p></section>').join('')+'</main>';
const styleCases=[['ordinary',''],['transformed','transform:translateZ(0)'],['translated','transform:translateX(12px)'],['filtered','filter:opacity(1)'],['contained','contain:paint'],['composited','will-change:transform'],['perspective','perspective:400px']];

async function settle(page){
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
}
async function inspect(page){
  return page.evaluate(()=>{
    const root=window.__mse.root(),host=root.getRootNode().host,pill=root.querySelector('.pill'),pop=root.querySelector('.pop.in'),vv=visualViewport;
    const rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    const view={x:vv.offsetLeft,y:vv.offsetTop,right:vv.offsetLeft+vv.width,bottom:vv.offsetTop+vv.height};
    return {scrollY,view,host:rect(host),anchoredTo:host.offsetParent?.tagName||null,pill:rect(pill),pop:rect(pop),route:window.__mse.getRoute(),rootZoom:getComputedStyle(document.documentElement).zoom};
  });
}
function contained(r,v){return r&&r.x>=v.x-1&&r.y>=v.y-1&&r.right<=v.right+1&&r.bottom<=v.bottom+1;}
test('extension launcher and open dialog stay visible while scrolling layouts with body containment', {timeout:140000}, async()=>{
  const engine=process.env.SS_BROWSER||'webkit',browser=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const platform=engine==='webkit'?'iOS/mse.user.js':'Android/content.js',script=instrumentShell(fs.readFileSync(path.join(__dirname,'../Extensions',platform),'utf8'));
  const dir=process.env.MSE_IOS_EVIDENCE;
  if(dir)fs.mkdirSync(dir,{recursive:true});
  const report={engine,version:browser.version(),platform,records:[],errors:[],requests:[],failures:[]};
  const guard=(ok,id,issue)=>{if(!ok)report.failures.push({id,issue});};
  try{
    for(const [id,style] of styleCases){
      const page=await browser.newPage({...(engine==='webkit'?devices['iPhone 14 Pro Max']:devices['Pixel 7']),viewport:{width:430,height:932},reducedMotion:'reduce'});
      try{
        await page.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:fixture});report.requests.push(r.request().url());return r.abort();});
        page.on('pageerror',e=>report.errors.push(e.message));
        await page.goto(url);
        await page.evaluate(style=>{document.body.style.cssText=style;window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false,status:()=>({})};},style);
        await page.addScriptTag({content:script});
        await page.waitForFunction(()=>window.__mse?.root().querySelector('.pill'));
        await page.evaluate(()=>{window.__mse.open();window.__mse.move(300,820);});
        await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in'));
        const sample=async stage=>{
          await settle(page);
          const f=await inspect(page);
          guard(contained(f.pill,f.view),id,stage+': launcher clipped');
          guard(contained(f.pop,f.view),id,stage+': panel clipped');
          if(stage!=='zoom'){guard(Math.abs(f.pill.x-300)<1&&Math.abs(f.pill.y-820)<1,id,stage+': saved launcher moved');}
          return {stage,...f};
        };
        const steps=[];
        for(const y of [0,311,1000,1450,0]){
          await page.evaluate(y=>window.scrollTo(0,y),y);
          steps.push(await sample('scroll-'+y));
          if(dir&&id==='transformed'&&y===1000)await page.screenshot({path:path.join(dir,engine+'-transformed-scroll.png'),scale:'device',animations:'disabled'});
        }
        await page.evaluate(()=>window.scrollTo(0,1000));await settle(page);
        await page.evaluate(()=>document.body.style.cssText='');steps.push(await sample('remove-style'));
        await page.evaluate(s=>document.body.style.cssText=s,style);steps.push(await sample('restore-style'));
        await page.evaluate(()=>document.documentElement.style.zoom='1.5');steps.push(await sample('zoom'));
        report.records.push({id,style,steps});
      }finally{await page.close();}
    }
  }finally{await browser.close();if(dir)fs.writeFileSync(path.join(dir,engine+'-fixed-anchor.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({engine,cases:report.records.length,failures:report.failures.length,first:report.failures.slice(0,4)}));}
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.requests,[]);
  if(process.env.MSE_IOS_COLLECT!=='1')assert.deepEqual(report.failures,[]);
});
