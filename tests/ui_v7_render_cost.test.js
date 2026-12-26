'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('repainting a long Matching question shares ancestor style checks without sharing state across frames',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,source:'neutral 48-menu worksheet, synchronous repaint counters, not a physical-device latency benchmark',samples:[],checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    let rows='';
    for(let i=0;i<48;i++)rows+='<tr><th scope="row">Sample '+(i+1)+'</th><td><select id="field-'+i+'" aria-label="Format '+(i+1)+'"><option>Print</option><option>Screen</option><option>Mixed</option></select></td></tr>';
    await open('<table><tbody>'+rows+'</tbody></table>','match');
    for(let i=0;i<4;i++){
      const sample=await page.evaluate(()=>{
        const raw=window.getComputedStyle,root=document.querySelector('#fixture'),counts=new Map();
        window.getComputedStyle=function(el,...args){if(root.contains(el))counts.set(el,(counts.get(el)||0)+1);return raw.call(this,el,...args)};
        try{const t=performance.now();window.__mse.route('answers');return {ms:performance.now()-t,total:[...counts.values()].reduce((a,b)=>a+b,0),ancestors:['.que','.formulation','.answer','tbody'].map(sel=>counts.get(root.querySelector(sel))||0),fields:window.__mse.root().querySelectorAll('.pop.in [data-mse=manual-select]').length};}
        finally{window.getComputedStyle=raw;}
      });report.samples.push(sample);
    }
    expect('each repaint retains all fields',report.samples.every(s=>s.fields===48),true);
    expect('shared ancestor style reads are bounded per repaint',report.samples.every(s=>s.ancestors.every(c=>c<=4)),true);
    await page.locator('#field-4').evaluate(n=>n.parentElement.hidden=true);await settle();
    expect('cache does not mask a newly hidden row',await page.evaluate(()=>window.__mse.root().querySelectorAll('.pop.in [data-mse=manual-select]').length),47);
    await page.locator('#field-4').evaluate(n=>n.parentElement.hidden=false);await settle();
    expect('cache does not mask a restored row',await page.evaluate(()=>window.__mse.root().querySelectorAll('.pop.in [data-mse=manual-select]').length),48);
    expect('only local document',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-render-cost.json'),JSON.stringify(report,null,2));await browser.close();}
});
