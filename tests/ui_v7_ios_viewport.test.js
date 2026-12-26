'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { webkit, devices } = require('playwright');
const { instrumentShell } = require('./lib/core_visual_fixture');

const url = 'https://example.org/course/view.php?id=17';
const bundle = fs.readFileSync(path.join(__dirname, '../Extensions/iOS/mse.user.js'), 'utf8');
const out = process.env.MSE_IOS_EVIDENCE;
const collect = process.env.MSE_IOS_COLLECT === '1';
const profile = devices['iPhone 14 Pro Max'];
const landscape = devices['iPhone 14 Pro Max landscape'];
const fixture = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>*{box-sizing:border-box}html{font:16px/1.5 system-ui;background:#f4f3f0;color:#242422}body{margin:0}header{font-weight:600;background:white;border-bottom:1px solid #d5d4ce;padding:16px clamp(22px,6vw,64px);font-size:14px}main{max-width:680px;margin:auto;padding:clamp(20px,7vw,72px) 24px}small{font-size:12px;font-weight:650;letter-spacing:.08em}h1{font-size:32px;line-height:1.13;letter-spacing:-.045em;margin:12px 0}p{color:#60605e;margin:12px 0 26px;font-size:16px}article{border-block:1px solid #bdbdb7;padding:15px 0}article+article{border-top:0}b{color:#74746e;margin-right:16px;font-weight:500}output{display:block;color:#65655e;font-size:12px;margin:22px 0}</style>
<header>Workspace &nbsp; / &nbsp; Courses</header><main><small>COURSE OVERVIEW</small><h1>Introduction to design</h1><p>Browse the course outline and weekly materials.</p><article><b>01</b> Course introduction</article><article><b>02</b> Foundational concepts</article><output>Local course fixture</output></main></html>`;
const question = { type: 'multichoice', text: 'Which view do you prefer for your notes?', options: ['A list', 'A grid'] };
const rect = el => { const r = el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}; };
function within(box, area, eps = 1) {
  return box.x >= area.x - eps && box.y >= area.y - eps && box.right <= area.right + eps && box.bottom <= area.bottom + eps;
}
async function boot(browser, spec, raw = false, html = fixture) {
  const page = await browser.newPage({...profile,...spec, reducedMotion:'reduce'});
  const blocked = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const request = route.request();
    if (request.url() === url && request.isNavigationRequest()) return route.fulfill({ contentType:'text/html', body:html });
    blocked.push(new URL(request.url()).origin);
    return route.abort();
  });
  await page.goto(url);
  if (!raw) await page.evaluate(() => { window.MSEBridge = { url:()=>'', meta:()=>null, cachedCheck:()=>null, key:()=>'', debugEnabled:()=>false, status:()=>({}) }; });
  await page.addScriptTag({ content:raw ? bundle : instrumentShell(bundle) });
  await page.waitForFunction(() => window.__mse && window.__mse.root().querySelector('.pill'));
  await page.evaluate(()=>window.__mse.root().querySelector('.pill').addEventListener('pointerdown',e=>{window.qaPointerType=e.pointerType;}));
  return {page,blocked,errors};
}
async function click(page, sel) {
  const box = await page.evaluate(selector => {
    const el = window.__mse.root().querySelector(selector);
    if (!el) throw Error('missing '+selector);
    const r = el.getBoundingClientRect();return [r.x + r.width / 2, r.y + r.height / 2];
  }, sel);
  await page.touchscreen.tap(...box);
}
async function shot(page, id) {
  if (!out) return null;
  const file = path.join(out, id+'.png');
  const bytes = await page.screenshot({path:file, animations:'disabled', scale:'device'});
  return {file:path.basename(file),w:bytes.readUInt32BE(16),h:bytes.readUInt32BE(20)};
}
async function view(page) {
  return page.evaluate(rectSource => {
    const rectOf = new Function('return ('+rectSource+')')();
    const root = window.__mse.root(), panel = root.querySelector('.pop.in'), pill = root.querySelector('.pill'), vv=visualViewport;
    return {vp:{x:vv.offsetLeft,y:vv.offsetTop,w:vv.width,h:vv.height,right:vv.offsetLeft+vv.width,bottom:vv.offsetTop+vv.height},screen:{w:screen.width,h:screen.height},pixelRatio:devicePixelRatio,reportedTouchPoints:navigator.maxTouchPoints,pointerType:window.qaPointerType,
      panel:panel ? rectOf(panel):null,pill:rectOf(pill),row:panel&&panel.querySelector('.agent-status-strip') ? rectOf(panel.querySelector('.agent-status-strip')):null,
      over:panel ? panel.scrollWidth-panel.clientWidth:0,open:pill.getAttribute('aria-expanded'), text:panel?.innerText || '',state:window.__mse.getRoute()};
  }, String(rect));
}
async function setInsets(page, edges) {
  await page.evaluate(([top,right,bottom,left])=>{
    const p=window.__mse.root().getRootNode().querySelector('[data-mse="safe-area"]');
    if(p){p.style.inset=[top,right,bottom,left].map(v=>v+'px').join(' ');}
    window.dispatchEvent(new Event('resize'));
  }, edges);
}
async function settle(page) {
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
}
async function enter(page) {
  await click(page,'.pill');
  await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in'));
}

test('iPhone 14 Pro Max: native pixel-density, preset and full viewport, touch and safe rect', {timeout:140000}, async()=>{
  const browser=await webkit.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={browser:browser.version(),artifact:'Extensions/iOS/mse.user.js',sha256:crypto.createHash('sha256').update(bundle).digest('hex'),records:[],failures:[]};
  const guard=(ok,id,issue)=>{if(!ok)report.failures.push({id,issue});};
  const cases=[
    {id:'portrait-browser',viewport:profile.viewport,screen:profile.screen,edges:[0,0,0,0]},
    {id:'portrait-full',viewport:{width:430,height:932},screen:{width:430,height:932},edges:[0,0,0,0]},
    {id:'landscape-browser',viewport:landscape.viewport,screen:{width:932,height:430},edges:[0,0,0,0]},
    {id:'landscape-full',viewport:{width:932,height:430},screen:{width:932,height:430},edges:[0,0,0,0]},
    {id:'portrait-insets',viewport:{width:430,height:932},screen:{width:430,height:932},edges:[59,0,34,0]},
    {id:'landscape-insets',viewport:{width:932,height:430},screen:{width:932,height:430},edges:[0,59,21,59]},
    {id:'landscape-left-inset',viewport:{width:932,height:430},screen:{width:932,height:430},edges:[0,0,21,72]},
    {id:'keyboard-short',viewport:{width:430,height:335},screen:{width:430,height:932},edges:[0,0,0,0]}
  ];
  try{
    for(const c of cases){
      const {page,errors,blocked}=await boot(browser,{viewport:c.viewport,screen:c.screen});
      try{
        await setInsets(page,c.edges);
        await enter(page);
        await page.evaluate(q=>{
          const f=window.__coreVisualFixture;
          const gateway='https://example.org/local-gateway';
          window.MSEBridge.url=()=>gateway;
          f.questions([q],0,false,null);
          f.modelInfo({modelGateway:gateway,modelObservation:1,state:'active',configuredModel:'fixture/relay'},null);
          const id=f.start();window.__mse.route('answers');f.stage(id,'reasoning','server-stage');
        },question);
        await settle(page);
        const initial=await view(page);
        const [t,r,b,l]=c.edges;
        const safe={x:l,y:t,right:initial.vp.right-r,bottom:initial.vp.bottom-b};
        const positions=[];
        for (const [name,x,y] of [['default',null,null],['upper-left',0,0],['upper-right',5000,0],['lower-left',0,5000],['lower-right',5000,5000]]){
          if(x!==null)await page.evaluate(([x,y])=>window.__mse.move(x,y),[x,y]);
          await settle(page);
          const v=await view(page);
          const panelOK=!!v.panel&&within(v.panel,safe);
          guard(within(v.pill,safe),c.id,name+' launcher under inset');
          guard(panelOK,c.id,name+' panel under inset');
          guard(v.pixelRatio===3&&v.pointerType==='touch',c.id,'device model lost');
          guard(v.over<=1,c.id,name+' panel horizontal overflow '+v.over);
          guard(v.text.includes('Reasoning')&&v.text.includes(question.text),c.id,name+' absent question or stage');
          positions.push({name,v});
        }
        await page.evaluate(()=>window.__mse.move(5000,5000));
        await settle(page);
        const image=await shot(page,c.id);
        if(image){guard(image.w===c.viewport.width*3&&image.h===c.viewport.height*3,c.id,'raster dimensions');}
        await click(page,'.pill');await page.waitForFunction(()=>!window.__mse.root().querySelector('.pop.in'));
        guard(errors.length===0&&blocked.length===0,c.id,'browser errors or unplanned request');
        report.records.push({id:c.id,edges:c.edges,safe,positions,image,errors,blocked});
      }finally{await page.close();}
    }
    const {page,errors,blocked}=await boot(browser,{viewport:{width:430,height:932}},true);
    try{
      await enter(page);await settle(page);
      const actual=await view(page);
      guard(actual.open==='true'&&actual.panel&&within(actual.panel,actual.vp),'production-entry','touch open');
      const image=await shot(page,'production-userscript');
      await click(page,'.pill');await page.waitForFunction(()=>!window.__mse.root().querySelector('.pop.in'));
      guard(errors.length===0,'production-entry','browser errors');
      report.raw={actual,image,errors,blocked};
    }finally{await page.close();}
  }finally{
    await browser.close();
    if(out)fs.writeFileSync(path.join(out,'ios-viewport-qa.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({version:report.browser,cases:report.records.length,failures:report.failures,raw:report.raw?.blocked}));
  }
  if(!collect)assert.deepEqual(report.failures,[]);
});

test('iPhone settings: editable controls keep readable tap size, focus, selection and draft across viewport changes', {timeout:65000}, async()=>{
  const browser=await webkit.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const report={version:browser.version(),fields:[],failures:[]};
  const guard=(ok,id,issue)=>{if(!ok)report.failures.push({id,issue});};
  try{
    for(const id of ['gateway-url-input','device-key-input']){
      const {page,errors,blocked}=await boot(browser,{viewport:{width:430,height:932}});
      try{
        await enter(page);
        await click(page,'[data-mse=settings-gear]');
        const sel='[data-mse="'+id+'"]';
        await page.waitForFunction(s=>!!window.__mse.root().querySelector('.pop.in '+s),sel);
        await page.evaluate(s=>window.__mse.root().querySelector('.pop.in '+s).scrollIntoView({block:'nearest'}),sel);
        await settle(page);
        await click(page,sel);
        const draft=id==='gateway-url-input'?'https://example.org/draft':'fixture-key-not-saved';
        await page.keyboard.type(draft);
        await page.evaluate(s=>window.__mse.root().querySelector('.pop.in '+s).setSelectionRange(3,8),sel);
        const rows=[];
        for(const [w,h] of [[430,932],[430,335],[932,280],[430,740],[430,932]]){
          await page.setViewportSize({width:w,height:h});
          await settle(page);
          const f=await page.evaluate(s=>{
            const n=window.__mse.root().querySelector('.pop.in '+s),panel=n.closest('.pop'),scroll=panel.classList.contains('mse-core-tight')?panel:panel.querySelector('.pb'),r=n.getBoundingClientRect(),c=scroll.getBoundingClientRect();
            return {vw:visualViewport.width,vh:visualViewport.height,font:parseFloat(getComputedStyle(n).fontSize),height:r.height,focused:n.getRootNode().activeElement===n,text:n.value,selection:[n.selectionStart,n.selectionEnd],top:r.top,bottom:r.bottom,clipTop:c.top,clipBottom:c.bottom,vvScale:visualViewport.scale};
          },sel);
          guard(Math.round(f.vw)===w&&Math.round(f.vh)===h,id,'rendered frame is stale at '+w+'x'+h);
          guard(f.font>=16&&f.height>=44,id,'small text or touch target at '+w+'x'+h);
          guard(f.focused&&f.text===draft&&f.selection[0]===3&&f.selection[1]===8,id,'lost edit state at '+w+'x'+h);
          guard(f.top>=f.clipTop-1&&f.bottom<=f.clipBottom+1,id,'focused field clipped at '+w+'x'+h);
          rows.push({w,h,...f});
          if(h===335)await shot(page,'edit-'+id+'-compact');
        }
        guard(errors.length===0&&blocked.length===0,id,'unplanned request or browser error');
        report.fields.push({id,rows,errors,blocked});
      }finally{await page.close();}
    }
  }finally{
    await browser.close();
    if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'ios-settings-qa.json'),JSON.stringify(report,null,2));}
    console.log(JSON.stringify({version:report.version,fields:report.fields.length,failures:report.failures}));
  }
  if(!collect)assert.deepEqual(report.failures,[]);
});

test('iPhone shell intersects insets with a panned visual viewport and reacts to a pure inset resize', {timeout:30000}, async()=>{
  const browser=await webkit.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const cases=[
    {id:'full',x:0,y:0,w:430,h:932},
    {id:'keyboard-pushed',x:0,y:92,w:430,h:340},
    {id:'partial-top',x:0,y:21,w:430,h:460},
    {id:'pinch-pan',x:87,y:205,w:215,h:466},
    {id:'pan-right',x:189,y:210,w:238,h:380},
    {id:'pan-top-left',x:5,y:8,w:195,h:340},
    {id:'full-again',x:0,y:0,w:430,h:932}
  ];
  const report={version:browser.version(),kind:'geometry with simulated visual viewport and insets; not hardware gestures',records:[]};
  const {page,errors,blocked}=await boot(browser,{viewport:{width:430,height:932}});
  try{
    await enter(page);
    await page.evaluate(()=>window.__mse.move(5000,5000));
    const edges=[59,26,34,16];
    await page.evaluate(edges=>{
      window.__mse.root().getRootNode().querySelector('[data-mse="safe-area"]').style.inset=edges.map(n=>n+'px').join(' ');
    },edges);
    await settle(page);
    const changed=await view(page);
    assert.ok(changed.pill.right<=430-edges[1]+1&&changed.pill.bottom<=932-edges[2]+1,'relayout if only safe insets change');
    await page.evaluate(()=>{
      const vv=visualViewport;
      const metrics={width:430,height:932,offsetLeft:0,offsetTop:0};
      for(const key of Object.keys(metrics))Object.defineProperty(vv,key,{get:()=>metrics[key],configurable:true});
      window.qaWindowMetrics=metrics;
    });
    for(const c of cases){
      await page.evaluate(c=>{
        const m=window.qaWindowMetrics;
        const resized=m.width!==c.w||m.height!==c.h;
        Object.assign(m,{width:c.w,height:c.h,offsetLeft:c.x,offsetTop:c.y});
        visualViewport.dispatchEvent(new Event(resized?'resize':'scroll'));
      },c);
      await settle(page);
      const f=await view(page);
      const area={x:Math.max(c.x,edges[3]),y:Math.max(c.y,edges[0]),right:Math.min(c.x+c.w,430-edges[1]),bottom:Math.min(c.y+c.h,932-edges[2])};
      assert.ok(within(f.pill,area)&&within(f.panel,area),c.id+': viewport intersection');
      assert.ok(f.pill.y-f.panel.bottom>=6||f.panel.y-f.pill.bottom>=6,c.id+': nonoverlap');
      report.records.push({id:c.id,simulated:c,area,state:f});
    }
    assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  }finally{await page.close();await browser.close();if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'ios-visual-viewport-qa.json'),JSON.stringify(report,null,2));}}
});
