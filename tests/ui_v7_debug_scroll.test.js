'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',url='https://example.org/course/view.php';
const tick=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
test('scrolling optional fullscreen diagnostics must not displace the underlying course page',{timeout:75000},async t=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const p=await b.newPage({viewport:{width:430,height:740},screen:{width:430,height:932},deviceScaleFactor:3,hasTouch:true,isMobile:engine==='chromium'}),out=[],errors=[];
  try{
    p.setDefaultTimeout(7500);p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{height:9000px}b{position:fixed;top:24px}</style><b>Local course page</b>'});out.push(r.request().url());return r.abort();});
    await p.goto(url);await p.evaluate(()=>{window.scrollTo(0,1200);class Sample{static get supportedEntryTypes(){return ['resource'];}constructor(cb){window.showTestEntries=()=>cb({getEntries:()=>Array.from({length:90},()=>({entryType:'resource',startTime:performance.now()+1,duration:1,transferSize:15,responseStatus:200,initiatorType:'fetch'}))});}observe(){}disconnect(){}};window.PerformanceObserver=Sample;});
    const src=fs.readFileSync(path.join(__dirname,'../Extensions',engine==='webkit'?'iOS/mse.user.js':'Desktop/content.js'),'utf8'),mod=presentationBlock(src,'var debugCoreArt =').replace('    win.__ssDebugOpen = open;','    win.localPanel = panel;\n    win.__ssDebugOpen = open;');
    await p.addScriptTag({content:mod});await p.evaluate(()=>__ssDebugOpen());await tick(p);
    const cases=[];
    async function wheel(label,target,dy,bound){
      const xy=await p.evaluate(([target,bound])=>{const area=localPanel.querySelector('.body'),el=localPanel.querySelector(target);if(bound==='top')area.scrollTop=0;else if(bound==='bottom')area.scrollTop=area.scrollHeight;const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,window.scrollY,area.scrollTop,area.scrollHeight-area.clientHeight];},[target,bound]);
      await p.mouse.move(xy[0],xy[1]);await p.mouse.wheel(0,dy);await p.waitForTimeout(300);
      const after=await p.evaluate(()=>[window.scrollY,localPanel.querySelector('.body').scrollTop]);cases.push({label,hostBefore:xy[2],hostAfter:after[0],panelBefore:xy[3],panelAfter:after[1],panelMax:xy[4]});return {xy,after};
    }
    await wheel('short overview body','.body',600,'top');
    await wheel('header reserve','.head',650,'top');
    await p.evaluate(()=>{[...localPanel.querySelectorAll('.tabs button')].find(x=>x.textContent==='Traffic').click();showTestEntries();});
    await p.waitForFunction(()=>localPanel.querySelectorAll('.entry').length>=50);await tick(p);
    const mid=await wheel('scroll inside long list','.body',400,'top');assert.ok(mid.xy[4]>900);assert.ok(mid.after[1]>mid.xy[3]+50,'list itself scrolls');
    await wheel('bottom boundary','.body',700,'bottom');
    await wheel('top boundary','.body',-700,'top');
    if(engine==='chromium'){
      const cdp=await p.context().newCDPSession(p);
      const xy=await p.evaluate(()=>{const a=localPanel.querySelector('.body');a.scrollTop=a.scrollHeight;const r=a.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height*.66,scrollY,a.scrollTop];});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:xy[0],y:xy[1]}]});
      for(let d=20;d<=160;d+=20){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:xy[0],y:xy[1]-d}]});await p.waitForTimeout(20);}
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(350);
      cases.push({label:'mobile trusted swipe at lower bound',hostBefore:xy[2],hostAfter:await p.evaluate(()=>scrollY)});
      await cdp.detach();
    }
    const beforeClose=await p.evaluate(()=>window.scrollY);await p.evaluate(()=>__ssDebugHide());await p.mouse.move(150,300);await p.mouse.wheel(0,400);await p.waitForTimeout(300);
    assert.ok(await p.evaluate(y=>window.scrollY>y+50,beforeClose),'native page scrolling restored after close');t.diagnostic(JSON.stringify(cases));for(const c of cases)assert.ok(Math.abs(c.hostAfter-c.hostBefore)<=1,c.label+' leaked '+(c.hostAfter-c.hostBefore)+'px to the page');
    assert.deepEqual(out,[]);assert.deepEqual(errors,[]);
  }finally{await b.close();}
});
