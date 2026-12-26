'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices } = require('playwright');
const { presentationBlock } = require('./core_visual_fixture');

const url='https://shell.example.com/workshop/reading?attempt=11&cmid=17';
const hostPage='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reading workshop</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f7f5;color:#18191a;font:16px/1.5 system-ui,sans-serif}header,main{max-width:760px;margin:auto;padding:16px 7vw}header{font-weight:550;border-bottom:1px solid #ccc}h1{font-size:clamp(25px,6vw,42px);letter-spacing:-.04em;margin:8px 0 16px}.qtext{font-size:18px;margin:12px 0}.answer{display:grid;gap:8px;max-width:420px}.answer input,.answer select,.answer textarea{font:inherit;width:100%;min-height:36px}.answer fieldset{margin:0;padding:0;border:0}</style><header>Workshop / Reading</header><main><h1>Reading preferences</h1><p>Choose the format and labels you prefer.</p><div id="fixture"></div></main></html>';

async function createWorkspace(){
  const engine=process.env.SS_BROWSER||'chromium';
  const descriptor=devices[engine==='webkit'?'iPhone 14 Pro Max':'Pixel 7'];
  const {defaultBrowserType,...context}=descriptor;
  assert.equal(defaultBrowserType,engine);
  const browser=await ({chromium,webkit})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const platform=engine==='webkit'?'iOS/mse.user.js':'Android/content.js';
  const source=fs.readFileSync(path.join(__dirname,'..','..','Extensions',platform),'utf8');
  try {
    const page=await browser.newPage({...context,reducedMotion:'reduce'});
    const http=[],errors=[];
    page.on('pageerror',e=>errors.push(String(e)));
    await page.route('**/*',r=>{http.push(r.request().url());return r.request().url()===url?r.fulfill({contentType:'text/html',body:hostPage}):r.abort()});
    await page.goto(url);
    await page.evaluate(()=>{
      window.M={cfg:{userid:111,courseId:17,cmid:17}};
      window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false};
      window.fixtureRequests=[];
      window.fetch=async (input,init)=>{
        const localMethod=init?.method||'GET';window.fixtureRequests.push(localMethod);
        if(localMethod!=='GET')throw Error('Unexpected non-read call in local fixture');
        return new Response('[]',{status:200,headers:{'Content-Type':'application/json'}});
      };
    });
    await page.addScriptTag({content:presentationBlock(source,'var shellCoreArt =')});
    await page.waitForFunction(()=>!!window.__mse);
    async function open(body,type='multianswer',question='Set your reading preferences.'){
      await page.evaluate(({body,type,question})=>{
        window.__mse.close();
        document.querySelector('#fixture').innerHTML='<section id="question-1-1" class="que" data-qtype="'+type+'"><div class="formulation"><div class="qtext"><span id="question-title"></span></div><div class="answer">'+body+'</div></div></section>';
        document.getElementById('question-title').textContent=question;
        window.__mse.open();
      },{body,type,question});
      await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in [data-mse=question-text]'));
      await settle();
    }
    function settle(){return page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));}
    return {engine,platform,browser,page,http,errors,open,settle,url};
  } catch(e) { await browser.close(); throw e; }
}

module.exports={createWorkspace};
