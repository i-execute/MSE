'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('a long Cloze form edits one field without re-reading every option label and preserves dependent values', {timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,version:browser.version(),platform,checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    const options=Array.from({length:16},(_,i)=>'<option value="'+i+'">Layout '+(i+1)+'</option>').join('');
    const menus=Array.from({length:32},(_,i)=>'<label for="format'+i+'">Column '+(i+1)+'</label><select id="format'+i+'">'+options+'</select>').join('');
    await open('<label for="name">Heading</label><input id="name" type="text">'+menus);
    const metrics=await page.evaluate(async()=>{
      const root=window.__mse.root(), panel=root.querySelector('.pop.in');
      const mirror=panel.querySelector('[data-mse=manual-input]'),native=document.getElementById('name');
      const selects=[...panel.querySelectorAll('[data-mse=manual-select]')];
      const desc=Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype,'label');
      let reads=0,styleReads=0;const originals=document.querySelectorAll('.que option'),sourceOptions=new Set(originals);
      const oldStyle=window.getComputedStyle;
      Object.defineProperty(HTMLOptionElement.prototype,'label',{...desc,get(){if(sourceOptions.has(this))reads++;return desc.get.call(this)}});
      window.getComputedStyle=function(...args){styleReads++;return oldStyle.apply(this,args)};
      const times=[];let allSynchronized=true;
      native.addEventListener('input',()=>{document.getElementById('format0').selectedIndex=native.value.length%16;});
      try{
        for(let i=0;i<18;i++){
          const start=performance.now();
          mirror.value+='x';mirror.dispatchEvent(new Event('input',{bubbles:true}));
          await Promise.resolve();await Promise.resolve();
          times.push(performance.now()-start);
          allSynchronized=allSynchronized&&native.value===mirror.value&&selects[0].selectedIndex===native.value.length%16;
        }
      }finally{Object.defineProperty(HTMLOptionElement.prototype,'label',desc);window.getComputedStyle=oldStyle;}
      times.sort((a,b)=>a-b);
      return {iterations:times.length,fieldCount:selects.length+1,sourceOptionCount:originals.length,optionLabelReads:reads,styleReads,allSynchronized,p50ms:times[8],p95ms:times[16],maxMs:times[17]};
    });
    report.metrics=metrics;
    expect('source and dependent select stay synchronized',metrics.allSynchronized,true);
    expect('render each registered field',metrics.fieldCount,33);
    expect('no unchanged option label rescans on simple typing',metrics.optionLabelReads,0);
    const stale=await page.evaluate(()=>{
      const f=document.getElementById('format1'),m=window.__mse.root().querySelectorAll('[data-mse=manual-select]')[1];
      f.replaceChildren(new Option('A fresh layout','fresh'),new Option('Keep','preserved'));f.selectedIndex=1;
      m.selectedIndex=0;m.dispatchEvent(new Event('change',{bubbles:true}));
      return f.value;
    });
    await settle();expect('same-tick dependent option replacement cannot apply stale selection',stale,'preserved');
    expect('updated option labels after host change',await page.evaluate(()=>[...window.__mse.root().querySelectorAll('[data-mse=manual-select]')[1].options].map(o=>o.label)),['A fresh layout','Keep']);
    expect('no new browser request',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-large-fields.json'),JSON.stringify(report,null,2));await browser.close();}
});
