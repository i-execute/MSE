'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createWorkspace } = require('./lib/native_field_workspace');

const comboBody='<label for="format">Format</label><select id="format" required><option value="paper">Paper</option><option value="digital">Digital</option></select>';
const noteBody='<label id="prefix">عنوان</label><span id="suffix">الملاحظة</span><fieldset dir="rtl" lang="ar"><input type="text" aria-labelledby="prefix suffix" id="note" dir="rtl" required maxlength="20" placeholder="العنوان" value="العنوان"></fieldset>';
const selectors={input:'[data-mse=manual-input]',select:'[data-mse=manual-select]',caption:'.mse-manual-label',fallback:'[data-mse=native-controls]'};

test('dependent native fields keep their local labels, semantics, constraints and navigation state', {timeout:90000}, async()=>{
  const {engine,platform,browser,page,http,errors,open,settle,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,version:browser.version(),platform,checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    async function fieldState(){
      return page.evaluate(s=>{
        const panel=window.__mse.root().querySelector('.pop.in'),node=panel?.querySelector(s.input);
        if(!node)return null;
        return {name:node.labels?.[0]?.querySelector(s.caption)?.textContent||'',required:node.getAttribute('aria-required'),invalid:node.getAttribute('aria-invalid'),readOnly:node.readOnly,disabled:node.disabled,type:node.type,
          maxlength:node.maxLength,placeholder:node.placeholder,lang:node.getAttribute('lang')||'',dir:getComputedStyle(node).direction,value:node.value};
      },selectors);
    }
    async function capture(name){if(out)await page.screenshot({path:path.join(out,`${engine}-${name}.png`),animations:'disabled'});}
    await open(noteBody+comboBody);
    let facts=await fieldState();
    expect('combined scoped labels',facts.name,'عنوان الملاحظة');
    expect('required field',facts.required,'true');expect('native text direction',facts.dir,'rtl');expect('inherited source language',facts.lang,'ar');
    await page.evaluate(()=>{
      const n=document.querySelector('#note');n.removeAttribute('required');n.setAttribute('aria-invalid','true');n.setAttribute('aria-readonly','true');n.setAttribute('maxlength','8');n.placeholder='Updated';
      document.querySelector('#suffix').textContent='الجديدة';
    });
    await settle();facts=await fieldState();
    expect('obsolete required flag removed',facts.required,null);expect('validation state',facts.invalid,'true');expect('aria readonly field',facts.readOnly,true);expect('updated input cap',facts.maxlength,8);expect('updated placeholder',facts.placeholder,'Updated');expect('updated referenced label',facts.name,'عنوان الجديدة');
    await capture('dynamic-label-rtl');
    await page.evaluate(()=>{
      const n=document.querySelector('#note');n.setAttribute('aria-readonly','false');n.removeAttribute('aria-labelledby');n.setAttribute('aria-label','Reading distance');n.setAttribute('type','number');n.value='3';n.dir='ltr';n.parentElement.lang='en';n.setAttribute('step','0.5');n.removeAttribute('aria-invalid');
    });
    await settle();facts=await fieldState();
    expect('new valid editor type',facts.type,'number');expect('localized label replaced',facts.name,'Reading distance');expect('stale invalid state removed',facts.invalid,null);expect('unlocked',facts.readOnly,false);expect('new direction',facts.dir,'ltr');expect('updated language',facts.lang,'en');
    await page.evaluate(()=>{const n=document.querySelector('#format');n.disabled=true;n.replaceChildren(new Option('Audio','audio'),new Option('Braille','braille'));n.options[1].selected=true;});
    await settle();
    const sel=()=>page.evaluate(s=>{const f=window.__mse.root().querySelector('.pop.in '+s.select);return [f.disabled,f.value,[...f.options].map(x=>x.text)]},selectors);
    expect('dependent choices disabled with new selection',await sel(),[true,'braille',['Audio','Braille']]);
    await page.evaluate(()=>{const n=document.querySelector('#format');n.disabled=false;n.replaceChildren(new Option('Print','print'));n.value='print';n.dispatchEvent(new Event('change',{bubbles:true}));});
    await settle();expect('dependent choices restored',await sel(),[false,'print',['Print']]);
    await page.evaluate(()=>{document.querySelector('#note').readOnly=true;document.querySelector('#note').dispatchEvent(new Event('input',{bubbles:true}));});
    await settle();expect('native readOnly reflected',(await fieldState()).readOnly,true);
    const beforeRequests=await page.evaluate(()=>window.fixtureRequests.length);
    await page.evaluate(()=>{document.querySelector('.formulation').outerHTML='<div class="formulation"><div class="qtext">A new page is ready.</div><div class="answer"><input type="text" id="replacement" value="untouched"></div></div>';});
    await settle();
    expect('replaced inner page retires stale panel',await page.evaluate(()=>!!window.__mse.root().querySelector('.pop.in')),false);
    expect('replacement preserved',await page.locator('#replacement').inputValue(),'untouched');
    expect('page change causes no implicit fetch',await page.evaluate(()=>window.fixtureRequests.length),beforeRequests);
    await page.evaluate(()=>window.__mse.open());await settle();
    expect('explicit reopen gets new question',await page.evaluate(()=>window.__mse.root().querySelector('.pop.in [data-mse=question-text]')?.textContent),'A new page is ready.');
    await page.evaluate(()=>{document.getElementById('question-1-1').remove();});await settle();
    expect('removed parent retires panel',await page.evaluate(()=>!!window.__mse.root().querySelector('.pop.in')),false);
    expect('only local document made browser requests',http,[url]);expect('uncaught errors',errors,[]);
    const misses=report.checks.filter(r=>!r.pass);
    assert.deepEqual(misses,[]);
  }finally{
    if(out)fs.writeFileSync(path.join(out,`${engine}-dynamic-fields.json`),JSON.stringify(report,null,2));
    await browser.close();
  }
});
