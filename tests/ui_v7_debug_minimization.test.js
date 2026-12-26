'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit';
const marker={key:'SAMPLE-KEY-DIAGNOSTIC-4389',cookie:'LOCAL_COOKIE_FIXTURE_543',keyName:'sample_cookie_field',identity:'SampleIdentity526',body:'LocalVisibleBody997',query:'LocalQueryMarker830',fragment:'LocalFragmentMarker294',title:'PrivateTitle763'};
const url='https://example.org/course/view.php?ref='+marker.query+'#'+marker.fragment;
const backend='https://example.org/local/debug-fixture';
const samples=['iOS/mse.user.js','Android/content.js','Desktop/content.js'];

test('diagnostic packages omit cookie access, private key material and raw identifiers from portable reports',{timeout:120000},async()=>{
  const browser=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const evidence=process.env.MSE_IOS_EVIDENCE;if(evidence)fs.mkdirSync(evidence,{recursive:true});
  try{
    for(const entry of samples){
      const p=await browser.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:932},reducedMotion:'reduce'});
      try{
        const blocked=[],errors=[];
        p.on('pageerror',e=>errors.push(e.message));
        await p.route('**/*',r=>{
          if(r.request().isNavigationRequest()&&r.request().url().split('#')[0]===url.split('#')[0])return r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+marker.title+'</title><h1>Local diagnostics</h1>'});
          if(r.request().url().split('?')[0]===backend.split('?')[0])return r.fulfill({contentType:'application/json',body:JSON.stringify({name:marker.body})});
          blocked.push(r.request().url());return r.abort();
        });
        await p.goto(url);
        await p.evaluate(m=>{
          window.localTestData={cookieGets:0,storeGets:0,clipboard:[]};
          Object.defineProperty(document,'cookie',{configurable:true,get(){localTestData.cookieGets++;return m.keyName+'='+m.cookie;}});
          Object.defineProperty(window,'cookieStore',{configurable:true,value:{getAll(){localTestData.storeGets++;return Promise.resolve([{name:m.keyName,value:m.cookie}]);}}});
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(t){localTestData.clipboard.push(t);return Promise.resolve();}}});
          localStorage.setItem('ssdbg.key',m.key);localStorage.setItem('ssdbg.bodies','1');
          localStorage.setItem('ssdbg.visits',JSON.stringify([{t:1,url:'/previous?private='+m.query,title:m.title}]));
          window.M={cfg:{userid:97023,username:m.identity}};
        },marker);
        const block=presentationBlock(fs.readFileSync(path.join(__dirname,'../Extensions',entry),'utf8'),'var debugCoreArt =');
        const match='    win.__ssDebugOpen = open;';
        assert.equal(block.split(match).length,2);
        await p.addScriptTag({content:block.replace(match,"    win.localDebugFixture = { panel: panel, root: root };\n"+match)});
        await p.evaluate(async target=>{await (await fetch(target)).text();window.__ssDebugOpen();await (await fetch(target+'?during=1')).text();},backend);
        await p.waitForFunction(()=>window.localDebugFixture.panel.querySelector('.tabs'));
        const r=await p.evaluate(async()=>{
          const panel=window.localDebugFixture.panel;
          const tab=t=>Array.from(panel.querySelectorAll('.tabs button')).find(e=>e.textContent===t).click();
          tab('Key');
          const input=panel.querySelector('input'),close=panel.querySelector('button[aria-label=Close]');
          const visual={html:panel.innerHTML,text:panel.textContent,password:input.type,value:input.value,label:input.getAttribute('aria-label'),closeWidth:close.getBoundingClientRect().width,fieldSize:parseFloat(getComputedStyle(input).fontSize)};
          const rows=[...panel.querySelectorAll('.bar button')];
          for(const name of ['JSON','Report'])rows.find(x=>x.textContent===name).click();
          const currentTab=panel.querySelector('.tabs [aria-current=page]').textContent;
          const styles=['.tabs .on','.bar .primary'].map(sel=>getComputedStyle(panel.querySelector(sel)).backgroundImage);
          const hooks=[window.__ssDebugKey(),(await window.__ssDebugCollect()).key,window.__ssDebugState().key];
          return {visual,styles,currentTab,read:window.localTestData,exported:window.__ssDebugExport(),hooks,visits:localStorage.getItem('ssdbg.visits')};
        });
        assert.equal(r.currentTab,'Key');assert.deepEqual(r.styles,['none','none']);
        assert.equal(r.read.cookieGets,0,entry);assert.equal(r.read.storeGets,0,entry);
        for(const v of [r.visual.html,r.visual.text,r.visual.value,JSON.stringify(r.hooks)])for(const k of ['key','cookie','keyName'])assert.ok(!v.includes(marker[k]),entry+': '+k);
        assert.equal(r.visual.password,'password');assert.equal(r.visual.value,'');assert.equal(r.visual.label,'Debug key');assert.ok(r.visual.closeWidth>=44);assert.ok(r.visual.fieldSize>=16);
        assert.ok(r.hooks.every(k=>k.set===true&&k.masked==='••••••••'&&!('value' in k)));
        assert.equal(r.read.clipboard.length,2);
        for(const value of [...r.read.clipboard,r.exported.json,r.exported.report])for(const s of Object.values(marker))assert.ok(!value.includes(s),'private fixture included in portable report '+entry);
        const data=JSON.parse(r.exported.json);assert.equal(data.keySet,true);assert.equal(data.schema,'mse-local-diagnostics-3');assert.equal(data.sampling,'active');assert.ok(!('identityCounts' in data));assert.ok(data.traffic.every(x=>Object.keys(x).sort().join(',')==='bytes,kind,ms,status'));
        assert.equal(r.visits,null,'superseded raw browsing history is discarded, not read or recovered');
        assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
        if(evidence&&entry.startsWith('iOS'))await p.waitForFunction(()=>window.localDebugFixture.panel.querySelector('.bar button').textContent==='JSON');
        if(evidence&&entry.startsWith('iOS'))await p.screenshot({path:path.join(evidence,engine+'-diagnostics-key.png'),scale:'device'});
        assert.equal(await p.evaluate(()=>{const input=window.localDebugFixture.panel.querySelector('input');input.value='LocalUnsavedDraft';window.__ssDebugHide();return input.value;}),'');
      }finally{await p.close();}
    }
  }finally{await browser.close();}
});
