'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {chromium,webkit}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');

const target='https://shell.example.com/course/alignment';
const fixture='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f3f1ef;color:#242424;font:16px system-ui}main{max-width:740px;margin:0 auto;padding:24px}header{font-weight:600;letter-spacing:.07em;margin-bottom:32px}h1{font-size:25px}p{line-height:1.55}.fixture{padding:18px;border:1px solid #ccc;border-radius:8px;background:#fff}</style><main><header>WORKSPACE / CONTROLS</header><h1>Design preferences</h1><p>Local pixel alignment fixture. No live service or submission.</p><div id="fixtureSource" class="fixture"><p>Choose the preview layout you prefer.</p><label><input type="radio" name="p">A list</label><br><label><input type="radio" name="p">A grid</label><p><label for="localSelect">Preview style</label><select id="localSelect"><option value="">Choose style</option><option value="a">A list</option><option value="b">A grid</option></select></p></div></main>';
const matrix=[];
for(const width of [320,390,1280])for(const dpr of [1,2])for(const zoom of [1,2])matrix.push({width,dpr,zoom});
const neutralQuestion={type:'multichoice',text:'Choose a sample visual layout.',options:['A list','A grid']};
const longQuestion={type:'multichoice',text:'Choose a sample visual layout.',options:['A very long preview label that should occupy several lines while preserving the original text, aligned padding and a visible control marker','A grid']};
const near=(a,b,tol,message)=>assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tol,`${message}: ${a} vs ${b}, tolerance=${tol}`);
const noDash=s=>assert.ok(!/[—–]/.test(s),'Long dash in generated UI: '+s);

async function geometry(page,scroll=false){
 if(scroll)await page.evaluate(()=>{const body=window.__mse.root().querySelector('.pop.in .pb');if(body)body.scrollTop=body.scrollHeight;});
 return page.evaluate(()=>{
  const root=window.__mse.root(), panel=root.querySelector('.pop.in:not(.out)'), body=panel.querySelector('.pb'), head=panel.querySelector('.ph');
  const box=node=>{if(!node)return null;const p=node.getBoundingClientRect();return {left:p.left,top:p.top,right:p.right,bottom:p.bottom,w:p.width,h:p.height,cx:(p.left+p.right)/2,cy:(p.top+p.bottom)/2,offsetW:node.offsetWidth||null,offsetH:node.offsetHeight||null};};
  const textBox=node=>{if(!node)return null;const b=box(node),range=document.createRange();range.selectNodeContents(node);const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).map(r=>({left:r.left,top:r.top,right:r.right,bottom:r.bottom,cx:(r.left+r.right)/2,cy:(r.top+r.bottom)/2,w:r.width,h:r.height}));return {...b,text:node.textContent,lines:rects};};
  const rowOf=(node,textSelector,iconSelector)=>{if(!node)return null;const b=box(node),text=node.querySelector(textSelector),icon=node.querySelector(iconSelector),style=getComputedStyle(node),before=getComputedStyle(node,'::before');const scale=b.h/(node.offsetHeight||b.h)||1;
   let visualTop=b.top,visualBottom=b.bottom;
   const after=getComputedStyle(node,'::after');
   const pseudo=[before,after].find(p=>p.content!=='none'&&p.display!=='none'&&p.position==='absolute'&&p.top!=='auto'&&p.bottom!=='auto'&&parseFloat(p.borderTopWidth)>0);
   if(pseudo){visualTop+=parseFloat(pseudo.top)*scale;visualBottom-=parseFloat(pseudo.bottom)*scale;}
   return {...b,visualTop,visualBottom,visualH:visualBottom-visualTop,scale,text:textBox(text),icon:box(icon),font:style.fontSize,align:style.alignItems,padding:style.padding,margin:style.margin,gap:style.gap};
  };
  const pathBox=p=>{if(!p)return null;const b=p.getBBox(),m=p.getScreenCTM();if(!m)return null;const corners=[[b.x,b.y],[b.x+b.width,b.y+b.height]].map(([x,y])=>new DOMPoint(x,y).matrixTransform(m));return {left:corners[0].x,top:corners[0].y,right:corners[1].x,bottom:corners[1].y,cx:(corners[0].x+corners[1].x)/2,cy:(corners[0].y+corners[1].y)/2};};
  const select=body.querySelector('[data-mse=manual-select]');
  const row=body.querySelector('[data-mse=gateway-unconfigured]'),agent=body.querySelector('.agent-status-strip'),answers=[...body.querySelectorAll('.group>.ans')],agentAction=body.querySelector('.ans.ai');
  const pill=root.querySelector('.pill'),arrow=pill.querySelector('.mse-core-collapse svg path');
  return {viewport:{w:innerWidth,h:innerHeight,dpr:devicePixelRatio},panel:box(panel),body:box(body),bodyOverflow:body.scrollWidth>body.clientWidth+1,pill:box(pill),collapseSvg:box(pill.querySelector('.mse-core-collapse svg')),arrowPath:pathBox(arrow),header:box(head),headerItems:[...head.children].filter(e=>e.getBoundingClientRect().width>3&&e.getBoundingClientRect().height>3).map(e=>({label:e.getAttribute('data-mse')||e.className||e.tagName,text:e.textContent,box:box(e)})),manualSelect:select?{...box(select),direction:getComputedStyle(select).direction,appearance:getComputedStyle(select).appearance,font:getComputedStyle(select).fontSize}:null,gateway:rowOf(row,'.txt','.dot'),agent:rowOf(agent,'.txt','.action-icon'),agentAction:rowOf(agentAction,'.lbl','.mark'),answers:answers.map(n=>rowOf(n,'.lbl','.mark'))};
 });
}

