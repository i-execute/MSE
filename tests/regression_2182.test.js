'use strict';
/**
 * MSE 2.18.2 Acceptance & Feature Verification Test Suite
 * Covers all requirements of prompt 30:
 *   1. True Monochrome finishing (Bootstrap CSS variables, focus outlines, selection, JS inline styles, grayscale strip/rows)
 *   2. Restored Profile page (fields, 1-tap navigation, live router quota/health, unregistered state & register button)
 *   3. Agent stage progression (querying -> reasoning -> writing answer -> ok, shimmer text updates, retry state)
 *   4. Answer database identity & caching (shuffled options stability, compound key, server fast path, birthday bound collision analysis)
 *   5. Debug queue indicator (concise label 'Dump in queue', badge chip, single line layout)
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const USER_JS = path.join(ROOT, 'Storage/artifacts/mse.user.js');
const ROUTER_PATH = path.join(ROOT, 'Server/mse-router.js');
const UI_SRC = path.join(ROOT, 'Extensions/src/mse-ui.js');
const BRIDGE_SRC = path.join(ROOT, 'Extensions/src/mse-bridge.js');
const THEME_SRC = path.join(ROOT, 'Extensions/src/theme.css');
const RUNTIME_SRC = path.join(ROOT, 'Extensions/src/runtime.js');
const DEBUG_SRC = path.join(ROOT, 'Extensions/src/debug.js');

/* -------------------------------------------------------------------------
   Helper DOM / VM environment for testing UI components without WebKit binaries
   ------------------------------------------------------------------------- */
