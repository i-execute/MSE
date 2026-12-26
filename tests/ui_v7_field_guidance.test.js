'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('local field guidance and validation references point to visible strings inside the panel',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,version:browser.version(),checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    await page.evaluate(()=>document.querySelector('main').insertAdjacentHTML('beforeend','<p id="unrelated">Out-of-question text</p>'));
    const body='<label for="reading">Reading label</label><input type="text" id="reading" aria-describedby="hint line hint unrelated" aria-errormessage="error" aria-invalid="true" value=""><span id="hint">Use a short label.</span> <span id="line">Up to 12 letters.</span><span id="error">This field is required.</span><input type="text" aria-label="Optional note" id="optional" aria-describedby="missing">';
    await open(body,'multianswer');
    const capture=()=>page.evaluate(()=>{
      const body=window.__mse.root().querySelector('.pop.in .pb'),inputs=[...body.querySelectorAll('.mse-manual-editor')];
      const reference=(el,key)=>String(el.getAttribute(key)||'').split(/\s+/).filter(Boolean).map(id=>[...body.querySelectorAll('[id]')].find(x=>x.id===id)?.textContent||'MISSING');
      return {labels:inputs.map(n=>reference(n,'aria-labelledby')),hints:inputs.map(n=>reference(n,'aria-describedby').join(' ')),errors:inputs.map(n=>reference(n,'aria-errormessage').join(' ')),invalid:inputs.map(n=>n.getAttribute('aria-invalid')),text:body.textContent,overflow:body.scrollWidth>body.clientWidth+1};
    });
    let r=await capture();
    expect('help is scoped, ordered, deduplicated and resolvable',r.hints,['Use a short label. Up to 12 letters.','']);
    expect('invalid input points to its actual error',r.errors,['This field is required.','']);
    expect('captions remain separate accessible names',r.labels,[['Reading label'],['Optional note']]);
    expect('external help never imported',r.text.includes('Out-of-question text'),false);
    expect('no horizontal overflow',r.overflow,false);
    if(out)await page.screenshot({path:path.join(out,engine+'-inline-validation.png'),animations:'disabled'});
    await page.evaluate(()=>{document.querySelector('#reading').setAttribute('aria-invalid','false');document.querySelector('#hint').textContent='Use your preferred label.';document.querySelector('#line').remove()});await settle();
    r=await capture();expect('guidance follows current references',r.hints,['Use your preferred label.','']);expect('obsolete error reference removed',r.errors,['','']);expect('obsolete error disappears visually',r.text.includes('This field is required.'),false);
    await page.evaluate(()=>{const n=document.querySelector('#optional');n.setAttribute('aria-invalid','true');n.setAttribute('aria-errormessage','error');document.querySelector('#error').textContent='Select a shorter heading.';document.querySelector('#reading').removeAttribute('aria-describedby');});await settle();
    r=await capture();expect('new validation link attaches to its own control',r.errors,['','Select a shorter heading.']);expect('last hint is removed',r.hints,['','']);expect('hints do not alter original values',await page.locator('#optional').inputValue(),'');
    expect('one local document only',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-field-guidance.json'),JSON.stringify(report,null,2));await browser.close();}
});
