'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('question reused in-place cannot leave a previous prompt or control map actionable',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,version:browser.version(),checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  const showing=()=>page.evaluate(()=>!!window.__mse.root().querySelector('.pop.in'));
  const reached=()=>page.evaluate(()=>window.__mse.root().querySelector('.pop.in [data-mse=question-text]')?.textContent);
  const calls=()=>page.evaluate(()=>window.fixtureRequests.length);
  const reopen=async()=>{await page.evaluate(()=>{window.__mse.close();window.__mse.open();});await settle();};
  const text='First reading preference.';
  const body='<label for="format">Format</label><select id="format"><option>Print</option><option>Screen</option></select>';
  try{
    await open(body,'match',text);
    const before=await calls();
    await page.evaluate(()=>{document.querySelector('.qtext span').firstChild.data='Different reading preference.'});await settle();
    expect('in-place prompt replacement retires open panel',await showing(),false);
    expect('no automatic query for updated content',await calls(),before);
    await reopen();expect('explicit reopen reads updated prompt',await reached(),'Different reading preference.');
    await page.evaluate(()=>{document.querySelector('.qtext').innerHTML='Different <em>reading</em> preference.'});await settle();
    expect('purely visual emphasis preserves panel',await showing(),true);
    await page.evaluate(()=>{document.querySelector('.qtext').insertAdjacentHTML('beforeend','<span aria-hidden="true">decorative note</span>');document.querySelector('.que').classList.add('notyetanswered');});await settle();
    expect('decorative change and unrelated status class preserve panel',await showing(),true);
    await page.evaluate(()=>{document.querySelector('#format').append(new Option('Audio','audio'));document.querySelector('#format').value='audio';document.querySelector('#format').dispatchEvent(new Event('change',{bubbles:true}));});await settle();
    expect('dependent answer changes preserve prompt',await showing(),true);
    await page.evaluate(()=>{document.querySelector('.que').setAttribute('data-qtype','ordering')});await settle();
    expect('question changes from a select to native ordering',await showing(),false);
    await reopen();expect('only one original control handoff',await page.evaluate(()=>window.__mse.root().querySelectorAll('.pop.in [data-mse=native-controls]').length),1);
    await page.evaluate(()=>{document.querySelector('.que').id='question-1-2'});await settle();
    expect('recycled outer node and changed question identity retire panel without manual proxies',await showing(),false);
    await open('','description','A description.');await page.evaluate(()=>{document.querySelector('.qtext').textContent='A new description.'});await settle();
    expect('informational view also retires when the question is replaced',await showing(),false);
    await open(body,'match',text);
    await page.evaluate(()=>{document.querySelector('.qtext').innerHTML='First reading preference.<select id="local-dependency"><option>Screen</option></select>';});await settle();
    const beforeOpts=await showing();await page.evaluate(()=>{document.querySelector('#local-dependency').replaceChildren(new Option('Wide','wide'));});await settle();
    expect('option maintenance itself never retires the panel',await showing(),beforeOpts);
    await open(body,'match',text);await page.evaluate(()=>{document.querySelector('.qtext span').textContent='Choose your print layout.'});await settle();
    await reopen();
    if(out)await page.screenshot({path:path.join(out,engine+'-recycled-question.png'),animations:'disabled'});
    expect('one local document only',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-recycled-question.json'),JSON.stringify(report,null,2));await browser.close();}
});
