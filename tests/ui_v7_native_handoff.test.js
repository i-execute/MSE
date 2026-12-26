'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { presentationBlock } = require('./lib/core_visual_fixture');

const url = 'https://shell.example.com/local/typography';
const pageMarkup = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Typography workshop</title><style>*{box-sizing:border-box}body{margin:0;color:#17191c;background:#f7f7f5;font:16px/1.5 system-ui,sans-serif}header{font-weight:550;border-bottom:1px solid #ccc;padding:16px 7vw}main{max-width:760px;margin:0 auto;padding:24px 7vw}h1{font-size:clamp(24px,6vw,40px);margin:0 0 16px;letter-spacing:-.04em}p{margin:8px 0}.que{border-top:1px solid #c9c9c5;margin-top:24px;padding-top:10px}.info{font-size:12px;color:#535557;display:flex;gap:12px;align-items:center}.qtext{font-size:18px;margin:16px 0}.answer{display:grid;gap:8px;max-width:360px}.answer input,.answer select,.answer button{font:inherit;max-width:100%}.answer select,.answer button{min-height:36px}ol{padding-left:24px}li{margin:12px 0}</style><header>Workshop / Typography</header><main><h1>Reading preferences</h1><p>Choose the layout you find easiest to read.</p><div id="fixture"></div></main></html>`;
const menu = '<label for="format">Sample format</label><select id="format"><option>Print</option><option>Screen</option></select>';
const combobox = '<div id="custom-format" role="combobox" tabindex="0" aria-label="Custom format" aria-controls="formats" aria-expanded="false">Sample selector</div><div id="formats" role="listbox" hidden></div>';
const cases = [
  { id: 'plugin-select', type: 'layoutpreview', question: 'Choose a reading layout.', body: menu, focus: 'format' },
  { id: 'plugin-mixed', type: 'layoutpreview', question: 'Compare two sample layouts.', body: combobox + menu, focus: 'custom-format' },
  { id: 'plugin-custom', type: 'layoutpreview', question: 'Compare a custom layout.', body: combobox, focus: 'custom-format' },
  { id: 'ordering', type: 'ordering', question: 'Arrange the sample headings.', body: '<ol><li tabindex="0" id="heading-1" draggable="true">Overview</li><li tabindex="0" id="heading-2" draggable="true">Details</li></ol><input type="hidden" name="position" value="original">', focus: 'heading-1' },
  { id: 'native-button', type: 'ddmarker', question: 'Place the sample marker.', body: '<button id="inactive" type="button" disabled>Disabled</button><button type="button" id="marker-control">Place a marker</button>', focus:'marker-control' },
  { id: 'preview-only', type: 'layoutpreview', question: 'Preview an unavailable layout.', body: '<p>No interactive fields on this page.</p>', focus:'question-1-1' }
];

test('native-only question views expose one handoff, never clone unknown controls, and focus the original content', {timeout: 90000}, async () => {
  const engine = process.env.SS_BROWSER || 'chromium';
  const browser = await ({chromium,webkit})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH || undefined});
  const platform = engine === 'webkit' ? 'iOS/mse.user.js' : 'Android/content.js';
  const source = fs.readFileSync(path.join(__dirname,'..','Extensions',platform),'utf8');
  const out = process.env.MSE_V7_SCHEMA_EVIDENCE;
  if (out) fs.mkdirSync(out,{recursive:true});
  const report = { engine, version:browser.version(), platform, cases:[] };
  try {
    const page = await browser.newPage({viewport:engine === 'webkit' ? {width:430,height:932} : {width:412,height:915},deviceScaleFactor:engine==='webkit'?3:2.625,hasTouch:true,isMobile:true,reducedMotion:'reduce'});
    const requests=[],errors=[];
    page.on('pageerror', e=>errors.push(String(e)));
    await page.route('**/*',r=>{requests.push(r.request().url());return r.request().url()===url?r.fulfill({contentType:'text/html',body:pageMarkup}):r.abort()});
    await page.goto(url);
    await page.evaluate(()=>{window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false};});
    await page.addScriptTag({content:presentationBlock(source,'var shellCoreArt =')});
    await page.waitForFunction(()=>!!window.__mse);
    for(const entry of cases) {
      await page.evaluate(({type,question,body})=>{
        window.__mse.close();
        document.getElementById('fixture').innerHTML='<section id="question-1-1" class="que notyetanswered" data-qtype="'+type+'"><div class="info"><span>Exercise</span><label><input id="flag" value="0" type="checkbox" name="qfixture:1_:flagged"> Flag question</label></div><div class="content"><div class="formulation"><div class="qtext">'+question+'</div><div class="answer">'+body+'</div></div></div></section>';
        window.__mse.open();
      },entry);
      await page.waitForFunction(()=>!!window.__mse.root().querySelector('.pop.in [data-mse=native-controls]'));
      const before = await page.evaluate(()=>{
        const panel=window.__mse.root().querySelector('.pop.in'), body=panel.querySelector('.pb');
        return { buttons:panel.querySelectorAll('[data-mse=native-controls]').length,
          mirrors:panel.querySelectorAll('[data-mse=manual-select], [data-mse=manual-input], [data-mse=manual-textarea]').length,
          overflow:body.scrollWidth>body.clientWidth+1, current: window.__mse.current().type };
      });
      if(out) await page.screenshot({path:path.join(out,`${engine}-${entry.id}.png`),animations:'disabled'});
      const handle=await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in [data-mse=native-controls]'));
      await handle.asElement().press('Enter');
      await page.waitForFunction(()=>!window.__mse.root().querySelector('.pop.in'));
      const after = await page.evaluate(()=>({focused:document.activeElement?.id,flag:document.querySelector('#flag').checked,selected:document.querySelector('#format')?.selectedIndex??null,hiddenValue:document.querySelector('input[name=position]')?.value??null}));
      if(out && entry.id==='ordering') await page.screenshot({path:path.join(out,`${engine}-ordering-original.png`),animations:'disabled'});
      report.cases.push({id:entry.id,...before,...after});
    }
    const violations=[];
    for(const r of report.cases){
      const c=cases.find(x=>x.id===r.id);
      if(r.buttons!==1 || r.mirrors!==0 || r.overflow || r.focused!==c.focus || r.current!==c.type || r.flag || (r.selected!==null&&r.selected!==0) || (r.hiddenValue!==null&&r.hiddenValue!=='original')) violations.push(r);
    }
    report.requests=requests;report.errors=errors;
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[url]);assert.deepEqual(violations,[]);
  } finally {
    if(out) fs.writeFileSync(path.join(out,`${engine}-native-handoff.json`),JSON.stringify(report,null,2));
    await browser.close();
  }
});
