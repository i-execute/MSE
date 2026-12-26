












const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const vm = require('vm');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-test-node-'));
process.env.MSE_DATA_DIR = dataDir;
process.env.MSE_ADMIN_TOKEN = 'adm_test_token_2191';
process.env.MSE_PORT = '0';
process.env.MSE_MODEL = 'test-model';

const UI_PATH = path.join(__dirname, '../Extensions/src/mse-ui.js');
const ROUTER_PATH = path.join(__dirname, '../Server/mse-router.js');
const BRIDGE_PATH = path.join(__dirname, '../Extensions/src/mse-bridge.js');
const ARTIFACT_PATH = path.join(__dirname, '../Extensions/iOS/mse.user.js');

function actualFunctions(source, names, context) {
  const bodies = names.map(name => {
    const pattern = new RegExp('^    function ' + name + '\\([^\\n]*\\) \\{[\\s\\S]*?^    \\}', 'm');
    const match = source.match(pattern);
    assert.ok(match, 'Missing runtime function ' + name);
    return match[0];
  });
  vm.runInNewContext(bodies.join('\n'), context);
  return context;
}

function localNode(tag, namespaceURI = null) {
  return {
    tagName: tag.toLowerCase(), namespaceURI, attributes: {}, children: [], classes: new Set(), ownText: '',
    set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); },
    get classList() { return { contains: cls => this.classes.has(cls), toggle: (cls, value) => value ? this.classes.add(cls) : this.classes.delete(cls) }; },
    set textContent(value) { this.ownText = String(value); },
    get textContent() { return this.ownText + this.children.map(node => node.textContent).join(''); },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    removeAttribute(name) { delete this.attributes[name]; },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener() {}
  };
}

function localDocument() {
  return { createElement: tag => localNode(tag), createElementNS: (namespace, tag) => localNode(tag, namespace) };
}

function checkObservedStages(source, label) {
  const owner = { state: 'running' };
  const journal = [];
  const context = actualFunctions(source, ['el', 'displayStatus', 'agentIsWorking', 'agentActivityLabel', 'showAgentStage', 'agentStrip'], {
    doc: localDocument(), state: { agent: owner, route: 'answers' }, pop: null,
    logAdd: (kind, ok, text) => journal.push({ kind, ok, text }),
    syncCoreActivity() {},
    setTimeout() { throw new Error('Stage presentation must not create fabricated timer events'); }
  });
  assert.equal(context.agentActivityLabel(owner), 'Sending request', label + ' initial pending label must be truthful');
  assert.equal(context.agentStrip().children[1].textContent, 'Sending request', label + ' pending strip must be truthful');
  context.showAgentStage(owner, 'reasoning', undefined);
  context.showAgentStage(owner, 'writing answer', 'server-stage');
  assert.equal(journal.length, 0, label + ' fabricated reasoning or writing label must be rejected');
  assert.equal(context.agentStrip().children[1].textContent, 'Sending request');
  context.showAgentStage(owner, 'receiving response', 'server-stage');
  assert.equal(context.agentStrip().children[1].textContent, 'Thinking');
  context.showAgentStage(owner, 'looking at image', 'server-stage');
  assert.equal(context.agentStrip().children[1].textContent, 'Looking at image');
  context.showAgentStage(owner, 'reasoning', 'server-stage');
  assert.equal(context.agentStrip().children[1].textContent, 'Reasoning…');
  context.showAgentStage(owner, 'writing answer', 'content-delta');
  assert.equal(context.agentStrip().children[1].textContent, 'Writing answer');
  context.showAgentStage(owner, 'reasoning', 'server-stage');
  assert.deepEqual(journal.map(entry => entry.text), ['Thinking', 'Looking at image', 'Reasoning…', 'Writing answer'], label + ' stages must follow observed events in order');
}

