'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { presentationBlock } = require('./lib/core_visual_fixture');
const engine = process.env.SS_BROWSER || 'chromium';
const bundle = path.join(__dirname, '../Extensions/Android/content.js');
const moduleSource = presentationBlock(fs.readFileSync(bundle, 'utf8'), 'var shellCoreArt =');
const url = 'https://example.org/mod/quiz/attempt.php';
const doc = fs.readFileSync(path.join(__dirname, 'fixtures/ui/mobile-practice.html'),'utf8');
const devices = [
  {name:'phone-compact',width:360,height:800,dpr:3},
  {name:'phone-wide',width:412,height:915,dpr:2.625},
  {name:'phone-landscape',width:873,height:393,dpr:2.75}
];
const evidence = process.env.MSE_ANDROID_TOUCH_EVIDENCE;
const getState = page => page.evaluate(() => {
  const ui = window.__mse, p = ui.root().querySelector('.pill'), r = p.getBoundingClientRect();
  const panel = ui.root().querySelector('.pop:not(.out)'), a = panel && panel.getBoundingClientRect(), vv = visualViewport;
  const box = b => b && ({x:b.x,y:b.y,w:b.width,h:b.height,right:b.right,bottom:b.bottom});
  return {x:r.x+r.width/2,y:r.y+r.height/2,pill:box(r),panel:box(a),opened:p.getAttribute('aria-expanded')==='true',drag:p.classList.contains('dragging'),saved:localStorage.getItem('mse.pos'),top:p.style.top,left:p.style.left,viewport:{x:vv.offsetLeft,y:vv.offsetTop,w:vv.width,h:vv.height}};
});
const inside = (r,v) => r && r.x>=v.x-1 && r.y>=v.y-1 && r.right<=v.x+v.w+1 && r.bottom<=v.y+v.h+1;
async function setup(browser, profile, stored) {
  const context = await browser.newContext({viewport:{width:profile.width,height:profile.height},isMobile:true,hasTouch:true,deviceScaleFactor:profile.dpr,serviceWorkers:'block',reducedMotion:'reduce'});
  const page = await context.newPage(), requests = [], errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/*', route => {
    requests.push(route.request().url());
    return route.request().url() === url ? route.fulfill({contentType:'text/html',body:doc}):route.abort();
  });
  await page.goto(url);
  if(stored) await page.evaluate(v=>localStorage.setItem('mse.pos',JSON.stringify(v)),stored);
  await page.evaluate(()=>{window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false,status:()=>({})};});
  await page.addScriptTag({content:moduleSource});
  await page.waitForFunction(()=>!!window.__mse);
  return {page,context,errors,requests};
}
const pointer = (page,type,init) => page.evaluate(([t,i])=>{
  const p=window.__mse.root().querySelector('.pill');
  p.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,pointerType:'touch',button:0,...i}));
},[type,init]);
const contact = (s,id,init={}) => ({pointerId:id,clientX:s.x,clientY:s.y,isPrimary:true,...init});
function assertFresh(s) {
  assert.equal(s.drag,false,'launcher no longer dragging');
  assert.equal(s.opened,false,'unexpected activation');
}
async function capture(page,name) {
  if(!evidence) return;
  fs.mkdirSync(evidence,{recursive:true});
  await page.screenshot({path:path.join(evidence,name+'.png'),animations:'disabled',scale:'device'});
}

test('Android launcher pointer ownership, interruption, reset, keyboard and touch', {timeout:140000},async t=>{
  const browser=await ({chromium,webkit})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  try {
    for(const device of devices) await t.test(device.name,async()=>{
      const {page,context,errors,requests}=await setup(browser,device);
      try {
        let s=await getState(page); assertFresh(s);
        assert.ok(inside(s.pill,s.viewport));
        await page.mouse.click(s.x,s.y,{button:'right'});
        assertFresh(await getState(page));
        await page.mouse.click(s.x,s.y,{button:'middle'});
        assertFresh(await getState(page));
        await pointer(page,'pointerdown',contact(s,11,{isPrimary:false}));
        assertFresh(await getState(page));
        const first=contact(s,11),second=contact(s,12,{clientX:s.x-16,isPrimary:false});
        await pointer(page,'pointerdown',first);
        await pointer(page,'pointerdown',second);
        await pointer(page,'pointermove',{...second,clientX:s.x-64});
        await pointer(page,'pointerup',second);
        let live=await getState(page);
        assert.ok(live.drag&&!live.opened,'secondary finger cannot end or redirect primary interaction');
        assert.equal(live.x,s.x);
        await pointer(page,'pointermove',{...first,clientX:s.x-60,clientY:s.y-70});
        const dragged=await getState(page);
        assert.ok(dragged.x<s.x-50&&dragged.y<s.y-50);
        await pointer(page,'pointercancel',first);
        const cancelled=await getState(page);assertFresh(cancelled);
        assert.equal(cancelled.saved,null);
        assert.equal(cancelled.x,s.x);assert.equal(cancelled.y,s.y);
        await pointer(page,'pointerdown',first);
        await pointer(page,'lostpointercapture',first);
        await pointer(page,'pointerup',first);
        assertFresh(await getState(page));
        await pointer(page,'pointerdown',first);
        await page.evaluate(()=>dispatchEvent(new Event('blur')));
        await pointer(page,'pointerup',first);
        assertFresh(await getState(page));
        await page.touchscreen.tap(s.x,s.y);
        await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in'));
        live=await getState(page);
        assert.ok(inside(live.panel,live.viewport));
        await capture(page,engine+'-'+device.name+'-panel');
        await page.touchscreen.tap(live.x,live.y);
        await page.waitForFunction(()=>!window.__mse.root().querySelector('.pop:not(.out)'));
        await page.evaluate(()=>window.__mse.root().querySelector('.pill').focus());
        await page.keyboard.press('Enter');
        assert.ok((await getState(page)).opened,'keyboard activation still available');
        await page.keyboard.press('Escape');
        assertFresh(await getState(page));
        assert.deepEqual(errors,[]); assert.deepEqual(requests,[url]);
      }finally{await context.close();}
    });
    await t.test('reject invalid positional preference',async()=>{
      for(const saved of [{x:40,y:'not a coordinate'},{x:-1,y:null},{x:1e2}]){
        const {page,context}=await setup(browser,devices[0],saved);
        try{
          const s=await getState(page);
          assertFresh(s);assert.ok(inside(s.pill,s.viewport));
          assert.ok(Math.abs((s.viewport.w-12-22)-s.x)<1&&Math.abs((s.viewport.h-76+22)-s.y)<1,'corrupt coordinates discarded together: '+JSON.stringify(s));
        }finally{await context.close();}
      }
    });
  }finally{await browser.close();}
});
test('Chromium trusted touch drag, secondary contact, cancellation, reload and rotation', {skip:engine!=='chromium',timeout:45000}, async()=>{
  const browser=await chromium.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const device=devices[1], {page,context,requests,errors}=await setup(browser,device);
  const cdp=await context.newCDPSession(page);
  try{
    const dispatch=(type,points=[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(p=>({x:p.x,y:p.y,id:p.id,radiusX:2,radiusY:2,force:1}))});
    const s=await getState(page);
    const a={x:s.x-5,y:s.y,id:1}, b={x:s.x+5,y:s.y,id:2};
    const moved={...a,x:a.x-62,y:a.y-71};
    await page.evaluate(()=>{
      window.touchProof=[];
      const p=window.__mse.root().querySelector('.pill');
      for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']){
        p.addEventListener(type, ev=>window.touchProof.push([ev.type,ev.isTrusted,ev.isPrimary,ev.pointerId]));
      }
    });
    await dispatch('touchStart',[a]);await dispatch('touchStart',[a,b]);
    await dispatch('touchMove',[moved,b]);
    const d=await getState(page);assert.ok(d.drag&&d.x<s.x-50&&d.y<s.y-60&&!d.opened);
    await dispatch('touchCancel');
    const interrupted=await getState(page);assertFresh(interrupted);
    assert.equal(interrupted.saved,null);assert.equal(interrupted.x,s.x);assert.equal(interrupted.y,s.y);
    await dispatch('touchStart',[a]);await dispatch('touchMove',[moved]);await dispatch('touchEnd');
    let placed=await getState(page);
    assertFresh(placed);assert.ok(placed.saved);assert.ok(Math.abs((s.x-62)-placed.x)<1.1);assert.ok(Math.abs((s.y-71)-placed.y)<1.1);
    const proof=await page.evaluate(()=>window.touchProof);
    assert.ok(proof.filter(e=>e[0]==='pointerdown').some(e=>e[1]&&!e[2]),JSON.stringify(proof));
    assert.ok(proof.some(e=>e[0]==='pointercancel'&&e[1]&&e[2]));
    assert.ok(proof.some(e=>e[0]==='pointerup'&&e[1]&&e[2]));
    await page.reload();await page.addScriptTag({content:moduleSource});await page.waitForFunction(()=>!!window.__mse);
    const restored=await getState(page);
    assert.equal(placed.x,restored.x);assert.equal(placed.y,restored.y);
    await page.setViewportSize({width:device.height,height:device.width});
    await page.waitForFunction(()=>window.__mse.root().querySelector('.pill').getBoundingClientRect().bottom<=innerHeight);
    const turned=await getState(page);assertFresh(turned);assert.ok(inside(turned.pill,turned.viewport));
    await page.touchscreen.tap(turned.x,turned.y);await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in'));
    const open=await getState(page);assert.ok(inside(open.panel,open.viewport));assert.deepEqual(errors,[]);assert.deepEqual(requests,[url,url]);
    if(evidence) fs.writeFileSync(path.join(evidence,'trusted-touch.json'),JSON.stringify({engine:browser.version(),device,initial:s,dragged:d,cancelled:interrupted,restored,rotated:turned,proof},null,2));
  }finally{await context.close();await browser.close();}
});
test('Secondary touch outside an open panel does not dismiss it or turn a two-finger gesture into a tap', {skip:engine!=='chromium',timeout:45000}, async()=>{
  const browser=await chromium.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const {page,context}=await setup(browser,devices[0]);
  const cdp=await context.newCDPSession(page);
  try{
    const send=(type,points=[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(p=>({x:p.x,y:p.y,id:p.id,radiusX:2,radiusY:2,force:1}))});
    const s=await getState(page);
    const first={id:1,x:s.x-5,y:s.y},other={id:2,x:15,y:90};
    await send('touchStart',[first]);await send('touchStart',[first,other]);await send('touchEnd');
    let after=await getState(page);assertFresh(after);
    await page.touchscreen.tap(s.x,s.y);await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in'));
    const pos=await page.evaluate(()=>{const e=window.__mse.root().querySelector('.mse-question-text'),r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:3};});
    await send('touchStart',[pos]);await send('touchStart',[pos,other]);await send('touchCancel');
    after=await getState(page);assert.ok(after.opened,'a second contact on the Moodle surface is not an outside tap');
    await page.touchscreen.tap(other.x,other.y);
    assertFresh(await getState(page));
  }finally{await context.close();await browser.close();}
});
test('Repeated header presses navigate once without undoing their route', {timeout:30000}, async()=>{
  const browser=await ({chromium,webkit})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const {page,context}=await setup(browser,devices[0]);
  try{
    const s=await getState(page);await page.touchscreen.tap(s.x,s.y);
    await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in'));
    const action=async key=>{
      const r=await page.evaluate(k=>{const n=window.__mse.root().querySelector('.pop:not(.out) [data-mse="'+k+'"]');const r=n.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};},key);
      await page.mouse.dblclick(r.x,r.y);await page.waitForTimeout(140);
    };
    await action('settings-gear');assert.equal(await page.evaluate(()=>window.__mse.getRoute()),'gateway');
    await action('back-btn');assert.equal(await page.evaluate(()=>window.__mse.getRoute()),'answers');
    await action('profile-btn');assert.equal(await page.evaluate(()=>window.__mse.getRoute()),'profile');
  }finally{await context.close();await browser.close();}
});
