'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {chromium,webkit}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');

const target='https://shell.example.com/course/visual-stress';
const fixture='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f3f1ef;color:#242424;font:16px system-ui}main{max-width:740px;margin:0 auto;padding:24px}header{font-weight:600;letter-spacing:.07em;margin-bottom:32px}h1{font-size:25px}p{line-height:1.55}.fixture{padding:18px;border:1px solid #ccc;border-radius:8px;background:#fff}.fixture input,.fixture textarea,.fixture select{max-width:100%;width:100%;box-sizing:border-box;font:inherit}</style><main><header>WORKSPACE / CONTROLS</header><h1>Design preferences</h1><p>Local presentation fixture. No live service or submission.</p><div id="fixtureSource" class="fixture"><label for="nativeSelect">Preview style</label><select id="nativeSelect"><option value="">Choose style</option><option value="a">A list</option><option value="b">A grid</option></select><label for="nativeText">Title</label><input id="nativeText" type="text"><label for="nativeEssay">Note</label><textarea id="nativeEssay" rows="3"></textarea></div></main>';
const edgeCases=[
 {id:'narrow-280',width:280,height:568,zoom:1,dir:'ltr'},
 {id:'narrow-320-low',width:320,height:400,zoom:1,dir:'ltr'},
 {id:'narrow-320-zoom2',width:320,height:568,zoom:2,dir:'ltr'},
 {id:'short-390',width:390,height:300,zoom:1,dir:'ltr'},
 {id:'landscape-844',width:844,height:320,zoom:1,dir:'ltr'},
 {id:'rtl-280',width:280,height:568,zoom:1,dir:'rtl'},
 {id:'rtl-280-wide-font',width:280,height:568,zoom:1,dir:'rtl',font:'DejaVu Sans'},
 {id:'rtl-280-arabic-font',width:280,height:568,zoom:1,dir:'rtl',font:'Noto Kufi Arabic'},
 {id:'rtl-390-zoom2',width:390,height:568,zoom:2,dir:'rtl'},
 {id:'desktop-1280-zoom3',width:1280,height:800,zoom:3,dir:'ltr'}
];
const longToken='LongUnbrokenPreviewLayout'.repeat(12);
const arabic='كيف تفضّل عرض الملاحظات؟';
const mixed=arabic+' | Sample 123 | '+('عنوانطويلللغاية'.repeat(12))+' | '+longToken;
const longQuestion={type:'multichoice',text:'Choose a sample visual layout: '+longToken,options:['Sample option: '+longToken,'Long mixed RTL label '+mixed,'A list']};
const rtlQuestion={type:'multichoice',text:mixed,options:[mixed,longToken,'A list']};
const shortQuestion={type:'multichoice',text:'Choose a sample visual layout.',options:['A list','A grid']};
const manualQuestion={type:'multianswer',text:'Fill the neutral preview fields.',nodeId:'fixtureSource',controls:[{kind:'select',id:'nativeSelect',label:'Preview style '+longToken},{kind:'text',id:'nativeText',label:mixed},{kind:'text',id:'nativeEssay',label:'Note '+longToken}],options:[]};
const configured='https://shell.example.com/local';
const model='fixture/'+('verylongmodelname'.repeat(9));