test('BUG 1: mse-bridge.js and mse-ui.js contain zero fabricated reasoning stages or timers', () => {
  const bridge = fs.readFileSync(BRIDGE_PATH, 'utf8');
  assert.equal(bridge.includes('stageTimer'), false, 'stageTimer must not exist in mse-bridge.js');
  assert.equal(bridge.includes('setTimeout') && bridge.includes('450'), false, '450ms timer must not exist in mse-bridge.js');
  assert.equal(bridge.includes("onStage('reasoning…')"), false, "fabricated onStage('reasoning…') must be eliminated");

  const ui = fs.readFileSync(UI_PATH, 'utf8');
  const artifact = fs.readFileSync(ARTIFACT_PATH, 'utf8');
  assert.equal(artifact.includes("onStage('reasoning…')"), false, 'platform artifact must not have fabricated reasoning calls');
  assert.equal(artifact.includes('stageTimer'), false, 'platform artifact must not have stageTimer');
  assert.ok(artifact.includes('receiving response'), "platform artifact must contain 'receiving response'");
  checkObservedStages(ui, 'UI source');
  checkObservedStages(artifact, 'iOS bundle');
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
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ answer: 'Sample format', confidence: 1, reason: 'Local fixture' }) } }] }) + '\n\n');
          res.end('data: [DONE]\n\n');
        }, 20);
      } else if (upstreamMode === 'with_reasoning') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'thinking...' } }] }) + '\n\n');
        setTimeout(() => {
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ answer: 'Sample format', confidence: 1, reason: 'Local fixture' }) } }] }) + '\n\n');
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
  const registration = await fetch(base + '/mse/v1/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY, moodleId: '2191', site: 'https://example.edu' })
  });
  await fetch(base + '/admin/approve', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'adm_test_token_2191' },
    body: JSON.stringify({ deviceId: (await registration.json()).device.deviceId, moodleId: '2191', site: 'https://example.edu' })
  });


  upstreamMode = 'no_reasoning';
  const res1 = await fetch(base + '/mse/v1/agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ type: 'multichoice', question: 'Synthetic local stage fixture: no reasoning', options: ['Sample format', 'Other format'] })
  });
  const text1 = await res1.text();
  const events1 = [...text1.matchAll(/event: stage\ndata: (\{[^}]+\})/g)].map((m) => JSON.parse(m[1]));
  const stages1 = events1.map(event => event.stage);
  assert.equal(stages1.includes('reasoning'), false, 'Non-reasoning model must NEVER emit reasoning stage');
  assert.equal(stages1[0], 'receiving response', 'Initial stage must be receiving response');
  assert.equal(events1.find(event => event.stage === 'writing answer')?.phaseSource, 'content-delta', 'Must transition to writing answer on observed content');
  const result1 = JSON.parse(text1.match(/event: result\ndata: ([^\n]+)/)[1]);
  assert.equal(result1.ok, true);
  assert.equal(result1.answer, 'Sample format');


  upstreamMode = 'with_reasoning';
  const res2 = await fetch(base + '/mse/v1/agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ type: 'multichoice', question: 'Synthetic local stage fixture: observed reasoning', options: ['Sample format', 'Other format'] })
  });
  const text2 = await res2.text();
  const events2 = [...text2.matchAll(/event: stage\ndata: (\{[^}]+\})/g)].map((m) => JSON.parse(m[1]));
  const stages2 = events2.map(event => event.stage);
  assert.deepEqual(stages2, ['receiving response', 'reasoning', 'writing answer']);
  assert.equal(events2[2].phaseSource, 'content-delta');
  const result2 = JSON.parse(text2.match(/event: result\ndata: ([^\n]+)/)[1]);
  assert.equal(result2.ok, true);
  assert.equal(result2.answer, 'Sample format');

  router.server.close();
  upstream.close();
});

function checkBackChevron(source, label) {
  const doc = localDocument();
  const context = actualFunctions(source, ['el', 'smallIcon', 'head'], {
    doc, state: { route: 'profile' }, headerMark: doc.createElement('span'),
    press: node => node, headerModel: () => ({ name: 'local preview', source: 'fixture' }),
    closePop() {}, toggleModelStatus() {}, leaveModelStatus() {}, render() {}
  });
  const header = context.head('Profile', null, 'back');
  const backButtons = header.children.filter(child => child.getAttribute('data-mse') === 'back-btn');
  assert.equal(backButtons.length, 1, label + ' must create one actual back button');
  const button = backButtons[0];
  assert.equal(button.tagName, 'button');
  assert.equal(button.getAttribute('aria-label'), 'back');
  assert.equal(button.textContent.includes('←'), false, label + ' contains a bare arrow');
  const icons = button.children.filter(child => child.tagName === 'svg');
  assert.equal(icons.length, 1, label + ' must render one inline SVG');
  const icon = icons[0];
  assert.equal(icon.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(icon.getAttribute('fill'), 'none');
  assert.equal(icon.getAttribute('stroke'), 'currentColor');
  assert.equal(icon.getAttribute('aria-hidden'), 'true');
  const bounds = icon.getAttribute('viewBox').split(/\s+/).map(Number);
  assert.equal(bounds.length, 4);
  assert.ok(bounds.every(Number.isFinite) && bounds[2] > 0 && bounds[3] > 0);
  const paths = icon.children.filter(child => child.tagName === 'path');
  assert.equal(paths.length, 1);
  const shape = paths[0].getAttribute('d').match(/^M\s*([\d.]+)\s+([\d.]+)\s*L\s*([\d.]+)\s+([\d.]+)\s*L\s*([\d.]+)\s+([\d.]+)\s*$/);
  assert.ok(shape, label + ' expected a three-vertex chevron path');
  const [x0, y0, x1, y1, x2, y2] = shape.slice(1).map(Number);
  const [left, top, width, height] = bounds;
  assert.ok([x0, x1, x2].every(x => x > left && x < left + width));
  assert.ok([y0, y1, y2].every(y => y > top && y < top + height));
  assert.equal(x0, x2, label + ' chevron right endpoints must align');
  assert.ok(x1 < x0 && y0 < y1 && y1 < y2, label + ' chevron must point left');
  assert.equal(y1 - y0, y2 - y1, label + ' chevron must be vertically symmetric');
}

test('BUG 3: back button uses inline SVG chevron instead of bare Unicode arrow', () => {
  const ui = fs.readFileSync(UI_PATH, 'utf8');
  assert.equal(ui.includes("press(el('button', 'ib back-btn', '←')"), false, "Bare '←' arrow must be replaced");
  const artifact = fs.readFileSync(ARTIFACT_PATH, 'utf8');
  assert.equal(artifact.includes("'←'"), false, "iOS bundle must not contain '←'");
  checkBackChevron(ui, 'UI source');
  checkBackChevron(artifact, 'iOS bundle');
});
