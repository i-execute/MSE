'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',url='https://example.org/course/view.php';
const oldKey='FICTITIOUS-LEGACY-DEBUG',newKey='FICTITIOUS-REPLACEMENT-DEBUG';
test('optional debug key has explicit page lifetime; existing copies are removed only by user replacement or Forget',{timeout:45000},async()=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:740},reducedMotion:'reduce'}),errors=[],requests=[];
  p.on('pageerror',e=>errors.push(e.message));
  try{
    await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Local diagnostics</h1>'});requests.push(r.request().url());return r.abort();});
    await p.goto(url);
    const origin=fs.readFileSync(path.join(__dirname,'../Extensions',engine==='webkit'?'iOS/mse.user.js':'Desktop/content.js'),'utf8'),code=presentationBlock(origin,'var debugCoreArt =').replace('    win.__ssDebugOpen = open;', '    win.debugLocal = { root:root, panel:panel };\n    win.__ssDebugOpen = open;');
    const attach=async()=>{await p.evaluate(()=>{
      window.GM_getValue=(k,d)=>{let v=localStorage.getItem('mse_'+k);return v===null?d:JSON.parse(v);};
      window.GM_setValue=()=>{throw new Error('Public site storage is not a private key store');};
      window.GM_deleteValue=k=>localStorage.removeItem('mse_'+k);
    });await p.addScriptTag({content:code});};
    const store=()=>p.evaluate(()=>Object.fromEntries(Object.keys(localStorage).map(k=>[k,localStorage.getItem(k)])));
    const enable=()=>p.evaluate(()=>{window.__ssDebugOpen();[...debugLocal.panel.querySelectorAll('.tabs button')].find(x=>x.textContent==='Key').click();});
    const prepare=()=>p.evaluate(k=>{localStorage.setItem('ssdbg.key',k);localStorage.setItem('ssdbg.key.meta',JSON.stringify({value:k,pages:7,savedAt:1}));localStorage.setItem('mse_ssdbg_key',JSON.stringify(k));},oldKey);
    await prepare();await attach();await enable();
    const legacy=await store();assert.equal(legacy['ssdbg.key'],oldKey);assert.equal(JSON.parse(legacy['ssdbg.key.meta']).pages,7,'opening has no legacy secret-write');
    const before=await p.evaluate(()=>[window.__ssDebugKey().source,debugLocal.panel.querySelector('input').value,debugLocal.panel.textContent]);assert.equal(before[0],'older saved copy');assert.equal(before[1],'');assert.ok(!before[2].includes(oldKey));
    await p.evaluate(k=>{debugLocal.panel.querySelector('input').value=k;[...debugLocal.panel.querySelectorAll('button')].find(x=>x.textContent==='Use for this page').click();},newKey);
    await p.waitForFunction(()=>debugLocal.panel.querySelector('[role=status]')?.textContent.endsWith('Kept for this page.'));
    const saved=await store();assert.ok(!JSON.stringify(saved).includes(newKey));assert.ok(!JSON.stringify(saved).includes(oldKey));
    assert.deepEqual(await p.evaluate(()=>[window.__ssDebugKey().set,window.__ssDebugKey().source,debugLocal.panel.querySelector('input').value]),[true,'this page only','']);
    await p.reload();await attach();assert.equal(await p.evaluate(()=>window.__ssDebugKey().set),false);
    await prepare();await enable();await p.evaluate(()=>[...debugLocal.panel.querySelectorAll('button')].find(x=>x.textContent==='Forget').click());
    assert.equal(await p.evaluate(()=>debugLocal.panel.querySelector('[role=status]').textContent),'Key removed.');assert.equal(await p.evaluate(()=>window.__ssDebugKey().set),false);
    assert.ok(!JSON.stringify(await store()).includes(oldKey));assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  }finally{await b.close();}
});
