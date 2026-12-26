'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const { chromium,webkit }=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');

const root=path.resolve(__dirname,'..');
const name=process.env.SS_BROWSER||'chromium';
const entry=name==='webkit'?'Extensions/iOS/mse.user.js':'Extensions/Desktop/content.js';
const source=fs.readFileSync(path.join(root,entry),'utf8');
const dir=process.env.MSE_MOTION_STRESS_EVIDENCE;
const url='https://shell.example.com/course/motion-preview';
const html='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f2f1ef;color:#242424;font:16px system-ui}main{padding:22px;max-width:720px;margin:auto}h1{font-size:26px}p{line-height:1.55}.sample{border:1px solid #ccc;border-radius:8px;background:#fff;padding:16px}</style><main><p>WORKSPACE / MOTION PREVIEW</p><h1>Design preferences</h1><p>Local animation fixture. No live quiz, service or submission.</p><div id="sample" class="sample"><p>Select a sample layout.</p><label><input id="a" type="radio" name="p">A list</label><br><label><input id="b" type="radio" name="p">A grid</label></div></main>';
const question={type:'multichoice',text:'Choose a sample visual layout.',nodeId:'sample',options:[{text:'A list',inputId:'a'},{text:'A grid',inputId:'b'}]};
const stages=[
  ['looking at image','server-stage','Looking at image'],
  ['reasoning','server-stage','Reasoning…'],
  ['thinking',null,'Thinking'],
  ['writing answer','content-delta','Writing answer']
];
const browserType={chromium,webkit}[name];
const mode=(s,expected)=>assert.equal(s.mode,expected,JSON.stringify(s));
function within(a,b,t=.8){return Math.abs(a-b)<=t;}

function probe(){
 const root=window.__mse.root(), panel=root.querySelector('.pop.in:not(.out)'), launcher=root.querySelector('.pill'),header=panel?.querySelector('.ph [data-mse=header-core]'),row=panel?.querySelector('[data-mse=agent-status]'),label=row?.querySelector('.agent-stage-label'),spinner=row?.querySelector('.mse-phase-spin'),icon=row?.querySelector('.action-icon'),r=header||launcher.querySelector('.mse-core-mark');
 const box=e=>{if(!e)return null;const p=e.getBoundingClientRect();return {x:p.x,y:p.y,w:p.width,h:p.height,cx:p.x+p.width/2,cy:p.y+p.height/2,right:p.right,bottom:p.bottom}};
 const styles=e=>{if(!e)return null;const s=getComputedStyle(e);return {name:s.animationName,duration:s.animationDuration,delay:s.animationDelay,color:s.color,fill:s.webkitTextFillColor,bg:s.backgroundImage,display:s.display}};
 const markAnimations=[...r.querySelectorAll('svg *')].map(e=>styles(e).name).filter(a=>a!=='none');
 const allIds=[...root.querySelectorAll('svg [id]')].map(e=>e.id);
 const rotor=r.querySelector('.mse-shell-relay-rotor');
 const body=panel?.querySelector('.pb');
 const clip=panel?.classList.contains('mse-core-tight')?panel:body;
 const rb=box(row),lb=box(label),ib=box(icon),sb=box(spinner);
 const ribbon=row&&getComputedStyle(row,'::before');
 const face=row&&getComputedStyle(row,'::after');
 const dot=panel?.querySelector('[data-mse=gateway-unconfigured] .dot'),dotPaint=dot&&getComputedStyle(dot,'::before');
 return {mode:r.getAttribute('data-mse-core-mode'),pending:launcher.querySelector('.mse-core-mark').getAttribute('data-mse-core-activity'),launcherMode:launcher.querySelector('.mse-core-mark').getAttribute('data-mse-core-mode'),label:label?.textContent||null,gatewayDot:dotPaint?{box:box(dot),fill:dotPaint.backgroundColor,forced:dotPaint.forcedColorAdjust}:null,stageStyles:styles(label),spinner:styles(spinner),rotor:styles(rotor),icon:styles(icon),ribbon:ribbon?{name:ribbon.animationName,display:ribbon.display,top:ribbon.top,bottom:ribbon.bottom,bg:ribbon.backgroundImage}:null,face:face?{display:face.display,top:face.top,bottom:face.bottom,bg:face.backgroundColor}:null,row:rb,clip:box(clip),labelBox:lb,iconBox:ib,spinBox:sb,mark:box(r),panel:box(panel),pill:box(launcher),bodyOverflow:!!(body&&body.scrollWidth>body.clientWidth+1),idsUnique:allIds.length===new Set(allIds).size,marks:panel?.querySelectorAll('.mse-core-mark').length||0,markAnimations,oldBusy:root.querySelectorAll('.pop.out .mse-core-working').length,headerBlock:header?.querySelector('.mse-shell-relay-rotor')?.isConnected??false,expanded:launcher.getAttribute('aria-expanded'),reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,forced:matchMedia('(forced-colors: active)').matches};
}

