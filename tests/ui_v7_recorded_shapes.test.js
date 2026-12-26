'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');
const fixtures=require('./fixtures/neutral-recorded-shapes.json');

test('offline replay of five Moodle page shapes keeps their editable and review actions distinct',{timeout:140000},async()=>{
  const {engine,platform,browser,page,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,version:browser.version(),source:'neutralized archived Moodle markup replay, no scripts/network/correct answers from Moodle',cases:[]};
  const expect=(o,id,actual,expected)=>o.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    await page.addStyleTag({content:'.accesshide,.visually-hidden{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip-path:inset(50%)}.qtext{margin:12px 0}.answer.table-reboot,.answer.table-reboot select{display:revert}.answer.table-reboot td{padding:3px 6px}.answer input[type=radio]{width:auto;min-height:0}fieldset{border:0}.d-flex{display:inline-flex}.correct,.incorrect{color:inherit}.dragplaceholder{display:none}'});
    for(const entry of fixtures){
      assert(['attempt','review'].includes(entry.mode));
      assert.deepEqual(Object.keys(entry.forms).sort(), ['ddwtos','match','multichoice','shortanswer','truefalse']);
      const review=entry.mode==='review';
      for(const [type,raw] of Object.entries(entry.forms)){
        assert(!/<script\b|\son[a-z]+\s*=|https?:\/\//i.test(raw));
        const r={view:review?'review':'attempt',type,checks:[]};report.cases.push(r);
        await page.evaluate(async html=>{window.__mse.close();document.querySelector('#fixture').innerHTML=html;await Promise.all([...document.querySelectorAll('#fixture img')].map(i=>i.decode().catch(()=>{})));window.__mse.open();},raw);
        await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in [data-mse=question-text]'));await settle();
        const info=await page.evaluate(()=>{
          const panel=window.__mse.root().querySelector('.pop.in'),body=panel.querySelector('.pb'),q=window.__mse.current(),orig=document.querySelector('#fixture');
          return {type:q.type,caption:body.querySelector('[data-mse=question-text]').textContent,
            editors:[...body.querySelectorAll('.mse-manual-editor')].map(f=>({tag:f.tagName,disabled:f.disabled,ro:!!f.readOnly})),
            options:[...body.querySelectorAll('.ans[aria-pressed]')].map(f=>({pressed:f.getAttribute('aria-pressed'),disabled:f.disabled})),fallback:body.querySelectorAll('[data-mse=native-controls]').length,
            labels:[...body.querySelectorAll('.mse-manual-label')].map(x=>x.textContent),sourceImages:[...orig.querySelectorAll('.answer td.text img')].map(x=>x.alt),
            fieldImages:[...body.querySelectorAll('.mse-manual-field canvas[role=img]')].map(x=>x.getAttribute('aria-label')),
            repeatedPrompt:[...body.querySelectorAll('.mse-manual-hint')].some(n=>n.textContent===body.querySelector('[data-mse=question-text]').textContent),
            overflow:body.scrollWidth>body.clientWidth+1,sourceInputs:[...orig.querySelectorAll('input[type=hidden]')].map(x=>x.value)};
        });
        expect(r,'archived question class',info.type,type);expect(r,'rendered local question',!!info.caption,true);expect(r,'contained panel',info.overflow,false);
        if(type==='match'){
          expect(r,'five selects match recorded native availability',info.editors,Array(5).fill({tag:'SELECT',disabled:review,ro:false}));
          expect(r,'question title is not repeated in each row',info.repeatedPrompt,false);expect(r,'individual image descriptions',info.labels,info.sourceImages);expect(r,'each visual prompt is visible beside its own select',info.fieldImages,info.sourceImages);
          if(!review){
            await page.evaluate(()=>{const f=window.__mse.root().querySelector('.pop.in [data-mse=manual-select]');f.selectedIndex=3;f.dispatchEvent(new Event('change',{bubbles:true}));});
            expect(r,'explicit local selection reaches its own menu',await page.locator('#fixture select').evaluateAll(s=>s.map(n=>n.selectedIndex)),[3,0,0,0,0]);
          }
        }else if(type==='shortanswer'){
          expect(r,'editability matches attempt vs review',info.editors,[{tag:'INPUT',disabled:false,ro:review}]);
          if(!review){
            const field=await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in [data-mse=manual-input]'));await field.asElement().fill('Compact');
            expect(r,'manual entry stays in its own local input',await page.locator('#fixture input[type=text]').inputValue(),'Compact');
          }
        }else if(type==='ddwtos'){
          expect(r,'single host interaction',info.fallback,1);expect(r,'no fabricated drag/drop controls',info.editors.length,0);
          expect(r,'original hidden placeholders remain untouched',info.sourceInputs.every(x=>x===''),true);
        }else{
          expect(r,'manual option count',info.options.length,type==='truefalse'?2:3);
          expect(r,'review rows cannot edit original choices',info.options.every(x=>x.disabled===review),true);
          if(!review){
            const row=await page.evaluateHandle(()=>window.__mse.root().querySelectorAll('.pop.in .ans[aria-pressed]')[1]);await row.asElement().click();await settle();
            expect(r,'explicit second choice sets only second native radio',await page.locator('#fixture input[type=radio]').evaluateAll(nodes=>nodes.filter(x=>x.value!=='-1').map(n=>n.checked)),info.options.map((_,i)=>i===1));
          }
        }
        if(out)await page.screenshot({path:path.join(out,engine+'-recorded-'+r.view+'-'+type+'.png'),animations:'disabled'});
      }
    }
    assert.deepEqual(errors,[]);assert.deepEqual(http,[url]);
    assert.deepEqual(report.cases.flatMap(r=>r.checks.filter(c=>!c.pass).map(c=>({...c,view:r.view,type:r.type}))),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-recorded-shapes.json'),JSON.stringify(report,null,2));await browser.close();}
});
