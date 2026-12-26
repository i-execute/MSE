'use strict';

const test=require('node:test');const assert=require('node:assert/strict');const path=require('node:path');const fs=require('node:fs');const {createWorkspace}=require('./lib/native_field_workspace');const {questionTypes}=require('./lib/native_question_fixtures');const types=require('../Server/layer1-question-types.json').moodle_core_5_3;

const runSeconds=Number(process.env.MSE_V7_READER_SECONDS||0),dwellMs=Number(process.env.MSE_V7_READER_DWELL_MS||0);
assert(Number.isFinite(runSeconds)&&runSeconds>=0&&Number.isFinite(dwellMs)&&dwellMs>=0);

test('all 17 question UI types retain their current page, visible controls and host values across six mobile reading conditions',{timeout:Math.max(240000,runSeconds*1000+240000)},async()=>{
 const {engine,platform,browser,page,settle,errors,http,url}=await createWorkspace();const out=process.env.MSE_V7_SCHEMA_EVIDENCE;if(out)fs.mkdirSync(out,{recursive:true});
 const full=engine==='webkit'?[430,932]:[412,915],land=engine==='webkit'?[814,380]:[863,360];
 const settings=[['full',...full,'ru','ltr',1,'light','no-preference','none','Выберите подходящий макет.'],['compact',320,568,'ru','ltr',1,'light','reduce','none','Предварительный просмотр для очень узкого экрана.'],['landscape',...land,'en','ltr',1,'dark','reduce','none','Review the reading layout in landscape.'],['rtl-zoom',390,744,'ar','rtl',2,'light','reduce','none','اختر تنسيق العرض الذي تفضله.'],['long-cjk',360,740,'ja','ltr',1,'dark','no-preference','none','表示形式を選択してください。'+'読みやすさを確認'.repeat(9)],['contrast',...full,'ru','ltr',1,'dark','reduce','active','Проверьте контрастный режим.']];
 const report={engine,platform,revision:process.env.MSE_FIXTURE_REV||null,version:browser.version(),started:new Date().toISOString(),durationTargetSeconds:runSeconds,completedRounds:0,scope:'neutral local question presentation; actual host controls; emulated viewport/media/zoom; not a native device test',modes:[],cases:[]};
 const start=performance.now();
 const save=()=>{report.elapsedSeconds=(performance.now()-start)/1000;if(out)fs.writeFileSync(path.join(out,engine+'-reader-conditions.json'),JSON.stringify(report,null,2));};
 try{
  do{
  const round=report.completedRounds+1;
  for(const [name,width,height,lang,dir,zoom,scheme,motion,colors,intro] of settings){
   await page.evaluate(()=>window.__mse.close());await page.setViewportSize({width,height});await page.emulateMedia({colorScheme:scheme,reducedMotion:motion,forcedColors:colors});await page.evaluate(({lang,dir,zoom})=>{document.documentElement.lang=lang;document.documentElement.dir=dir;document.documentElement.style.zoom=String(zoom);},{lang,dir,zoom});await page.waitForTimeout(130);
   const media=await page.evaluate(()=>({color:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',motion:matchMedia('(prefers-reduced-motion: reduce)').matches?'reduce':'no-preference',forced:matchMedia('(forced-colors: active)').matches,zoom:getComputedStyle(document.documentElement).zoom,dpr:devicePixelRatio}));if(round===1)report.modes.push({name,width,height,lang,dir,zoom,color:scheme,motion,requestedForced:colors,observed:media});
   assert.deepEqual([media.color,media.motion,media.forced,Number(media.zoom)],[scheme,motion,colors==='active',zoom]);
   for(const type of types){
    const item=questionTypes[type];assert(item);const before=await page.evaluate(({type,body,label,intro})=>{
     window.__mse.close();const f=document.querySelector('#fixture');f.innerHTML='<section id="question-1-1" data-qtype="'+type+'" class="que"><div class="formulation"><div class="qtext"></div><div class="answer">'+body+'</div></div></section>';f.querySelector('.qtext').textContent=intro+' '+label;
     const snapshot=()=>Array.from(f.querySelectorAll('input,textarea,select'),n=>[n.tagName,n.type,n.value,n.checked??null]);const a=snapshot();window.__mse.open();return a;
    },{type,body:item.body,label:item.label,intro});await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in [data-mse=question-text]'));await settle();
    const fact=await page.evaluate(()=>{const root=window.__mse.root(),p=root.querySelector('.pop.in'),b=p.querySelector('.pb'),t=b.querySelector('[data-mse=question-text]'),bound=b.getBoundingClientRect();const rows=[...b.querySelectorAll('.group > .ans,.mse-manual-editor,[data-mse=native-controls]')];return {type:window.__mse.current().type,title:t.textContent,activePanels:root.querySelectorAll('.pop.in').length,titles:b.querySelectorAll('[data-mse=question-text]').length,flow:b.scrollWidth<=b.clientWidth+1&&t.scrollWidth<=t.clientWidth+1,rowsInside:rows.every(r=>{const x=r.getBoundingClientRect();return x.width>0&&x.height>0&&x.left>=bound.left-2&&x.right<=bound.right+2}),fields:b.querySelectorAll('.mse-manual-editor').length,choices:b.querySelectorAll('.ans[aria-pressed]').length,fallback:!!b.querySelector('[data-mse=native-controls]'),info:!!b.querySelector('[data-mse=question-description]'),source:Array.from(document.querySelectorAll('#fixture input,#fixture textarea,#fixture select'),n=>[n.tagName,n.type,n.value,n.checked??null])};});
    const checks={type:fact.type===type,title:fact.title===intro+' '+item.label,one:fact.activePanels===1&&fact.titles===1,flow:fact.flow,validRows:fact.rowsInside,source:JSON.stringify(fact.source)===JSON.stringify(before),surface:item.edit==='native'?fact.fallback&&!fact.fields&&!fact.choices:item.edit==='description'?fact.info&&!fact.fields&&!fact.choices:['radio','checks'].includes(item.edit)?fact.choices>0:fact.fields>0};
    report.cases.push({round,mode:name,type,checks,flow:fact.flow,fieldCount:fact.fields,choiceCount:fact.choices,contentLength:fact.title.length});
    if(out && (round===1 && ['match','multianswer'].includes(type)&&['compact','rtl-zoom','long-cjk','contrast'].includes(name)||Object.values(checks).includes(false)))await page.screenshot({path:path.join(out,engine+'-reader-'+name+'-'+type+'.png'),animations:'disabled'});
    if(dwellMs)await page.waitForTimeout(dwellMs);
   }
   if(runSeconds)save();
  }
  report.completedRounds++;
  }while(performance.now()-start<runSeconds*1000);
  const failures=report.cases.filter(c=>Object.values(c.checks).includes(false));report.failures=failures.length;assert.equal(report.cases.length,102*report.completedRounds);assert.deepEqual(failures,[]);assert.deepEqual(errors,[]);assert.deepEqual(http,[url]);report.status='passed';
 }finally{save();await browser.close();}
});
