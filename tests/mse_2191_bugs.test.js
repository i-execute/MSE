/**
 * MSE 2.19.1 Bug Regression Test Suite
 * Validating the 4 bugs in Agent Prompt 34:
 *
 * BUG 1: Remove all fabricated 'reasoning…' from Extensions/src/mse-bridge.js (delete 450ms timer,
 *        delete reader.read() fallback, map stages, change mse-ui.js running defaults from 'reasoning'
 *        to 'receiving response').
 * BUG 2: Router SSE must not lie about reasoning in Server/mse-router.js: default to 'receiving response',
 *        emit 'reasoning' only on actual reasoning deltas, emit 'writing answer' on content delta/completion.
 * BUG 3: Replace bare Unicode '←' back button in Extensions/src/mse-ui.js head() with inline SVG chevron.
 * BUG 4: Bot announce BOT_METHOD_INVALID fix & tunnel:show BUTTON_URL_INVALID URL fallback.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-test-node-'));
process.env.MSE_DATA_DIR = dataDir;
process.env.MSE_ADMIN_TOKEN = 'adm_test_token_2191';
process.env.MSE_PORT = '0';
process.env.MSE_MODEL = 'test-model';

const UI_PATH = path.join(__dirname, '../Extensions/src/mse-ui.js');
const ROUTER_PATH = path.join(__dirname, '../Server/mse-router.js');
const BRIDGE_PATH = path.join(__dirname, '../Extensions/src/mse-bridge.js');
const ARTIFACT_PATH = path.join(__dirname, '../Storage/artifacts/mse.user.js');

test('BUG 1: mse-bridge.js and mse-ui.js contain zero fabricated reasoning stages or timers', () => {
  const bridge = fs.readFileSync(BRIDGE_PATH, 'utf8');
  assert.equal(bridge.includes('stageTimer'), false, 'stageTimer must not exist in mse-bridge.js');
  assert.equal(bridge.includes('setTimeout') && bridge.includes('450'), false, '450ms timer must not exist in mse-bridge.js');
  assert.equal(bridge.includes("onStage('reasoning…')"), false, "fabricated onStage('reasoning…') must be eliminated");

  const ui = fs.readFileSync(UI_PATH, 'utf8');
  assert.ok(ui.includes("var stg = ai.stage || 'receiving response';"), "ai.stage must default to 'receiving response'");
  assert.ok(ui.includes("txt = (st.stage ? (st.stage.replace(/…+$/, '') + '…') : 'receiving response…');"), 'agentStrip must default to receiving response');

  const artifact = fs.readFileSync(ARTIFACT_PATH, 'utf8');
  assert.equal(artifact.includes("onStage('reasoning…')"), false, 'built artifact must not have fabricated reasoning calls');
  assert.equal(artifact.includes('stageTimer'), false, 'built artifact must not have stageTimer');
  assert.ok(artifact.includes('receiving response'), "built artifact must contain 'receiving response'");
});

test('BUG 2: router SSE emits honest stages in exact order and never lies about reasoning', async () => {
  const router = require('../Server/mse-router');
  let upstreamMode = 'no_reasoning';

  const upstream = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"data":[{"id":"test-model"}]}');
    }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (upstreamMode === 'no_reasoning') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        setTimeout(() => {
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '{"answer": "Paris"}' } }] }) + '\n\n');
          res.end('data: [DONE]\n\n');
        }, 20);
      } else if (upstreamMode === 'with_reasoning') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'thinking...' } }] }) + '\n\n');
        setTimeout(() => {
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '{"answer": "Paris"}' } }] }) + '\n\n');
          res.end('data: [DONE]\n\n');
        }, 20);
      }
    });
  });

  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  router.CFG.upstreamUrl = 'http://127.0.0.1:' + upstream.address().port;
  await new Promise((r) => router.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + router.server.address().port;

  const KEY = 'mse_' + '1'.repeat(48);
  await fetch(base + '/mse/v1/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY, moodleId: '2191' })
  });
  await fetch(base + '/admin/allow', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'adm_test_token_2191' },
    body: JSON.stringify({ moodleId: '2191' })
  });

  // Test 1: model with no reasoning
  upstreamMode = 'no_reasoning';
  const res1 = await fetch(base + '/mse/v1/agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ question: 'Capital of France?', options: ['Paris', 'Rome'] })
  });
  const text1 = await res1.text();
  const stages1 = [...text1.matchAll(/event: stage\ndata: (\{[^}]+\})/g)].map((m) => JSON.parse(m[1]).stage);
  assert.equal(stages1.includes('reasoning'), false, 'Non-reasoning model must NEVER emit reasoning stage');
  assert.equal(stages1[0], 'receiving response', 'Initial stage must be receiving response');
  assert.ok(stages1.includes('writing answer'), 'Must transition to writing answer on content');

  // Test 2: model with reasoning
  upstreamMode = 'with_reasoning';
  const res2 = await fetch(base + '/mse/v1/agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ question: 'Prove Fermat theorem', options: ['A', 'B'] })
  });
  const text2 = await res2.text();
  const stages2 = [...text2.matchAll(/event: stage\ndata: (\{[^}]+\})/g)].map((m) => JSON.parse(m[1]).stage);
  assert.deepEqual(stages2, ['receiving response', 'reasoning', 'writing answer']);

  router.server.close();
  upstream.close();
});

test('BUG 3: back button uses inline SVG chevron instead of bare Unicode arrow', () => {
  const ui = fs.readFileSync(UI_PATH, 'utf8');
  assert.equal(ui.includes("press(el('button', 'ib back-btn', '←')"), false, "Bare '←' arrow must be replaced");
  assert.ok(ui.includes('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"></path></svg>'), 'Must have inline SVG chevron');

  const artifact = fs.readFileSync(ARTIFACT_PATH, 'utf8');
  assert.equal(artifact.includes("'←'"), false, "Userscript must not contain '←'");
  assert.ok(artifact.includes('M15 18l-6-6 6-6'), 'Userscript must contain SVG path M15 18l-6-6 6-6');
});
