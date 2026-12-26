'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const engines = { chromium, webkit };
const engine = process.env.SS_BROWSER || 'chromium';
const entry = engine === 'webkit' ? 'iOS/mse.user.js' : 'Desktop/content.js';
const source = fs.readFileSync(path.join(__dirname, '../Extensions', entry), 'utf8');
const anchor = source.indexOf('var shellCoreArt =');
const begin = source.lastIndexOf(';(function(){\nvar __ssW=window,__msePageWindow=window;\n', anchor);
const delimiter = '\n})();\n\n})();';
const end = source.indexOf(delimiter, anchor);
const target = 'https://shell.example.com/course/preview';

test('packaged shell: keyboard, live health, no external artwork, 200% page zoom and resize', { timeout: 45000 }, async () => {
  assert.ok(anchor > 0 && begin >= 0 && end > anchor);
  const browser = await engines[engine].launch({ executablePath: process.env.MSE_CORE_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'no-preference' });
    const requests = [];
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/*', async route => {
      const url = route.request().url();
      requests.push(url);
      if (url === target) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><base href="https://elsewhere.example.com/"><title>Course preview</title><h1>Course outline</h1>' });
      if (url === 'https://shell.example.com/local/health') {
        await pending;
        return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
      }
      return route.abort();
    });
    await page.goto(target);
    await page.addScriptTag({ content: source.slice(begin, end + delimiter.length) });
    await page.waitForFunction(() => !!window.__mse);
    await page.evaluate(() => window.__mse.root().querySelector('.pill').focus());
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__mse.root().querySelector('.pill').getAttribute('aria-expanded') === 'true');
    await page.evaluate(() => {
      let url = '';
      window.MSEBridge = {
        url: () => url, setUrl: value => (url = value), meta: () => null, cachedCheck: () => null,
        debugEnabled: () => false, key: () => '',
        probe: async value => (await fetch((value || url) + '/health')).json(),
        check: async () => ({ state: 'demo', message: 'Local endpoint online' })
      };
      window.__mse.route('gateway');
      window.MSEBridge.setUrl('https://shell.example.com/local');
      void window.__mse.gateway('https://shell.example.com/local');
    });
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.ph > [data-mse=header-core].mse-core-working'));
    const marks = await page.evaluate(() => {
      const root = window.__mse.root();
      const rotors = [...root.querySelectorAll('.mse-core-working .mse-shell-relay-rotor')];
      const ids = [...root.querySelectorAll('svg [id]')].map(e => e.id);
      return [rotors.map(r => getComputedStyle(r).animationDuration), ids.length === new Set(ids).size];
    });
    assert.deepEqual(marks, [['1.25s'], true]);
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    const headerOnly = () => {
      const root = window.__mse.root(), panel = root.querySelector('.pop.in'), head = panel && panel.querySelector('.ph');
      if (!head) return false;
      const mark = head.firstElementChild, pill = root.querySelector('.pill');
      return mark.matches('[data-mse=header-core].mse-core-working') &&
        getComputedStyle(mark.querySelector('.mse-shell-relay-rotor')).animationDuration === '1.25s' &&
        panel.querySelectorAll('.mse-core-mark').length === 1 && getComputedStyle(pill.querySelector('.mse-core-mark')).display === 'none' &&
        getComputedStyle(pill.querySelector('.mse-core-collapse')).display !== 'none';
    };
    await page.waitForFunction(headerOnly);
    await page.evaluate(() => window.__mse.root().querySelector('[data-mse=live-health-status]').scrollIntoView({ block: 'center' }));
    await page.waitForFunction(headerOnly);
    await page.evaluate(() => { document.documentElement.style.zoom = '1'; });
    const rapid = await page.evaluate(() => {
      window.__mse.close();
      window.__mse.open();
      window.__mse.route('gateway');
      const root = window.__mse.root();
      const ids = [...root.querySelectorAll('svg [id]')].map(e => e.id);
      return [ids.length === new Set(ids).size, root.querySelectorAll('.pop.out .mse-core-working').length];
    });
    assert.deepEqual(rapid, [true, 0]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.ok(await page.evaluate(() => [...window.__mse.root().querySelectorAll('.mse-core-working .mse-shell-relay-rotor')].every(e => getComputedStyle(e).animationName === 'none')));
    const fits = () => {
      const root = window.__mse.root(), btn = root.querySelector('.pill'), pop = root.querySelector('.pop.in');
      if (!pop) return false;
      const r = btn.getBoundingClientRect(), p = pop.getBoundingClientRect(), v = visualViewport;
      return btn.offsetWidth === 44 && [r, p].every(b => b.x >= v.offsetLeft - 1 && b.y >= v.offsetTop - 1 && b.right <= v.offsetLeft + v.width + 1 && b.bottom <= v.offsetTop + v.height + 1) && (p.bottom <= r.top || p.top >= r.bottom);
    };
    const writes = await page.evaluate(async () => {
      const button = window.__mse.root().querySelector('.pill');
      let changes = 0;
      const observer = new MutationObserver(list => { changes += list.length; });
      observer.observe(button, { attributes: true, attributeFilter: ['style'] });
      document.documentElement.classList.add('sample-course');
      document.body.style.color = 'black';
      await new Promise(resolve => setTimeout(resolve, 50));
      observer.disconnect();
      return changes;
    });
    assert.equal(writes, 0);
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    await page.waitForFunction(fits);
    await page.evaluate(() => {
      const field = window.__mse.root().querySelector('.pop:not(.out) [data-mse=gateway-url-input]');
      field.focus({ preventScroll: true });
      window.sampleFocusedField = field;
      field.value = 'https://shell.example.com/local';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.setViewportSize({ width: 320, height: 360 });
    await page.waitForFunction(fits);
    await page.waitForFunction(() => {
      const root = window.__mse.root(), field = root.querySelector('.pop:not(.out) [data-mse=gateway-url-input]');
      const clip = (root.querySelector('.pop.in.mse-core-tight') || root.querySelector('.pop.in .pb')).getBoundingClientRect();
      const bounds = field.getBoundingClientRect();
      return field === window.sampleFocusedField && field.value === 'https://shell.example.com/local' && root.getRootNode().activeElement === field && bounds.top >= clip.top - 1 && bounds.bottom <= clip.bottom + 1;
    });
    await page.setViewportSize({ width: 280, height: 545 });
    await page.waitForFunction(fits);
    await page.setViewportSize({ width: 545, height: 280 });
    await page.waitForFunction(fits);
    await page.setViewportSize({ width: 280, height: 545 });
    await page.waitForFunction(fits);
    if (engine === 'chromium') {
      await page.evaluate(() => { document.documentElement.style.zoom = '1'; });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
      await page.waitForFunction(() => visualViewport.scale > 1.9);
      await page.waitForFunction(fits);
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
      await page.waitForFunction(fits);
      await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light' });
      assert.ok(await page.evaluate(() => [...window.__mse.root().querySelectorAll('.mse-core-mark')].every(e => getComputedStyle(e).backgroundColor === 'rgb(0, 0, 0)' && getComputedStyle(e).forcedColorAdjust === 'none')));
      await page.emulateMedia({ forcedColors: 'none' });
    }
    await page.evaluate(() => window.__mse.root().querySelector('.pop:not(.out) .ph .x').focus());
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => {
      const mark = window.__mse.root().querySelector('.pill [data-mse-core-activity=pending]');
      return mark && mark.closest('button').getAttribute('aria-expanded') === 'false' && mark.getRootNode().activeElement === mark.closest('button');
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => {
      const p = window.__mse.root().querySelector('.pill .mse-core-mark');
      return p.getAttribute('data-mse-core-mode') === 'idle' && p.getAttribute('data-mse-core-activity') === 'pending' &&
        getComputedStyle(p.querySelector('.mse-shell-relay-rotor')).animationDuration === '5.4s';
    });
    release();
    await page.waitForFunction(() => !!window.__mse.root().querySelector('.pill [data-mse-core-activity=ready]'));
    await page.evaluate(() => {
      delete window.MSEBridge;
      window.__mse.root().querySelector('.pill').focus();
    });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__mse.root().querySelector('.pill').getAttribute('aria-expanded') === 'true');
    assert.deepEqual(requests, [target, 'https://shell.example.com/local/health']);
  } finally {
    await browser.close();
  }
});