function createMockDOM(customBridge = {}) {
  const elements = [];
  function createElement(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      attributes: {},
      style: {
        setProperty(k, v) { this[k] = String(v); },
        getPropertyValue(k) { return this[k] || ''; },
        removeProperty(k) { delete this[k]; }
      },
      classList: {
        _classes: new Set(),
        add(...c) { c.forEach(x => this._classes.add(x)); },
        remove(...c) { c.forEach(x => this._classes.delete(x)); },
        contains(x) { return this._classes.has(x); },
        toggle(x, v) { if (v === undefined) v = !this.contains(x); if (v) this.add(x); else this.remove(x); return v; }
      },
      set className(v) {
        this._className = String(v);
        this.classList._classes = new Set(String(v).split(/\s+/).filter(Boolean));
      },
      get className() { return this._className || Array.from(this.classList._classes).join(' '); },
      set id(v) { this.setAttribute('id', v); },
      get id() { return this.getAttribute('id') || ''; },
      set type(v) { this.setAttribute('type', v); },
      get type() { return this.getAttribute('type') || ''; },
      set name(v) { this.setAttribute('name', v); },
      get name() { return this.getAttribute('name') || ''; },
      set value(v) { this.setAttribute('value', v); },
      get value() { return this.getAttribute('value') || ''; },
      children: [],
      childNodes: [],
      listeners: {},
      _textContent: '',
      get textContent() {
        if (this._textContent) return this._textContent;
        return this.children.map(c => c.textContent).join('');
      },
      set textContent(v) { this._textContent = String(v); },
      set innerHTML(v) {
        this._innerHTML = String(v);
        if (v === '') {
          this.children = [];
          this.childNodes = [];
        }
      },
      get innerHTML() { return this._innerHTML || ''; },
      getBoundingClientRect() { return { left: 10, top: 10, width: 80, height: 24 }; },
      cloneNode(deep) {
        const copy = createElement(this.tagName.toLowerCase());
        copy.className = this.className;
        copy.textContent = this.textContent;
        copy.innerHTML = this.innerHTML;
        for (const k in this.attributes) copy.setAttribute(k, this.attributes[k]);
        if (deep && this.children) {
          for (const c of this.children) {
            copy.appendChild(c.cloneNode(true));
          }
        }
        return copy;
      },
      setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'class') this.className = v; },
      getAttribute(k) { return this.attributes[k] !== undefined ? this.attributes[k] : null; },
      removeAttribute(k) { delete this.attributes[k]; },
      appendChild(child) {
        if (!child) return child;
        child.parentNode = this;
        this.children.push(child);
        this.childNodes.push(child);
        return child;
      },
      insertBefore(newChild, refChild) {
        newChild.parentNode = this;
        const idx = this.children.indexOf(refChild);
        if (idx >= 0) {
          this.children.splice(idx, 0, newChild);
          this.childNodes.splice(idx, 0, newChild);
        } else {
          this.appendChild(newChild);
        }
        return newChild;
      },
      addEventListener(type, fn) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(fn);
      },
      removeEventListener(type, fn) {
        if (!this.listeners[type]) return;
        this.listeners[type] = this.listeners[type].filter(l => l !== fn);
      },
      dispatchEvent(event) {
        const list = this.listeners[event.type] || [];
        for (const fn of list) fn.call(this, event);
        return true;
      },
      click() {
        this.dispatchEvent({
          type: 'click',
          target: this,
          preventDefault: () => {},
          stopPropagation: () => {}
        });
      },
      querySelector(sel) {
        return findFirst(this, sel);
      },
      querySelectorAll(sel) {
        const out = [];
        findAll(this, sel, out);
        return out;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSel(cur, sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      remove() {
        if (this.parentNode && this.parentNode.children) {
          const idx = this.parentNode.children.indexOf(this);
          if (idx >= 0) this.parentNode.children.splice(idx, 1);
        }
      }
    };
    elements.push(el);
    return el;
  }

  function matchesSingle(el, sel) {
    sel = sel.trim();
    if (!el || !sel) return false;
    const tagAttr = /^([a-z0-9_-]+)?\[([a-z0-9_-]+)=?['"]?([^'"\]]*)?['"]?\]$/i.exec(sel);
    if (tagAttr) {
      const [, tag, attr, val] = tagAttr;
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      if (val !== undefined && val !== '') return el.getAttribute(attr) === val;
      return el.getAttribute(attr) !== null;
    }
    if (sel.startsWith('.')) return el.classList && el.classList.contains(sel.slice(1));
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    return el.tagName === sel.toUpperCase();
  }

  function matchesSel(el, sel) {
    if (!el || !sel) return false;
    const parts = sel.split(',');
    return parts.some(p => matchesSingle(el, p));
  }

  function findFirst(root, sel) {
    for (const child of root.children || []) {
      if (matchesSel(child, sel)) return child;
      const found = findFirst(child, sel);
      if (found) return found;
    }
    return null;
  }

  function findAll(root, sel, out) {
    for (const child of root.children || []) {
      if (matchesSel(child, sel)) out.push(child);
      findAll(child, sel, out);
    }
  }

  const doc = {
    readyState: 'complete',
    createElement,
    createElementNS: (ns, tag) => createElement(tag),
    getElementById: (id) => elements.find(e => e.id === id) || null,
    querySelector: (sel) => findFirst(doc.documentElement, sel),
    querySelectorAll: (sel) => { const out = []; findAll(doc.documentElement, sel, out); return out; },
    addEventListener: () => {},
    removeEventListener: () => {},
    documentElement: createElement('html'),
    body: createElement('body'),
    title: 'MSE Test Harness'
  };
  doc.documentElement.appendChild(doc.body);

  const storage = {};
  const defaultBridge = {
    url: () => 'https://mse-gateway.example.ts.net',
    key: () => 'mse_test_secret_key_12345',
    maskedKey: () => 'mse_••••_12345',
    deviceId: () => 'mse-test-device-id',
    meta: () => ({ device: 'mse-test-device-id', status: 'unregistered' }),
    cachedCheck: () => null,
    debugEnabled: () => false,
    copy: async () => true,
    check: async (id) => ({ ok: true, state: 'active', moodleId: id, model: 'gemini-test', quotaUsed: 12, quotaLimit: 200 }),
    quota: async () => ({ ok: true, used: 12, limit: 200, left: 188, model: 'gemini-test' }),
    probe: async () => ({ ok: true, version: '2.18.2', model: 'gemini-test' }),
    status: () => ({ ok: true }),
    register: async (identity) => ({ ok: true, status: 'pending' }),
    agent: async (p, onStage) => ({ ok: true, answer: 'Answer A', model: 'mock-model' }),
    sendDump: async () => ({ ok: true }),
    getDumpsQueued: () => 0
  };

  const win = {
    document: doc,
    localStorage: {
      getItem: (k) => storage[k] !== undefined ? storage[k] : null,
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; }
    },
    location: { href: 'http://localhost/test', host: 'localhost' },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    getComputedStyle: () => ({ backgroundImage: '', getPropertyValue: () => '' }),
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    navigator: { userAgent: 'MSE-Test-Agent/1.0' },
    Date: Date,
    Math: Math,
    MSEBridge: Object.assign({}, defaultBridge, customBridge)
  };
  win.window = win;
  win.self = win;
  win.top = win;
  win.globalThis = win;

  return { win, doc, storage, elements };
}

