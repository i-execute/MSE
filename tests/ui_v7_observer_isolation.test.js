'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit';
test('the optional diagnostic observer cannot replace the original resource response or error',{timeout:45000},async()=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  try {
    for(const entry of ['iOS/mse.user.js','Android/content.js','Desktop/content.js']){
      const p=await b.newPage(),out=[];
      try{
        await p.route('**/*',r=>{if(r.request().url()==='https://example.org/'&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<p>Local resource test</p>'});out.push(r.request().url());return r.abort();});
        await p.goto('https://example.org/');
        const src=fs.readFileSync(path.join(__dirname,'../Extensions',entry),'utf8'),mod=presentationBlock(src,'function safeDiagnosticSummary(input)').replace('  var MSEBridge = {','  __ssW.localResources = {single:tracedFetch, queued:gatewayFetch};\n  var MSEBridge = {');
        await p.addScriptTag({content:mod});
        const r=await p.evaluate(async()=>{
          let observations=0,calls=0;
          const response=new Response('sample',{status:200}),failure=new Error('Sample response did not load');
          MSEBridge.setDebugEnabled(true);window.__mse={onDebugTraffic(){observations++;throw new Error('Sample detached diagnostic pane');}};
          window.fetch=()=>{calls++;return Promise.resolve(response);};
          let good;try{good=await localResources.single('/local-static',{});}catch{}
          window.fetch=()=>{calls++;return Promise.reject(failure);};
          let err;try{await localResources.single('/local-static',{});}catch(e){err=e;}
          let retry=0;window.fetch=()=>{calls++;return ++retry===1?Promise.reject(new TypeError('Sample failure')):Promise.resolve(response);};
          let again;try{again=await localResources.queued('/local-static',{});}catch{}
          const seen=observations;MSEBridge.setDebugEnabled(false);retry=0;await localResources.queued('/local-static',{});
          return {sameResponse:response===good,sameError:failure===err,sameRetry:again===response,count:calls,observed:seen,disabledObserved:observations-seen,body:await response.text()};
        });
        assert.deepEqual(r,{sameResponse:true,sameError:true,sameRetry:true,count:6,observed:5,disabledObserved:0,body:'sample'},entry);assert.deepEqual(out,[]);
      }finally{await p.close();}
    }
  }finally{await b.close();}
});
