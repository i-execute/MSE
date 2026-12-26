'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { instrumentShell, instrumentDebug } = require('./lib/core_visual_fixture');

const engine = process.env.SS_BROWSER || 'chromium';
const entry = engine === 'webkit' ? 'iOS/mse.user.js' : 'Desktop/content.js';
const source = fs.readFileSync(path.join(__dirname, '../Extensions', entry), 'utf8');

test('empty-course presentation: source-backed stages, late events, reconnect, visual clock and debug', { timeout: 45000 }, async () => {
  const browser = await ({ chromium, webkit })[engine].launch({ executablePath: process.env.MSE_CORE_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: 'no-preference' });
    const target = 'https://shell.example.com/course/preview';
    const requests = [];
    await page.route('**/*', route => {
      requests.push(route.request().url());
      return route.request().url() === target ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><h1>Course outline</h1>' }) : route.abort();
    });
    await page.goto(target);
    await page.addScriptTag({ content: instrumentShell(source) });
    await page.waitForFunction(() => !!window.__coreVisualFixture);
    const get = () => page.evaluate(() => {
      const r = window.__mse.root();
      const p = r.querySelector('.pill .mse-core-mark');
      const live = r.querySelector('.pop:not(.out) [data-mse="agent-status"]');
      const active = [...r.querySelectorAll('.mse-core-working .mse-shell-relay-rotor')].filter(e => getComputedStyle(e).animationName !== 'none');
      const h = r.querySelector('.pop:not(.out) [data-mse=header-core]');
      const art = h && h.querySelector('.mse-core-drawing');
      const rotor = art && art.querySelector('.mse-shell-relay-rotor');
      const badge = getComputedStyle(p.querySelector('.mse-shell-relay-rotor'));
      const ids = [...r.querySelectorAll('svg [id]')].map(e => e.id);
      return {
        label: live && live.querySelector('.txt').textContent, header: h && h.getAttribute('data-mse-core-mode'),
        launcher: p.getAttribute('data-mse-core-mode'), launcherDuration: badge.animationDuration,
        pending: p.getAttribute('data-mse-core-activity') === 'pending',
        active: active.length, times: active.map(e => getComputedStyle(e).animationDuration),
        progressDelay: rotor && parseFloat(getComputedStyle(rotor).animationDelay),
        distinct: ids.length === new Set(ids).size,
        loadingRow: !!r.querySelector('.pop:not(.out) [data-mse="loading-status"]'),
        leavingBusy: r.querySelectorAll('.pop.out .mse-core-working').length
      };
    });
    const initial = await get();
    assert.deepEqual([initial.launcher, initial.launcherDuration, initial.pending, initial.active], ['idle', '5.4s', false, 0]);
    await page.evaluate(() => window.__mse.open());
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.pop.in .ph > [data-mse=header-core]'));
    await page.evaluate(() => window.__coreVisualFixture.loading(true));
    let state = await get();
    assert.deepEqual([state.loadingRow, state.active, state.times, state.launcher], [true, 1, ['1.25s'], 'still']);
    await page.evaluate(() => window.__coreVisualFixture.loading(false));
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.pop.in .ph > [data-mse-core-mode=idle]'));
    assert.equal((await get()).header, 'idle');
    const begin = () => page.evaluate(() => window.__coreVisualFixture.start());
    const stage = (id, name, origin) => page.evaluate(([i, n, s]) => window.__coreVisualFixture.stage(i, n, s), [id, name, origin]);
    const end = (id, value) => page.evaluate(([i, s]) => window.__coreVisualFixture.end(i, s), [id, value]);
    const wire = (id, name, phaseSource) => page.evaluate(([i, n, s]) => window.__coreVisualFixture.wire(i, 'event: stage\ndata: ' + JSON.stringify({ stage: n, phaseSource: s }) + '\n\n'), [id, name, phaseSource]);
    const text = await begin();
    assert.equal((await get()).label, 'Sending request');
    await stage(text, 'sending request', 'dispatch');
    assert.equal((await get()).label, 'Sending request');
    await stage(text, 'looking at image');
    assert.equal((await get()).label, 'Sending request');
    await wire(text, 'receiving response');
    assert.equal((await get()).label, 'Thinking');
    await stage(text, 'analyzing', 'server-stage');
    assert.equal((await get()).label, 'Thinking');
    await wire(text, 'writing answer');
    assert.equal((await get()).label, 'Thinking');
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__coreVisualFixture.repaint());
    state = await get();
    assert.equal(state.distinct, true);
    assert.deepEqual(state.times, ['1.25s']);
    assert.ok(state.progressDelay < -0.02);
    await wire(text, 'writing answer', 'content-delta');
    assert.equal((await get()).label, 'Writing answer');
    await stage(text, 'reasoning', 'server-stage');
    assert.equal((await get()).label, 'Writing answer');
    await stage(text, 'done', 'server-stage');
    assert.deepEqual([(await get()).pending, (await get()).active], [false, 0]);
    await end(text, 'ok');
    const image = await begin();
    await stage(image, 'sending request', 'dispatch');
    await wire(image, 'looking at image');
    assert.equal((await get()).label, 'Looking at image');
    await wire(image, 'reasoning');
    assert.equal((await get()).label, 'Reasoning…');
    await wire(text, 'writing answer', 'content-delta');
    assert.equal((await get()).label, 'Reasoning…');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal((await get()).active, 0);
    await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal((await get()).active, 1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => getComputedStyle(window.__mse.root().querySelector('[data-mse=header-core] .mse-shell-relay-rotor')).animationName === 'none');
    assert.equal((await get()).active, 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    await end(image, 'error');
    await stage(image, 'writing answer', 'content-delta');
    assert.equal((await get()).label, null);
    assert.equal((await get()).pending, false);
    await page.evaluate(() => window.__coreVisualFixture.reconnect(3, false));
    assert.equal((await get()).active, 0);
    await page.evaluate(() => window.__coreVisualFixture.reconnect(3, true));
    assert.equal((await get()).label, 'Reconnecting');
    await page.evaluate(() => window.__mse.close());
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.pill .mse-core-idle'));
    state = await get();
    assert.deepEqual([state.launcher, state.leavingBusy, state.pending], ['idle', 0, false]);
    await page.evaluate(() => window.__mse.open());
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.pop.in .ph > [data-mse=header-core]'));
    await page.evaluate(() => window.__coreVisualFixture.statusOnly(true));
    const native = await begin();
    await page.evaluate(() => {
      const r = window.__mse.root();
      const p = r.querySelector('.pop:not(.out)'), b = p.querySelector('.x');
      b.focus();
      window.nativePhaseSample = { panel: p, control: b, status: p.querySelector('[data-mse-status-key=agent]'), rotor: p.querySelector('[data-mse=header-core] .mse-shell-relay-rotor') };
    });
    for (const [phase, provenance, expected] of [['looking at image', undefined, 'Looking at image'], ['reasoning', undefined, 'Reasoning…'], ['writing answer', 'content-delta', 'Writing answer']]) {
      await wire(native, phase, provenance);
      assert.deepEqual(await page.evaluate(() => {
        const s = window.nativePhaseSample, root = window.__mse.root();
        return [s.panel.isConnected, s.control === root.getRootNode().activeElement, s.status.isConnected, s.rotor.isConnected, s.status.getAttribute('role'), s.status.textContent, s.panel.querySelector('[data-mse-status-key="last event"]') === null, getComputedStyle(s.status).animationName, s.panel.querySelectorAll('.mse-phase-live .agent-stage-label').length];
      }), [true, true, true, true, 'status', expected, true, 'mse-phase-shine', 1]);
    }
    await end(native, 'ok');
    await page.evaluate(() => window.__coreVisualFixture.statusOnly(false));
    const buffered = await begin();
    await stage(buffered, 'sending request', 'dispatch');
    await stage(buffered, 'writing answer', 'server-stage');
    assert.notEqual((await get()).label, 'Writing answer');
    await end(buffered, 'ok');
    await page.addScriptTag({ content: instrumentDebug(source) });
    await page.evaluate(() => window.__coreVisualDebug.show());
    const debugState = () => page.evaluate(() => {
      const mark = window.__coreVisualDebug.mark();
      const r = mark.querySelector('.mse-debug-relay-rotor');
      return [mark.getAttribute('data-mse-core-mode'), r ? getComputedStyle(r).animationDuration : '0s', window.__mse.root().querySelector('.pill [data-mse-core-mode]').getAttribute('data-mse-core-mode')];
    });
    assert.deepEqual(await debugState(), ['idle', '5.4s', 'still']);
    await page.evaluate(() => {
      window.__coreVisualDebug.wait(new Promise(resolve => { window.completeSample = resolve; }));
    });
    assert.deepEqual(await debugState(), ['busy', '1.25s', 'still']);
    await page.evaluate(() => window.__coreVisualDebug.reset());
    await page.evaluate(() => window.completeSample());
    assert.deepEqual(await debugState(), ['idle', '5.4s', 'still']);
    await page.evaluate(() => {
      window.__coreVisualDebug.wait(new Promise((_, reject) => { window.rejectSample = reject; })).catch(() => {});
    });
    await page.evaluate(() => window.rejectSample(new Error('local fixture')));
    assert.deepEqual(await debugState(), ['idle', '5.4s', 'still']);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => window.__coreVisualDebug.mark().getAttribute('data-mse-core-mode') === 'still');
    assert.deepEqual(await debugState(), ['still', '0s', 'still']);
    await page.evaluate(() => window.__coreVisualDebug.hide());
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.ph .mse-core-idle'));
    assert.equal((await get()).header, 'idle');
    assert.deepEqual(requests, [target]);
  } finally { await browser.close(); }
});
