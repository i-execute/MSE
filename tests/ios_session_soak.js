'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {webkit,devices}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');
const start=new Date(),stopAt=process.env.MSE_SESSION_UNTIL?Date.parse(process.env.MSE_SESSION_UNTIL):0;
const maxRounds=Number(process.env.MSE_SESSION_ROUNDS||(stopAt?10000:16)),pause=Number(process.env.MSE_SESSION_INTERVAL_MS||0);
if(!Number.isInteger(maxRounds)||maxRounds<1||maxRounds>50000||!Number.isFinite(pause)||pause<0||pause>60000||!Number.isFinite(stopAt)||stopAt&&stopAt-start>7200000)throw Error('Invalid bounded soak configuration');
const dir=process.env.MSE_IOS_EVIDENCE;
const artifact=process.env.MSE_SESSION_ARTIFACT||path.join(__dirname,'../Extensions/iOS/mse.user.js');
const original=fs.readFileSync(artifact,'utf8'),source=instrumentShell(original),hash=crypto.createHash('sha256').update(original).digest('hex');
const url='https://example.org/course/view.php?id=17';
const sections=Array.from({length:12},(_,i)=>'<section><small>Course materials</small><h2>Section '+(i+1)+'</h2><p>Local scrolling fixture.</p></section>').join('');
const doc=meta=>'<!doctype html><html lang="en">'+meta+'<style>html{background:#f4f3f1;color:#242422;font:16px/1.5 system-ui}body{margin:0}header{position:sticky;top:0;padding:16px 22px;background:#fff;border-bottom:1px solid #ccc;font-weight:600}main{max-width:740px;margin:auto;padding:20px}section{display:grid;align-content:center;min-height:32vh;border-bottom:1px solid #ccc}small{color:#777}h2{font-size:23px;margin:6px 0}</style><header>Workspace &nbsp; / &nbsp; Courses</header><main>'+sections+'</main>';
const profile=devices['iPhone 14 Pro Max'];
const sizes=[[430,932],[430,740],[932,430],[814,380],[430,360],[932,280]];
const styles=['','transform:translateZ(0)','contain:paint','filter:opacity(1)'];
const delays=[];
const report={started:start.toISOString(),artifactSHA256:hash,scope:'Linux WebKit; iPhone 14 Pro Max display profile; strictly local UI/agent-stage fixtures. No installation, OS keyboard, real Moodle, Telegram or API requests.',version:null,completedRounds:0,opened:0,closed:0,transitions:0,reloads:0,ordinary:0,reduced:0,requests:[],errors:[],failures:[],snapshots:[],last:null,ended:null};
if(dir)fs.mkdirSync(dir,{recursive:true});
function journal(row){if(dir)fs.appendFileSync(path.join(dir,'events.jsonl'),JSON.stringify(row)+'\n');}
function checkpoint(){if(!dir)return;fs.writeFileSync(path.join(dir,'summary.tmp'),JSON.stringify(report,null,2));fs.renameSync(path.join(dir,'summary.tmp'),path.join(dir,'summary.json'));}
async function frames(page){await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
async function hit(page,sel){
  const pos=await page.evaluate(s=>{const el=window.__mse.root().querySelector(s);if(!el)throw Error('missing '+s);const b=el.getBoundingClientRect(),v=visualViewport;return [(b.x+b.width/2-v.offsetLeft)*v.scale,(b.y+b.height/2-v.offsetTop)*v.scale];},sel);
  await page.touchscreen.tap(...pos);
}
async function state(page){
  return page.evaluate(()=>{
    const r=window.__mse.root(),p=r.querySelector('.pop.in'),pill=r.querySelector('.pill'),v=visualViewport,box=e=>{const q=e.getBoundingClientRect();return {x:q.x,y:q.y,r:q.right,b:q.bottom,w:q.width,h:q.height};};
    const a=box(pill),b=p&&box(p),vv={x:v.offsetLeft,y:v.offsetTop,r:v.offsetLeft+v.width,b:v.offsetTop+v.height};
    const inside=x=>x&&x.x>=vv.x-2&&x.y>=vv.y-2&&x.r<=vv.r+2&&x.b<=vv.b+2;
    return {expanded:pill.getAttribute('aria-expanded'),panels:r.querySelectorAll('.pop.in').length,outgoing:r.querySelectorAll('.pop.out').length,
      inViewport:inside(a)&&(!p||inside(b)),pointSize:a.w*v.scale,stage:p?.querySelector('.agent-stage-label')?.textContent||null,stageCount:p?.querySelectorAll('[data-mse=agent-status]').length||0,overflow:p?p.scrollWidth-p.clientWidth:0,mode:p?.querySelector('[data-mse=header-core]')?.getAttribute('data-mse-core-mode')||null};
  });
}
async function main(){
  const browser=await webkit.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  report.version=browser.version();
  const context=await browser.newContext({...profile,viewport:{width:430,height:932},reducedMotion:'reduce'}),p=await context.newPage();
  let legacy=false;
  await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:doc(legacy?'':'<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">')});report.requests.push(new URL(r.request().url()).origin);return r.abort();});
  p.on('pageerror',e=>report.errors.push(e.message));
  let i=0;
  try{
    for(;i<maxRounds&&(!stopAt||Date.now()<stopAt);i++){
      const label='round '+i;
      if(i%18===0){
        legacy=(i/18)%2===1;
        await p.goto(url);
        await p.evaluate(()=>{window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',status:()=>({}),debugEnabled:()=>false};});
        await p.addScriptTag({content:source});await p.waitForFunction(()=>window.__mse?.root().querySelector('.pill'));report.reloads++;
      }
      const [width,height]=sizes[(i*5)%sizes.length], motion=(i%3===0?'no-preference':'reduce');
      await p.emulateMedia({reducedMotion:motion});if(motion==='reduce')report.reduced++;else report.ordinary++;
      await p.setViewportSize({width,height});
      await p.evaluate(({style,scroll,dir})=>{document.body.style.cssText=style;document.documentElement.dir=dir;scrollTo(0,scroll);},{style:styles[(i*3)%styles.length],scroll:(i*191)%1100,dir:i%7===0?'rtl':'ltr'});
      await frames(p);
      const initial=await state(p);assert.equal(initial.panels,0,label+' closed before tap');assert.ok(initial.inViewport,label+' launcher stayed visible');
      const openedAt=performance.now();
      await hit(p,'.pill');await p.waitForFunction(()=>window.__mse.root().querySelector('.pop.in'));report.opened++;
      await p.evaluate(()=>{
        const f=window.__coreVisualFixture;window.MSEBridge.url=()=>'https://example.org/local-gateway';
        f.questions([{type:'multichoice',text:'Choose a view for reading.',options:['List','Grid']}],0,false,null);
        f.modelInfo({state:'active',modelGateway:window.MSEBridge.url(),modelObservation:1,configuredModel:'fixture/relay'},null);
        window.qaOwner=f.start();window.__mse.route('answers');
      });
      const names=i%2?[['looking at image','server-stage','Looking at image'],['writing answer','content-delta','Writing answer']]:[['reasoning','server-stage','Reasoning…'],['writing answer','content-delta','Writing answer']];
      for(const [stage,source,label] of names){
        await p.evaluate(([stage,source])=>window.__coreVisualFixture.stage(window.qaOwner,stage,source),[stage,source]);
        await frames(p);const s=await state(p);
        assert.equal(s.stage,label);assert.equal(s.stageCount,1);assert.equal(s.panels,1);assert.ok(s.overflow<=1);assert.ok(s.inViewport,'visible sheet '+i+' '+stage);
        assert.equal(s.mode,motion==='reduce'?'still':'busy');
        report.transitions++;
      }
      delays.push(performance.now()-openedAt);
      if(dir&&(i<3||i%120===0)&&report.snapshots.length<20){
        const name='cycle-'+String(i).padStart(4,'0')+'.png';await p.screenshot({path:path.join(dir,name),scale:'device',animations:'allow'});report.snapshots.push(name);
      }
      await p.evaluate(()=>window.__coreVisualFixture.end(window.qaOwner,'ok'));
      await hit(p,'.pill');await p.waitForFunction(()=>!window.__mse.root().querySelector('.pop.in'));report.closed++;
      if(i%9===0){await p.waitForFunction(()=>!window.__mse.root().querySelector('.pop.out'),null,{timeout:3500});}
      report.completedRounds=i+1;report.last={at:new Date().toISOString(),i,width,height,motion,legacy,ms:Math.round(delays.at(-1))};
      if(i%6===0){journal(report.last);checkpoint();}
      if(pause)await p.waitForTimeout(pause);
    }
    await p.waitForFunction(()=>!window.__mse.root().querySelector('.pop.out'),null,{timeout:3500});
    assert.deepEqual(report.requests,[]);assert.deepEqual(report.errors,[]);
  }catch(e){
    report.failures.push({round:i,error:String(e?.stack||e).slice(0,3000)});
    if(dir){try{await p.screenshot({path:path.join(dir,'failure.png'),scale:'device'});}catch{}}
    throw e;
  }finally{
    report.ended=new Date().toISOString();report.elapsedSeconds=(Date.now()-start)/1000;
    delays.sort((a,b)=>a-b);report.localOpenAndTwoStagesMs={p50:Math.round(delays[Math.floor(delays.length*.5)]||0),p95:Math.round(delays[Math.floor(delays.length*.95)]||0)};
    checkpoint();console.log(JSON.stringify({version:report.version,sha256:hash,rounds:report.completedRounds,transitions:report.transitions,elapsed:report.elapsedSeconds,failures:report.failures}));
    await browser.close();
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
