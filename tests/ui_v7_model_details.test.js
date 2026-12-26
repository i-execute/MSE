'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',url='https://example.org/course/view.php',gw='https://example.org/gateway';
const model='workshop/relay-visual-reader-long-context-local-demonstration-model-profile';
const html='<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#f4f3ef;color:#282725;font:16px/1.5 system-ui}header{background:#fff;border-bottom:1px solid #d6d5d0;padding:16px 24px;font-weight:600}main{margin:38px 24px}small{font-size:11px;letter-spacing:.14em;color:#686761}h1{font-size:30px;letter-spacing:-.04em;margin:8px 0}main p{color:#62615d}</style><header>Workspace &nbsp; / &nbsp; Courses</header><main><small>COURSE TOOLS</small><h1>Workshop preferences</h1><p>Choose the format for your workshop notes.</p></main>';
async function tap(p,selector){const pt=await p.evaluate(s=>{const n=__mse.root().querySelector(s);n.scrollIntoView({block:'nearest',behavior:'instant'});const r=n.getBoundingClientRect(),v=visualViewport;return [(r.x+r.width/2-v.offsetLeft)*v.scale,(r.y+r.height/2-v.offsetTop)*v.scale];},selector);return p.touchscreen.tap(...pt);}
test('long touch header models open in a regular status view; navigation and keyboard return to the originating route',{timeout:90000},async t=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const evidence=process.env.MSE_IOS_EVIDENCE;if(evidence)fs.mkdirSync(evidence,{recursive:true});
  try {
    for(const entry of ['iOS/mse.user.js','Android/content.js','Desktop/content.js']){
      const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:932},reducedMotion:'reduce'}),out=[],errors=[];
      try{
        p.setDefaultTimeout(6000);
        await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:html});out.push(r.request().url());return r.abort();});
        p.on('pageerror',e=>errors.push(e.message));
        await p.goto(url);await p.evaluate(g=>{window.MSEBridge={url:()=>g,cachedCheck:()=>null,status:()=>({}),debugEnabled:()=>false,meta:()=>null,key:()=>'',probe:()=>Promise.resolve({ok:false})};},gw);
        await p.addScriptTag({content:instrumentShell(fs.readFileSync(path.join(__dirname,'../Extensions',entry),'utf8'))});
        await p.waitForFunction(()=>window.__coreVisualFixture);
        await p.evaluate(([gw,model])=>{__mse.route('gateway');__coreVisualFixture.modelInfo({state:'active',modelGateway:gw,modelObservation:3,configuredModel:model},null);},[gw,model]);
        const chip='[data-mse=model-chip]';
        assert.deepEqual(await p.evaluate(s=>{const n=__mse.root().querySelector(s);return [n.tagName,n.textContent,n.scrollWidth>n.clientWidth,n.type];},chip),['BUTTON',model,true,'button'],entry);
        for(const [width,height] of [[430,932],[320,568],[932,280]]){
          await p.setViewportSize({width,height});await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));t.diagnostic(entry+' '+width+'x'+height);await tap(p,chip);
          await p.waitForFunction(()=>__mse.state().route==='status');
          assert.equal(await p.evaluate(()=>__mse.root().querySelector('[data-mse-status-key=network]').textContent),'No requests yet');
          const detail=await p.evaluate(()=>{const root=__mse.root(),cell=root.querySelector('[data-mse-status-key=model]'),panel=root.querySelector('.pop.in'),r=cell.getBoundingClientRect(),cr=panel.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(cell);
            const lines=[...range.getClientRects()].filter(x=>x.width>0);return {value:cell.textContent,wrap:lines.length>1,within:lines.every(v=>v.left>=r.left-1&&v.right<=r.right+1&&v.left>=cr.left-1&&v.right<=cr.right+1&&v.top>=cr.top-1&&v.bottom<=cr.bottom+1),hOverflow:panel.scrollWidth-panel.clientWidth};});
          assert.deepEqual(detail,{value:model,wrap:true,within:true,hOverflow:0},entry+':'+width);
          if(evidence&&entry.startsWith('iOS')&&width===430)await p.screenshot({path:path.join(evidence,engine+'-model-details.png'),scale:'device'});
          await tap(p,'[data-mse=back-btn]');await p.waitForFunction(()=>__mse.state().route==='gateway');
          await p.evaluate(s=>__mse.root().querySelector(s).focus(),chip);await p.keyboard.press('Enter');
          await p.waitForFunction(()=>__mse.state().route==='status');
          await p.evaluate(s=>__mse.root().querySelector(s).focus(),chip);await p.keyboard.press('Space');await p.waitForFunction(()=>__mse.state().route==='gateway');
        }
        assert.deepEqual(out,[]);assert.deepEqual(errors,[]);
      }finally{await p.close();}
    }
  }finally{await b.close();}
});
