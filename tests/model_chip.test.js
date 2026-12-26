'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { instrumentShell } = require('./lib/core_visual_fixture');

test('packaged legacy header: scoped reported/configured/response model, explicit unknown, no glow or inferred list model', { timeout: 45000 }, async () => {
  const engine = process.env.SS_BROWSER || 'chromium';
  const file = engine === 'webkit' ? 'iOS/mse.user.js' : 'Desktop/content.js';
  const payload = fs.readFileSync(path.join(__dirname, '../Extensions', file), 'utf8');
  assert.match(payload, /reportedModel: j && typeof j\.model === 'string' \? j\.model : null/);
  assert.match(payload, /resObj\.configuredModel = resObj\.state === 'active' \? j\.configuredModel : null/);
  const browser = await ({ chromium, webkit })[engine].launch({ executablePath: process.env.MSE_CORE_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
    const target = 'https://shell.example.com/course/preview', base = 'https://shell.example.com/local', calls = [];
    await page.route('**/*', route => {
      const url = route.request().url();
      calls.push(url);
      return url === target ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><h1>Course outline</h1>' }) : route.abort();
    });
    await page.goto(target);
    await page.evaluate(url => {
      window.sampleGateway = url;
      window.MSEBridge = { url: () => window.sampleGateway, cachedCheck: () => null, meta: () => null, key: () => '', debugEnabled: () => false };
    }, base);
    await page.addScriptTag({ content: instrumentShell(payload) });
    await page.waitForFunction(() => !!window.__coreVisualFixture);
    await page.evaluate(() => window.__mse.route('status'));
    const info = (check, probe) => page.evaluate(([c, p]) => window.__coreVisualFixture.modelInfo(c, p), [check, probe]);
    const reply = (model, cached = false, gateway = base) => page.evaluate(([m, c, u]) => window.__coreVisualFixture.modelReply({ model:m, cached:c }, u), [model, cached, gateway]);
    const get = () => page.evaluate(() => {
      const r = window.__mse.root(), p = r.querySelector('.pop:not(.out)');
      const label = p.querySelector('.ph [data-mse-model-source]'), field = p.querySelector('[data-mse-status-key="model"]');
      const style = getComputedStyle(label);
      return { header:label.textContent, source:label.getAttribute('data-mse-model-source'), cell:field.textContent, shadow:style.textShadow, halo:style.boxShadow, title:label.title };
    });
    const assertModel = async (name, source) => {
      const got = await get();
      assert.deepEqual([got.header, got.cell, got.source, got.shadow, got.halo], [name, name, source, 'none', 'none']);
      if (source !== 'unknown') assert.equal(got.title, source + ': ' + name);
    };
    await info(null, null);
    await assertModel('Model unknown', 'unknown');
    const active = { modelGateway:base, state:'active', model:'legacy-default' };
    const reported = { modelGateway:base, ok:true, mine:true, model:'first-in-list', models:['first-in-list'] };
    await info(active, reported);
    await assertModel('Model unknown', 'unknown');
    await info(active, { ...reported, reportedModel:'explicit-public-name' });
    await assertModel('explicit-public-name', 'Gateway reported');
    await info({ ...active, configuredModel:null }, { ...reported, reportedModel:'ignored-unconfigured' });
    await assertModel('Model unknown', 'unknown');
    const configured = 'example/provider-long-deployment-name-for-small-devices-0123456789';
    await info({ ...active, configuredModel:configured }, null);
    await assertModel(configured, 'Gateway configuration');
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    await page.waitForFunction(() => {
      const r = window.__mse.root(), panel = r.querySelector('.pop.in'), head = panel && panel.querySelector('.ph');
      if (!head || panel.offsetWidth > 200) return false;
      const bounds = head.getBoundingClientRect();
      return [...head.children].every(e => {
        const rect = e.getBoundingClientRect();
        return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
      });
    });
    await assertModel(configured, 'Gateway configuration');
    await info({ ...active, configuredModel:'gpt-4o' }, null);
    await page.waitForFunction(() => {
      const c = window.__mse.root().querySelector('.ph [data-mse=model-chip]');
      return c && c.clientWidth >= c.scrollWidth && c.textContent === 'gpt-4o';
    });
    await info({ ...active, configuredModel:configured }, null);
    const newerCheck = (state, configuredModel, modelObservation) => ({ ...active, state, configuredModel, modelObservation });
    const seqReply = (model, cached, modelObservation) => page.evaluate(([m, c, t, u]) => window.__coreVisualFixture.modelReply({ model:m, cached:c, modelObservation:t }, u), [model,cached,modelObservation,base]);
    await info(newerCheck('active', configured, 100), null);
    await seqReply('recent/actual', false, 110);
    await assertModel('recent/actual', 'Last response');
    await info(newerCheck('active', 'switched-on-server', 120), null);
    await assertModel('switched-on-server', 'Gateway configuration');
    await info(newerCheck('active', 'older-late-check', 105), null);
    await assertModel('switched-on-server', 'Gateway configuration');
    await seqReply('older/late-result', false, 108);
    await assertModel('switched-on-server', 'Gateway configuration');
    await seqReply('cache/final', true, 130);
    await assertModel('cache/final', 'Cached response');
    const running = await page.evaluate(() => window.__coreVisualFixture.start());
    await assertModel('switched-on-server', 'Gateway configuration');
    await page.evaluate(id => window.__coreVisualFixture.end(id, 'ok'), running);
    await info(newerCheck('active', null, 140), null);
    await assertModel('Model unknown', 'unknown');
    await info(newerCheck('revoked', 'denied', 150), null);
    await assertModel('Model unknown', 'unknown');
    await info(newerCheck('active', configured, 160), null);
    await reply('provider/actual');
    await assertModel('provider/actual', 'Last response');
    await reply('provider/from-cache', true);
    await assertModel('provider/from-cache', 'Cached response');
    await reply('cached', true);
    await assertModel(configured, 'Gateway configuration');
    await reply('ignored', false, base + '-other');
    await assertModel(configured, 'Gateway configuration');
    await info({ ...active, configuredModel:'must-not-expose', state:'revoked', modelObservation:Date.now()+1000 }, null);
    await assertModel('Model unknown', 'unknown');
    await page.evaluate(() => { window.sampleGateway += '-different'; window.__coreVisualFixture.repaint(); });
    await assertModel('Model unknown', 'unknown');
    assert.deepEqual(calls, [target]);
  } finally { await browser.close(); }
});
