'use strict';

const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {createWorkspace}=require('./lib/native_field_workspace');
const fixtures=require('./fixtures/neutral-recorded-shapes.json');

(async()=>{
  const seconds=Number(process.env.MSE_SOAK_SECONDS||40),interval=Number(process.env.MSE_SOAK_INTERVAL||0);
  assert(seconds>0&&Number.isFinite(seconds)&&interval>=0&&Number.isFinite(interval));
  const {engine,platform,browser,page,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;if(out)fs.mkdirSync(out,{recursive:true});
  const dev=engine==='chromium'?await page.context().newCDPSession(page):null;
  const source=fixtures.flatMap(group=>Object.entries(group.forms).map(([type,html])=>({type,html,mode:group.mode})));
  const report={engine,platform,revision:process.env.MSE_FIXTURE_REV||null,version:browser.version(),started:new Date().toISOString(),targetSeconds:seconds,scope:'neutral replay of repository-owned archived attempt/review markup; no live service, no host page scripts',counts:{},cycles:0,resourceSamples:[],peakMounted:0,peakRetired:0,errors:[]};
  const started=performance.now();
  function save(){report.elapsedSeconds=Math.round(performance.now()-started)/1000;if(out)fs.writeFileSync(path.join(out,engine+'-archived-replay.json'),JSON.stringify(report,null,2));}
  async function sample(){
    if(!dev)return;
    await dev.send('HeapProfiler.collectGarbage');
    const dom=await dev.send('Memory.getDOMCounters');
    const per=await dev.send('Performance.getMetrics');
    const heap=per.metrics.find(m=>m.name==='JSHeapUsedSize')?.value??null;
    report.resourceSamples.push({cycle:report.cycles,documents:dom.documents,nodes:dom.nodes,listeners:dom.jsEventListeners,heapBytes:heap});
  }
  try{
    if(dev)await dev.send('Performance.enable');
    await page.addStyleTag({content:'.accesshide,.visually-hidden{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip-path:inset(50%)}.answer.table-reboot,.answer.table-reboot select{display:revert}.dragplaceholder{display:none}'});
    while(performance.now()-started<seconds*1000){
      const it=source[report.cycles%source.length];const n=report.cycles+1;
      await page.evaluate(async({html,n})=>{const target=document.querySelector('#fixture');target.innerHTML=html;target.firstElementChild.id='question-1-'+n;await Promise.all([...target.querySelectorAll('img')].map(i=>i.decode().catch(()=>{})));window.__mse.open();},{html:it.html,n});
      await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in [data-mse=question-text]'));await settle();
      const mounted=await page.evaluate(()=>{const root=window.__mse.root(),view=root.querySelector('.pop.in .pb');return {type:window.__mse.current().type,pop:root.querySelectorAll('.pop.in').length,title:!!view.querySelector('[data-mse=question-text]').textContent,overflow:view.scrollWidth>view.clientWidth+1,source:document.querySelector('#fixture .que').id,
        photos:view.querySelectorAll('[data-mse=field-art] canvas').length,menus:[...view.querySelectorAll('[data-mse=manual-select]')].map(n=>n.disabled),edit:view.querySelector('[data-mse=manual-input]')?.readOnly??null};});
      assert.equal(mounted.type,it.type);assert.equal(mounted.pop,1);assert.equal(mounted.title,true);assert.equal(mounted.overflow,false);assert.equal(mounted.source,'question-1-'+n);
      report.peakMounted=Math.max(report.peakMounted,mounted.pop);
      if(it.type==='match'){assert.equal(mounted.photos,5);assert.deepEqual(mounted.menus,Array(5).fill(it.mode==='review'));}
      if(it.type==='shortanswer')assert.equal(mounted.edit,it.mode==='review');
      if(out&&n<=10&&(it.type==='match'||it.type==='multichoice'))await page.screenshot({path:path.join(out,engine+'-'+it.mode+'-'+it.type+'.png'),animations:'disabled'});
      await page.evaluate(()=>{window.__mse.close();document.querySelector('#fixture').replaceChildren();});await page.waitForTimeout(330);
      const retired=await page.evaluate(()=>window.__mse.root().querySelectorAll('.pop').length);
      assert.equal(retired,0);report.peakRetired=Math.max(retired,report.peakRetired);
      assert.deepEqual(errors,[]);assert.deepEqual(http,[url]);
      report.counts[it.mode+':'+it.type]=(report.counts[it.mode+':'+it.type]||0)+1;report.cycles++;
      if(report.cycles%10===0)await sample();
      save();if(report.cycles%20===0)console.log(JSON.stringify({engine,cycles:report.cycles,seconds:report.elapsedSeconds}));
      const remaining=seconds*1000-(performance.now()-started);if(remaining>0&&interval)await page.waitForTimeout(Math.min(remaining,interval*1000));
    }
    const a=report.resourceSamples;
    if(a.length>=10){
      const warm=a[2],end=a.at(-1),delta={nodes:end.nodes-warm.nodes,listeners:end.listeners-warm.listeners,heapBytes:end.heapBytes-warm.heapBytes,documents:end.documents-warm.documents};report.resourceDelta=delta;
      assert(delta.documents<=2&&delta.nodes<=300&&delta.listeners<=75&&delta.heapBytes<10*1024*1024,'Unexpected retained resources after GC: '+JSON.stringify(delta));
    }
    report.finished=new Date().toISOString();report.status='passed';save();console.log(JSON.stringify({engine,status:report.status,cycles:report.cycles,elapsedSeconds:report.elapsedSeconds,resourceDelta:report.resourceDelta||null}));
  }catch(e){report.status='failed';report.errors.push(String(e));save();if(out)await page.screenshot({path:path.join(out,engine+'-replay-failed.png')}).catch(()=>{});throw e;}finally{if(dev)await dev.detach();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
