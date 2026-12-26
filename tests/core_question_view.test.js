'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { instrumentShell } = require('./lib/core_visual_fixture');

test('existing question text survives loading/error, stays inert and wraps; genuine stage light stays local', { timeout:45000 }, async () => {
  const name = process.env.SS_BROWSER || 'chromium', engine = ({ chromium, webkit })[name];
  const src = fs.readFileSync(path.join(__dirname, '../Extensions', name === 'webkit' ? 'iOS/mse.user.js' : 'Desktop/content.js'), 'utf8');
  const browser = await engine.launch({ executablePath:process.env.MSE_CORE_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport:{ width:320, height:568 } });
    const target = 'https://shell.example.com/course/preview', gets = [], errs = [];
    page.on('pageerror', e => errs.push(String(e)));
    await page.route('**/*', route => {
      gets.push(route.request().url());
      return route.request().url() === target ? route.fulfill({ contentType:'text/html', body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Design notes</h1>' }) : route.abort();
    });
    await page.goto(target);
    await page.evaluate(() => {
      window.MSEBridge = { url:()=> location.origin + '/local', meta:()=>null, cachedCheck:()=>null, key:()=>'', debugEnabled:()=>false, copy:async()=>window.mockCopy !== false };
    });
    await page.addScriptTag({ content:instrumentShell(src) });
    await page.waitForFunction(() => !!window.__coreVisualFixture);
    await page.evaluate(() => window.__mse.open());
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.pop.in [data-mse=header-core]'));
    const show = (items, index, wait, error) => page.evaluate(([q,i,w,e]) => window.__coreVisualFixture.questions(q,i,w,e), [items,index,wait,error]);
    const inspect = () => page.evaluate(() => {
      const r = window.__mse.root(), panel = r.querySelector('.pop:not(.out)'), body = panel.querySelector('.pb'), p = body.querySelector('[data-mse=question-text]');
      return { title:p ? p.textContent : null, dir:p && p.dir, empty:!!body.querySelector('[data-mse=question-empty]'), pending:!!body.querySelector('[data-mse=loading-status]'),
        error:body.querySelector('[data-mse=question-error]')?.textContent || null, labels:[...body.querySelectorAll('.ans .lbl')].map(e=>e.textContent),
        other:[...body.querySelectorAll('.mse-question-others li')].map(e=>e.textContent), questionSection:body.querySelector('[data-mse=question-list]')?.innerText||null, bodyBrands:body.querySelectorAll('.mse-core-mark').length,
        staleEmpty:body.textContent.includes('no answers yet'), active:panel.querySelector('[data-mse=header-core]').dataset.mseCoreMode };
    });
    await show([], 0, true, null);
    let st = await inspect();
    assert.deepEqual([st.title,st.empty,st.pending,st.error,st.active], [null,false,true,null,'busy']);
    await show([], 0, false, 'Local unavailable');
    st = await inspect();
    assert.deepEqual([st.title,st.empty,st.pending,st.error,st.active], [null,false,false,'Local unavailable','idle']);
    await show([], 0, false, null);
    assert.deepEqual([(await inspect()).empty,(await inspect()).pending], [true,false]);
    await show([{text:'First visual preference?',options:['A list','A grid']},{text:'Second visual preference?',options:[]}],0,false,null);
    assert.equal((await inspect()).questionSection,'First visual preference?');assert.deepEqual((await inspect()).other,[]);
    await page.waitForFunction(()=>{
      const r=window.__mse.root(),a=r.querySelector('.pop.in').getBoundingClientRect(),b=r.querySelector('.pill').getBoundingClientRect();
      return a.bottom<=b.top-1 || a.top>=b.bottom+1;
    });
    const label = 'Which caption is clearer: <img alt="example"> or a plain label?';
    const long = 'كيف تفضّل عرض الملاحظات؟ ' + 'альбом'.repeat(65);
    const qs = [{ text:label, options:['Short label','Detailed label'] }, { text:long, options:[] }];
    await show(qs, 0, true, null);
    st = await inspect();
    assert.deepEqual([st.title,st.dir,st.pending,st.empty,st.other,st.bodyBrands], [label,'auto',true,false,[],0]);
    assert.deepEqual(st.labels, ['Short label','Detailed label']);
    assert.equal(st.questionSection,label);assert.equal(await page.evaluate(()=>!!window.__mse.root().querySelector('[data-mse=question-list] details')),false);
    assert.equal(await page.evaluate(() => !!window.__mse.root().querySelector('[data-mse=question-list] img')),false);
    await show(qs, 1, true, null);
    st = await inspect();
    assert.deepEqual([st.title,st.other,st.staleEmpty,st.active], [long,[],false,'busy']);
    await page.evaluate(() => {
      document.documentElement.style.zoom='2';
    });
    await page.waitForFunction(() => {
      const p=window.__mse.root().querySelector('.pop.in'), body=p.querySelector('.pb'), title=p.querySelector('[data-mse=question-text]');
      return p.offsetWidth<200 && body.scrollWidth<=body.clientWidth+1 && title.scrollWidth<=title.clientWidth+1;
    });
    await show(qs,1,false,'Local preview unavailable');
    assert.equal((await inspect()).questionSection,long);
    st=await inspect(); assert.deepEqual([st.title,st.pending,st.error,st.empty],[long,false,'Local preview unavailable',false]);
    await page.evaluate(() => {document.documentElement.style.zoom='1';window.__mse.route('status');});
    assert.equal(await page.evaluate(()=>[...window.__mse.root().querySelectorAll('.status-item .k')].filter(e=>e.textContent==='agent').length),1);
    assert.equal(await page.evaluate(()=>window.__mse.root().querySelector('.status-grid').textContent.toLowerCase().includes('last event')),false);
    await page.evaluate(()=>{window.stageId=window.__coreVisualFixture.start();});
    const wire = (stage, source) => page.evaluate(([s,src])=>window.__coreVisualFixture.wire(window.stageId,'event: stage\ndata: '+JSON.stringify({stage:s,phaseSource:src})+'\n\n'),[stage,source]);
    const appearance=()=>page.evaluate(()=>{
      const r=window.__mse.root(),x=r.querySelector('.agent-status-strip'), l=x && x.querySelector('.txt'), icon=x && x.querySelector('.action-icon'), spin=x && x.querySelector('.mse-phase-spin');
      return x && [l.textContent,getComputedStyle(l).animationName,getComputedStyle(icon).animationName,getComputedStyle(spin).animationName,getComputedStyle(l).textShadow];
    });
    assert.deepEqual(await appearance(), ['Sending request','none','none','mse-phase-turn','none']);
    await wire('reasoning');
    assert.deepEqual(await appearance(), ['Reasoning…','mse-phase-shine','mse-phase-ink','mse-phase-turn','none']);
    await wire('writing code','content-delta');
    assert.equal((await appearance())[0], 'Reasoning…');
    await wire('writing answer','content-delta');assert.equal((await appearance())[0],'Writing answer');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>getComputedStyle(window.__mse.root().querySelector('.agent-status-strip .txt')).animationName==='none');
    assert.deepEqual(await appearance(), ['Writing answer','none','none','none','none']);
    if(name==='chromium'){
      await page.emulateMedia({reducedMotion:'no-preference',forcedColors:'active',colorScheme:'light'});
      await page.waitForFunction(()=>getComputedStyle(window.__mse.root().querySelector('.agent-status-strip .txt')).animationName==='none');
      assert.deepEqual(await appearance(), ['Writing answer','none','none','none','none']);
      await page.emulateMedia({forcedColors:'none'});
    }
    await page.evaluate(()=>window.__coreVisualFixture.end(window.stageId,'ok'));
    assert.equal(await appearance(), null);
    await page.evaluate(()=>window.__mse.route('net'));
    const copy=await page.evaluate(()=>{const b=window.__mse.root().querySelector('[data-mse=copy-log]');if(!b)return false;b.click();return true;});
    if(copy){
      await page.waitForFunction(()=>window.__mse.root().querySelector('[data-mse=copy-log]').textContent==='Copied');
      assert.equal(await page.evaluate(()=>window.__mse.root().querySelectorAll('.pb > [role=status]').length),0);
      await page.evaluate(()=>{window.mockCopy=false;window.__mse.root().querySelector('[data-mse=copy-log]').click();});
      await page.waitForFunction(()=>[...window.__mse.root().querySelectorAll('.pb > [role=status]')].some(e=>e.textContent==='copy failed'));
    }
    assert.deepEqual(gets,[target]);
    assert.deepEqual(errs,[]);
  } finally { await browser.close(); }
});
