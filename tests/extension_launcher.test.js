'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, webkit } = require('playwright');
const { instrumentShell } = require('./lib/core_visual_fixture');
const desktop = path.join(__dirname, '../Extensions/Desktop');
const launcher = fs.readFileSync(path.join(desktop, 'launcher.js'), 'utf8');
const content = fs.readFileSync(path.join(desktop, 'content.js'), 'utf8');
const background = fs.readFileSync(path.join(desktop, 'background.js'), 'utf8');

test('background packages expose no unused message-based health transport', () => {
  for (const file of [path.join(desktop, 'background.js'), path.join(desktop, '../Android/background.js')]) {
    let listeners = 0;
    const chrome = {
      runtime: { onInstalled: { addListener() {} }, onMessage: { addListener() { listeners++; } } },
      commands: { onCommand: { addListener() {} } }
    };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), { chrome, console, fetch() { assert.fail('Unexpected network request'); } });
    assert.equal(listeners, 0);
  }
});

test('desktop command sends only the local panel toggle and handles a missing receiver', () => {
  let command, targets = [{ id: 7 }], sent = [], errorReads = 0;
  const chrome = {
    runtime: { onInstalled: { addListener() {} }, onMessage: { addListener() {} }, get lastError() { errorReads++; return { message: 'No receiver' }; } },
    commands: { onCommand: { addListener(fn) { command = fn; } } },
    tabs: { query(query, done) { assert.equal(query.active, true); done(targets); }, sendMessage(id, message, done) { sent.push({ id, type: message.type }); done(); } }
  };
  vm.runInNewContext(background, { chrome, console, fetch() { assert.fail('Unexpected network request'); } });
  command('other');
  assert.equal(sent.length, 0);
  command('toggle_mse_panel');
  assert.deepEqual(sent, [{ id: 7, type: 'MSE_TOGGLE_PANEL' }]);
  assert.equal(errorReads, 1);
  targets = [];
  command('toggle_mse_panel');
  assert.equal(sent.length, 1);
});

test('launcher accepts only the extension background toggle, checks availability and does nothing else', () => {
  let listener, clicks = 0, responses = [];
  const pill = { isConnected: true, click() { clicks++; } };
  const window = { __mse: { root: () => ({ querySelector: () => pill }) } };
  const chrome = { runtime: { id: 'fixture-extension', onMessage: { addListener(fn) { listener = fn; } } } };
  vm.runInNewContext(launcher, { window, chrome });
  const reply = value => responses.push(value.ok);
  for (const [message, sender] of [
    [{ type: 'MSE_SOLVE_SELECTION' }, { id: 'fixture-extension' }],
    [{ type: 'MSE_TOGGLE_PANEL' }, { id: 'other-extension' }],
    [{ type: 'MSE_TOGGLE_PANEL' }, { id: 'fixture-extension', tab: { id: 1 } }]
  ]) assert.equal(listener(message, sender, reply), false);
  assert.deepEqual([clicks, responses], [0, []]);
  listener({ type: 'MSE_TOGGLE_PANEL' }, { id: 'fixture-extension' }, reply);
  assert.deepEqual([clicks, responses], [1, [true]]);
  pill.isConnected = false;
  listener({ type: 'MSE_TOGGLE_PANEL' }, { id: 'fixture-extension' }, reply);
  assert.deepEqual([clicks, responses], [1, [true, false]]);
});

test('packaged desktop launcher toggles the actual local shell without external traffic', { timeout: 30000 }, async () => {
  const name = process.env.SS_BROWSER || 'chromium';
  const browser = await ({ chromium, webkit })[name].launch({ executablePath: process.env.MSE_CORE_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const target = 'https://shell.example.com/course/preview', requests = [], errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.route('**/*', route => {
      requests.push(route.request().url());
      return route.request().url() === target ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><h1>Local shell</h1>' }) : route.abort();
    });
    await page.goto(target);
    await page.evaluate(() => {
      window.MSEBridge = { url: () => '', meta: () => null, cachedCheck: () => null, status: () => null, key: () => '', debugEnabled: () => false };
      window.chrome = window.chrome || {};
      window.chrome.runtime = { id: 'fixture-extension', onMessage: { addListener(fn) { window.fixtureLauncher = fn; } } };
    });
    await page.addScriptTag({ content: instrumentShell(content) });
    await page.waitForFunction(() => !!window.__mse);
    await page.addScriptTag({ content: launcher });
    const expanded = () => page.evaluate(() => window.__mse.root().querySelector('.pill').getAttribute('aria-expanded'));
    assert.equal(await expanded(), 'false');
    const toggle = () => page.evaluate(() => new Promise(resolve => window.fixtureLauncher({ type: 'MSE_TOGGLE_PANEL' }, { id: 'fixture-extension' }, resolve)));
    assert.deepEqual(await toggle(), { ok: true });
    assert.equal(await expanded(), 'true');
    assert.deepEqual(await toggle(), { ok: true });
    assert.equal(await expanded(), 'false');
    assert.deepEqual(requests, [target]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
