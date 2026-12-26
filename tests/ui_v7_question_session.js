'use strict';

const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {createWorkspace}=require('./lib/native_field_workspace');
const {questionTypes}=require('./lib/native_question_fixtures');

async function main(){
  const seconds=Number(process.env.MSE_SOAK_SECONDS||45),interval=Number(process.env.MSE_SOAK_INTERVAL||5);
  assert.ok(Number.isFinite(seconds)&&seconds>0);assert.ok(Number.isFinite(interval)&&interval>=0);
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE||'';
  if(out)fs.mkdirSync(out,{recursive:true});
  const fixture=await createWorkspace();
  const {engine,platform,browser,page,settle,errors,http,url}=fixture;
  const report={engine,version:browser.version(),platform,startedAt:new Date().toISOString(),durationTargetSeconds:seconds,scope:'same browser tab, neutral synthetic questions, local GET function, packaged presentation module, no product deployment or submissions',cycles:0,types:{},actions:{},invalid:[],maxDialogs:0,maxRetiredAfterWait:0};
  const started=performance.now();
  const summary=()=>{report.elapsedSeconds=+(Math.round(performance.now()-started)/1000).toFixed(3);if(out)fs.writeFileSync(path.join(out,engine+'-session-progress.json'),JSON.stringify(report,null,2));};
  const entries=Object.entries(questionTypes);
  try{
    while(performance.now()-started<seconds*1000){
      const [type,item]=entries[report.cycles%entries.length];
      const index=report.cycles+1;
      const ids=await page.evaluate(({type,item,index})=>{
        const m=window.fixtureRequests.length,host=document.getElementById('fixture');
        host.innerHTML='<section id="question-1-'+index+'" class="que notyetanswered" data-qtype="'+type+'"><div class="info"><span>Exercise '+index+'</span><label><input id="flag" value="0" type="checkbox" name="qfixture:1_:flagged"> Flag question</label></div><div class="formulation"><div class="qtext"></div><div class="answer">'+item.body+'</div></div></section>';
        host.querySelector('.qtext').textContent=item.label;
        return {fq:m,id:host.firstChild.id};
      },{type,item,index});
      await settle();
      const mounted=await page.evaluate(()=>{
        const r=window.__mse.root();
        return {open:r.querySelectorAll('.pop.in').length,requests:window.fixtureRequests.length,hostConnected:r.isConnected};
      });
      assert.deepEqual(mounted,{open:0,requests:ids.fq,hostConnected:true},'replace retires active question and does not request');
      const pill=(await page.evaluateHandle(()=>window.__mse.root().querySelector('.pill'))).asElement();
      await pill.tap();await pill.dispose();
      await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in [data-mse=question-text]'));
      await settle();
      const view=await page.evaluate(()=>{
        const r=window.__mse.root(), panel=r.querySelector('.pop.in'), body=panel.querySelector('.pb');
        return {type:window.__mse.current()?.type,title:body.querySelector('[data-mse=question-text]')?.textContent,
          panelCount:r.querySelectorAll('.pop.in').length,bodyOverflow:body.scrollWidth>body.clientWidth+1,
          nativeCount:panel.querySelectorAll('[data-mse=native-controls]').length,
          description:!!body.querySelector('[data-mse=question-description]'),
          controls:panel.querySelectorAll('.mse-manual-editor').length,checked:[...document.querySelectorAll('.answer [type=checkbox],.answer [type=radio]')].filter(n=>n.checked).length};
      });
      assert.equal(view.type,type);assert.equal(view.title,item.label);assert.equal(view.panelCount,1);assert.equal(view.bodyOverflow,false);assert.ok(view.nativeCount<=1);assert.equal(view.checked,0);
      if(type==='description'){assert.equal(view.description,true);assert.equal(view.nativeCount,0);assert.equal(view.controls,0)}
      let action='inspect';
      if(item.edit==='native'){
        assert.equal(view.nativeCount,1);const button=(await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in [data-mse=native-controls]'))).asElement();
        await button.tap();await button.dispose();await settle();
        const focus=await page.evaluate(()=>!!document.activeElement?.closest('.formulation')||document.activeElement?.classList.contains('que'));
        assert.equal(focus,true);assert.equal(await page.locator('#flag').isChecked(),false);action='handoff';
      }else if(view.controls && ['select','matching','mixed'].includes(item.edit)){
        const before=await page.evaluate(()=>{
          const f=document.querySelector('.answer select');f.selectedIndex=1;f.dispatchEvent(new Event('change',{bubbles:true}));return f.value;
        });await settle();
        assert.equal(await page.evaluate(()=>window.__mse.root().querySelector('.pop.in [data-mse=manual-select]').value),before);action='host selection';
      }else if(view.controls && ['text','number','textarea'].includes(item.edit)){
        const val=item.edit==='number'?'4.5':'Local preference';
        const mirror=(await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in .mse-manual-editor'))).asElement();
        await mirror.fill(val);await mirror.dispose();await settle();
        assert.equal(await page.locator('.answer input,.answer textarea').first().inputValue(),val);action='manual text';
      }else if(['radio','checks'].includes(item.edit)){
        const row=(await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in .group > .ans'))).asElement();
        assert.ok(row);await row.tap();await row.dispose();await settle();assert.equal(await page.locator('.answer input').first().isChecked(),true);action='manual choice';
      }
      await page.waitForTimeout(330);
      const n=await page.evaluate(()=>window.__mse.root().querySelectorAll('.pop.out').length);
      assert.equal(n,0);assert.deepEqual(errors,[]);assert.deepEqual(http,[url]);
      report.maxDialogs=Math.max(report.maxDialogs,view.panelCount);report.maxRetiredAfterWait=Math.max(report.maxRetiredAfterWait,n);
      report.cycles++;report.types[type]=(report.types[type]||0)+1;report.actions[action]=(report.actions[action]||0)+1;summary();
      if(index%17===0)console.log(JSON.stringify({engine,cycles:index,seconds:report.elapsedSeconds}));
      const remaining=seconds*1000-(performance.now()-started);
      if(remaining>0&&interval)await page.waitForTimeout(Math.min(remaining,interval*1000));
    }
    report.finishedAt=new Date().toISOString();report.status='passed';summary();console.log(JSON.stringify(report));
  }catch(error){report.status='failed';report.invalid.push(String(error));summary();if(out)await page.screenshot({path:path.join(out,engine+'-session-failure.png')}).catch(()=>{});throw error;}
  finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
