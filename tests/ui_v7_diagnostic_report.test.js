'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',url='https://example.org/course/view.php?ref=LOCAL_URL_SENTINEL';
const endpoint='https://example.org/local/mse/v1/dump';
const variants=['iOS/mse.user.js','Desktop/content.js','Android/content.js'];
const course='<meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}html{font:16px/1.5 system-ui;background:#f4f3f0;color:#242422}body{margin:0}header{font-weight:600;background:white;border-bottom:1px solid #d5d4ce;padding:16px 24px}main{padding:32px 24px;max-width:760px;margin:auto}small{color:#62625c;text-transform:uppercase;letter-spacing:.13em;font-size:11px}h1{font-size:30px;letter-spacing:-.04em;margin:8px 0}main p{color:#64645e}section{border-top:1px solid #c7c7c1;padding:20px 0}.qtext{font-weight:600;margin-bottom:12px}label{display:flex;gap:8px;align-items:center;color:#444440}</style><header>Workspace &nbsp; / &nbsp; Courses</header><main><small>Course tools</small><h1>Workshop preferences</h1><p>Choose the format for your workshop notes.</p><div id="sample-question"></div></main>';
const tokens=['LOCAL_URL_SENTINEL','LOCAL_COOKIE_SENTINEL','LOCAL_KEY_SENTINEL','LOCAL_FORM_TEXT','LOCAL_ANSWER_TEXT','LOCAL_HIDDEN','LOCAL_AGENT_TEXT','LOCAL_FREEFORM','LOCAL_IMAGE_PATH'];
const keys=o=>Object.keys(o).sort();
function checkSafe(d){
  assert.deepEqual(keys(d),['activity','counts','is_known_layer','qtype','schema','schema_layer']);
  assert.deepEqual(keys(d.counts),['controls','images','options','questions']);
  assert.deepEqual(keys(d.activity),['elapsed_ms','http_status','last_event','response_bytes','state']);
  assert.equal(d.schema,'mse-diagnostic-2');assert.equal(d.schema_layer,1);
  for(const s of tokens)assert.ok(!JSON.stringify(d).includes(s),'private fixture absent: '+s);
}
async function hit(page,query){
  const pos=await page.evaluate(q=>{const el=window.__mse.root().querySelector(q);el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});const r=el.getBoundingClientRect(),v=visualViewport;return [(r.x+r.width/2-v.offsetLeft)*v.scale,(r.y+r.height/2-v.offsetTop)*v.scale];},query);
  await page.touchscreen.tap(...pos);
}
test('three extension packages: zero auto-uploads, trustworthy manual send and metadata-only diagnostic boundary',{timeout:120000},async()=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const evidence=process.env.MSE_IOS_EVIDENCE;if(evidence)fs.mkdirSync(evidence,{recursive:true});
  try{
    for(const entry of variants){
      const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:932},reducedMotion:'reduce'}),wire=[],blocked=[],errors=[];
      let release,start;const fence=new Promise(r=>release=r),sent=new Promise(r=>start=r);
      try{
        await p.route('**/*',async r=>{
          if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<!doctype html>'+course});
          if(r.request().url()===endpoint&&r.request().method()==='POST'){wire.push(r.request().postDataJSON());start();await fence;return r.fulfill({contentType:'application/json',body:'{"ok":true,"id":"local"}'});}
          blocked.push(r.request().url());return r.abort();
        });
        p.on('pageerror',e=>errors.push(e.message));
        await p.goto(url);const source=fs.readFileSync(path.join(__dirname,'../Extensions',entry),'utf8');
        await p.addScriptTag({content:presentationBlock(source,'function safeDiagnosticSummary(input)')});
        await p.evaluate(()=>{const br=window.MSEBridge;br.url=()=>location.origin+'/local';br.key=()=>'LOCAL_KEY_SENTINEL';br.meta=()=>null;br.cachedCheck=()=>null;br.probe=()=>Promise.resolve({ok:false});br.setDebugEnabled(false);br.copy=x=>{window.localCopied=x;return Promise.resolve(true);};});
        await p.addScriptTag({content:presentationBlock(source,'var shellCoreArt =')});
        await p.waitForFunction(()=>window.__mse);await p.evaluate(()=>window.__mse.route('gateway'));
        await p.waitForFunction(()=>window.__mse.root().querySelector('[data-mse=debug-mode]'));
        assert.deepEqual(await p.evaluate(()=>{const n=window.__mse.root().querySelector('[data-mse=device-key-input]');return [n.type,n.value,n.placeholder];}),['password','','Key saved']);
        await p.evaluate(()=>{window.localCookieGets=0;Object.defineProperty(document,'cookie',{configurable:true,get(){window.localCookieGets++;return 'session=LOCAL_COOKIE_SENTINEL';}});
          const q=document.createElement('section');q.className='que multichoice';q.innerHTML='<div class="qtext">How do you prefer to read your notes?<span hidden>LOCAL_FORM_TEXT</span></div><label><input type="radio" value="LOCAL_ANSWER_TEXT">A weekly reading list</label><input type="hidden" value="LOCAL_HIDDEN"><textarea hidden>LOCAL_FORM_TEXT</textarea><img hidden alt="LOCAL_IMAGE_PATH">';document.getElementById("sample-question").append(q);
          const secret=q.querySelector('input[type=hidden]');Object.defineProperty(secret,'value',{get(){throw new Error('Diagnostics read a private hidden input');}});
        });
        await hit(p,'[data-mse=debug-mode]');await p.waitForFunction(()=>window.__mse.root().querySelector('[data-mse=report]'));
        await p.evaluate(()=>window.__mse.onDebugTraffic({kind:'resource',status:204,ms:17,bytes:211,request:{body:'LOCAL_FREEFORM'},response:{answer:'LOCAL_AGENT_TEXT'}}));
        await p.waitForTimeout(120);assert.equal(wire.length,0,'merely enabling diagnostics or seeing traffic must not send anything');
        const summary=await p.evaluate(()=>window.__mse.snifDump());checkSafe(summary);assert.equal(summary.qtype,'multichoice');assert.deepEqual(summary.counts,{questions:1,options:1,controls:2,images:1});assert.equal(summary.activity.last_event,'resource');assert.equal(summary.activity.http_status,204);
        await hit(p,'[data-mse=snif]');await p.waitForFunction(()=>window.__mse.root().querySelector('[data-mse=snif-copy]'));
        if(evidence&&entry.startsWith('iOS'))await p.screenshot({path:path.join(evidence,engine+'-diagnostic-preview.png'),scale:'device'});
        await hit(p,'[data-mse=snif-copy]');await p.waitForFunction(()=>window.localCopied);checkSafe(await p.evaluate(()=>JSON.parse(window.localCopied)));assert.equal(wire.length,0);
        await p.evaluate(()=>window.__mse.route('gateway'));await p.waitForFunction(()=>window.__mse.root().querySelector('[data-mse=report]'));
        const invalid=await p.evaluate(async()=>{let r=await MSEBridge.sendDump('report',{schema:'legacy',html:'LOCAL_HIDDEN'}),a=await MSEBridge.sendDump('debug',window.__mse.snifDump());return [r.ok,a.ok];});assert.deepEqual(invalid,[false,false]);assert.equal(wire.length,0);
        await p.evaluate(()=>window.__mse.root().querySelector('[data-mse=report]').click());await p.waitForTimeout(110);assert.equal(wire.length,0,'synthetic click cannot upload');
        await p.evaluate(()=>{const original=MSEBridge.sendDump;MSEBridge.sendDump=function(t,d,ev){return original.call(this,t,{...d,html:'LOCAL_HIDDEN',counts:{...d.counts,extra:'LOCAL_ANSWER_TEXT'}},ev);};});
        await p.evaluate(()=>{window.localRenderDuringTap=false;window.__mse.root().addEventListener('click',ev=>{
          if(ev.target.closest('[data-mse=report]')&&ev.isTrusted)setTimeout(()=>{window.localRenderDuringTap=true;window.__mse.onDumpQueueChange();},0);
        },{once:true,capture:true});});
        await hit(p,'[data-mse=report]');await Promise.race([sent,new Promise((_,j)=>{const t=setTimeout(()=>j(Error('No manual report')),5000);t.unref();})]);
        await p.evaluate(()=>window.__mse.onDumpQueueChange());
        await p.waitForFunction(()=>{const b=window.__mse.root().querySelector('[data-mse=report]');return b&&b.disabled&&b.textContent==='Sending…';});
        await p.waitForFunction(()=>window.localRenderDuringTap===true);
        assert.ok(await p.evaluate(()=>window.localRenderDuringTap));await hit(p,'[data-mse=report]');assert.equal(wire.length,1,'no duplicate send while in flight');
        if(evidence&&entry.startsWith('iOS'))await p.screenshot({path:path.join(evidence,engine+'-sending-summary.png'),scale:'device'});
        release();await p.waitForFunction(()=>window.__mse.root().querySelector('[data-mse=report]')?.textContent==='Sent');
        if(evidence&&entry.startsWith('iOS'))await p.screenshot({path:path.join(evidence,engine+'-sent-summary.png'),scale:'device'});
        assert.equal(wire.length,1);assert.equal(wire[0].type,'report');checkSafe(wire[0].dump);
        const privacy=await p.evaluate(async()=>{let r=await MSEBridge.sendDump('report',window.__mse.snifDump());return [r.ok,window.localCookieGets];});
        assert.deepEqual(privacy,[false,0]);assert.equal(wire.length,1);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      }finally{release();await p.close();}
    }
  }finally{await b.close();}
});
