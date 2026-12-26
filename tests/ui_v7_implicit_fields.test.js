'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('HTML default text controls stay editable locally while specialized inputs keep a single original-page handoff',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,source:'neutral synthetic form; no server or form submission',checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    const snap=()=>page.evaluate(()=>{
      const body=window.__mse.root().querySelector('.pop.in .pb'),native=window.__mse.current();
      return {labels:[...body.querySelectorAll('.mse-manual-label')].map(n=>n.textContent),values:[...body.querySelectorAll('.mse-manual-editor')].map(n=>n.value),button:body.querySelectorAll('[data-mse=native-controls]').length,
        originalTypes:native.controls.map(c=>c.kind),empty:body.innerText.includes('no answers yet'),over:body.scrollWidth>body.clientWidth+1};
    });
    await open('<input aria-label="First label" id="first" value="Paper"><input type="number" aria-label="Pages" id="pages" value="8"><input type="" aria-label="Last label" id="last" value="Audio">','multianswer');
    let r=await snap();expect('actual HTML defaults are text',await page.locator('#fixture input').evaluateAll(nodes=>nodes.map(n=>n.type)),['text','number','text']);
    expect('visible controls remain in document order',r.labels,['First label','Pages','Last label']);expect('values shown in that order',r.values,['Paper','8','Audio']);
    expect('no change to original acquisition controls',r.originalTypes,['number']);
    if(r.labels.length===3){const field=await page.evaluateHandle(()=>window.__mse.root().querySelectorAll('.pop.in .mse-manual-editor')[2]);await field.asElement().fill('Screen');await field.dispose();await settle();}
    expect('manual edit only on requested host field',await page.locator('#fixture input').evaluateAll(ns=>ns.map(n=>n.value)),['Paper','8','Screen']);
    await open('<input type="date" id="calendar" aria-label="Reading date" value="2026-01-03"><input type="color" aria-label="Paper color" value="#aaaaaa">','shortanswer');
    r=await snap();expect('specialized controls remain native without an empty placeholder',[r.labels,r.button,r.empty],[[],1,false]);
    if(r.button){const b=await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in [data-mse=native-controls]'));await b.asElement().press('Enter');await b.dispose();await settle();}
    expect('explicit handoff directs focus to actual specialized field',await page.evaluate(()=>document.activeElement?.id),'calendar');
    expect('handoff has not edited the host date',await page.locator('#calendar').inputValue(),'2026-01-03');
    await open('<input aria-label="Should stay native" id="private-field" autocomplete="username" value="synthetic-alias"><input type="password" id="pass" autocomplete="current-password" value="sample"><input type="hidden" name="internal" value="unchanged">','shortanswer');
    r=await snap();expect('account and hidden inputs not mirrored',r.labels,[]);expect('no credential values appear in panel',await page.evaluate(()=>/synthetic-alias|unchanged/.test(window.__mse.root().querySelector('.pop.in .pb').textContent)),false);
    expect('only local document',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-implicit-fields.json'),JSON.stringify(report,null,2));await browser.close();}
});