async function raster(page,shot,g){
 const clipList=[];
 const expand=(b,e)=>({left:b.left-e,top:b.top-e,right:b.right+e,bottom:b.bottom+e});
 if(g.collapseSvg)clipList.push({name:'arrow',box:expand(g.collapseSvg,.5),level:75});
 if(g.gateway?.icon)clipList.push({name:'dot',box:expand(g.gateway.icon,.5),level:65});
 if(g.gateway?.text?.lines?.length)clipList.push({name:'gatewayText',box:g.gateway.text.lines[0],level:100});
 if(g.manualSelect){const b=g.manualSelect,z=b.h/(b.offsetH||b.h);clipList.push({name:'selectCaret',box:{left:b.right-28*z,top:b.top+4*z,right:b.right-4*z,bottom:b.bottom-4*z},level:85});}
 if(g.agent?.icon)clipList.push({name:'agentIcon',box:expand(g.agent.icon,.5),level:70});
 return page.evaluate(async({data,clips})=>{
  const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();
  const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);
  const sx=img.naturalWidth/innerWidth,sy=img.naturalHeight/innerHeight,out={};
  for(const {name,box,level} of clips){
   let x0=Math.max(0,Math.floor(box.left*sx)),y0=Math.max(0,Math.floor(box.top*sy)),x1=Math.min(c.width,Math.ceil(box.right*sx)),y1=Math.min(c.height,Math.ceil(box.bottom*sy));
   if(x1<=x0||y1<=y0)continue;
   const pixels=ctx.getImageData(x0,y0,x1-x0,y1-y0).data;let minX=x1,minY=y1,maxX=x0-1,maxY=y0-1,sumX=0,sumY=0,total=0;
   for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const i=((y-y0)*(x1-x0)+x-x0)*4;const light=(pixels[i]+pixels[i+1]+pixels[i+2])/3;if(light<level)continue;
    minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);sumX+=(x+.5)*light;sumY+=(y+.5)*light;total+=light;
   }
   if(total)out[name]={left:minX/sx,top:minY/sy,right:(maxX+1)/sx,bottom:(maxY+1)/sy,cx:(minX+maxX+1)/(2*sx),cy:(minY+maxY+1)/(2*sy),weightedCx:sumX/total/sx,weightedCy:sumY/total/sy};
  }
  return out;
 },{data:shot.toString('base64'),clips:clipList});
}

