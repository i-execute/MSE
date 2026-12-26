'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {webkit,chromium,devices}=require('playwright');
const {instrumentShell}=require('./lib/core_visual_fixture');
const engine=process.env.SS_BROWSER||'webkit',url='https://example.org/course/view.php';
test('agent stages and local notices do not overwrite the latest completed request in the accessible Status grid',{timeout:90000},async t=>{
  const b=await ({webkit,chromium})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  try {for(const [platform,artifact] of [['iOS','iOS/mse.user.js'],['Android','Android/content.js'],['Desktop','Desktop/content.js']]){
    const p=await b.newPage({...devices['iPhone 14 Pro Max']});const outbound=[],errors=[];
    try{
      p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',r=>{if(r.request().url()===url&&r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><p>Local workshop</p>'});outbound.push(r.request().url());return r.abort();});
      await p.goto(url);const setup='    win.__coreVisualFixture = {';let src=instrumentShell(fs.readFileSync(path.join(__dirname,'../Extensions',artifact),'utf8'));assert.ok(src.includes(setup));
      src=src.replace(setup,setup+`\n      observation:function(kind,ok,extra){logAdd(kind,ok,'Fixture',extra);render();},`);
      await p.addScriptTag({content:src});await p.waitForFunction(()=>window.__coreVisualFixture);
      await p.evaluate(()=>{__mse.root().querySelector('.pill').click();__coreVisualFixture.statusOnly(true);});await p.waitForFunction(()=>__mse.root().querySelector('.pop.in'));
      const out=await p.evaluate(()=>{
        const f=__coreVisualFixture,rows=[],status=()=>__mse.root().querySelector('[data-mse-status-key=network]').textContent;
        let owner=f.start();rows.push(status());f.stage(owner,'looking at image','server-stage');rows.push(status());
        f.observation('gateway',false,{ms:44});rows.push(status());f.stage(owner,'reasoning','server-stage');rows.push(status());
        f.observation('agent',false,null);rows.push(status());f.observation('answers',true,{ms:0});rows.push(status());f.stage(owner,'writing answer','content-delta');rows.push(status());f.observation('answers',false,null);rows.push(status());
        f.observation('gateway',false,{transport:'fixture',attempt:1});rows.push(status());f.end(owner,'ok');rows.push(status());return rows;
      });
      t.diagnostic(platform+' '+JSON.stringify(out));assert.deepEqual(out,['Pending','Pending','error','error','error','ok','ok','ok','error','error']);assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
    }finally{await p.close();}
  }}finally{await b.close();}
});
