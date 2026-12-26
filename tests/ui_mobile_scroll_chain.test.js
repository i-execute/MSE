'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'chromium';
const target='http://127.0.0.1:49157/mod/quiz/attempt.php';
const doc=fs.readFileSync(path.join(__dirname,'fixtures/ui/mobile-practice.html'),'utf8');
const source=presentationBlock(fs.readFileSync(path.join(__dirname,'../Extensions/Android/content.js'),'utf8'),'var shellCoreArt =');
test('Local long-list panel contains scroll at the boundary without selecting an answer during the gesture',{timeout:60000},async()=>{
  const browser=await ({chromium,webkit})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  try {
    const context=await browser.newContext({viewport:{width:360,height:800},deviceScaleFactor:3,isMobile:engine==='chromium',hasTouch:engine==='chromium',serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(), requests=[];
    await context.route('**/*',r=>{requests.push(r.request().url());return r.request().url()===target?r.fulfill({contentType:'text/html;charset=utf-8',body:doc}):r.abort();});
    await page.goto(target);
    await page.evaluate(()=>{
      const group=document.querySelector('.answer');group.replaceChildren();document.body.style.minHeight='250vh';
      for(let i=1;i<=30;i++){
        const row=document.createElement('div'),input=document.createElement('input'),label=document.createElement('label');
        input.type='radio';input.name='q1:1_answer';input.id='option'+i;input.value=String(i);
        label.htmlFor=input.id;label.textContent='Entry '+String(i).padStart(2,'0')+' for your outline';
        row.append(input,label);group.append(row);
      }
      window.localChanges=0;
      group.addEventListener('change',()=>window.localChanges++);
      window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false,status:()=>({})};
    });
    await page.addScriptTag({content:source});
    await page.evaluate(()=>window.__mse.open());
    await page.waitForFunction(()=>window.__mse.root().querySelectorAll('.pop.in .ans').length===30);
    async function read(){return page.evaluate(()=>{
      const root=window.__mse.root(),p=root.querySelector('.pop.in'),sc=p.querySelector('.pb'),r=sc.getBoundingClientRect();
      const safe=[...p.querySelectorAll('.ans')].map((n,i)=>{const a=n.getBoundingClientRect(),x=Math.round(a.left+a.width/2),y=Math.round(a.top+a.height/2);
        return a.top>=r.top+2 && a.bottom<=r.bottom-2 && root.getRootNode().elementFromPoint(x,y)?.closest('.ans')===n?{index:i+1,x,y}:null;}).filter(Boolean);
      return{page:scrollY,y:sc.scrollTop,max:sc.scrollHeight-sc.clientHeight,safe,checked:document.querySelector('.answer input:checked')?.value??null,changes:window.localChanges,policy:getComputedStyle(sc).overscrollBehaviorY,x:(r.left+r.right)/2,top:r.top,height:r.height};
    });}
    async function settle(){let last='',count=0,state;for(let i=0;i<36;i++){state=await read();const k=state.y+'/'+state.page;if(k===last&&++count>=3)return state;if(k!==last)count=0;last=k;await page.waitForTimeout(70);}return state;}
    const cdp=engine==='chromium'?await context.newCDPSession(page):null;
    async function swipe(s){
      if(!cdp){await page.mouse.move(s.x,s.top+s.height/2);await page.mouse.wheel(0,200);return;}
      let y=s.top+s.height*.82;
      const send=(type,now)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:now==null?[]:[{x:s.x,y:now,id:2,radiusX:2,radiusY:2,force:1}]});
      await send('touchStart',y);
      for(let n=0;n<9;n++){y-=s.height*.065;await send('touchMove',y);await page.waitForTimeout(31);}
      await page.waitForTimeout(120);await send('touchEnd',null);
    }
    const first=await read();
    await swipe(first);
    const middle=await settle();
    assert.ok(middle.y>first.y+30&&middle.page===0,JSON.stringify(middle));
    assert.equal(middle.checked,null);assert.equal(middle.changes,0);
    const item=middle.safe[Math.floor(middle.safe.length/2)];assert.ok(item);
    if(cdp)await page.touchscreen.tap(item.x,item.y);else await page.mouse.click(item.x,item.y);
    await page.waitForFunction(id=>document.querySelector('.answer input:checked')?.value===String(id),item.index);
    assert.equal((await read()).changes,1);
    const redraw=await page.evaluate(index=>{
      const ui=window.__mse,root=ui.root(),nodes=()=>[...root.querySelectorAll('.pop.in .ans')],sc=()=>root.querySelector('.pop.in .pb');
      nodes()[index-1].focus({preventScroll:true});
      const before=sc().scrollTop;
      ui.onDumpQueueChange();
      const focused=root.getRootNode().activeElement;
      return {before,after:sc().scrollTop,choiceBefore:index,choiceAfter:nodes().indexOf(focused)+1,focusKey:focused?.getAttribute('data-mse'),changed:window.localChanges};
    },item.index);
    assert.ok(redraw.before>30&&Math.abs(redraw.before-redraw.after)<=1&&redraw.choiceBefore===redraw.choiceAfter&&redraw.changed===1,JSON.stringify(redraw));
    await page.evaluate(()=>{const b=window.__mse.root().querySelector('.pop.in .pb');b.scrollTop=b.scrollHeight;});
    const bottom=await settle();assert.ok(Math.abs(bottom.max-bottom.y)<2);
    await swipe(bottom);
    const end=await settle();
    assert.equal(end.checked,String(item.index));assert.equal(end.changes,1);
    assert.equal(end.page,0,JSON.stringify({input:cdp?'trusted CDP touch':'WebKit wheel',innerScroll:middle.y,outerScroll:end.page,overscroll:end.policy}));
    if(cdp){
      await page.mouse.move(end.x,end.top+end.height/2);await page.mouse.wheel(0,200);
      const wheel=await settle();assert.equal(wheel.page,0,JSON.stringify({input:'Chromium wheel',innerScroll:middle.y,outerScroll:wheel.page,overscroll:wheel.policy}));
    }
    const outside=await page.evaluate(()=>{
      const ui=window.__mse,root=ui.root(),input=document.querySelector('#option1'),old=root.querySelector('.pop.in .pb').scrollTop;
      input.focus({preventScroll:true});ui.onDumpQueueChange();
      const state={outerFocus:document.activeElement===input,before:old,after:root.querySelector('.pop.in .pb').scrollTop,changes:window.localChanges};
      ui.settings(true);state.gatewayTop=root.querySelector('.pop.in .pb').scrollTop;
      return state;
    });
    assert.ok(outside.outerFocus&&outside.before===outside.after&&outside.gatewayTop===0&&outside.changes===1,JSON.stringify(outside));
    assert.deepEqual(requests,[target]);
  }finally{await browser.close();}
});
