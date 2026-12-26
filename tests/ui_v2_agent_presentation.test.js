'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');

const target='https://shell.example.com/course/preview';
const html='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f4f3f0;color:#242424;font:16px system-ui}header{padding:24px;border-bottom:1px solid #bbb;font-weight:600}main{padding:30px 24px}h1{font-size:clamp(23px,6vw,36px)}p{max-width:400px;line-height:1.55}li{padding:16px 0;border-top:1px solid #ccc}</style><header>Workspace / Courses</header><main><p>COURSE OVERVIEW</p><h1>Introduction to design</h1><p>Browse the course outline and weekly materials.</p><ol><li>Course introduction</li><li>Week one: foundational concepts</li></ol></main>';
const questions=[{text:'Which view do you prefer for your notes?',options:['A list','A grid']}];

test('priority and local ribbon follow real agent phases in a consistent compact grid', {timeout:120000},async()=>{
 const name=process.env.SS_BROWSER||'chromium', engine=({chromium,webkit})[name];
 const browser=await engine.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
 const result=[];
 try{
 for(const width of [320,375,390,1280]){
  const viewport={width,height:width>500?800:812};
  const page=await browser.newPage({viewport,deviceScaleFactor:1});
  const calls=[],errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route('**/*',r=>{calls.push(r.request().url());return r.request().url()===target?r.fulfill({contentType:'text/html',body:html}):r.abort()});
  const source=fs.readFileSync(path.join(__dirname,'../Extensions',name==='webkit'?'iOS/mse.user.js':'Desktop/content.js'),'utf8');
  await page.goto(target);
  await page.evaluate(()=>{window.MSEBridge={url:()=>location.origin+'/local',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false};});
  await page.addScriptTag({content:instrumentShell(source)});
  await page.waitForFunction(()=>!!window.__coreVisualFixture);
  await page.evaluate(q=>{window.__mse.open();window.__coreVisualFixture.questions(q,0,false,null);window.__coreVisualFixture.modelInfo({modelGateway:location.origin+'/local',state:'active',configuredModel:'demo/relay'},null);window.agentId=window.__coreVisualFixture.start();window.__mse.route('answers');window.__coreVisualFixture.stage(window.agentId,'sending request','dispatch')},questions);
  await page.waitForFunction(()=>!!window.__mse.root().querySelector('.agent-status-strip'));
  const measure=()=>page.evaluate(()=>{const root=window.__mse.root(), panel=root.querySelector('.pop.in'), body=panel.querySelector('.pb'), row=body.querySelector('.agent-status-strip'), mark=row.querySelector('.action-icon'), label=row.querySelector('.agent-stage-label'), options=[...body.querySelectorAll('.group > .ans')];const box=e=>{const x=e.getBoundingClientRect();return {x:x.x,y:x.y,w:x.width,h:x.height}};const before=getComputedStyle(row,'::before'),surface=getComputedStyle(row,'::after');return {agent:box(row),agentSurface:{top:parseFloat(surface.top),bottom:parseFloat(surface.bottom),height:row.getBoundingClientRect().height-parseFloat(surface.top)-parseFloat(surface.bottom),display:surface.display,border:surface.borderTopWidth},label:box(label),icon:box(mark),options:options.map(e=>({box:box(e),label:box(e.querySelector('.lbl')),marker:box(e.querySelector('.mark')),inset:getComputedStyle(e,'::before').top,hit:e.offsetHeight})),ribbon:before.animationName,display:before.display,agentText:label.textContent,labelOverflow:label.scrollWidth>label.clientWidth+1,bodyOverflow:body.scrollWidth>body.clientWidth+1,panelOverlap:panel.getBoundingClientRect().bottom>root.querySelector('.pill').getBoundingClientRect().top && panel.getBoundingClientRect().top<root.querySelector('.pill').getBoundingClientRect().bottom};});
  await page.waitForTimeout(500);
  const before=await measure();assert.equal(before.ribbon,'none');
  await page.evaluate(()=>window.__coreVisualFixture.wire(window.agentId,'event: stage\ndata: {"stage":"reasoning"}\n\n'));
  await page.waitForFunction(()=>{const row=window.__mse.root().querySelector('.agent-status-strip'),b=row.getBoundingClientRect(),scroll=row.closest('.pb').getBoundingClientRect();return getComputedStyle(row,'::before').animationName==='mse-phase-ribbon'&&Number(getComputedStyle(row).opacity)>.98&&b.top<scroll.bottom&&b.bottom>scroll.top});
  await page.waitForFunction(()=>{const panel=window.__mse.root().querySelector('.pop');return [panel,...panel.querySelectorAll('.rise')].filter(e=>e.getClientRects().length).every(e=>{const s=getComputedStyle(e);return Number(s.opacity)===1&&(s.transform==='none'||s.transform==='matrix(1, 0, 0, 1, 0, 0)')})});
  await page.waitForTimeout(100);
  const active=await measure();assert.equal(active.options.length,2);assert.equal(active.agentText,'Reasoning…');assert.equal(active.bodyOverflow,false);assert.equal(active.labelOverflow,false);assert.equal(active.panelOverlap,false);
  for(const opt of active.options){assert.ok(opt.hit>=44);assert.equal(opt.inset,'4px');assert.ok(Math.abs(active.agentSurface.height-(opt.box.h-8))<=1);assert.ok(Math.abs(active.agent.h-opt.box.h)<=1);assert.ok(Math.abs(opt.box.x-active.agent.x)<=1&&Math.abs(opt.box.w-active.agent.w)<=1);assert.ok(Math.abs(opt.label.x-active.label.x)<=1,JSON.stringify(active));assert.ok(Math.abs((opt.marker.x+opt.marker.w/2)-(active.icon.x+active.icon.w/2))<=1);}
  assert.ok(Math.abs(active.agent.h-44)<=1);assert.ok(Math.abs(active.agentSurface.height-36)<=1);assert.equal(active.agentSurface.display,'block');assert.equal(active.agentSurface.border,'1px');assert.equal(active.agentSurface.top,4);assert.equal(active.agentSurface.bottom,4);
  assert.ok(Math.abs(active.options[1].box.y-active.options[0].box.y-active.options[0].box.h)<=1,JSON.stringify(active));
  assert.ok(Math.abs((active.agent.y+active.agentSurface.top)-(active.options.at(-1).box.y+active.options.at(-1).box.h-4)-8)<=1,JSON.stringify(active));
  const idle=await page.evaluate(()=>{const root=window.__mse.root(),body=root.querySelector('.pb'),row=document.createElement('button');row.className='ans press ai';row.type='button';row.innerHTML='<span class="mark"></span><span class="lbl">ask the agent</span><span class="tag">AI</span>';body.append(row);const r=row.getBoundingClientRect(),l=row.querySelector('.lbl').getBoundingClientRect(),css=getComputedStyle(row,'::before');const value={height:r.height,hit:row.offsetHeight,top:css.top,bottom:css.bottom,labelX:l.x-r.x};row.remove();return value});
  assert.equal(idle.hit,44);assert.equal(idle.top,'4px');assert.equal(idle.bottom,'4px');assert.ok(Math.abs(active.label.x-active.agent.x-idle.labelX)<=1);
  await page.waitForTimeout(380);
  const paint=await page.evaluate(()=>{const row=window.__mse.root().querySelector('.agent-status-strip'),body=row.closest('.pb');const r=row.getBoundingClientRect(),b=body.getBoundingClientRect();const cs=getComputedStyle(row);return {row:[r.x,r.y,r.width,r.height],body:[b.x,b.y,b.width,b.height],opacity:cs.opacity,visibility:cs.visibility,background:cs.backgroundColor,display:cs.display,transform:cs.transform,scroll:body.scrollTop,clip:cs.clipPath,computed:row.getAnimations().map(a=>({type:a.animationName,time:a.currentTime,state:a.playState}))}});console.log(JSON.stringify({name,width,paint}));
  if(process.env.MSE_V2_EVIDENCE){fs.mkdirSync(process.env.MSE_V2_EVIDENCE,{recursive:true});await page.screenshot({path:path.join(process.env.MSE_V2_EVIDENCE,`${name}-${width}-active.png`)});}
  await page.emulateMedia({reducedMotion:'reduce'});await page.waitForFunction(()=>getComputedStyle(window.__mse.root().querySelector('.agent-status-strip'),'::before').animationName==='none');assert.equal((await measure()).display,'none');
  await page.emulateMedia({reducedMotion:'no-preference'});if(name==='chromium'){await page.emulateMedia({forcedColors:'active'});await page.waitForFunction(()=>getComputedStyle(window.__mse.root().querySelector('.agent-status-strip'),'::before').display==='none');await page.emulateMedia({forcedColors:'none'});}
  await page.evaluate(()=>{document.documentElement.style.zoom='2';window.__coreVisualFixture.wire(window.agentId,'event: stage\ndata: {"stage":"looking at image"}\n\n')});
  await page.waitForTimeout(350);const zoom=await measure();assert.equal(zoom.bodyOverflow,false);assert.equal(zoom.labelOverflow,false);
  await page.evaluate(()=>{window.__coreVisualFixture.wire(window.agentId,'event: stage\ndata: {"stage":"writing answer","phaseSource":"content-delta"}\n\n')});
  await page.waitForTimeout(100);assert.equal((await measure()).labelOverflow,false);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});await page.waitForFunction(()=>getComputedStyle(window.__mse.root().querySelector('.agent-status-strip'),'::before').display==='none');assert.equal((await measure()).display,'none');
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
  await page.evaluate(()=>window.__coreVisualFixture.end(window.agentId,'ok'));assert.equal(await page.evaluate(()=>!!window.__mse.root().querySelector('.agent-status-strip')),false);
  assert.deepEqual(calls,[target]);assert.deepEqual(errors,[]);result.push({engine:name,viewport,active,zoom});await page.close();
 }
 if(process.env.MSE_V2_EVIDENCE)fs.writeFileSync(path.join(process.env.MSE_V2_EVIDENCE,`${name}-geometry.json`),JSON.stringify(result,null,2));
 }finally{await browser.close()}
});

