'use strict';

const test=require('node:test');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',marker='SamplePrivateRawContent';
test('optional local sampling is inactive on boot and close, reads bounded metadata only and ignores stale deliveries after reopen',{timeout:90000},async t=>{
  const srv=http.createServer((req,res)=>{if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Local browser diagnostics</h1>');return;}res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({arbitrary:marker}));});
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+srv.address().port;let b;
  try{
    b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
    for(const entry of ['iOS/mse.user.js','Android/content.js','Desktop/content.js']){
      const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:740}}),out=[],errors=[];
      try{
        p.setDefaultTimeout(6500);p.on('pageerror',e=>errors.push(e.message));
        await p.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();out.push(r.request().url());return r.abort();});
        await p.goto(origin+'/');
        await p.evaluate(m=>{
          const h=window.health={callbacks:[],starts:0,ends:0,raw:0,clones:0,gets:[],source:[fetch,XMLHttpRequest.prototype.open,XMLHttpRequest.prototype.send]};
          localStorage.setItem('ssdbg.bodies','1');localStorage.setItem('ssdbg.visits',JSON.stringify([{url:m,title:m}]));
          const get=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(String(k).startsWith('ssdbg.'))h.gets.push(k);return get.call(this,k);};
          Object.defineProperty(window,'M',{configurable:true,get(){h.raw++;return {cfg:{username:m}};}});
          Object.defineProperty(document,'cookie',{configurable:true,get(){h.raw++;return m;}});
          const clone=Response.prototype.clone;Response.prototype.clone=function(){h.clones++;return clone.call(this);};
          const Native=window.PerformanceObserver;
          class Guarded {static get supportedEntryTypes(){return Native.supportedEntryTypes;}constructor(cb){h.callbacks.push(cb);this.inner=new Native(cb);}observe(o){h.starts++;return this.inner.observe(o);}disconnect(){h.ends++;this.inner.disconnect();}}
          Object.defineProperty(window,'PerformanceObserver',{configurable:true,value:Guarded});
          h.snapshot=()=>({starts:h.starts,ends:h.ends,raw:h.raw,clones:h.clones,guards:h.source[0]===fetch&&h.source[1]===XMLHttpRequest.prototype.open&&h.source[2]===XMLHttpRequest.prototype.send});
          h.capture=(i,arr)=>h.callbacks[i]({getEntries:()=>arr});
          h.sample=(extra={})=>({entryType:'resource',startTime:performance.now()+.1,initiatorType:'fetch',responseStatus:200,duration:14.3,transferSize:15,get name(){h.raw++;return m;},get responseText(){h.raw++;return m;},...extra});
        },marker);
        const src=fs.readFileSync(path.join(__dirname,'../Extensions',entry),'utf8'),mod=presentationBlock(src,'var debugCoreArt =').replace('    win.__ssDebugOpen = open;','    win.localPanel = panel;\n    win.__ssDebugOpen = open;');
        await p.addScriptTag({content:mod});
        assert.deepEqual(await p.evaluate(()=>[health.snapshot(),__ssDebugState().visible,__ssDebugState().net,health.gets]),[{starts:0,ends:0,raw:0,clones:0,guards:true},false,0,[]]);
        await p.evaluate(async m=>{await (await fetch('/asset?before='+m)).text();await __ssDebugCollect();__ssDebugExport();},marker);
        assert.equal(await p.evaluate(()=>__ssDebugState().net),0);
        await p.evaluate(()=>{__ssDebugOpen();__ssDebugOpen();});
        assert.deepEqual(await p.evaluate(()=>health.snapshot()),{starts:1,ends:0,raw:0,clones:0,guards:true});
        await p.evaluate(async m=>{await(await fetch('/asset?during='+m,{headers:{'X-Sample-Header':m}})).text();},marker);
        await p.waitForFunction(()=>__ssDebugState().net>=1);
        if(process.env.MSE_IOS_EVIDENCE&&entry.startsWith('iOS')){
          await p.evaluate(()=>[...localPanel.querySelectorAll('.tabs button')].find(x=>x.textContent==='Traffic').click());
          await p.screenshot({path:path.join(process.env.MSE_IOS_EVIDENCE,engine+'-local-diagnostics-traffic.png'),scale:'device'});
          t.diagnostic('Native sample: '+JSON.stringify(await p.evaluate(()=>__ssDebugState().entries[0])));
        }
        await p.evaluate(m=>{
          const btn=[...localPanel.querySelectorAll('.tabs button')].find(x=>x.textContent==='Key');btn.click();const f=localPanel.querySelector('input');f.focus();f.value='UnsavedKeyDraft-'+m;
          health.capture(0,[health.sample({startTime:-1}),health.sample({entryType:'navigation'}),...Array.from({length:435},()=>health.sample({initiatorType:m,duration:Infinity,transferSize:-20,responseStatus:0}))]);
        },marker);
        await p.waitForTimeout(150);
        const bag=await p.evaluate(async()=>({exp:__ssDebugExport(),state:__ssDebugState(),collect:await __ssDebugCollect(),draft:localPanel.querySelector('input').value,field:localPanel.querySelector('input')===localPanel.getRootNode().activeElement,legacy:localStorage.getItem('ssdbg.visits'),captureFlag:localStorage.getItem('ssdbg.bodies'),guards:health.snapshot()}));
        assert.ok(!JSON.stringify([bag.exp,bag.state,bag.collect]).includes(marker),entry);assert.ok(bag.field);assert.equal(bag.draft,'UnsavedKeyDraft-'+marker);assert.equal(bag.legacy,null);assert.equal(bag.captureFlag,null);
        const portable=JSON.parse(bag.exp.json);assert.equal(portable.retained,400);assert.equal(portable.observed,436);assert.equal(portable.traffic.length,400);
        assert.deepEqual(portable.traffic[399],{kind:'resource',status:null,ms:null,bytes:null});assert.deepEqual(bag.guards,{starts:1,ends:0,raw:0,clones:0,guards:true});
        await p.evaluate(()=>{__ssDebugHide();__ssDebugHide();health.capture(0,[health.sample()]);});
        assert.deepEqual(await p.evaluate(()=>[health.snapshot(),__ssDebugState().net,JSON.parse(__ssDebugExport().json).retained,localPanel.textContent]),[{starts:1,ends:1,raw:0,clones:0,guards:true},0,0,'']);
        await p.evaluate(()=>{__ssDebugOpen();health.capture(0,[health.sample()]);});assert.equal(await p.evaluate(()=>__ssDebugState().net),0,'disconnected callbacks cannot populate new session');
        await p.evaluate(()=>{health.capture(1,[health.sample()]);__ssDebugHide();});
        assert.deepEqual(await p.evaluate(()=>[health.snapshot(),__ssDebugState().net]),[{starts:2,ends:2,raw:0,clones:0,guards:true},0]);
        await p.evaluate(()=>{Object.defineProperty(window,'PerformanceObserver',{configurable:true,value:undefined});__ssDebugOpen();});
        assert.deepEqual(await p.evaluate(()=>[__ssDebugState().sampling,__ssDebugState().net,health.snapshot().guards]),['unavailable',0,true]);
        await p.evaluate(()=>__ssDebugHide());
        assert.deepEqual(out,[]);assert.deepEqual(errors,[]);t.diagnostic(entry+' checked with real local traffic and synthetic late observer notifications');
      }finally{await p.close();}
    }
  }finally{if(b)await b.close();srv.closeAllConnections();await new Promise(r=>srv.close(r));}
});
