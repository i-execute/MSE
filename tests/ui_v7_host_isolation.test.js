'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const target='https://example.org/course/view.php?id=17';
const fixture=`<!doctype html><html style="background:#fff;font:18px Georgia;color:#202020"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:24px}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px;background:#edf3f8;color:#18324b;padding:16px}.btn{display:block;color:white;background:#235c95;padding:12px 18px;font:18px Georgia;border-radius:4px}input:focus{outline:2px solid #0064aa}</style><h1>Local course design</h1><div class="row" id="row"><p>Course introduction</p><p>Foundations</p></div><button class="btn" id="btn">Continue reading</button><input id="input" placeholder="Your notes"></html>`;
const out=process.env.MSE_HOST_ISOLATION_EVIDENCE;
const palette=()=>{
 const n=x=>{const s=getComputedStyle(document.querySelector(x));return {display:s.display,color:s.color,bg:s.backgroundColor,font:s.fontFamily,size:s.fontSize,padding:s.padding,outline:s.outlineColor}};
 return {root:n('html'),row:n('#row'),btn:n('#btn'),input:n('#input')};
};
test('packaged shell leaves the host document grid, buttons and focused text field unchanged', {timeout:60000},async t=>{
 const name=process.env.SS_BROWSER||'chromium';
 const browser=await ({chromium,webkit})[name].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
 try{
  for(const platform of ['Desktop','Android','iOS'])await t.test(platform,async()=>{
   const dir=path.join(__dirname,'../Extensions',platform);
   const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
   const page=await browser.newPage({viewport:{width:430,height:932},deviceScaleFactor:3,hasTouch:true,isMobile:true,reducedMotion:'reduce'});
   const blocked=[];
   await page.route('**/*',r=>{if(r.request().url()===target)return r.fulfill({contentType:'text/html',body:fixture});blocked.push(new URL(r.request().url()).origin);return r.abort()});
   try{
    await page.goto(target);await page.locator('#input').focus();
    const before=await page.evaluate(palette);
    for(const entry of manifest.content_scripts){
      for(const file of entry.css||[])await page.addStyleTag({content:fs.readFileSync(path.join(dir,file),'utf8')});
      for(const file of entry.js||[])await page.addScriptTag({content:fs.readFileSync(path.join(dir,file),'utf8')});
    }
    await page.waitForFunction(()=>window.__mse&&window.__mse.root().querySelector('.pill'));
    await page.locator('#input').focus();
    assert.deepEqual(await page.evaluate(palette),before,'closed overlay must not alter host styles');
    await page.evaluate(()=>window.__mse.open());
    await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in'));
    await page.locator('#input').focus();
    assert.deepEqual(await page.evaluate(palette),before,'open overlay must not alter host styles');
    const shell=await page.evaluate(()=>{const n=window.__mse.root().querySelector('.pop.in');const s=getComputedStyle(n);return {background:s.backgroundColor,display:s.display,position:s.position,width:n.getBoundingClientRect().width}});
    assert.ok(shell.width>0);assert.equal(shell.position,'fixed');assert.match(shell.background,/rgb\((\d+), \1, \1\)/);
    if(out){fs.mkdirSync(out,{recursive:true});await page.screenshot({path:path.join(out,`${name}-${platform}-host.png`),scale:'device'});}
    console.log(JSON.stringify({name,platform,shell,attemptedOrigins:[...new Set(blocked)]}));
   }finally{await page.close()}
  });
 }finally{await browser.close()}
});