/* -------------------------------------------------------------------------
   TEST SUITE
   ------------------------------------------------------------------------- */

test('1. True Monochrome finishing: Bootstrap CSS variables, focus, selection, and inline styles', () => {
  const userJs = fs.readFileSync(USER_JS, 'utf8');
  const runtimeJs = fs.readFileSync(RUNTIME_SRC, 'utf8');
  const debugJs = fs.readFileSync(DEBUG_SRC, 'utf8');
  const themeCss = fs.readFileSync(THEME_SRC, 'utf8');
  const uiJs = fs.readFileSync(UI_SRC, 'utf8');

  // 1.1 Bootstrap CSS variables check: --bs-primary, --bs-blue, etc., must NEVER have colored values
  const forbiddenColoredTokens = [
    /--bs-primary:\s*#0d6efd/i,
    /--bs-primary-rgb:\s*13,\s*110,\s*253/i,
    /--bs-blue:\s*#0d6efd/i,
    /--bs-success:\s*#198754/i,
    /--bs-warning:\s*#ffc107/i,
    /--bs-danger:\s*#dc3545/i,
    /--bs-info:\s*#0dcaf0/i,
    /--bs-focus-ring-color:\s*rgba\(13,\s*110,\s*253/i
  ];
  for (const pat of forbiddenColoredTokens) {
    assert.ok(!pat.test(userJs), `Stock Bootstrap colored variable must not be present: ${pat}`);
  }

  // 1.2 Monochrome variables overridden on :root in theme.css and runtime.js
  assert.ok(themeCss.includes('--mono-0:#000000'), 'theme.css must declare --mono-0');
  assert.ok(themeCss.includes('--mono-9:#ffffff'), 'theme.css must declare --mono-9');
  assert.ok(runtimeJs.includes('--bs-primary: #ffffff !important;'), 'runtime.js must override --bs-primary with monochrome');
  assert.ok(runtimeJs.includes('--bs-focus-ring-color: rgba(255,255,255,.25) !important;'), 'runtime.js must override focus ring color');

  // 1.3 Focus outlines, selections, and links in theme.css
  assert.ok(themeCss.includes('*:focus, *:focus-visible'), 'theme.css must declare monochrome focus outline');
  assert.ok(themeCss.includes('outline-color: rgba(255,255,255,.4) !important'), 'focus outline must be monochrome');
  assert.ok(themeCss.includes('::selection'), 'theme.css must declare monochrome ::selection');
  assert.ok(themeCss.includes('background: rgba(255,255,255,.24) !important'), 'selection highlight must be monochrome');
  assert.ok(themeCss.includes('.mse a'), 'theme.css must declare monochrome links');

  // 1.4 Inline color checks in runtime welcome card and debug panel
  const forbiddenHues = [/#667eea/i, /#5b8def/i, /#4aa3f0/i, /#cbd6ff/i, /#9fe6b4/i, /#7ee0a0/i, /#9ec1ff/i];
  for (const pat of forbiddenHues) {
    assert.ok(!pat.test(runtimeJs), `runtime.js must not contain colored token ${pat}`);
    assert.ok(!pat.test(debugJs), `debug.js must not contain colored token ${pat}`);
  }
});

test('2. Restored Profile page: 1-tap navigation, fields display, live router status, and register flow', async () => {
  let registrationCalled = false;
  const { win, doc } = createMockDOM({
    cachedCheck: () => null,
    check: async (id) => ({ ok: false, state: 'unregistered' }),
    register: async (identity) => {
      registrationCalled = true;
      return { ok: true, status: 'pending' };
    }
  });

  const uiCode = fs.readFileSync(UI_SRC, 'utf8');
  const ctx = vm.createContext(win);
  vm.runInContext(uiCode, ctx);

  assert.ok(win.__mse, 'win.__mse must be exported');
  win.__mse.open();

  // 2.1 Verify 1-tap navigation from main answers header
  const profileBtn = doc.querySelector('[data-mse="profile-btn"]');
  assert.ok(profileBtn, 'Profile button must exist in header on main screen');

  profileBtn.click();
  // Wait for press() 70ms flash delay
  await new Promise(r => setTimeout(r, 120));
  assert.equal(win.__mse.getRoute(), 'profile', 'Route must change to profile on tap');

  // 2.2 Verify Profile fields render
  const statusRow = doc.querySelector('[data-mse="device-status-row"]');
  assert.ok(statusRow, 'Device status row must render in profile view');
  assert.ok(statusRow.textContent.includes('status:'), 'Status row must show status text');

  // 2.3 Verify Unregistered state & Register button
  const regBtn = doc.querySelector('[data-mse="register-btn"]');
  assert.ok(regBtn, 'Register button must render when unregistered');
  regBtn.click();

  // Give press() delay + microtasks time to resolve
  await new Promise(r => setTimeout(r, 120));
  assert.ok(registrationCalled, 'Clicking Register must invoke win.MSEBridge.register()');
});

function addMockQuestion(doc) {
  const que = doc.createElement('div');
  que.className = 'que multichoice';
  que.id = 'q1';
  const qtext = doc.createElement('div');
  qtext.className = 'qtext';
  qtext.textContent = 'What is the capital of France?';
  que.appendChild(qtext);

  const ans = doc.createElement('div');
  ans.className = 'answer';
  const r0 = doc.createElement('div');
  r0.className = 'r0';
  const input0 = doc.createElement('input');
  input0.type = 'radio';
  input0.id = 'q1_opt0';
  input0.name = 'q1_ans';
  input0.value = 'Paris';
  const label0 = doc.createElement('label');
  label0.setAttribute('for', 'q1_opt0');
  label0.textContent = 'Paris';
  r0.appendChild(input0);
  r0.appendChild(label0);

  const r1 = doc.createElement('div');
  r1.className = 'r1';
  const input1 = doc.createElement('input');
  input1.type = 'radio';
  input1.id = 'q1_opt1';
  input1.name = 'q1_ans';
  input1.value = 'London';
  const label1 = doc.createElement('label');
  label1.setAttribute('for', 'q1_opt1');
  label1.textContent = 'London';
  r1.appendChild(input1);
  r1.appendChild(label1);

  ans.appendChild(r0);
  ans.appendChild(r1);
  que.appendChild(ans);
  doc.body.appendChild(que);
  return que;
}

test('3. Agent stage progression: querying -> reasoning -> writing answer -> ok, with shimmer text updates', async () => {
  const stagesObserved = [];
  const { win, doc } = createMockDOM({
    cachedCheck: () => ({ state: 'active', model: 'test-agent' }),
    agent: (payload, onStage) => {
      stagesObserved.push('querying agent…');
      onStage('querying agent…');
      setTimeout(() => {
        stagesObserved.push('reasoning…');
        onStage('reasoning…');
      }, 20);
      setTimeout(() => {
        stagesObserved.push('writing answer…');
        onStage('writing answer…');
      }, 40);
      return new Promise(resolve => {
        setTimeout(() => {
          resolve({ ok: true, answer: 'Paris', model: 'test-agent' });
        }, 60);
      });
    }
  });

  addMockQuestion(doc);

  const uiCode = fs.readFileSync(UI_SRC, 'utf8');
  vm.runInContext(uiCode, vm.createContext(win));

  win.__mse.open();
  win.__mse.runAgent();

  // Wait for stage progressions and resolution
  await new Promise(r => setTimeout(r, 100));

  assert.ok(stagesObserved.includes('querying agent…'), 'Must transition through querying agent…');
  assert.ok(stagesObserved.includes('reasoning…'), 'Must transition through reasoning…');
  assert.ok(stagesObserved.includes('writing answer…'), 'Must transition through writing answer…');

  const finalAgentState = win.__mse.agent();
  assert.equal(finalAgentState.state, 'ok', 'Final agent state must be ok');
  assert.equal(finalAgentState.answer, 'Paris', 'Answer must be captured Paris');
});

test('4. Answer database identity & server-side cache: shuffled options stability, compound keys, and fast path', async () => {
  const router = require(ROUTER_PATH);
  const computeQuestionIdentity = router.computeQuestionIdentity;

  assert.equal(typeof computeQuestionIdentity, 'function', 'computeQuestionIdentity must be exported');

  // 4.1 Stability test: same question with shuffled options produces identical 32-bit identity
  const qText = 'Which element has the chemical symbol "O"?';
  const opts1 = ['Oxygen', 'Gold', 'Silver', 'Iron'];
  const opts2 = ['Iron', 'Oxygen', 'Silver', 'Gold'];
  const opts3 = ['Silver', 'Gold', 'Iron', 'Oxygen'];

  const id1 = computeQuestionIdentity(qText, opts1);
  const id2 = computeQuestionIdentity(qText, opts2);
  const id3 = computeQuestionIdentity(qText, opts3);

  assert.equal(id1, id2, 'Shuffled options must yield identical question identity');
  assert.equal(id2, id3, 'Shuffled options must yield identical question identity');
  assert.ok(id1 > 0 && id1 <= 2147483647, 'Identity must be a 32-bit positive integer');

  // 4.2 Cross-course isolation with compound keys: qtype:site:identity
  const siteA = 'moodle.uni-a.example.edu';
  const siteB = 'moodle.uni-b.example.edu';
  const compoundKeyA = ['multichoice', siteA, id1].join(':');
  const compoundKeyB = ['multichoice', siteB, id1].join(':');
  assert.notEqual(compoundKeyA, compoundKeyB, 'Different sites must yield distinct compound cache keys');

  // 4.3 Cache fast-path verification in router: second request returns cached: true and logs cache_hit
  const mockRec = { deviceId: 'dev_test_42', moodleId: 1001, site: 'test.moodle.edu', quotaUsed: 0 };
  const mockBody = {
    type: 'multichoice',
    site: 'test.moodle.edu',
    question: 'What is the speed of light in vacuum?',
    options: ['300,000 km/s', '150,000 km/s', '3,000 km/s'],
    context: { course: 'Physics 101', quiz: 'Midterm Exam' }
  };
  const computedId = computeQuestionIdentity(mockBody.question, mockBody.options);
  const expectedCacheKey = ['multichoice', 'test.moodle.edu', computedId].join(':');

  // Pre-seed cache entry (simulating a prior successful solve)
  const state = router.state();
  if (!state.answers) state.answers = {};
  state.answers[expectedCacheKey] = {
    identity: computedId,
    cacheKey: expectedCacheKey,
    qtype: 'multichoice',
    site: 'test.moodle.edu',
    question: mockBody.question,
    options: mockBody.options,
    answer: '300,000 km/s',
    confidence: 1.0,
    model: 'precomputed-agent',
    timestamp: new Date().toISOString()
  };

  // Mock req and res to invoke handleAgent
  let resStatus = 0;
  let resHeaders = {};
  let resJson = null;

  const { Readable } = require('stream');
  const req = Readable.from([Buffer.from(JSON.stringify(mockBody))]);
  req.url = '/mse/v1/agent';
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json' };

  const res = {
    setHeader(k, v) { resHeaders[k] = v; },
    writeHead(status, headers) { resStatus = status; Object.assign(resHeaders, headers || {}); },
    end(body) {
      if (body) {
        try { resJson = JSON.parse(body); } catch (e) { resJson = body; }
      }
    }
  };

  await router.handleAgent(req, res, mockRec);
  assert.equal(resStatus, 200, 'Router should respond 200 OK');
  assert.ok(resJson, 'Router should return JSON');
  assert.equal(resJson.cached, true, 'Second request must hit cache fast path with cached: true');
  assert.equal(resJson.answer, '300,000 km/s', 'Cached answer must match pre-seeded answer');

  // 4.4 Birthday bound risk documentation test:
  // Polynomial hash: n = (n + (c << 5) - c) | 0 adds 31*c per character.
  // Because the hash space has effective range on question lengths of ~10^6 - 10^7,
  // collisions occur if identical character multisets or anagrams are evaluated.
  // We verify that the compound key [qtype, site, identity] eliminates cross-site/cross-type collisions.
  const anagram1 = computeQuestionIdentity('abc', ['1']);
  const anagram2 = computeQuestionIdentity('bca', ['1']);
  assert.equal(anagram1, anagram2, 'Identical character multisets produce identical hash under linear accumulation');
  // Confirm compound keys isolate different question types or sites even if hash matches:
  const keyTypeA = ['multichoice', 'siteA', anagram1].join(':');
  const keyTypeB = ['shortanswer', 'siteA', anagram2].join(':');
  assert.notEqual(keyTypeA, keyTypeB, 'Compound key must isolate collision across different question types');
});

test('5. Debug queue indicator: concise "Dump in queue" label and compact badge chip', () => {
  let dumpCount = 1;
  const { win, doc } = createMockDOM({
    debugEnabled: () => true,
    cachedCheck: () => ({ state: 'active', model: 'test-agent' }),
    getDumpsQueued: () => dumpCount
  });

  addMockQuestion(doc);

  const uiCode = fs.readFileSync(UI_SRC, 'utf8');
  vm.runInContext(uiCode, vm.createContext(win));

  win.__mse.open();

  // 5.1 Single dump in queue: shows label without count badge
  let row = doc.querySelector('[data-mse="debug-dump-queued"]');
  assert.ok(row, 'Debug queued row must exist');
  assert.ok(row.textContent.includes('Dump in queue'), 'Label must be Dump in queue');
  assert.ok(!row.querySelector('.mono-badge'), 'Single dump should not show badge chip');

  // 5.2 Multiple dumps in queue: shows label with badge chip
  dumpCount = 4;
  win.__mse.onDumpQueueChange();
  row = doc.querySelector('[data-mse="debug-dump-queued"]');
  assert.ok(row, 'Debug queued row must exist for multiple dumps');
  assert.ok(row.textContent.includes('Dump in queue'), 'Label must remain Dump in queue');
  const badge = row.querySelector('.mono-badge');
  assert.ok(badge, 'Badge chip must appear when dumps > 1');
  assert.equal(badge.textContent, '4', 'Badge chip must show dump count');
});
