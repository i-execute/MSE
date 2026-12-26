'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',url='https://example.org/course/view.php';
const samples=[['ar','rtl','أين تفضّل تدوين الملاحظات؟',['دفتر مرقّم 12','Notes A-2']],['he','rtl','כיצד לתעד את ההערות?',['תצוגה 1','רשימה A\u20132']],['ja','ltr','ノートはどの形式で読みますか？',['一覧 1','グリッド 2']],['en','ltr','Which view would you like?',['List 1','Grid 2']]];
test('host language and writing mode do not move English brand and controls or alter multilingual question text',{timeout:90000},async t=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const evidence=process.env.MSE_IOS_EVIDENCE;if(evidence)fs.mkdirSync(evidence,{recursive:true});
  try{
    for(const entry of ['iOS/mse.user.js','Android/content.js','Desktop/content.js']){
      const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:932},reducedMotion:'reduce'}),out=[],errors=[];
      try{
        await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;color:#282725;background:#f4f3ef;font:17px/1.5 system-ui}header{background:#fff;border-bottom:1px solid #d6d5d0;padding:16px 24px}main{margin:34px 24px}h1{font-size:30px;margin:6px 0}</style><header>مساحة العمل</header><main><h1>إعدادات ورشة العمل</h1><p>اختر تنسيق ملاحظاتك.</p></main>'});out.push(r.request().url());return r.abort();});
        p.on('pageerror',e=>errors.push(e.message));await p.goto(url);assert.equal(await p.locator('header').textContent(),'مساحة العمل');
        await p.evaluate(()=>{window.MSEBridge={url:()=>'',key:()=>'',cachedCheck:()=>null,debugEnabled:()=>false,meta:()=>null,status:()=>({})};});
        await p.addScriptTag({content:instrumentShell(fs.readFileSync(path.join(__dirname,'../Extensions',entry),'utf8'))});
        await p.waitForFunction(()=>window.__coreVisualFixture);await p.evaluate(()=>__mse.open());
        for(const [lang,dir,question,options] of samples){
          const mode=lang==='ja'?'vertical-rl':'horizontal-tb';
          await p.evaluate(([lang,dir,mode,question,options])=>{document.documentElement.dir=dir;document.documentElement.lang=lang;document.documentElement.style.writingMode=mode;__coreVisualFixture.questions([{type:'multichoice',text:question,options}],0,false,null);},[lang,dir,mode,question,options]);
          await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
          const data=await p.evaluate(()=>{const root=__mse.root(),top=root.querySelector('.ph'),mark=top.querySelector('.mse-core-mark'),close=top.querySelector('[data-mse=panel-close]'),q=root.querySelector('.mse-question-text'),labels=[...root.querySelectorAll('.group .ans .lbl')],parent=document.documentElement;
            return {hostDir:getComputedStyle(parent).direction,hostMode:getComputedStyle(parent).writingMode,headerDir:getComputedStyle(top).direction,headerMode:getComputedStyle(top).writingMode,brandLeft:mark.getBoundingClientRect().right<=close.getBoundingClientRect().left,question:q.textContent,questionDir:getComputedStyle(q).direction,options:labels.map(n=>n.textContent),optionDirs:labels.map(n=>getComputedStyle(n).direction),overflow:root.querySelector('.pop').scrollWidth-root.querySelector('.pop').clientWidth};});
          assert.deepEqual(data,{hostDir:dir,hostMode:mode,headerDir:'ltr',headerMode:'horizontal-tb',brandLeft:true,question,questionDir:dir,options,optionDirs:options.map(s=>s==='Notes A-2'?'ltr':dir),overflow:0},entry+':'+lang);
          if(evidence&&entry.startsWith('iOS')&&lang==='ar')await p.screenshot({path:path.join(evidence,engine+'-rtl-course.png'),scale:'device'});
        }
        assert.deepEqual(out,[]);assert.deepEqual(errors,[]);t.diagnostic(entry+' 4 language and host-direction settings');
      }finally{await p.close();}
    }
  }finally{await b.close();}
});
