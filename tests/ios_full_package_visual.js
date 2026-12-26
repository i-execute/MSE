'use strict';

const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {webkit,devices}=require('playwright');
const artifact=process.env.MSE_IOS_ARTIFACT||path.join(__dirname,'../Extensions/iOS/mse.user.js'),out=process.env.MSE_IOS_EVIDENCE;
const url='https://example.org/mod/quiz/attempt.php?attempt=42',gateway='https://example.org/offline-preview',question='Which layout would you like for your notes?';
const host='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#f5f4f0"><style>*{box-sizing:border-box}html{font:16px/1.48 system-ui;color:#292925;background:#f5f4f0}body{margin:0}header{font-weight:650;font-size:14px;background:white;border-bottom:1px solid #d5d4ce;padding:16px 24px}main{max-width:760px;margin:auto;padding:30px 24px}small{font-size:11px;font-weight:650;letter-spacing:.13em;color:#68675f}h1{font-size:30px;line-height:1.13;letter-spacing:-.04em;margin:12px 0}main>p{color:#62615d;margin:12px 0 22px}.que{border-top:1px solid #bdbcb7;padding:15px 0}.qtext{font-weight:600}.answer{margin-top:12px}.answer label{display:flex;align-items:center;gap:8px;color:#43443e;padding:3px 0}.answer input{margin:0}.formulation img{margin:10px 0 0;width:165px;height:53px;display:block}.note{font-size:11px;margin:18px 0;color:#66665f}</style><header>Workspace &nbsp; / &nbsp; Design workshop</header><main><small>WORKSHOP &nbsp; / &nbsp; 01</small><h1>Reading preferences</h1><p>Choose how your workshop notes appear.</p><section class="que multichoice" id="question-42-1"><div class="content"><div class="formulation"><div class="qtext">'+question+'<img id="sample-diagram" alt="Sketches of two note layouts"></div><div class="answer"><div class="r0"><label><input id="q42_1" name="q42" type="radio" value="0">A reading list</label></div><div class="r1"><label><input id="q42_2" name="q42" type="radio" value="1">A card grid</label></div></div></div></div></section><div class="note">Local interface preview</div></main></html>';
const raw=fs.readFileSync(artifact),sha=crypto.createHash('sha256').update(raw).digest('hex');
const evidence={scope:'Unmodified iOS userscript injected whole into actual Playwright WebKit. All data local or intercepted. A simulated gateway supplies only in-memory UI stages, no live AI/Moodle, physical device, native Safari installation or physical keyboard.',sha256:sha,version:null,attempts:[],unexpected:[],errors:[],screenshots:[],stages:[],result:null};
if(process.env.MSE_IOS_EXPECT_SHA)assert.equal(sha,process.env.MSE_IOS_EXPECT_SHA);
if(out)fs.mkdirSync(out,{recursive:true});
const settle=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function tap(p,sel){
  const pt=await p.evaluate(s=>{const el=window.__mse.root().querySelector(s);if(!el)throw Error('Missing '+s);el.scrollIntoView({block:'nearest',behavior:'instant'});const r=el.getBoundingClientRect(),v=visualViewport;return [(r.x+r.width/2-v.offsetLeft)*v.scale,(r.y+r.height/2-v.offsetTop)*v.scale];},sel);
  await p.touchscreen.tap(...pt);
}
async function shot(p,label){
  await settle(p);const captureStarted=Date.now();const buffer=await p.screenshot({path:out?path.join(out,label+'.png'):undefined,scale:'device',timeout:90000});const captureMs=Date.now()-captureStarted;
  const w=buffer.readUInt32BE(16),h=buffer.readUInt32BE(20),v=p.viewportSize();assert.equal(w,3*v.width);assert.equal(h,3*v.height);
  const geom=await p.evaluate(()=>{const root=__mse.root(),top=root.querySelector('.ph'),mark=top.querySelector('.mse-core-mark'),x=top.querySelector('[data-mse=panel-close]'),panel=root.querySelector('.pop.in'),r=panel.getBoundingClientRect(),v=visualViewport;
    const row=root.querySelector('.agent-status-strip'),spin=row?.querySelector('.mse-phase-spin'),label=row?.querySelector('.agent-stage-label');
    const nodes=[mark,...mark.querySelectorAll('svg *')];const artwork=nodes.flatMap(node=>getComputedStyle(node).animationName.split(/,\s*/)).filter(n=>n!=='none');
    const activeAnimations=typeof mark.getAnimations==='function'?mark.getAnimations({subtree:true}).filter(a=>a.playState==='running').length:null;
    return {artwork:artwork.length,activeAnimations,reduced:matchMedia('(prefers-reduced-motion:reduce)').matches,stage:label?.textContent||null,spinner:spin?getComputedStyle(spin).animationName:null,shine:row?getComputedStyle(row,'::before').animationName:null,visible:panel.scrollWidth<=panel.clientWidth+1&&r.left>=v.offsetLeft-1&&r.right<=v.offsetLeft+v.width+1&&r.top>=v.offsetTop-1&&r.bottom<=v.offsetTop+v.height+1,brandLeft:mark.getBoundingClientRect().right<=x.getBoundingClientRect().left,marks:top.querySelectorAll('.mse-core-mark').length,coreMode:mark.getAttribute('data-mse-core-mode'),route:__mse.getRoute(),dpr:devicePixelRatio};});
  evidence.screenshots.push({name:label+'.png',pixels:[w,h],captureMs,...geom});assert.ok(geom.visible);assert.ok(geom.brandLeft);assert.equal(geom.dpr,3);assert.equal(geom.marks,1);
  if(/^0[6-9]-/.test(label)){
    assert.equal(geom.coreMode,'busy',label);assert.ok(geom.artwork>0,label);assert.equal(geom.spinner,'mse-phase-turn',label);
  }else if(label==='07b-reduced-motion'){
    assert.equal(geom.reduced,true);assert.equal(geom.coreMode,'still');assert.equal(geom.artwork,0);assert.equal(geom.activeAnimations,0);assert.equal(geom.spinner,'none');assert.equal(geom.shine,'none');assert.equal(geom.stage,'Looking at image');
  }else if(['01-image-without-course-metadata','10-local-finish','11-model-status'].includes(label)){
    assert.equal(geom.coreMode,'idle',label);assert.ok(geom.artwork>0,label);
    if(process.env.MSE_IOS_IDLE_ANIMATIONS)assert.equal(geom.artwork,Number(process.env.MSE_IOS_IDLE_ANIMATIONS),label);
  }
  return geom;
}
async function main(){
 const b=await webkit.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});evidence.version=b.version();
 try{
  const c=await b.newContext({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:932},screen:{width:430,height:932},deviceScaleFactor:3,serviceWorkers:'block'}),p=await c.newPage();p.setDefaultTimeout(7500);
  p.on('pageerror',e=>evidence.errors.push(e.message));
  if(typeof c.routeWebSocket==='function')await c.routeWebSocket('**/*',ws=>{evidence.unexpected.push('websocket:'+new URL(ws.url()).origin);ws.close();});
  await c.route('**/*',route=>{const req=route.request(),u=new URL(req.url());
    if(req.url()===url&&req.isNavigationRequest())return route.fulfill({contentType:'text/html; charset=utf-8',body:host});
    const rec={origin:u.origin,path:u.pathname,method:req.method(),blocked:true};evidence.attempts.push(rec);
    if(!(u.hostname==='syncshare.ru'&&u.pathname==='/api/ofrep/v1/evaluate/flags')&&!(u.origin==='https://example.org'))evidence.unexpected.push(rec);
    return route.abort();
  });
  await p.goto(url);
  await p.evaluate(()=>{const ca=document.createElement('canvas');ca.width=330;ca.height=106;const x=ca.getContext('2d');x.fillStyle='#deded7';x.fillRect(0,0,330,106);x.fillStyle='#f9f8f5';x.fillRect(6,6,155,94);x.fillRect(168,6,156,94);x.fillStyle='#878980';for(let i=0;i<3;i++){x.fillRect(17,21+i*24,9,10);x.fillRect(33,22+i*24,108-i*9,8);}for(let i=0;i<4;i++){const a=183+(i%2)*62,b=18+Math.floor(i/2)*38;x.fillRect(a,b,49,26);x.fillStyle='#b8b9af';}document.querySelector('#sample-diagram').src=ca.toDataURL();});
  await p.addScriptTag({content:raw.toString('utf8')});
  await p.waitForFunction(()=>window.__mse?.root().querySelector('.pill'));
  await p.evaluate(()=>{window.localPointer=null;__mse.root().querySelector('.pill').addEventListener('pointerdown',e=>window.localPointer=e.pointerType);});
  await tap(p,'.pill');await p.waitForFunction(()=>__mse.root().querySelector('.pop.in'));
  await p.waitForFunction(()=>__mse.root().querySelector('.mse-question-text')?.textContent.includes('Which layout'));
  assert.equal(await p.evaluate(()=>window.localPointer),'touch');
  await shot(p,'01-image-without-course-metadata');
  await tap(p,'[data-mse=settings-gear]');await p.waitForFunction(()=>__mse.getRoute()==='gateway');
  await shot(p,'02-gateway-portrait');
  await tap(p,'[data-mse=gateway-url-input]');await p.keyboard.type('https://example.org/draft');
  const draft=await p.evaluate(()=>__mse.root().querySelector('[data-mse=gateway-url-input]').value);
  for(const [w,h,label] of [[430,510,'03-keyboard-approximation'],[932,280,'04-landscape-compact'],[932,430,'05-landscape'],[430,932,null]]){
    await p.setViewportSize({width:w,height:h});await settle(p);
    const field=await p.evaluate(()=>{const n=__mse.root().querySelector('[data-mse=gateway-url-input]'),r=n.getBoundingClientRect(),v=visualViewport;return [n.value,n===n.getRootNode().activeElement,r.top>=v.offsetTop-1&&r.bottom<=v.offsetTop+v.height+1];});
    assert.deepEqual(field,[draft,true,true],label||'restore');if(label)await shot(p,label);
  }
  await tap(p,'[data-mse=back-btn]');await p.waitForFunction(()=>__mse.getRoute()==='answers');
  await tap(p,'.pill');await p.waitForFunction(()=>!__mse.root().querySelector('.pop.in'));
  await p.evaluate(gw=>{
    window.M={cfg:{userid:101,courseId:7,cmid:9,wwwroot:location.origin}};
    document.body.classList.add('course-7','cmid-9');
    const b=window.MSEBridge;
    b.url=()=>gw;b.meta=()=>({status:'active'});b.cachedCheck=()=>({modelGateway:gw,state:'active',configuredModel:'fixture/relay',modelObservation:1});b.check=()=>Promise.resolve(b.cachedCheck());b.probe=()=>Promise.resolve({ok:true,mine:true,reportedModel:'fixture/relay',modelGateway:gw});
    b.agent=(_payload,onStage)=>new Promise(resolve=>{window.stageFixture=onStage;window.endFixture=()=>resolve({ok:true,answer:'A reading list',model:'fixture/relay',status:200,ms:200});});
  },gateway);
  await tap(p,'.pill');await p.waitForFunction(()=>__mse.root().querySelector('.pop.in'));
  await p.waitForFunction(()=>typeof window.stageFixture==='function'||__mse.root().querySelector('.ans.ai'));
  if(!await p.evaluate(()=>typeof window.stageFixture==='function'))await tap(p,'.ans.ai');
  await p.waitForFunction(()=>typeof window.stageFixture==='function');
  for(const [state,text,name] of [['sending request','Sending request','06-sending'],['looking at image','Looking at image','07-looking-image'],['reasoning','Reasoning','08-reasoning'],['writing answer','Writing answer','09-writing-answer']]){
    if(state==='writing answer'){await p.evaluate(()=>stageFixture('writing answer','server-stage'));assert.ok(!/writing answer/i.test(await p.evaluate(()=>__mse.root().querySelector('.agent-status-strip').textContent)));}
    await p.evaluate(s=>stageFixture(s,s==='writing answer'?'content-delta':s==='sending request'?'dispatch':'server-stage'),state);await p.waitForFunction(t=>__mse.root().querySelector('.agent-status-strip')?.textContent.toLowerCase().includes(t.toLowerCase()),text);
    const n=await p.evaluate(()=>__mse.root().querySelectorAll('.agent-status-strip').length);assert.equal(n,1);evidence.stages.push(text);await shot(p,name);
    if(state==='looking at image'){
      await p.emulateMedia({reducedMotion:'reduce'});await p.waitForFunction(()=>__mse.root().querySelector('.ph .mse-core-mark')?.getAttribute('data-mse-core-mode')==='still');await shot(p,'07b-reduced-motion');
      await p.emulateMedia({reducedMotion:'no-preference'});await p.waitForFunction(()=>__mse.root().querySelector('.ph .mse-core-mark')?.getAttribute('data-mse-core-mode')==='busy');
    }
  }
  await p.evaluate(()=>endFixture());await p.waitForFunction(()=>__mse.agent()?.state==='ok');
  await shot(p,'10-local-finish');
  await tap(p,'[data-mse=model-chip]');await p.waitForFunction(()=>__mse.getRoute()==='status');
  assert.equal(await p.evaluate(()=>__mse.root().querySelector('[data-mse-status-key=model]').textContent),'fixture/relay');await shot(p,'11-model-status');
  await tap(p,'[data-mse=back-btn]');await p.waitForFunction(()=>__mse.getRoute()==='answers');
  assert.deepEqual(evidence.unexpected,[]);assert.deepEqual(evidence.errors,[]);evidence.result='pass';await c.close();
 }finally{await b.close();if(out)fs.writeFileSync(path.join(out,'immutable-ios.json'),JSON.stringify(evidence,null,2));}
}
main().then(()=>console.log(JSON.stringify({version:evidence.version,sha256:sha,stages:evidence.stages,attemptedBlocked:evidence.attempts.length,screens:evidence.screenshots.length,result:evidence.result})),e=>{console.error(e);process.exitCode=1;});
