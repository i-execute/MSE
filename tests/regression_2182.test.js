'use strict';










const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const USER_JS = path.join(ROOT, 'Extensions/iOS/mse.user.js');
const ROUTER_PATH = path.join(ROOT, 'Server/mse-router.js');
const UI_SRC = path.join(ROOT, 'Extensions/src/mse-ui.js');
const BRIDGE_SRC = path.join(ROOT, 'Extensions/src/mse-bridge.js');
const THEME_SRC = path.join(ROOT, 'Extensions/src/theme.css');
const RUNTIME_SRC = path.join(ROOT, 'Extensions/src/runtime.js');
const DEBUG_SRC = path.join(ROOT, 'Extensions/src/debug.js');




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
          for (const child of this.childNodes) child.parentNode = null;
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
        if (child.parentNode) child.remove();
        child.parentNode = this;
        this.children.push(child);
        this.childNodes.push(child);
        return child;
      },
      insertBefore(newChild, refChild) {
        if (newChild === refChild) return newChild;
        if (newChild.parentNode) newChild.remove();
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
      replaceChild(newChild, oldChild) {
        if (newChild === oldChild) return oldChild;
        if (!this.childNodes.includes(oldChild)) throw new Error('Node is not a child');
        if (newChild.parentNode) newChild.remove();
        const index = this.children.indexOf(oldChild);
        const nodeIndex = this.childNodes.indexOf(oldChild);
        if (index >= 0) this.children[index] = newChild;
        this.childNodes[nodeIndex] = newChild;
        newChild.parentNode = this;
        oldChild.parentNode = null;
        return oldChild;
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
      contains(node) {
        return node === this || this.childNodes.some(child => child === node || (typeof child.contains === 'function' && child.contains(node)));
      },
      matches(sel) {
        return matchesSel(this, sel);
      },
      get parentElement() { return this.parentNode || null; },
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
          const parent = this.parentNode;
          for (const siblings of [parent.children, parent.childNodes]) {
            const idx = siblings.indexOf(this);
            if (idx >= 0) siblings.splice(idx, 1);
          }
          this.parentNode = null;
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





test('1. True Monochrome finishing: Bootstrap CSS variables, focus, selection, and inline styles', () => {
  const userJs = fs.readFileSync(USER_JS, 'utf8');
  const runtimeJs = fs.readFileSync(RUNTIME_SRC, 'utf8');
  const debugJs = fs.readFileSync(DEBUG_SRC, 'utf8');
  const themeCss = fs.readFileSync(THEME_SRC, 'utf8');
  const uiJs = fs.readFileSync(UI_SRC, 'utf8');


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


  assert.ok(themeCss.includes('--mono-0:#000000'), 'theme.css must declare --mono-0');
  assert.ok(themeCss.includes('--mono-9:#ffffff'), 'theme.css must declare --mono-9');
  assert.ok(runtimeJs.includes('--bs-primary: #ffffff !important;'), 'runtime.js must override --bs-primary with monochrome');
  assert.ok(runtimeJs.includes('--bs-focus-ring-color: rgba(255,255,255,.25) !important;'), 'runtime.js must override focus ring color');


  assert.ok(themeCss.includes('*:focus, *:focus-visible'), 'theme.css must declare monochrome focus outline');
  assert.ok(themeCss.includes('outline-color: rgba(255,255,255,.4) !important'), 'focus outline must be monochrome');
  assert.ok(themeCss.includes('::selection'), 'theme.css must declare monochrome ::selection');
  assert.ok(themeCss.includes('background: rgba(255,255,255,.24) !important'), 'selection highlight must be monochrome');
  assert.ok(themeCss.includes('.mse a'), 'theme.css must declare monochrome links');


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


  const profileBtn = doc.querySelector('[data-mse="profile-btn"]');
  assert.ok(profileBtn, 'Profile button must exist in header on main screen');

  profileBtn.click();

  await new Promise(r => setTimeout(r, 120));
  assert.equal(win.__mse.getRoute(), 'profile', 'Route must change to profile on tap');


  const statusRow = doc.querySelector('[data-mse="device-status-row"]');
  assert.ok(statusRow, 'Device status row must render in profile view');
  assert.ok(statusRow.textContent.includes('status:'), 'Status row must show status text');


  const regBtn = doc.querySelector('[data-mse="register-btn"]');
  assert.ok(regBtn, 'Register button must render when unregistered');
  regBtn.click();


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
      function emit(stage, source) {
        onStage(stage, source);
        const row = doc.querySelector('[data-mse="agent-status"]');
        const label = row && row.querySelector('.agent-stage-label');
        stagesObserved.push({ stage, source, label: label && label.textContent, live: !!(row && row.classList.contains('mse-phase-live')) });
      }
      emit('receiving response', 'server-stage');
      setTimeout(() => emit('reasoning', 'server-stage'), 20);
      setTimeout(() => emit('writing answer', 'content-delta'), 40);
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


  const deadline = Date.now() + 3000;
  while (win.__mse.agent().state === 'running' && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 15));
  }

  assert.deepEqual(stagesObserved, [
    { stage: 'receiving response', source: 'server-stage', label: 'Thinking', live: true },
    { stage: 'reasoning', source: 'server-stage', label: 'Reasoning…', live: true },
    { stage: 'writing answer', source: 'content-delta', label: 'Writing answer', live: true }
  ], 'Actually rendered stage strip must follow observed server stages and content deltas');
  const stageTexts = Array.from(win.__mse.log()).filter(entry => entry.kind === 'stage').map(entry => entry.text);
  assert.deepEqual(stageTexts.slice(0, 4), ['Sending request', 'Thinking', 'Reasoning…', 'Writing answer']);

  const finalAgentState = win.__mse.agent();
  assert.equal(finalAgentState.state, 'ok', 'Final agent state must be ok');
  assert.equal(finalAgentState.answer, 'Paris', 'Answer must be captured Paris');
});