async function setup(browser,edge){
 const page=await browser.newPage({viewport:{width:edge.width,height:edge.height},deviceScaleFactor:1,reducedMotion:'reduce'});
 const requests=[],errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',r=>{requests.push(r.request().url());return r.request().url()===target?r.fulfill({contentType:'text/html',body:fixture}):r.abort();});
 await page.goto(target);
 await page.evaluate(dir=>{document.documentElement.dir=dir;window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false,status:()=>({})};},edge.dir);
 await page.addScriptTag({content:instrumentShell(setup.bundle)});
 await page.waitForFunction(()=>!!window.__coreVisualFixture);
 await page.evaluate(()=>window.__mse.open());
 await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in'));
 if(edge.zoom!==1){
  await page.evaluate(z=>document.documentElement.style.zoom=String(z),edge.zoom);
  await page.waitForTimeout(100);
 }
 const show=q=>page.evaluate(q=>window.__coreVisualFixture.questions([q],0,false,null),q);
 return {page,requests,errors,show};
}
async function inspect(page){
 return page.evaluate(()=>{
  const root=window.__mse.root(), panel=root.querySelector('.pop.in'), body=panel.querySelector('.pb'), head=panel.querySelector('.ph'), pill=root.querySelector('.pill');
  const box=e=>{const r=e.getBoundingClientRect();return {x:r.left,y:r.top,right:r.right,bottom:r.bottom,w:r.width,h:r.height};};
  const textBox=e=>{
   const range=document.createRange(),walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),rects=[];
   while(walker.nextNode()){
    const n=walker.currentNode;
    for(const word of n.data.matchAll(/\S+/gu)){
     range.setStart(n,word.index);range.setEnd(n,word.index+word[0].length);
     for(const x of range.getClientRects())if(x.width>0&&x.height>0)rects.push({x:x.left,y:x.top,right:x.right,bottom:x.bottom,w:x.width,h:x.height});
    }
   }
   return rects;
  };
  const metrics=e=>({box:box(e),container:box(e.parentElement||e),color:getComputedStyle(e).color,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,text:e.textContent,direction:getComputedStyle(e).direction,fontSize:getComputedStyle(e).fontSize,overflow:getComputedStyle(e).overflow,rects:textBox(e)});
  const labelNodes=Array.from(panel.querySelectorAll('.mse-question-text,.ans .lbl,.mse-manual-label,.mse-manual-hint,.mse-question-native p,.row .txt,.empty'));
  const fields=Array.from(panel.querySelectorAll('[data-mse=manual-select],[data-mse=manual-input],[data-mse=manual-textarea]'));
  const buttons=Array.from(head.querySelectorAll('button,.model-chip')).filter(e=>e.getBoundingClientRect().width>0);
  const css=e=>{const s=getComputedStyle(e);return {color:s.color,bg:s.backgroundColor,border:s.borderColor,appearance:s.appearance,animation:s.animationName,outline:s.outlineStyle,outlineColor:s.outlineColor,outlineWidth:s.outlineWidth}};
  return {viewport:{w:innerWidth,h:innerHeight},dir:document.documentElement.dir,bodyDirection:getComputedStyle(body).direction,body:metrics(body),panel:metrics(panel),head:metrics(head),pill:box(pill),buttons:buttons.map(e=>({label:e.getAttribute('data-mse'),box:box(e),css:css(e),text:e.textContent})),labels:labelNodes.map(metrics),fields:fields.map(e=>({id:e.getAttribute('data-mse'),box:box(e),css:css(e),surround:getComputedStyle(e.parentElement).backgroundColor,tabindex:e.tabIndex,disabled:e.disabled})),forcedColors:matchMedia('(forced-colors: active)').matches,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches};
 });
}
const inside=(a,b,tol=1.5)=>a.x>=b.x-tol&&a.right<=b.right+tol;
const visible=(r,viewport)=>r.x>=-1.5&&r.y>=-1.5&&r.right<=viewport.w+1.5&&r.bottom<=viewport.h+1.5;
function luminance(color){
 const match=String(color).match(/\d+(?:\.\d+)?/g);
 if(!match||match.length<3)return null;
 const v=match.slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
 return .2126*v[0]+.7152*v[1]+.0722*v[2];
}
function contrast(a,b){const x=luminance(a),y=luminance(b);return x===null||y===null?null:(Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
function failures(f){
 const out=[];
 if(!visible(f.panel.box,f.viewport))out.push('panel outside viewport: '+JSON.stringify(f.panel.box));
 if(!visible(f.pill,f.viewport))out.push('launcher outside viewport');
 if(f.panel.box.bottom>f.pill.y+1&&f.panel.box.y<f.pill.bottom-1&&f.panel.box.right>f.pill.x+1&&f.panel.box.x<f.pill.right-1)out.push('panel overlaps launcher');
 if(f.body.scrollWidth>f.body.clientWidth+1)out.push('body horizontal overflow: '+f.body.scrollWidth+' vs '+f.body.clientWidth);
 if(f.panel.scrollWidth>f.panel.clientWidth+1)out.push('panel horizontal overflow: '+f.panel.scrollWidth+' vs '+f.panel.clientWidth);
 for(const l of f.labels){
  if(l.rects.some(r=>!inside(r,l.container,1.5)))out.push('label ink overflows label box: '+l.text.slice(0,40));
 }
 for(const e of f.fields){
  if(!inside(e.box,f.body.box))out.push('field overflow: '+e.id);
  if(!e.disabled&&!f.forcedColors){
   const text=contrast(e.css.color,e.css.bg),outer=contrast(e.css.border,e.surround),inner=contrast(e.css.border,e.css.bg);
   if(text!==null&&text<4.5)out.push('field text contrast '+e.id+': '+text.toFixed(2));
   if(outer!==null&&outer<3)out.push('field outer border contrast '+e.id+': '+outer.toFixed(2));
   if(inner!==null&&inner<3)out.push('field inner border contrast '+e.id+': '+inner.toFixed(2));
  }
 }
 for(const b of f.buttons)if(!inside(b.box,f.head.box))out.push('header control outside head: '+b.label);
 return out;
}
async function stage(page,name,dir){
 await page.evaluate(()=>{window.v5Stage=window.__coreVisualFixture.start();window.__mse.route('answers');window.__coreVisualFixture.stage(window.v5Stage,'reasoning','server-stage');});
 const result=await page.evaluate(()=>{
  const r=window.__mse.root(),row=r.querySelector('.agent-status-strip'),icon=row.querySelector('.action-icon'),text=row.querySelector('.txt'),spinner=row.querySelector('.mse-phase-spin');return {reduced:matchMedia('(prefers-reduced-motion:reduce)').matches,icon:getComputedStyle(icon).animationName,text:getComputedStyle(text).animationName,spinner:getComputedStyle(spinner).animationName,pseudo:getComputedStyle(row,'::before').animationName,headerCoreAnimations:[...r.querySelectorAll('.mse-core-drawing *')].map(e=>getComputedStyle(e).animationName).filter(n=>n&&n!=='none')};
 });
 if(!result.reduced||result.icon!=='none'||result.text!=='none'||result.spinner!=='none'||result.headerCoreAnimations.length)throw Error('Reduced motion still animates '+JSON.stringify(result));
 if(dir)await page.screenshot({path:path.join(dir,name+'-reduced-motion.png')});
 await page.evaluate(()=>window.__coreVisualFixture.end(window.v5Stage,'ok'));
 return result;
}
async function focusTest(page,name,dir){
 const fields=await page.evaluate(()=>Array.from(window.__mse.root().querySelectorAll('[data-mse=manual-select],[data-mse=manual-input],[data-mse=manual-textarea]')).map(e=>({id:e.getAttribute('data-mse'),index:e.getAttribute('data-mse-field-index')})));
 assert.equal(fields.length,3,'manual fields present');
 const active=()=>page.evaluate(()=>{
  const root=window.__mse.root(),p=root.querySelector('.pop.in'),body=p.querySelector('.pb'),r=p.getRootNode();const e=r.activeElement||document.activeElement;
  const b=e.getBoundingClientRect(),scroll=p.classList.contains('mse-core-tight')?p:body,cl=scroll.getBoundingClientRect();return {id:e.getAttribute('data-mse'),index:e.getAttribute('data-mse-field-index'),box:{x:b.left,y:b.top,right:b.right,bottom:b.bottom},clip:{x:cl.left,y:cl.top,right:cl.right,bottom:cl.bottom},scroll:scroll.scrollTop,scale:b.height/(e.offsetHeight||b.height),outline:getComputedStyle(e).outlineStyle,outlineWidth:getComputedStyle(e).outlineWidth};
 });
 const first=await page.evaluateHandle(()=>window.__mse.root().querySelector('[data-mse=manual-select]'));
 await first.asElement().focus();
 await page.keyboard.press('Tab');await page.waitForTimeout(140);const one=await active();
 await page.keyboard.press('Tab');await page.waitForTimeout(140);const two=await active();
 const errors=[];
 if(one.id!=='manual-input'||two.id!=='manual-textarea')errors.push('Tab order missing input/textarea');
 for(const x of [one,two]){
  const margin=3*x.scale;
  if(x.box.bottom-x.box.y+2*margin<=x.clip.bottom-x.clip.y){
   if(x.box.y<x.clip.y+margin-1||x.box.bottom>x.clip.bottom-margin+1)errors.push('Focused '+x.id+' or focus ring vertically clipped: '+JSON.stringify(x));
  } else if(x.box.y<x.clip.y-2||x.box.y>x.clip.y+margin+2)errors.push('Oversize focused field start must remain visible: '+JSON.stringify(x));
 }
 if(dir)await page.screenshot({path:path.join(dir,name+'-keyboard-focus.png')});
 return {fields,one,two,errors};
}

test('v5 visual edge fixtures beyond v4 geometry matrix',{timeout:180000},async()=>{
 const engine=process.env.SS_BROWSER||'chromium',browserType=({chromium,webkit})[engine];
 const relative=engine==='webkit'?'Extensions/iOS/mse.user.js':'Extensions/Desktop/content.js';
 const bundled=fs.readFileSync(path.join(__dirname,'..',relative));setup.bundle=bundled.toString('utf8');
 const browser=await browserType.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
 const dir=process.env.MSE_V5_EVIDENCE;if(dir)fs.mkdirSync(dir,{recursive:true});
 const report={engine,version:browser.version(),artifact:relative,sha256:crypto.createHash('sha256').update(bundled).digest('hex'),records:[],failures:[]};
 async function capture(page,name,kind){
  await page.waitForTimeout(85);
  const result=await inspect(page);const errs=failures(result);
  if(dir)await page.screenshot({path:path.join(dir,name+'-'+kind+'.png'),animations:'disabled'});
  return {kind,result,failures:errs};
 }
 try{
  for(const edge of edgeCases){
   const {page,show,requests,errors}=await setup(browser,edge), name=engine+'-'+edge.id;
   const record={...edge,states:[],focus:null};
   await show(edge.dir==='rtl'?rtlQuestion:longQuestion);
   if(edge.font)await page.evaluate(font=>{for(const t of window.__mse.root().querySelectorAll('.mse-question-text,.ans .lbl'))t.style.setProperty('font-family',font,'important');},edge.font);
   record.states.push(await capture(page,name,'long-labels'));
   await show(shortQuestion);
   await page.evaluate(({url,model})=>{window.MSEBridge.url=()=>url;window.__coreVisualFixture.modelInfo({modelGateway:url,modelObservation:1,state:'active',configuredModel:model},null);},{url:configured,model});
   record.states.push(await capture(page,name,'long-model'));
   await page.evaluate(()=>{window.MSEBridge.url=()=>'';});
   await show(manualQuestion);record.states.push(await capture(page,name,'manual-fields'));
   record.focus=await focusTest(page,name,dir);
   for(const stage of record.states)for(const issue of stage.failures)report.failures.push({id:edge.id,kind:stage.kind,issue});
   for(const issue of record.focus.errors)report.failures.push({id:edge.id,kind:'keyboard-focus',issue});
   assert.deepEqual(errors,[]);assert.deepEqual(requests,[target]);
   report.records.push(record);
   await page.close();
  }
  const motion=await setup(browser,{width:390,height:844,zoom:1,dir:'ltr'});
  await motion.show(shortQuestion);
  await motion.page.evaluate(()=>{const e=window.__mse.root().querySelector('.mse-question-text');e.textContent='VisibleOverflow'.repeat(60);e.style.whiteSpace='nowrap';e.style.overflowWrap='normal';});
  assert.ok(failures(await inspect(motion.page)).some(s=>s.startsWith('label ink overflows label box:')),'non-whitespace overflow must still fail');
  await motion.show(shortQuestion);report.motion=await stage(motion.page,engine,dir);
  await motion.show(manualQuestion);
  await motion.page.setViewportSize({width:390,height:360});
  await motion.page.waitForTimeout(350);
  try{await motion.page.waitForFunction(()=>{const r=window.__mse.root(),p=r.querySelector('.pop.in').getBoundingClientRect(),pill=r.querySelector('.pill').getBoundingClientRect();return p.bottom<=innerHeight+1.5&&pill.bottom<=innerHeight+1.5;},null,{timeout:2500});}catch(e){}
  report.keyboardResizeGeometry=await capture(motion.page,engine,'simulated-keyboard-height');
  report.keyboardResizeGeometry.failures.forEach(issue=>report.failures.push({id:'simulated-keyboard-height',kind:'layout',issue}));
  report.keyboardViewport=await focusTest(motion.page,engine+'-keyboard-resize',dir);
  report.keyboardViewport.errors.forEach(issue=>report.failures.push({id:'simulated-keyboard-height',kind:'keyboard-focus',issue}));
  try{await motion.page.emulateMedia({forcedColors:'active'});report.forcedColors=await capture(motion.page,engine,'forced-colors');}catch(e){report.forcedColors={supported:false,error:String(e)};}
  await motion.page.close();
  console.log(JSON.stringify({engine,sha256:report.sha256,cases:report.records.length,failures:report.failures}));
  if(!process.env.MSE_V5_COLLECT_ONLY)assert.deepEqual(report.failures,[]);
 }finally{if(dir)fs.writeFileSync(path.join(dir,engine+'-visual-edges.json'),JSON.stringify(report,null,2));await browser.close();}
});
