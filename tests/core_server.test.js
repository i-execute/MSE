'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const server = path.join(root, 'Server');
const { gatewayPage } = require(path.join(server, 'gateway-page.js'));
const body = { ok: true, version: '1.0.0', models: ['Study & review'] };

test('CORE gateway HTML uses slow idle or reduced static CORE, never a busy mark on completed responses', () => {
  const page = gatewayPage(body, 'https://example.net');
  for (const [file, type] of [['core-idle.svg', 'image/svg+xml'], ['core-static.svg', 'image/svg+xml'], ['favicon.ico', 'image/x-icon']]) {
    const expected = fs.readFileSync(path.join(server, 'bot', 'web', file)).toString('base64');
    assert.ok(page.includes('data:' + type + ';base64,' + expected), file);
  }
  assert.match(page, /<source media="\(prefers-reduced-motion: no-preference\)" srcset="data:image\/svg\+xml;base64,/);
  assert.ok(!page.includes(fs.readFileSync(path.join(server, 'bot', 'web', 'core.svg')).toString('base64')));
  assert.match(page, /<img class="brand-mark" src="data:image\/svg\+xml;base64,[^"]+" width="80" height="80" alt="">/);
  assert.match(page, /<h1>MSE Gateway<\/h1>/);
  assert.match(page, /Study &amp; review/);
  assert.match(page, /href="\/health"/);
});

test('headless gateway packages can render a legible page without optional artwork', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'gateway-page.js');
  fs.copyFileSync(path.join(server, 'gateway-page.js'), file);
  const html = require(file).gatewayPage(body, 'https://example.net');
  assert.match(html, /<h1>MSE Gateway<\/h1>/);
  assert.doesNotMatch(html, /<picture|<img |data:image/);
});

test('partially damaged optional art does not take down a healthy HTML landing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-art-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const web = path.join(dir, 'bot', 'web');
  fs.mkdirSync(web, { recursive: true });
  fs.mkdirSync(path.join(web, 'core-static.svg'));
  fs.writeFileSync(path.join(web, 'favicon.ico'), '');
  const file = path.join(dir, 'gateway-page.js');
  fs.copyFileSync(path.join(server, 'gateway-page.js'), file);
  const html = require(file).gatewayPage(body, 'https://example.net');
  assert.match(html, /<h1>MSE Gateway<\/h1>/);
  assert.doesNotMatch(html, /<img |data:image/);
});

test('labels and JSON display as literal text while the gateway data stays intact', () => {
  const state = { version: '2.0 <Preview>', models: ['Study "A" & <B>'] };
  const raw = JSON.stringify(state);
  const html = gatewayPage(state, 'Service <demo> & lab');
  assert.match(html, /Online · v2.0 &lt;Preview&gt;/);
  assert.match(html, /<code>Service &lt;demo&gt; &amp; lab<\/code>/);
  assert.ok(html.includes(' &amp; &lt;B&gt;'));
  assert.equal(JSON.stringify(state), raw);
});

test('installer help is plain, branded and available without installing anything', () => {
  const help = execFileSync('bash', [path.join(server, 'stack', 'install.sh'), '--help'], { encoding: 'utf8' });
  assert.match(help, /^\[ MSE \]  Gateway installer\n/);
  assert.match(help, /--update, --upgrade/);
  assert.doesNotMatch(help, /\u001b|^set -e/m);
});

test('only the browser landing view receives artwork; root and health keep their JSON contracts', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-core-'));
  const keys = ['MSE_DATA_DIR', 'MSE_ADMIN_TOKEN'];
  const saved = keys.map(key => process.env[key]);
  process.env.MSE_DATA_DIR = d;
  process.env.MSE_ADMIN_TOKEN = 'fixture-only';
  const { server: gateway } = require(path.join(server, 'mse-server.js'));
  t.after(() => {
    keys.forEach((key, i) => { if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i]; });
    fs.rmSync(d, { recursive: true, force: true });
  });
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => gateway.close(resolve)));
  const base = 'http://127.0.0.1:' + gateway.address().port;
  const html = await fetch(base, { headers: { Accept: 'text/html' } });
  assert.equal(html.status, 200);
  assert.match(html.headers.get('content-type'), /text\/html/);
  assert.match(await html.text(), /class="brand-mark"/);
  for (const [url, accept] of [['/', 'application/json'], ['/health', 'text/html']]) {
    const r = await fetch(base + url, { headers: { Accept: accept } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/json/);
    const b = await r.json();
    assert.equal(b.name, 'MSE gateway');
    assert.equal(b.ok, true);
    assert.ok(!('branding' in b));
  }
});