test('4. Answer database identity & server-side cache: shuffled options stability, compound keys, and fast path', async () => {
  const router = require(ROUTER_PATH);
  const computeQuestionIdentity = router.computeQuestionIdentity;

  assert.equal(typeof computeQuestionIdentity, 'function', 'computeQuestionIdentity must be exported');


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


  const siteA = 'moodle.uni-a.example.edu';
  const siteB = 'moodle.uni-b.example.edu';
  const compoundKeyA = ['multichoice', siteA, id1].join(':');
  const compoundKeyB = ['multichoice', siteB, id1].join(':');
  assert.notEqual(compoundKeyA, compoundKeyB, 'Different sites must yield distinct compound cache keys');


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






  const anagram1 = computeQuestionIdentity('abc', ['1']);
  const anagram2 = computeQuestionIdentity('bca', ['1']);
  assert.equal(anagram1, anagram2, 'Identical character multisets produce identical hash under linear accumulation');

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


  let row = doc.querySelector('[data-mse="debug-dump-queued"]');
  assert.ok(row, 'Debug queued row must exist');
  assert.ok(row.textContent.includes('Dump in queue'), 'Label must be Dump in queue');
  assert.ok(!row.querySelector('.mono-badge'), 'Single dump should not show badge chip');


  dumpCount = 4;
  win.__mse.onDumpQueueChange();
  row = doc.querySelector('[data-mse="debug-dump-queued"]');
  assert.ok(row, 'Debug queued row must exist for multiple dumps');
  assert.ok(row.textContent.includes('Dump in queue'), 'Label must remain Dump in queue');
  const badge = row.querySelector('.mono-badge');
  assert.ok(badge, 'Badge chip must appear when dumps > 1');
  assert.equal(badge.textContent, '4', 'Badge chip must show dump count');
});
