'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { presentationBlock, instrumentDebug } = require('./lib/core_visual_fixture');

test('existing automatic health/profile GETs only drive a visible, current-scope header until settled', { timeout: 45000 }, async () => {
  const name = process.env.SS_BROWSER || 'chromium', engine = ({ chromium, webkit })[name];
  const src = fs.readFileSync(path.join(__dirname, '../Extensions', name === 'webkit' ? 'iOS/mse.user.js' : 'Desktop/content.js'), 'utf8');
  const browser = await engine.launch({ executablePath: process.env.MSE_CORE_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    const origin = 'https://shell.example.com', course = origin + '/course/preview', gets = [], gates = new Map(), errors = [];
    let debug = false;
    function hold(path) {
      let begin, release;
      const started = new Promise(r => { begin = r; }), held = new Promise(r => { release = r; });
      const gate = { started, begin, held, release };
      gates.set(path, gate);
      return gate;
    }
    const a = hold('/local-a/health'), me = hold('/local-b/me'), quota = hold('/local-b/quota');
    page.on('pageerror', err => errors.push(String(err)));
    await page.route('**/*', async route => {
      gets.push(route.request().method() + ' ' + route.request().url());
      if (route.request().url() === course) return route.fulfill({ contentType:'text/html', body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><h1>Course outline</h1>' });
      const pathname = new URL(route.request().url()).pathname, gate = gates.get(pathname);
      if (!gate) return route.abort();
      gate.begin();
      const reply = await gate.held;
      return route.fulfill({ contentType:'application/json', body:JSON.stringify(reply) });
    });
    await page.goto(course);
    await page.evaluate(base => {
      window.sampleGateway = base;
      window.MSEBridge = {
        url: () => window.sampleGateway, cachedCheck: () => null, meta: () => null, key: () => '', maskedKey: () => '', debugEnabled: () => false,
        probe: () => fetch(window.sampleGateway + '/health').then(r => r.json()),
        check: () => fetch(window.sampleGateway + '/me').then(r => r.json()),
        quota: () => fetch(window.sampleGateway + '/quota').then(r => r.json())
      };
    }, origin + '/local-a');
    await page.addScriptTag({ content:presentationBlock(src, 'var shellCoreArt =') });
    await page.waitForFunction(() => !!window.__mse);
    const mode = expected => page.waitForFunction(v => {
      const r = window.__mse.root(), badge = r.querySelector('.pop:not(.out) .ph > [data-mse=header-core]');
      if (!badge || badge.dataset.mseCoreMode !== v) return false;
      const rotors = [...r.querySelectorAll('.mse-shell-relay-rotor')].filter(e => getComputedStyle(e).animationName !== 'none');
      return v === 'still' ? !rotors.length : rotors.length === 1 && badge.contains(rotors[0]) &&
        getComputedStyle(rotors[0]).animationDuration === (v === 'busy' ? '1.25s' : '5.4s');
    }, expected);
    await page.evaluate(() => window.__mse.route('gateway'));
    await a.started;
    await mode('busy');
    await page.evaluate(() => window.__mse.close());
    await page.waitForFunction(() => window.__mse.root().querySelector('.pill .mse-core-mark').dataset.mseCoreMode === 'idle');
    await page.evaluate(() => { window.sampleGateway = location.origin + '/local-b'; window.__mse.route('status'); });
    await mode('idle');
    await page.evaluate(() => window.__mse.route('profile'));
    await Promise.all([me.started, quota.started]);
    await mode('busy');
    a.release({ ok:true, mine:true, modelGateway:origin + '/local-a', reportedModel:'stale-history' });
    await page.waitForTimeout(100);
    await mode('busy');
    await page.addScriptTag({ content:instrumentDebug(src) });
    await page.evaluate(() => window.__coreVisualDebug.show());
    await mode('still');
    me.release({ state:'active', modelObservation:20, configuredModel:'current-profile', modelGateway:origin + '/local-b' });
    await page.waitForTimeout(100);
    await page.evaluate(() => window.__coreVisualDebug.hide());
    await mode('busy');
    quota.release({ ok:false, message:'local timeout' });
    await mode('idle');
    await page.waitForFunction(() => {
      const v = window.__mse.root().querySelector('.ph [data-mse=model-chip]');
      return v && v.textContent === 'current-profile';
    });
    assert.deepEqual(gets.sort(), [course, origin + '/local-a/health', origin + '/local-b/me', origin + '/local-b/quota'].map(x => 'GET ' + x).sort());
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
