'use strict';

const test=require('node:test');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit';
const diagnostic={schema:'mse-diagnostic-2',schema_layer:1,is_known_layer:false,qtype:'none',counts:{questions:0,options:0,images:0,controls:0},activity:{state:'idle',last_event:'none',http_status:null,elapsed_ms:null,response_bytes:null}};
test('a report needs an explicit receipt; short diagnostic-only deadline cancels a real stalled HTTP body and frees the queue',{timeout:90000},async t=>{
  let mode='valid',requests=0,stalledClosed=0;
  const server=http.createServer((req,res)=>{
    if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><button type="button" id="send">Send local test report</button>');return;}
    if(req.url!=='/mse/v1/dump'||req.method!=='POST'){res.writeHead(404);res.end();return;}
    req.resume();requests++;
    if(mode==='stall'){res.writeHead(200,{'Content-Type':'application/json'});res.write('{"ok":');res.on('close',()=>stalledClosed++);return;}
    res.writeHead(mode==='denied'?403:mode==='valid'?201:200,{'Content-Type':mode==='html'?'text/html':'application/json'});res.end(mode==='valid'?'{"ok":true,"id":"local-001"}':mode==='html'?'<h1>Local page</h1>':mode==='no-id'?'{"ok":true}':mode==='false-flag'?'{"ok":"yes","id":"local-001"}':'{"ok":false}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  let b;
  try{
    b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
    for(const entry of ['iOS/mse.user.js','Desktop/content.js','Android/content.js']){
      const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:740}}),out=[],errors=[];
      try{
        p.setDefaultTimeout(5000);p.on('pageerror',err=>errors.push(err.message));
        await p.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();out.push(r.request().url());return r.abort();});
        await p.goto(origin+'/');
        const src=fs.readFileSync(path.join(__dirname,'../Extensions',entry),'utf8');
        await p.addScriptTag({content:presentationBlock(src,'function safeDiagnosticSummary(input)')});
        await p.evaluate(diagnostic=>{
          MSEBridge.url=()=>location.origin;MSEBridge.key=()=>'LOCAL_SAMPLE';MSEBridge.setDebugEnabled(true);
          const native=window.setTimeout.bind(window);window.setTimeout=function(fn,ms,...a){return native(fn,window.fastReport&&ms===15000?220:ms,...a);};
          window.seq=0;document.querySelector('#send').addEventListener('click',async ev=>{window.result=await MSEBridge.sendDump('report',diagnostic,ev);window.seq++;});
        },diagnostic);
        for(const [name,ok,unknown] of [['valid',true,false],['html',false,true],['no-id',false,true],['false-flag',false,true],['denied',false,false],['stall',false,true],['valid',true,false]]){
          const replies=requests;mode=name;const seq=await p.evaluate(fast=>{window.fastReport=fast;return window.seq;},name==='stall');
          await p.locator('#send').tap();await p.waitForFunction(n=>window.seq===n+1,seq);
          const got=await p.evaluate(()=>({ok:window.result.ok,unknown:!!window.result.unconfirmed,queue:MSEBridge.getDumpsQueued()}));
          assert.deepEqual(got,{ok,unknown,queue:0},entry+':'+name);assert.equal(requests,replies+1,entry+':'+name);
        }
        assert.deepEqual(out,[]);assert.deepEqual(errors,[]);t.diagnostic(entry+' 7 receipts including actual stalled HTTP response; accelerated isolated diagnostic deadline.');
      }finally{await p.close();}
    }
    assert.equal(stalledClosed,3);
  }finally{if(b)await b.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
