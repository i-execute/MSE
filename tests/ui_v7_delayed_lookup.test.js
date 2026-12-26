'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('back-to-back iOS lookups paint only the active view, regardless of completion order',{skip:process.env.SS_BROWSER!=='webkit',timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,source:'neutral simulated GETs in packaged iOS module; no external calls',checks:[],events:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    await page.evaluate(()=>{
      window.delayedFixture=[];
      window.fetch=(input,init)=>new Promise((resolve,reject)=>{
        if((init?.method||'GET')!=='GET')return reject(Error('Unexpected non-read call'));
        window.delayedFixture.push({success:()=>resolve(new Response('[]',{status:200})),fail:()=>reject(Error('Archived request unavailable'))});
      });
    });
    const body='<label for="format">Layout</label><select id="format"><option>Print</option><option>Screen</option></select>';
    async function launch(title,n){await open(body,'match',title);await page.waitForFunction(count=>window.delayedFixture.length===count,n);}
    async function complete(i,ok){await page.evaluate(([i,ok])=>{if(ok)window.delayedFixture[i].success();else window.delayedFixture[i].fail();},[i,ok]);await settle();}
    async function probe(){
      const r=await page.evaluate(()=>{
        const body=window.__mse.root().querySelector('.pop.in .pb');return body&&{title:body.querySelector('[data-mse=question-text]')?.textContent,error:body.querySelector('[data-mse=question-error]')?.textContent||null,loading:!!body.querySelector('[data-mse=loading-status]')};
      });report.events.push(r);return r;
    }
    await launch('First local layout.',1);await launch('Second local layout.',2);
    await complete(1,true);const clean=await probe();expect('new request can complete',clean,{title:'Second local layout.',error:null,loading:false});
    await complete(0,false);expect('old failure cannot change newer successful panel',await probe(),clean);
    if(out)await page.screenshot({path:path.join(out,'webkit-late-error-cleared.png'),animations:'disabled'});
    await launch('Third local layout.',3);await launch('Fourth local layout.',4);await complete(2,true);
    let r=await probe();expect('old success cannot stop another view loading',[r.title,r.error,r.loading],['Fourth local layout.',null,true]);
    await complete(3,false);r=await probe();expect('current failure still visible',[r.title,!!r.error,r.loading],['Fourth local layout.',true,false]);
    await launch('Same repeated layout.',5);await launch('Same repeated layout.',6);await complete(5,false);const currentError=await probe();await complete(4,true);
    expect('same question reopened is still a new view',await probe(),currentError);
    await launch('Closed during lookup.',7);await page.evaluate(()=>window.__mse.close());await complete(6,false);expect('late completion does not reopen panel',await probe(),null);
    expect('only original mock lookups ran',await page.evaluate(()=>window.delayedFixture.length),7);expect('one local document only',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,'webkit-delayed-lookup.json'),JSON.stringify(report,null,2));await browser.close();}
});
