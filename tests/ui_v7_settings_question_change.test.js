'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('host question replacement does not discard an unrelated Gateway draft or reopen stale controls',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,source:'local editable Gateway draft only; no save, connect or external request',checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    await page.evaluate(()=>{window.MSEBridge.maskedKey=()=>'';window.MSEBridge.deviceId=()=>'';window.MSEBridge.status=()=>({});});
    const body='<label for="format">Layout</label><select id="format"><option>Print</option><option>Screen</option></select>';
    const draft='https://example.org/local';
    const snap=()=>page.evaluate(()=>{
      const body=window.__mse.root().querySelector('.pop.in .pb'),field=body?.querySelector('[data-mse=gateway-url-input]');
      return {open:!!body,field:field?.value||null,focused:!!field&&field.getRootNode().activeElement===field,start:field?.selectionStart??null,end:field?.selectionEnd??null,title:body?.querySelector('[data-mse=question-text]')?.textContent||null};
    });
    for(const mode of ['inner','outer']){
      await open(body,'match','Original layout.');await page.evaluate(()=>window.__mse.route('gateway'));await settle();
      await page.evaluate(d=>{const f=window.__mse.root().querySelector('.pop.in [data-mse=gateway-url-input]');f.focus();f.value=d;f.dispatchEvent(new Event('input',{bubbles:true}));f.setSelectionRange(8,13);},draft);
      const n=await page.evaluate(()=>window.fixtureRequests.length);
      await page.evaluate(mode=>{
        const f=document.querySelector('.formulation'),replacement='<div class="formulation"><div class="qtext">New layout.</div><div class="answer"><input type="text" aria-label="New layout" value="Fresh"></div></div>';
        if(mode==='outer')f.closest('.que').outerHTML='<section class="que" id="question-1-2" data-qtype="shortanswer">'+replacement+'</section>';
        else f.outerHTML=replacement;
      },mode);
      await settle();let s=await snap();expect(mode+': draft stays visible',[s.open,s.field],[true,draft]);expect(mode+': focus and range survive',[s.focused,s.start,s.end],[true,8,13]);
      expect(mode+': host mutation did not start a lookup',await page.evaluate(()=>window.fixtureRequests.length),n);
      if(out&&mode==='inner')await page.screenshot({path:path.join(out,engine+'-preserved-gateway-draft.png'),animations:'disabled'});
      await page.evaluate(()=>{if(window.__mse.root().querySelector('.pop.in'))window.__mse.route('answers');});await settle();s=await snap();
      expect(mode+': no stale question appears on return',s.title!=='Original layout.',true);
      await page.evaluate(()=>{window.__mse.close();window.__mse.open();});await settle();expect(mode+': explicit reopen shows its new question',(await snap()).title,'New layout.');
    }
    expect('only local document',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-settings-question-change.json'),JSON.stringify(report,null,2));await browser.close();}
});
