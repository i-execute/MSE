'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {chromium,webkit}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');

const target='https://shell.example.com/local/settings-stress';
const fixture='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f3f1ef;color:#242424;font:16px system-ui}main{max-width:740px;margin:0 auto;padding:24px}header{font-weight:600;letter-spacing:.07em;margin-bottom:32px}h1{font-size:25px}p{line-height:1.55}.fixture{padding:18px;border:1px solid #ccc;border-radius:8px;background:#fff}</style><main><header>WORKSPACE / SETTINGS</header><h1>Local settings stress fixture</h1><p>No live platform, quiz or submission.</p></main>';
const entries=[{width:320,height:568,zoom:1,touch:true},{width:390,height:844,zoom:1,touch:true},{width:320,height:568,zoom:2,touch:true},{width:844,height:390,zoom:1,touch:true},{width:1280,height:800,zoom:2,touch:false},{width:1280,height:800,zoom:1,touch:false}];
const longUrl='https://shell.example.com/'+('gateway-stress-segment'.repeat(7));
const longKey='fixture-only-'+('abcdef'.repeat(12));
const longName='Neutral profile — '+('verylongunbrokendisplayname'.repeat(3));
const longModel='fixture/provider-'+('long-model-identity'.repeat(7));
const draftUrl='https://neutral.example.com/new-gateway';
const draftKey='fixture-draft-key-untouched';
function sourceWithFixture(bundled){
 const marker='questions: function (items, active, loading, error) {';
 return instrumentShell(bundled).replace(marker,`settingsLocal: function (check, probe, route, pending) {
  state.gw.check=check||null; state.gw.probe=probe||null; state.gw.busy=pending?'check':null;
  state.route=route; state._profileRefreshedAt=Date.now(); render();
 }, settingsRender: function () {render();}, `+marker);
}
async function inspect(page){
 return page.evaluate(()=>{
  const root=window.__mse.root(), panel=root.querySelector('.pop.in'), body=panel.querySelector('.pb'), head=panel.querySelector('.ph');
  const box=n=>{const b=n.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,left:b.left,right:b.right,top:b.top,bottom:b.bottom}};
  const clip=box(body), h=box(head), p=box(panel), v=visualViewport;
  const rows=[...body.querySelectorAll('.row,.val,.frow,.status-item,.sec,.hint')].map(n=>({label:n.textContent.slice(0,100),b:box(n),width:n.clientWidth,scroll:n.scrollWidth,textOver:[...n.querySelectorAll('.k,.v,.txt,.more,.btn')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).textOverflow!=='ellipsis').map(e=>({label:e.textContent.slice(0,35),width:e.clientWidth,scroll:e.scrollWidth}))}));
  const route=window.__mse.getRoute(), active=panel.getRootNode().activeElement||document.activeElement;
  return {route,overflow:body.scrollWidth>body.clientWidth+1,headOverflow:head.scrollWidth>head.clientWidth+1,viewportFits:p.left>=v.offsetLeft-1&&p.right<=v.offsetLeft+v.width+1&&p.top>=v.offsetTop-1&&p.bottom<=v.offsetTop+v.height+1,rows,clip,h,p,active:active?.getAttribute('data-mse')||active?.tagName,bodyScroll:body.scrollTop,bodyHeight:body.clientHeight,core:head.querySelector('[data-mse=header-core]')?.getAttribute('data-mse-core-mode'),working:!!head.querySelector('[data-mse=header-core].mse-core-working'),duration:getComputedStyle(head.querySelector('.mse-shell-relay-rotor')).animationDuration,debug:!!body.querySelector('[data-mse=debug-mode]'),url:body.querySelector('[data-mse=gateway-url-input]')?.value,key:body.querySelector('[data-mse=device-key-input]')?.value};
 });
}
const handle=async(page,selector)=>(await page.evaluateHandle(s=>window.__mse.root().querySelector('.pop.in '+s),selector)).asElement();
async function capture(page,dir,name){
 if(!dir)return;
 await page.waitForFunction(()=>[...window.__mse.root().querySelectorAll('.pop.in .rise')].every(node=>node.getAnimations().every(animation=>animation.animationName!=='rise'||animation.playState==='finished')),null,{timeout:3000});
 await page.screenshot({path:path.join(dir,name+'.png')});
}
async function setFixture(page,route,state='active'){
 const check=state==='active'?{state:'active',ms:7,modelGateway:longUrl,modelObservation:Date.now(),configuredModel:longModel,quotaLimit:200,quotaUsed:30,quota:170,quotaResetsAfter:'23h 59m'}:{state:'unreachable',netError:true,message:'Connection unavailable — '+('long diagnostic detail '.repeat(8)),modelGateway:longUrl,ms:100};
 const probe=state==='active'?{ok:true,mine:true,version:'1.0.0',ms:7,modelGateway:longUrl,reportedModel:longModel}:{ok:false,message:'Connection unavailable'};
 await page.evaluate(({route,check,probe})=>window.__coreVisualFixture.settingsLocal(check,probe,route,false),{route,check,probe});
}
function findings(f){
 const out=[];
 for(const a of [f.gateway,f.profile,f.status]){
  if(a.overflow||a.headOverflow||!a.viewportFits)out.push(a.route+': horizontal overflow or viewport fit');
  for(const row of a.rows)if(row.scroll>row.width+1||row.textOver.length)out.push(a.route+': row overflow '+row.label.slice(0,42)+' '+JSON.stringify(row.textOver));
 }
 if(!f.urlFocus||!f.keyFocus||!f.keyDraft||!f.committedOnBlur)out.push('draft/focus or explicit commit lost during asynchronous update');
 if(!f.navButtons.every(t=>t==='BUTTON'))out.push('profile/settings actionable rows do not support native keyboard buttons');
 if(!f.keyboardNav)out.push('profile/settings keyboard navigation did not activate');
 if(!f.busy.working||f.busy.duration!=='1.25s')out.push('header core did not indicate actual pending connection');
 if(f.idle.working)out.push('header core stuck in working state after completion');
 return [...new Set(out)];
}
test('v4 settings/profile: long data, touch/landscape/high zoom, async edit focus, keyboard nav and actual connection activity',{timeout:150000},async()=>{
 const engine=process.env.SS_BROWSER||'chromium',browserType=({chromium,webkit})[engine];
 const relative=engine==='webkit'?'Extensions/iOS/mse.user.js':'Extensions/Desktop/content.js';
 const bundled=fs.readFileSync(path.join(__dirname,'..',relative));
 const browser=await browserType.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
 const dir=process.env.MSE_SETTINGS_EVIDENCE;if(dir)fs.mkdirSync(dir,{recursive:true});
 const report={engine,version:browser.version(),artifact:relative,sha256:crypto.createHash('sha256').update(bundled).digest('hex'),scenarios:[]};
 try{for(const viewport of entries){
  const page=await browser.newPage({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'no-preference',deviceScaleFactor:1});
  const requests=[],errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route('**/*',r=>{requests.push(r.request().url());return r.request().url()===target?r.fulfill({contentType:'text/html',body:fixture}):r.abort()});
  await page.goto(target);
  await page.evaluate(({longUrl,longKey,longName,longModel})=>{
   window.settingsStub={url:'',key:longKey,meta:null,debug:true,pending:false,resolve:null,sets:[],copies:[]};
   const s=window.settingsStub;
   window.MSEBridge={
    url:()=>s.url,setUrl:u=>(s.url=u||''),key:()=>s.key,setKey:k=>{s.key=k;s.sets.push(k)},maskedKey:()=>s.key.slice(0,6)+'…'+s.key.slice(-6),
    meta:()=>s.meta,deviceId:()=>('fixture-device-identity'.repeat(6)),cachedCheck:()=>null,debugEnabled:()=>s.debug,setDebugEnabled:v=>s.debug=v,
    status:()=>({}),getDumpsQueued:()=>0,sendDump:async()=>({ok:true}),
    copy:async t=>{s.copies.push(t);return true},probe:()=>s.pending?new Promise(r=>s.resolve=r):Promise.resolve({ok:true,mine:true,version:'1.0.0',ms:7,modelGateway:s.url,reportedModel:longModel}),
    check:async()=>({state:'active',modelGateway:s.url,modelObservation:Date.now(),configuredModel:longModel,quotaLimit:200,quotaUsed:30,quota:170,ms:7}),quota:async()=>({ok:true,quota:{left:170,used:30,limit:200,resets_after:'23h 59m'}})
   };
   window.stressData={longUrl,longName};
  },{longUrl,longKey,longName,longModel});
  await page.addScriptTag({content:sourceWithFixture(bundled.toString('utf8'))});
  await page.waitForFunction(()=>!!window.__coreVisualFixture);
  await page.evaluate(()=>window.__mse.open());
  await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in'));
  await page.evaluate(()=>{const s=window.settingsStub;s.url=window.stressData.longUrl;s.meta={moodleId:'123456789012',name:window.stressData.longName,deviceId:'fixture-device-identity'.repeat(6),status:'active'};});
  if(viewport.zoom===2)await page.evaluate(()=>document.documentElement.style.zoom='2');
  await setFixture(page,'gateway');
  const label=engine+'-'+viewport.width+'x'+viewport.height+'-z'+viewport.zoom;
  await page.waitForTimeout(180);
  const gateway=await inspect(page);await capture(page,dir,label+'-gateway');

  await page.evaluate(()=>{window.settingsStub.pending=true;window.__mse.root().querySelector('.pop.in [data-mse=gateway-check]').click()});
  await page.waitForFunction(()=>typeof window.settingsStub.resolve==='function');
  const busy=await inspect(page);await capture(page,dir,label+'-checking');
  await page.evaluate(draft=>{const n=window.__mse.root().querySelector('.pop.in [data-mse=gateway-url-input]');n.focus();n.value=draft;n.dispatchEvent(new Event('input',{bubbles:true}));n.setSelectionRange(8,12)},draftUrl);
  await page.evaluate(()=>{window.settingsStub.pending=false;window.settingsStub.resolve({ok:false,mine:false,message:'Network offline — retry'});window.settingsStub.resolve=null});
  await page.waitForFunction(()=>!window.__mse.root().querySelector('.pop.in [data-mse=live-health-status]').textContent.includes('checking'));
  const idle=await inspect(page);
  const urlFocus=await page.evaluate(draft=>{const n=window.__mse.root().querySelector('.pop.in [data-mse=gateway-url-input]');return n.value===draft&&n.getRootNode().activeElement===n&&n.selectionStart===8&&n.selectionEnd===12},draftUrl);
  await page.evaluate(()=>{window.settingsStub.pending=true;window.__mse.root().querySelector('.pop.in [data-mse=gateway-check]').click()});
  await page.waitForFunction(()=>typeof window.settingsStub.resolve==='function');
  await page.evaluate(draft=>{const n=window.__mse.root().querySelector('.pop.in [data-mse=device-key-input]');n.focus();n.value=draft;n.dispatchEvent(new Event('input',{bubbles:true}));n.setSelectionRange(5,9)},draftKey);
  await page.evaluate(()=>{window.settingsStub.pending=false;window.settingsStub.resolve({ok:false,mine:false,message:'Network offline'});window.settingsStub.resolve=null});
  await page.waitForFunction(()=>!window.__mse.root().querySelector('.pop.in [data-mse=live-health-status]').textContent.includes('checking'));
  const keyFact=await page.evaluate(draft=>{const n=window.__mse.root().querySelector('.pop.in [data-mse=device-key-input]');return {draft:n.value===draft,focus:n.getRootNode().activeElement===n&&n.selectionStart===5&&n.selectionEnd===9,committed:window.settingsStub.sets.length}},draftKey);
  assert.equal(keyFact.committed,0,'background render must not commit secret draft');
  await page.keyboard.press('Tab');
  const committedOnBlur=await page.evaluate(draft=>window.settingsStub.sets.length===1&&window.settingsStub.sets[0]===draft,draftKey);
  await setFixture(page,'gateway','unreachable');
  await capture(page,dir,label+'-unreachable');
  await page.evaluate(()=>{const root=window.__mse.root();const row=[...root.querySelectorAll('.pop.in .row')].find(x=>x.textContent.includes('profile & device identity'));window.stressNavTags=[row.tagName]});
  let keyboardNav=false;
  {
   await page.evaluate(()=>window.__mse.root().querySelector('.pop.in [data-mse=gateway-profile-link]').focus());
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>window.__mse.getRoute()==='profile');
   keyboardNav=true;
  }
  await setFixture(page,'profile');
  await page.waitForTimeout(100);
  const profile=await inspect(page);await capture(page,dir,label+'-profile');
  const navButtons=await page.evaluate(()=>{const rows=[...window.__mse.root().querySelectorAll('.pop.in .row')];return [...window.stressNavTags,...rows.filter(r=>/gateway settings|network log/.test(r.textContent)).map(r=>r.tagName)]});
  {
   await page.evaluate(()=>window.__mse.root().querySelector('.pop.in [data-mse=profile-gateway-link]').focus());
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>window.__mse.getRoute()==='gateway');
  }
  await setFixture(page,'status');
  const status=await inspect(page);await capture(page,dir,label+'-status');
  const fact={viewport,gateway,profile,status,busy,idle,urlFocus,keyFocus:keyFact.focus,keyDraft:keyFact.draft,committedOnBlur,keyboardNav,navButtons,requests,errors};
  fact.findings=findings(fact);report.scenarios.push(fact);
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[target]);
  console.log(JSON.stringify({engine,viewport,findings:fact.findings,navButtons,keyFact,urlFocus}));
  await page.close();
 }}finally{if(dir)fs.writeFileSync(path.join(dir,engine+'-settings.json'),JSON.stringify(report,null,2));await browser.close();}
 assert.deepEqual(report.scenarios.flatMap(s=>s.findings.map(f=>({viewport:s.viewport,f}))),[]);
});
