'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit';
const host='https://example.org/course/view.php';
const doc='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><h1>Course outline</h1><label for="draft">Your notes</label><div id="draft" role="textbox" contenteditable="true"></div><label>Plain text <input id="plain"></label><button id="outside">Continue</button><main id="custom"></main>';
test('a diagnostic shortcut never steals ordinary typing, and its keyboard navigation stays in context',{timeout:45000},async()=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:740},reducedMotion:'reduce'}),errors=[],requests=[];
  p.on('pageerror',e=>errors.push(e.message));
  try{
    await p.route('**/*',r=>{if(r.request().url()===host&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:doc});requests.push(r.request().url());return r.abort();});
    await p.goto(host);
    const origin=fs.readFileSync(path.join(__dirname,'../Extensions',engine==='webkit'?'iOS/mse.user.js':'Desktop/content.js'),'utf8'),code=presentationBlock(origin,'var debugCoreArt =').replace('    win.__ssDebugOpen = open;', '    win.debugLocal = { root:root, panel:panel };\n    win.__ssDebugOpen = open;');
    await p.addScriptTag({content:code});
    const showing=()=>p.evaluate(()=>window.__ssDebugState().visible);
    await p.locator('#draft').focus();await p.keyboard.type('design');assert.equal(await showing(),false,'plain D inside a rich editor');assert.equal(await p.locator('#draft').textContent(),'design');
    await p.locator('#plain').focus();await p.keyboard.type('draft');assert.equal(await showing(),false,'native input');assert.equal(await p.locator('#plain').inputValue(),'draft');
    await p.evaluate(()=>{const e=document.createElement('textarea');document.getElementById('custom').attachShadow({mode:'open'}).append(e);e.focus();});await p.keyboard.type('draft');assert.equal(await showing(),false,'nested shadow editor');
    await p.evaluate(()=>{const host=document.createElement('x-local-editor');document.body.appendChild(host);const el=document.createElement('input');host.attachShadow({mode:'closed'}).append(el);el.focus();});await p.keyboard.press('Alt+Shift+KeyD');assert.equal(await showing(),false,'closed shadow editor');
    await p.locator('#outside').focus();await p.keyboard.press('d');assert.equal(await showing(),false,'browse-mode shortcut');await p.keyboard.press('Alt+Shift+KeyD');assert.equal(await showing(),true,'explicit shortcut');
    const active=()=>p.evaluate(()=>{const el=window.debugLocal.root.activeElement;return el?.getAttribute('aria-label')||el?.textContent||null;});
    assert.equal(await active(),'Close','enter dialog');assert.deepEqual(await p.evaluate(()=>[debugLocal.panel.getAttribute('role'),debugLocal.panel.getAttribute('aria-modal')]),['dialog','true']);
    const tabCount=await p.evaluate(()=>debugLocal.panel.querySelectorAll('button:not(:disabled),input:not(:disabled)').length);
    for(let i=0;i<tabCount+3;i++){await p.keyboard.press('Tab');assert.ok(await active(),'Tab remains in panel '+i);}
    for(let i=0;i<tabCount+3;i++){await p.keyboard.press('Shift+Tab');assert.ok(await active(),'Shift+Tab remains in panel '+i);}
    await p.evaluate(()=>{const btn=[...debugLocal.panel.querySelectorAll('.bar button')].find(x=>x.textContent==='Refresh');btn.focus();btn.click();});assert.equal(await active(),'Refresh','focus survived content update');
    await p.keyboard.press('Escape');assert.equal(await showing(),false);assert.equal(await p.evaluate(()=>document.activeElement?.id),'outside','restore opener');
    await p.locator('#draft').focus();await p.keyboard.press('Alt+Shift+KeyD');assert.equal(await showing(),false,'users can type modifier combinations inside an editor');
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  }finally{await b.close();}
});
