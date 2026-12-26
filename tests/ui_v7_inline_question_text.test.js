'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('embedded Moodle fields remain in context without repeating every option in the prompt', {timeout:90000},async()=>{
  const {engine,platform,browser,page,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,version:browser.version(),checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    async function show(type,html){
      await page.evaluate(({type,html})=>{
        window.__mse.close();
        document.getElementById('fixture').innerHTML='<section id="question-1-1" class="que" data-qtype="'+type+'"><div class="formulation"><div class="qtext">'+html+'</div></div></section>';
        window.__mse.open();
      },{type,html});
      await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in [data-mse=question-text]'));await settle();
    }
    const select='<label class="accesshide" for="spacing">Select spacing</label><select aria-label="Spacing" id="spacing"><option value="">Choose…</option><option value="s">Single line</option><option value="d">Double line</option></select>';
    const input='<label class="accesshide" for="caption">Caption</label><input id="caption" aria-label="Caption" type="text" value="Original caption">';
    const grab=()=>page.evaluate(()=>{
      const body=window.__mse.root().querySelector('.pop.in .pb'),raw=window.__mse.current();
      return {display:body.querySelector('[data-mse=question-text]').textContent,labels:[...body.querySelectorAll('.mse-manual-label')].map(e=>e.textContent),
        raw:raw.text,options:raw.answers.map(a=>a.text),count:body.querySelectorAll('.mse-manual-editor').length,overflow:body.scrollWidth>body.clientWidth+1};
    });
    await show('multianswer','Use '+select+' for body text and '+input+' for the figure.');
    const mixed=await grab();expect('two local controls',mixed.count,2);expect('source metadata preserved',mixed.raw.includes('Single line')&&mixed.options.includes('Double line'),true);
    expect('context with numbered gaps',mixed.display,'Use [1] for body text and [2] for the figure.');expect('linked short field names',mixed.labels,['[1] Spacing','[2] Caption']);expect('no overflow',mixed.overflow,false);
    if(out)await page.screenshot({path:path.join(out,engine+'-embedded-cloze.png'),animations:'disabled'});
    await page.evaluate(()=>{const root=window.__mse.root(),f=root.querySelector('.pop.in [data-mse=manual-select]');f.value='d';f.dispatchEvent(new Event('change',{bubbles:true}));});
    await settle();expect('explicit selection maps to original field',await page.locator('#spacing').inputValue(),'d');expect('unrelated original field unchanged',await page.locator('#caption').inputValue(),'Original caption');
    await show('gapselect','اختر '+select+' لعرض النص.');
    const rtl=await grab();expect('RTL embedded label',rtl.labels,['[1] Spacing']);expect('RTL stem stays in context',rtl.display,'اختر [1] لعرض النص.');expect('RTL panel stays contained',rtl.overflow,false);
    await show('multianswer','Use <span aria-hidden="true"> </span>'+select+' for body text.');
    await page.evaluate(()=>{document.querySelector('#spacing').replaceChildren(new Option('A fresh option','fresh'));});await settle();
    expect('updating embedded answers does not close page',await page.evaluate(()=>!!window.__mse.root().querySelector('.pop.in')),true);
    expect('changed options stay out of current prompt',(await grab()).display,'Use [1] for body text.');
    expect('one local document only',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-embedded-stem.json'),JSON.stringify(report,null,2));await browser.close();}
});
