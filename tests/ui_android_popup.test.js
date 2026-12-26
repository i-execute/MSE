'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const dir=path.join(__dirname,'../Extensions/Android');
const origin='https://example.org';
const engine=process.env.SS_BROWSER||'chromium';
const evidence=process.env.MSE_ANDROID_POPUP_EVIDENCE;
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'};
test('Android popup keyboard submit, diagnostics, hit areas and local-only scope',{timeout:90000},async t=>{
  const browser=await ({chromium,webkit})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const devices=[{w:360,h:800,dpr:3},{w:412,h:915,dpr:2.625},{w:873,h:393,dpr:2.75}];
  try {
    for(const device of devices) await t.test(device.w+'x'+device.h,async()=>{
      const ctx=await browser.newContext({viewport:{width:device.w,height:device.h},isMobile:true,hasTouch:true,deviceScaleFactor:device.dpr,serviceWorkers:'block',reducedMotion:'reduce'}),page=await ctx.newPage();
      const errors=[],unexpected=[];
      await ctx.addInitScript(()=>{
        window.q={calls:[],writes:[],storage:{},getCnt:0};
        window.chrome=window.chrome||{};window.chrome.runtime={};
        window.chrome.storage={local:{get:(keys,done)=>{q.getCnt++;done(q.storage);},set:(obj,done)=>{q.writes.push(obj);Object.assign(q.storage,obj);done();}}};
        window.fetch=(url,opt)=>new Promise((resolve,reject)=>{
          const call={url,signal:opt.signal,finish:(ok,model)=>resolve({ok,status:ok?200:503,json:async()=>({name:'MSE',model})})};q.calls.push(call);
        });
      });
      page.on('pageerror',err=>errors.push(String(err)));
      await page.route('**/*',r=>{
        const url=new URL(r.request().url()),name=url.pathname.slice(1);
        if(url.origin!==origin||(!['popup.html','popup.css','popup.js','core-ui.js'].includes(name)&&!/^icons\/[\w.-]+\.(?:png|svg)$/.test(name))){unexpected.push(r.request().url());return r.abort();}
        return r.fulfill({contentType:mime[path.extname(name)],body:fs.readFileSync(path.join(dir,name)),headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'"}});
      });
      const snap=async label=>{if(evidence){fs.mkdirSync(evidence,{recursive:true});await page.screenshot({path:path.join(evidence,engine+'-'+device.w+'-'+label+'.png'),animations:'disabled',scale:'device'});}};
      try {
        await page.goto(origin+'/popup.html');
        const field=page.getByLabel('Gateway URL'),button=page.getByRole('button',{name:/check connection/i}),status=page.getByRole('status');
        await page.waitForFunction(()=>!document.querySelector('#gatewayUrl').disabled&&q.getCnt===1);
        assert.equal(await field.getAttribute('inputmode'),'url');assert.equal(await field.getAttribute('enterkeyhint'),'go');
        const described=await field.getAttribute('aria-describedby');assert.ok(described);
        assert.match((await page.locator('#'+described).innerText()).toLowerCase(),/quiz.*settings|settings.*quiz/);
        const box=await page.getByRole('link',{name:'Help'}).boundingBox();assert.ok(box.width>=44&&box.height>=44);
        await field.fill('invalid');
        await field.press('Enter');
        assert.equal(await field.getAttribute('aria-invalid'),'true');
        assert.match(await status.innerText(),/invalid/i);
        assert.equal(await page.locator('#deviceIdRow').isVisible(),false);
        assert.equal(await page.locator('#statusDot').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
        assert.deepEqual(await page.evaluate(()=>[q.calls.length,q.writes.length]),[0,0]);
        await snap('invalid');
        await field.fill('https://gateway.example.com');
        assert.notEqual(await field.getAttribute('aria-invalid'),'true');
        await field.press('Enter');
        assert.deepEqual(await page.evaluate(()=>q.calls.map(c=>c.url)),['https://gateway.example.com/health']);
        await field.press('Enter');assert.equal(await page.evaluate(()=>q.calls.length),1);
        await field.press('Tab');
        assert.equal(await page.evaluate(()=>q.calls[0].signal.aborted),false,'Leaving the unchanged URL must not cancel an in-flight check');
        await page.evaluate(()=>q.calls[0].finish(true,'Preview model'));
        await page.waitForFunction(()=>!document.querySelector('#btnCheck').disabled);
        assert.equal(await page.locator('#modelText').innerText(),'Preview model');
        assert.notEqual(await page.locator('#statusDot').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
        assert.deepEqual(await page.evaluate(()=>q.writes),[{mse_gateway_url:'https://gateway.example.com'}]);
        await snap('connected');
        if(engine==='chromium'){
          await page.emulateMedia({forcedColors:'active'});
          const colors=await page.locator('#statusDot').evaluate(e=>[getComputedStyle(e).backgroundColor,getComputedStyle(document.body).backgroundColor]);
          assert.notEqual(colors[0],colors[1],'Connected indicator should not disappear against forced Canvas');
          await page.emulateMedia({forcedColors:'none'});
        }
        await field.fill('https://other.example.com');
        assert.match(await status.innerText(),/not checked/i);
        await button.tap();await page.waitForFunction(()=>q.calls.length===2);
        await page.evaluate(()=>q.calls[1].finish(false));
        await page.waitForFunction(()=>/Offline/.test(document.querySelector('#statusText').textContent));
        assert.match(await page.locator('#modelText').innerText(),/503/);
        const formWidth=await page.evaluate(()=>({w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
        assert.ok(formWidth.scroll<=formWidth.w+1);
        assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
      }finally{await ctx.close();}
    });
  }finally{await browser.close();}
});