function assess(f){
 const a=f.basic, w=f.wrapped, busy=f.busy, known=f.known, select=f.select, z=f.zoom;
 const scale=a.gateway?.scale||z;
 assert.ok(a.gateway&&a.gateway.text&&a.gateway.icon,'Gateway row and marker');
 assert.ok(a.answers.length===2,'Two visible answers');
 const tol=1.1*(a.gateway.scale||1);
 near(a.arrowPath.cx,a.pill.cx,tol,'SVG arrow X centered');
 near(a.arrowPath.cy,a.pill.cy,tol,'SVG arrow Y centered');
 assert.ok(a.raster.arrow&&a.raster.dot&&a.raster.gatewayText,'Arrow, dot and first text line must be painted in actual screenshot');
 if(a.raster.arrow){
  near(a.raster.arrow.cx,a.pill.cx,tol,'Raster arrow X centered');
  near(a.raster.arrow.cy,a.pill.cy,tol,'Raster arrow Y centered');
 }
 near(a.gateway.icon.cy,a.gateway.cy,tol,'Gateway dot vs row center');
 if(a.raster.dot)near(a.raster.dot.cy,a.gateway.cy,tol,'Painted Gateway dot vs row center');
 if(a.gateway.text.lines.length)near(a.gateway.icon.cy,a.gateway.text.cy,tol,'Gateway marker vs text block center');
 if(a.gateway.text.lines.length===1&&a.raster.dot&&a.raster.gatewayText)near(a.raster.dot.cy,a.raster.gatewayText.cy,2.1*scale,'Gateway marker ink vs text ink');
 for(const v of [a,busy,w])assert.equal(v.bodyOverflow,false,'Panel horizontal overflow');
 const commonRows=[...a.answers,a.gateway,busy.agent].filter(Boolean);
 for(const row of commonRows){
  near(row.w,a.answers[0].w,tol,'Row width');
  if(row.text?.lines.length===1){
   near(row.h,44*row.scale,tol,'Single line physical row height');
   near(row.visualH,36*row.scale,tol,'Single line visible row height');
  }
  if(row.text)near(row.text.left,a.answers[0].text.left,tol,'Text column alignment');
 }
 assert.ok(w.answers[0].visualH>=w.answers[1].visualH,'Wrapped answer grows naturally');
 assert.ok(w.answers[0].text.lines.length>=2,'Long sample actually wraps');
 assert.ok(w.answers[0].text.right<=w.answers[0].right+tol,'Wrapped text within row');
 for(const v of a.headerItems.filter(v=>v.box.h<32*scale+tol)){
  if(a.header.h<46*scale+tol)near(v.box.cy,a.header.cy,tol,'Header control center '+v.label);
  if(/profile-btn|settings-gear|ib x|model-chip|mini-status/.test(v.label))near(v.box.h,26*scale,tol,'Header control size '+v.label);
 }
 const unknownChip=a.headerItems.find(x=>x.text.trim()==='Model unknown');
 const knownChip=known.headerItems.find(x=>x.label==='model-chip');
 assert.ok(unknownChip&&knownChip&&knownChip.text==='fixture/local','known and unknown model both shown as fixtures');
 near(unknownChip.box.h,knownChip.box.h,tol,'Model chip height consistent');
 near(unknownChip.box.w,knownChip.box.w,tol,'Model chip width consistent');
 near(unknownChip.box.cy-a.header.cy,knownChip.box.cy-known.header.cy,tol,'Model chip vertical alignment consistent');
 assert.ok(select.manualSelect,'Actual native dropdown shown');
 if(select.manualSelect&&select.raster.selectCaret)near(select.raster.selectCaret.cy,select.manualSelect.cy,2*scale,'Native control caret raster center');
 noDash(a.gateway.text.text);
}

