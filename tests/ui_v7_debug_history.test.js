'use strict';

const test=require('node:test');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',fakeKey='Sample-page-only-value',draft='Sample-not-saved';
test('optional debug state is cleared on actual history navigation and on simulated persisted transition',{timeout:45000},async t=>{
  const httpSeen=[],server=http.createServer((req,res)=>{
    httpSeen.push(req.url);res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'private, max-age=60'});
    res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Local page</h1><a href="/two">Next page</a>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
    const page=await browser.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:740}}),origin='http://127.0.0.1:'+server.address().port,errors=[],out=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();out.push(r.request().url());return r.abort();});
    const src=fs.readFileSync(path.join(__dirname,'../Extensions',engine==='webkit'?'iOS/mse.user.js':'Desktop/content.js'),'utf8');
    const code=presentationBlock(src,'var debugCoreArt =').replace('    win.__ssDebugOpen = open;','    win.debugLocal={panel:panel};\n    win.__ssDebugOpen = open;');
    await page.addInitScript({content:'window.addEventListener("pageshow",function(e){window.restored=e.persisted;});'});
    await page.goto(origin+'/one');
    const install=async()=>{if(!(await page.evaluate(()=>!!window.__ssDebugOpen)))await page.addScriptTag({content:code});};
    async function prepare(){
      await install();
      await page.evaluate(({fakeKey,draft})=>{
        window.__ssDebugOpen();
        [...debugLocal.panel.querySelectorAll('.tabs button')].find(x=>x.textContent==='Key').click();
        const field=()=>debugLocal.panel.querySelector('input[type=password]');
        field().value=fakeKey;
        [...debugLocal.panel.querySelectorAll('button')].find(x=>x.textContent==='Use for this page').click();
        field().value=draft;
      },{fakeKey,draft});
      assert.deepEqual(await page.evaluate(()=>[__ssDebugKey().set,__ssDebugState().visible,debugLocal.panel.querySelector('input').value]),[true,true,draft]);
    }
    await prepare();
    await page.evaluate(()=>window.addEventListener('pagehide',e=>{
      const x={saved:__ssDebugKey().set,visible:__ssDebugState().visible,draft:debugLocal.panel.querySelector('input')?.value||'',persisted:e.persisted};
      sessionStorage.setItem('test.departure',JSON.stringify(x));
    },{once:true}));
    await page.goto(origin+'/two');
    const departed=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('test.departure')));
    assert.ok(departed);assert.equal(departed.saved,false);assert.equal(departed.visible,false);assert.equal(departed.draft,'');
    await page.goBack();await install();
    assert.deepEqual(await page.evaluate(()=>[location.pathname,__ssDebugKey().set,__ssDebugState().visible]),['/one',false,false]);
    const nativeCache=await page.evaluate(()=>window.restored);t.diagnostic('Native pageshow.persisted: '+nativeCache+'; next check explicitly dispatches a persisted transition.');
    await prepare();
    await page.evaluate(()=>{window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
    assert.deepEqual(await page.evaluate(()=>[__ssDebugKey().set,__ssDebugState().visible,debugLocal.panel.querySelector('input')?.value||'']),[false,false,'']);
    await prepare();await page.evaluate(()=>window.__ssDebugHide());assert.equal(await page.evaluate(()=>__ssDebugKey().set),true,'closing in-place is not navigation');
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));assert.equal(await page.evaluate(()=>__ssDebugKey().set),false);
    assert.deepEqual(out,[]);assert.deepEqual(errors,[]);assert.ok(httpSeen.includes('/one')&&httpSeen.includes('/two'));
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