function contrast(a,b){const l=s=>{const c=(s.match(/[\d.]+/g)||[]).slice(0,3).map(Number).map(v=>{const t=v/255;return t<=.04045?t/12.92:((t+.055)/1.055)**2.4});return .2126*c[0]+.7152*c[1]+.0722*c[2]};const x=l(a),y=l(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}

async function settle(page){await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
async function clipShot(page,p,filename){
 const r=p.panel||p.pill,b=p.pill,v=page.viewportSize();
 const left=Math.max(0,Math.floor(Math.min(r.x,b.x)-5)),top=Math.max(0,Math.floor(Math.min(r.y,b.y)-5)),right=Math.min(v.width,Math.ceil(Math.max(r.right,b.right)+5)),bottom=Math.min(v.height,Math.ceil(Math.max(r.bottom,b.bottom)+5));
 if(right<=left||bottom<=top)throw Error('Bad screenshot bounds');
 return page.screenshot({clip:{x:left,y:top,width:right-left,height:bottom-top},path:filename});
}
function panelFit(p,width,height){
 for(const b of [p.panel,p.pill].filter(Boolean)){
  assert.ok(b.x>=-1&&b.y>=-1&&b.right<=width+1&&b.bottom<=height+1,JSON.stringify({b,width,height}));
 }
 if(p.panel)assert.ok(p.panel.bottom<=p.pill.y+1||p.pill.bottom<=p.panel.y+1,JSON.stringify(p));
 assert.equal(p.bodyOverflow,false);
 assert.equal(p.idsUnique,true);
 assert.equal(p.oldBusy,0);
}
function moving(s){
 mode(s,'busy');assert.equal(s.pending,'pending');
 assert.equal(s.rotor.duration,'1.25s');assert.ok(s.markAnimations.length>=1);
 assert.equal(s.marks,1);assert.equal(s.launcherMode,'still');
 assert.equal(s.spinner.name,'mse-phase-turn');
 assert.ok(s.row&&s.iconBox&&s.labelBox&&s.spinBox);
 const tolerance=Math.max(.8,s.row.h/44);
 assert.ok(within(s.row.cy,s.iconBox.cy,tolerance)&&within(s.row.cy,s.labelBox.cy,tolerance)&&within(s.row.cy,s.spinBox.cy,tolerance),JSON.stringify(s));
 assert.equal(s.face.top,'4px');assert.equal(s.face.bottom,'4px');
}

test('packaged CORE and Agent motion stress: 4 zooms x 3 widths, stage churn, visibility and accessibility',{timeout:150000},async()=>{
 if(dir)fs.mkdirSync(dir,{recursive:true});
 const browser=await browserType.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
 const results={engine:name,version:browser.version(),artifact:entry,sha256:crypto.createHash('sha256').update(source).digest('hex'),scenarios:[],errors:[]};
 try{
  for(const width of [320,390,1280])for(const zoom of [1,1.25,1.5,2]){
   if(process.env.MSE_MOTION_ONLY&&process.env.MSE_MOTION_ONLY!==width+':'+zoom)continue;
   const height=width===1280?900:844;
   const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1,hasTouch:width<500,reducedMotion:'no-preference'});
   page.setDefaultTimeout(3000);
   const id=name+'-'+width+'-zoom'+zoom;
   const requests=[],pageErrors=[];
   page.on('pageerror',e=>pageErrors.push(String(e)));
   await page.route('**/*',r=>{requests.push(r.request().url());return r.request().url()===url?r.fulfill({contentType:'text/html',body:html}):r.abort()});
   const scenario={width,height,zoom,stages:[],screenshots:[]};
   try{
    await page.goto(url);
    await page.evaluate(()=>{window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false,status:()=>({})}});
    await page.addScriptTag({content:instrumentShell(source)});
    await page.waitForFunction(()=>!!window.__coreVisualFixture);
    const get=()=>page.evaluate(probe);
    const save=async(label,snapshot)=>{if(!dir)return;const filename=id+'-'+label+'.png';await clipShot(page,snapshot,path.join(dir,filename));scenario.screenshots.push(filename)};
    const closed=await get();mode(closed,'idle');assert.equal(closed.rotor.duration,'5.4s');
    await page.evaluate(q=>{window.__mse.open();window.__coreVisualFixture.questions([q],0,false,null)},question);
    await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in:not(.out)'));
    await page.waitForTimeout(380);
    await page.evaluate(z=>document.documentElement.style.zoom=String(z),zoom);
    await page.waitForTimeout(120);
    const idle=await get();mode(idle,'idle');assert.equal(idle.rotor.duration,'5.4s');panelFit(idle,width,height);
    scenario.idle=idle;
    await save('idle',idle);
    await page.evaluate(()=>{window.motionId=window.__coreVisualFixture.start();window.__mse.route('answers');window.__coreVisualFixture.stage(window.motionId,'sending request','dispatch')});
    await page.waitForFunction(()=>!!window.__mse.root().querySelector('[data-mse=agent-status]'));
    await page.waitForTimeout(540);
    const pending=await get();moving(pending);assert.equal(pending.label,'Sending request');assert.equal(pending.stageStyles.name,'none');panelFit(pending,width,height);
    scenario.pending=pending;
    await page.evaluate(()=>{const root=window.__mse.root(),p=root.querySelector('.pop.in:not(.out)');window.motionRef={panel:p,row:p.querySelector('[data-mse=agent-status]'),label:p.querySelector('.agent-stage-label'),rotor:p.querySelector('.ph .mse-shell-relay-rotor'),button:p.querySelector('.group>.ans')};window.motionRef.button.focus();});
    for(const [stage,origin,label] of stages){
     await page.evaluate(([s,o])=>window.__coreVisualFixture.stage(window.motionId,s,o),[stage,origin]);
     await page.evaluate(()=>window.__mse.root().querySelector('[data-mse=agent-status]')?.scrollIntoView({block:'nearest',inline:'nearest'}));
     await settle(page);
     const s=await get();moving(s);assert.ok(s.row.y>=s.clip.y-1&&s.row.bottom<=s.clip.bottom+1,JSON.stringify({row:s.row,clip:s.clip}));assert.equal(s.label,label);assert.equal(s.stageStyles.name,'mse-phase-shine');assert.equal(s.ribbon.name,'mse-phase-ribbon');panelFit(s,width,height);
     const identity=await page.evaluate(()=>{const r=window.__mse.root(),f=window.motionRef;return [f.panel.isConnected,f.row.isConnected,f.label.isConnected,f.rotor.isConnected,r.getRootNode().activeElement===f.button]});
     assert.deepEqual(identity,[true,true,true,true,true]);
     scenario.stages.push({stage,identity,snapshot:s});
     await save(stage.replaceAll(' ','-'),s);
    }
    await page.evaluate(()=>{window.motionRef.button.blur();for(let i=0;i<8;i++)window.__coreVisualFixture.repaint()});
    const churn=await get();moving(churn);assert.equal(churn.label,'Writing answer');panelFit(churn,width,height);scenario.repaint=churn;
    scenario.reopen=[];
    for(let i=0;i<3;i++){
     await page.evaluate(()=>window.__mse.close());await page.waitForFunction(()=>window.__mse.root().querySelector('.pill').getAttribute('aria-expanded')==='false');
     const c=await get();assert.equal(c.mode,'idle');assert.equal(c.oldBusy,0);assert.equal(c.pending,'pending');
     await page.evaluate(q=>{window.__mse.open();window.__coreVisualFixture.questions([q],0,false,null)},question);
     await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in:not(.out)'));
     const reopened=await get();assert.ok(['idle','busy'].includes(reopened.mode));if(reopened.pending==='ready'){mode(reopened,'idle');assert.equal(reopened.label,null)}else{mode(reopened,'busy');assert.ok(reopened.label)}scenario.reopen.push({closed:c,opened:reopened});
     await page.evaluate(()=>{window.motionId=window.__coreVisualFixture.start();window.__mse.route('answers');window.__coreVisualFixture.stage(window.motionId,'writing answer','content-delta')});
     await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in:not(.out) [data-mse=agent-status]'));
     const o=await get();moving(o);assert.equal(o.label,'Writing answer');
    }
    await page.waitForTimeout(380);
    await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
    const hidden=await get();mode(hidden,'still');assert.equal(hidden.markAnimations.length,0);assert.equal(hidden.stageStyles.name,'none');assert.equal(hidden.spinner.name,'none');assert.equal(hidden.ribbon.display,'none');scenario.hidden=hidden;
    await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
    moving(await get());
    await page.emulateMedia({reducedMotion:'reduce'});await page.waitForFunction(()=>window.__mse.root().querySelector(' .pop.in [data-mse=header-core]').getAttribute('data-mse-core-mode')==='still');
    const reduced=await get();mode(reduced,'still');assert.equal(reduced.markAnimations.length,0);assert.equal(reduced.stageStyles.name,'none');assert.equal(reduced.spinner.name,'none');assert.equal(reduced.ribbon.display,'none');assert.ok(reduced.stageStyles.fill!=='rgba(0, 0, 0, 0)');scenario.reduced=reduced;
    await settle(page);
    const reducedCapture=await clipShot(page,reduced,dir?path.join(dir,id+'-reduced.png'):undefined);
    await page.waitForTimeout(180); const stable=await clipShot(page,await get());
    assert.deepEqual(reducedCapture,stable,'Pixels still animate with reduced motion');scenario.reducedStable=true;scenario.screenshots.push(id+'-reduced.png');
    if(name==='chromium'&&zoom===1){await page.emulateMedia({forcedColors:'active',reducedMotion:'no-preference'});await page.waitForTimeout(650);const fc=await get();assert.equal(fc.forced,true);assert.equal(fc.stageStyles.name,'none');assert.equal(fc.stageStyles.bg,'none');assert.equal(fc.spinner.name,'none');assert.ok(fc.stageStyles.fill!=='rgba(0, 0, 0, 0)');assert.equal(fc.gatewayDot.forced,'none');assert.ok(contrast(fc.gatewayDot.fill,fc.face.bg)>=3,JSON.stringify(fc.gatewayDot));assert.ok(contrast(fc.icon.color,fc.face.bg)>=3,JSON.stringify(fc.icon));scenario.forced=fc;await save('forced-colors',fc);await page.emulateMedia({forcedColors:'none',reducedMotion:'reduce'})}
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>window.__coreVisualFixture.end(window.motionId,'ok'));await settle(page);
    const end=await get();mode(end,'idle');assert.equal(end.pending,'ready');assert.equal(end.label,null);scenario.completed=end;
    assert.deepEqual(requests,[url]);assert.deepEqual(pageErrors,[]);
    scenario.requests=requests;scenario.pageErrors=pageErrors;scenario.passed=true;
   }catch(e){scenario.passed=false;scenario.error=String(e.stack||e);results.errors.push({width,zoom,message:String(e.message||e)});console.error(name,width,zoom,String(e.message||e));if(dir)await page.screenshot({path:path.join(dir,id+'-failure.png')}).catch(()=>{});}
   finally{results.scenarios.push(scenario);await page.close();}
  }
  console.log(JSON.stringify({name,version:results.version,count:results.scenarios.length,passed:results.scenarios.filter(s=>s.passed).length,errors:results.errors}));
  assert.deepEqual(results.errors,[]);
 }finally{if(dir)fs.writeFileSync(path.join(dir,name+'-motion-stress.json'),JSON.stringify(results,null,2));await browser.close();}
});