test('v4 actual shell pixel alignment at DPR 1/2, 100/200% zoom, mobile and desktop',{timeout:180000},async()=>{
 const engine=process.env.SS_BROWSER||'chromium',browserType=({chromium,webkit})[engine];
 const relative=engine==='webkit'?'Extensions/iOS/mse.user.js':'Extensions/Desktop/content.js';
 const bundled=fs.readFileSync(path.join(__dirname,'..',relative));
 const sha256=crypto.createHash('sha256').update(bundled).digest('hex');
 const browser=await browserType.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
 const dir=process.env.MSE_V4_EVIDENCE;
 if(dir)fs.mkdirSync(dir,{recursive:true});
 const report={engine,version:browser.version(),artifact:relative,sha256,measurements:[],errors:[]};
 try{
  for(const {width,dpr,zoom} of matrix){
   const page=await browser.newPage({viewport:{width,height:width>500?800:844},deviceScaleFactor:dpr,reducedMotion:'reduce'});
   const requests=[],errors=[];
   page.on('pageerror',e=>errors.push(String(e)));
   await page.route('**/*',r=>{requests.push(r.request().url());return r.request().url()===target?r.fulfill({contentType:'text/html',body:fixture}):r.abort();});
   await page.goto(target);
   await page.evaluate(()=>{window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false,status:()=>({})};});
   await page.addScriptTag({content:instrumentShell(bundled.toString('utf8'))});
   await page.waitForFunction(()=>!!window.__coreVisualFixture);
   await page.evaluate(()=>window.__mse.open());
   await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in'));
   if(zoom===2){await page.evaluate(()=>document.documentElement.style.zoom='2');await page.waitForTimeout(100);}
   const show=q=>page.evaluate(q=>window.__coreVisualFixture.questions([q],0,false,null),q);
   const name=`${engine}-${width}-dpr${dpr}-zoom${zoom}`;
   async function capture(label,scroll){await page.waitForTimeout(70);let g=await geometry(page,scroll);const shot=await page.screenshot({path:dir?path.join(dir,name+'-'+label+'.png'):undefined,animations:'disabled'});g.raster=await raster(page,shot,g);return g;}
   await show(neutralQuestion);
   const basic=await capture('basic',true);
   await show(longQuestion);
   const wrapped=await capture('wrapped',false);
   await show(neutralQuestion);
   await page.evaluate(()=>{window.v4Stage=window.__coreVisualFixture.start();window.__mse.route('answers');window.__coreVisualFixture.stage(window.v4Stage,'reasoning','server-stage');});
   const busy=await capture('busy',true);
   await page.evaluate(()=>{window.__coreVisualFixture.end(window.v4Stage,'ok');window.MSEBridge.url=()=> 'https://shell.example.com/local';window.__coreVisualFixture.modelInfo({modelGateway:'https://shell.example.com/local',modelObservation:1,state:'active',configuredModel:'fixture/local'},null);});
   const known=await capture('known-model',false);
   await page.evaluate(()=>{window.MSEBridge.url=()=>'';window.__coreVisualFixture.questions([{type:'gapselect',text:'Choose a sample preview style.',nodeId:'fixtureSource',controls:[{kind:'select',id:'localSelect',label:'Preview style'}],options:[]}],0,false,null);});
   const select=await capture('select',true);
   const fact={width,dpr,zoom,basic,wrapped,busy,known,select};
   report.measurements.push(fact);
   assert.deepEqual(errors,[]);
   assert.deepEqual(requests,[target]);
   {try{assess(fact);}catch(e){report.errors.push({width,dpr,zoom,message:e.message});}}
   await page.close();
  }
  assert.deepEqual(report.errors,[]);
  console.log(JSON.stringify({engine,sha256,measurements:report.measurements.length,failures:report.errors.length}));
 }finally{if(dir)fs.writeFileSync(path.join(dir,engine+'-geometry.json'),JSON.stringify(report,null,2));await browser.close();}
});
