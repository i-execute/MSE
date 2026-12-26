'use strict';

const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const {presentationBlock}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',url='https://example.org/course/view.php';
const tick=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
test('the optional diagnostics close control remains reachable when a long course transforms its document root',{timeout:75000},async t=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const p=await b.newPage({...devices['iPhone 14 Pro Max'],viewport:{width:430,height:740}}),out=[],errors=[],problems=[];
  try{
    p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{height:4000px;margin:0}</style><p>Local course page</p>'});out.push(r.request().url());return r.abort();});
    await p.goto(url);const src=fs.readFileSync(path.join(__dirname,'../Extensions',engine==='webkit'?'iOS/mse.user.js':'Desktop/content.js'),'utf8'),mod=presentationBlock(src,'var debugCoreArt =').replace('    win.__ssDebugOpen = open;','    win.localPanel = panel;\n    win.__ssDebugOpen = open;');
    await p.evaluate(()=>{
      const track=window.geometryObservers={listeners:new Set(),attribute:0,ends:0};
      for(const [id,target] of [['window',window],['viewport',window.visualViewport]]){
        if(!target)continue;
        const add=target.addEventListener.bind(target),remove=target.removeEventListener.bind(target);
        target.addEventListener=function(type,fn,opts){if(type==='scroll'||type==='resize')track.listeners.add(id+':'+type);return add(type,fn,opts);};
        target.removeEventListener=function(type,fn,opts){if(type==='scroll'||type==='resize')track.listeners.delete(id+':'+type);return remove(type,fn,opts);};
      }
      const Native=window.MutationObserver;class Guarded{constructor(cb){this.inner=new Native(cb);}observe(n,o){if(n===document.documentElement&&o.attributes)track.attribute++;this.inner.observe(n,o);}disconnect(){track.ends++;this.inner.disconnect();}}
      window.MutationObserver=Guarded;
    });
    await p.addScriptTag({content:mod});assert.deepEqual(await p.evaluate(()=>[geometryObservers.listeners.size,geometryObservers.attribute]),[0,0]);await p.evaluate(()=>{window.scrollTo(0,1100);document.documentElement.style.transform='translateZ(0)';});
    await tick(p);await p.evaluate(()=>__ssDebugOpen());
    for(const [w,h,scroll,transform] of [[430,740,1100,'translateZ(0)'],[430,510,1100,'translateZ(0)'],[932,280,1500,'translateZ(0)'],[932,430,700,'translateZ(0)'],[430,740,1100,'translateZ(0)'],[430,740,1100,'translate(14px,10px) scale(.8)'],[430,740,1100,'scale(1.25)'],[430,740,1100,'none']]){
      await p.setViewportSize({width:w,height:h});await p.evaluate(([top,m])=>{document.documentElement.style.transform=m;window.scrollTo(0,top);},[scroll,transform]);await tick(p);
      const data=await p.evaluate(()=>{const v=visualViewport,close=localPanel.querySelector('[aria-label=Close]').getBoundingClientRect(),panel=localPanel.getBoundingClientRect();return {close:[close.x,close.y,close.right,close.bottom],panel:[panel.x,panel.y,panel.right,panel.bottom],viewport:[v.offsetLeft,v.offsetTop,v.offsetLeft+v.width,v.offsetTop+v.height],scroll:scrollY,scale:v.scale};});
      const [x,y,r,d]=data.close,[x0,y0,r0,d0]=data.viewport;
      const [px,py,pr,pd]=data.panel;
      if(x<x0-1||y<y0-1||r>r0+1||d>d0+1||px<x0-1||py<y0-1||pr>r0+1||pd>d0+1||(r-x)*data.scale<43||(d-y)*data.scale<43||(transform==='scale(1.25)'&&r-x<54))problems.push({w,h,...data});t.diagnostic(w+'x'+h+' scroll='+data.scroll+' close='+data.close.join(','));
    }
    const center=await p.evaluate(()=>{const r=localPanel.querySelector('[aria-label=Close]').getBoundingClientRect(),v=visualViewport;return [(r.x+r.width/2-v.offsetLeft)*v.scale,(r.y+r.height/2-v.offsetTop)*v.scale];});
    await p.touchscreen.tap(...center);await p.waitForFunction(()=>!__ssDebugState().visible);
    assert.deepEqual(await p.evaluate(()=>[geometryObservers.listeners.size,geometryObservers.attribute,geometryObservers.ends]),[0,1,1]);
    assert.deepEqual(problems,[]);assert.deepEqual(errors,[]);assert.deepEqual(out,[]);
  }finally{await b.close();}
});
