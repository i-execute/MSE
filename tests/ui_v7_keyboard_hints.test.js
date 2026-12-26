'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('manual text fields preserve safe keyboard hints, omit page identifiers and follow inline form defaults',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,source:'DOM keyboard hints only; no physical keyboard or spelling service',checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    await page.evaluate(()=>{const form=document.createElement('form');form.id='local-form';form.setAttribute('autocapitalize','words');form.setAttribute('autocorrect','off');form.setAttribute('spellcheck','false');const fixture=document.getElementById('fixture');fixture.replaceWith(form);form.appendChild(fixture);});
    await open('<input type="text" aria-label="Title" name="local-answer" id="source-name" value="Sample" autocomplete="organization-title" inputmode="text" enterkeyhint="next"><textarea id="source-note" aria-label="Notes" autocapitalize="sentences" autocorrect="on" enterkeyhint="done" spellcheck="true"></textarea>');
    const snapshot=()=>page.evaluate(()=>{
      const keys=['inputmode','enterkeyhint','autocapitalize','autocorrect','spellcheck','name','autocomplete','form'];
      return [...window.__mse.root().querySelectorAll('.pop.in .mse-manual-editor')].map(e=>Object.fromEntries(keys.map(k=>[k,e.getAttribute(k)])));
    });
    let r=await snapshot();expect('native text keyboard action and input mode',[r[0].inputmode,r[0].enterkeyhint],['text','next']);
    expect('source form defaults reflected in independent panel',[r[0].autocapitalize,r[0].autocorrect,r[0].spellcheck],['words','off','false']);
    expect('explicit per-field overrides',[r[1].enterkeyhint,r[1].autocapitalize,r[1].autocorrect,r[1].spellcheck],['done','sentences','on','true']);
    expect('no source identity, autocomplete data or form pointer copied',r.map(n=>[n.name,n.autocomplete,n.form]),[[null,null,null],[null,null,null]]);
    await page.evaluate(()=>{const f=document.querySelector('#local-form');f.setAttribute('autocapitalize','characters');f.setAttribute('autocorrect','on');f.setAttribute('spellcheck','true');});await settle();r=await snapshot();
    expect('external owner form default updates while open',[r[0].autocapitalize,r[0].autocorrect,r[0].spellcheck],['characters','on','true']);
    await page.evaluate(()=>{const note=document.querySelector('#source-note');note.removeAttribute('autocapitalize');note.removeAttribute('autocorrect');note.setAttribute('enterkeyhint','send');note.setAttribute('spellcheck','false');});await settle();r=await snapshot();
    expect('removed overrides inherit current form values',[r[1].enterkeyhint,r[1].autocapitalize,r[1].autocorrect,r[1].spellcheck],['send','characters','on','false']);
    await page.evaluate(()=>{const f=document.querySelector('#local-form');for(const a of ['autocapitalize','autocorrect','spellcheck'])f.removeAttribute(a);document.querySelector('#source-name').setAttribute('enterkeyhint','not-a-keyboard-action');});await settle();r=await snapshot();
    expect('no fabricated explicit hints when attributes missing or invalid',[r[0].enterkeyhint,r[0].autocapitalize,r[0].autocorrect,r[0].spellcheck],[null,null,null,null]);
    expect('original content unchanged',await page.locator('#source-name').inputValue(),'Sample');expect('only local document',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-keyboard-hints.json'),JSON.stringify(report,null,2));await browser.close();}
});