test('phase wrapping at 200% keeps the panel clear of the launcher', {timeout:30000}, async()=>{
 const name=process.env.SS_BROWSER||'chromium',engine=({chromium,webkit})[name];
 const browser=await engine.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
 try{
  const page=await browser.newPage({viewport:{width:375,height:1600},deviceScaleFactor:1});
  const calls=[];page.on('pageerror',e=>{throw e});
  await page.route('**/*',r=>{calls.push(r.request().url());return r.request().url()===target?r.fulfill({contentType:'text/html',body:html}):r.abort()});
  await page.goto(target);
  await page.evaluate(()=>{document.documentElement.style.zoom='2';window.MSEBridge={url:()=>location.origin+'/local',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false};});
  const source=fs.readFileSync(path.join(__dirname,'../Extensions',name==='webkit'?'iOS/mse.user.js':'Desktop/content.js'),'utf8');
  await page.addScriptTag({content:instrumentShell(source)});await page.waitForFunction(()=>!!window.__coreVisualFixture);
  await page.evaluate(()=>{window.__mse.open();window.__coreVisualFixture.questions([{text:'Preferred note format?',options:['A list']}],0,false,null);window.__coreVisualFixture.modelInfo({modelGateway:location.origin+'/local',state:'active',configuredModel:'demo/relay'},null);window.agentId=window.__coreVisualFixture.start();window.__mse.route('answers');window.__coreVisualFixture.stage(window.agentId,'reasoning','server-stage')});
  await page.waitForTimeout(600);
  const geometry=()=>page.evaluate(()=>{const root=window.__mse.root(),row=root.querySelector('.agent-status-strip'),panel=root.querySelector('.pop'),pill=root.querySelector('.pill'),a=panel.getBoundingClientRect(),b=pill.getBoundingClientRect();return {height:row.getBoundingClientRect().height,gap:b.top-a.bottom,label:row.querySelector('.agent-stage-label').textContent}});
  const first=await geometry();assert.equal(first.label,'Reasoning…');assert.ok(first.gap>0);
  await page.evaluate(()=>window.__coreVisualFixture.wire(window.agentId,'event: stage\ndata: {"stage":"writing answer","phaseSource":"content-delta"}\n\n'));
  await page.waitForTimeout(200);const second=await geometry();assert.equal(second.label,'Writing answer');assert.ok(second.gap>0);assert.ok(Math.abs(second.gap-first.gap)<=1);assert.deepEqual(calls,[target]);
 }finally{await browser.close()}
});
