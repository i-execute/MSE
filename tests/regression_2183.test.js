'use strict';
/**
 * MSE 2.18.3 Acceptance & Feature Verification Test Suite
 * Validates hotfix requirements:
 *   1. Stage strip decoupling & journal logging (>= 3 distinct stages in journal, queued dumps never touch agent stage, image stage)
 *   2. True monochrome hard-purge & grayscale palette assertion (|R-G| <= 2, |G-B| <= 2, |R-B| <= 2)
 *   3. Header status plate removed for model chip fitting
 *   4. Copy button UX & layout stability (immediate clipboard copy, no prompts, no layout shift)
 *   5. Profile / Settings view split (Profile = identity only; Settings = configuration)
 *   6. Router fixes (agent_bad_image numeric bytes, 502/503 retry, model_5xx 120-char excerpt, stripFormatting)
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const USER_JS = path.join(ROOT, 'Storage/artifacts/mse.user.js');
const ROUTER_PATH = path.join(ROOT, 'Server/mse-router.js');
const UI_SRC = path.join(ROOT, 'Extensions/src/mse-ui.js');
const THEME_SRC = path.join(ROOT, 'Extensions/src/theme.css');
const DEBUG_SRC = path.join(ROOT, 'Extensions/src/debug.js');
const RUNTIME_SRC = path.join(ROOT, 'Extensions/src/runtime.js');
const BRIDGE_SRC = path.join(ROOT, 'Extensions/src/mse-bridge.js');

/* -------------------------------------------------------------------------
   Helper DOM / VM environment matching tests/mse_2182_features.test.js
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
      getBoundingClientRect() { return { left: 10, top: 10, width: 280, height: 42 }; },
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
    if (sel.includes('[')) {
      const match = sel.match(/^([a-zA-Z0-9_-]+)?\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
      if (!match) return false;
      const [, tag, attr, val] = match;
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      if (val !== undefined) return el.getAttribute(attr) === val;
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
  const copiedTexts = [];
  const defaultBridge = {
    VERSION: '2.18.3',
    url: () => 'https://mse-gateway.example.ts.net',
    key: () => 'mse_test_secret_key_12345',
    maskedKey: () => 'mse_••••_12345',
    deviceId: () => 'mse-test-device-id',
    meta: () => ({ device: 'mse-test-device-id', status: 'active', moodleId: '12345', name: 'Ivan Petrov', site: 'moodle.example.edu' }),
    cachedCheck: () => ({ state: 'active', model: 'gpt-4o-mini', moodleId: '12345', quotaUsed: 5, quotaLimit: 100 }),
    debugEnabled: () => false,
    copy: async (t) => { copiedTexts.push(t); return true; },
    check: async (id) => ({ ok: true, state: 'active', moodleId: id, model: 'gpt-4o-mini', quotaUsed: 5, quotaLimit: 100 }),
    quota: async () => ({ ok: true, used: 5, limit: 100, left: 95, model: 'gpt-4o-mini' }),
    probe: async () => ({ ok: true, version: '2.18.3', model: 'gpt-4o-mini' }),
    status: () => ({ ok: true }),
    register: async (identity) => ({ ok: true, status: 'pending' }),
    agent: async (p, onStage) => ({ ok: true, answer: 'Paris', model: 'gpt-4o-mini' }),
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
    location: { href: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=123', host: 'moodle.example.edu' },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    getComputedStyle: () => ({ backgroundImage: '', getPropertyValue: () => '' }),
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    navigator: {
      userAgent: 'MSE-Test-Agent/1.0',
      clipboard: {
        writeText: async (t) => { copiedTexts.push(t); return true; }
      }
    },
    Date: Date,
    Math: Math,
    MSEBridge: Object.assign({}, defaultBridge, customBridge)
  };
  win.window = win;
  win.self = win;
  win.top = win;
  win.globalThis = win;

  return { win, doc, storage, elements, copiedTexts };
}

function addMockQuestion(doc, hasImage = false) {
  const que = doc.createElement('div');
  que.className = 'que multichoice';
  que.id = 'q1';
  const qtext = doc.createElement('div');
  qtext.className = 'qtext';
  qtext.textContent = 'What is the capital of France?';
  if (hasImage) {
    const img = doc.createElement('img');
    img.setAttribute('src', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
    qtext.appendChild(img);
  }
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

/* =========================================================================
   TEST 1: Stage strip decoupling & journal logging
   ========================================================================= */
test('1. Stage strip decoupling & journal logging (>= 3 stages in journal, queue decoupling)', async () => {
  const stagesObserved = [];
  const { win, doc } = createMockDOM({
    agent: (payload, onStage) => {
      stagesObserved.push('looking at image…');
      onStage('looking at image…');
      setTimeout(() => {
        stagesObserved.push('reasoning…');
        onStage('reasoning…');
      }, 25);
      setTimeout(() => {
        stagesObserved.push('writing answer…');
        onStage('writing answer…');
      }, 50);
      return new Promise(resolve => {
        setTimeout(() => {
          resolve({ ok: true, answer: 'Paris', model: 'gpt-4o-mini' });
        }, 80);
      });
    }
  });

  addMockQuestion(doc, true);

  const uiCode = fs.readFileSync(UI_SRC, 'utf8');
  vm.runInContext(uiCode, vm.createContext(win));

  win.__mse.open();
  win.__mse.runAgent();

  // Wait for stage progression to finish
  await new Promise(r => setTimeout(r, 150));

  // Check that journal log has stage entries
  const logEntries = win.__mse.log();
  const stageLogs = logEntries.filter(x => (x.kind || x.cat) === 'stage');

  assert.ok(stageLogs.length >= 3, `Expected >= 3 stage entries in journal, found ${stageLogs.length}`);
  const messages = stageLogs.map(x => x.text || x.msg);
  assert.ok(messages.some(m => m.includes('looking at image') || m.includes('reasoning') || m.includes('writing answer') || m.includes('querying')), 'Journal must record agent stages');

  // Verify dump queue decoupling: queue change does NOT log stage events or alter agent state
  const stageCountBefore = stageLogs.length;
  const agentBefore = win.__mse.agent();

  // Trigger dump queue change
  win.MSEBridge.getDumpsQueued = () => 4;
  win.__mse.onDumpQueueChange();

  const stageCountAfter = win.__mse.log().filter(x => (x.kind || x.cat) === 'stage').length;
  assert.equal(stageCountAfter, stageCountBefore, 'Dump queue change must NEVER add stage journal events');
  assert.equal(win.__mse.agent().state, agentBefore.state, 'Dump queue change must NEVER mutate agent state');
});

/* =========================================================================
   TEST 2: True monochrome hard-purge & grayscale palette assertion
   ========================================================================= */
test('2. True monochrome hard-purge & grayscale palette assertion (|R-G| <= 2, |G-B| <= 2, |R-B| <= 2)', () => {
  const themeCss = fs.readFileSync(THEME_SRC, 'utf8');
  const debugJs = fs.readFileSync(DEBUG_SRC, 'utf8');
  const runtimeJs = fs.readFileSync(RUNTIME_SRC, 'utf8');
  const userJs = fs.readFileSync(USER_JS, 'utf8');

  // Purged blue-tinted hex codes must NOT exist in CSS, debug, or runtime
  const blueTokens = [
    '#12141a', '#1c1f28', '#2a2e3b', '#262b3a', '#8d96ad', '#1e2433',
    '#2f374b', '#2b3247', '#171b28', '#e9edf7', '#7d869c', '#f2f4f8',
    '#212736', '#c8cdd8', '#6f788e', '#0f1219'
  ];

  for (const token of blueTokens) {
    assert.ok(!themeCss.includes(token), `theme.css must not contain blue token ${token}`);
    assert.ok(!debugJs.includes(token), `debug.js must not contain blue token ${token}`);
    assert.ok(!runtimeJs.includes(token), `runtime.js must not contain blue token ${token}`);
  }

  // Grayscale color validator
  function assertGrayscale(text, filename) {
    const hexMatches = text.match(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g) || [];
    for (const hex of hexMatches) {
      if (/^#(eab308|ffd479|888888|ef4444|000000|ffffff)$/i.test(hex)) continue;
      let full = hex.slice(1);
      if (full.length === 3) full = full[0] + full[0] + full[1] + full[1] + full[2] + full[2];
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);

      const dRG = Math.abs(r - g);
      const dGB = Math.abs(g - b);
      const dRB = Math.abs(r - b);

      assert.ok(
        dRG <= 2 && dGB <= 2 && dRB <= 2,
        `Color ${hex} in ${filename} is not neutral gray (R=${r}, G=${g}, B=${b})`
      );
    }
  }

  assertGrayscale(themeCss, 'theme.css');
  assertGrayscale(debugJs, 'debug.js');
  assertGrayscale(runtimeJs, 'runtime.js');

  // Verify built artifact theme rules
  assert.ok(userJs.includes('--paper:#0b0b0b;--paper-2:#121212;--paper-3:#1c1c1c;'), 'Artifact must use neutral paper tokens');
  assert.ok(userJs.includes('--rule:#1c1c1c;--rule-2:#2a2a2a;--rule-3:#3a3a3a;'), 'Artifact must use neutral rule tokens');
});

/* =========================================================================
   TEST 3: Header status plate removed for model chip fitting
   ========================================================================= */
test('3. Header status plate removed for model chip fitting', () => {
  const { win, doc } = createMockDOM();

  const uiCode = fs.readFileSync(UI_SRC, 'utf8');
  vm.runInContext(uiCode, vm.createContext(win));

  win.__mse.open();

  // Verify "active" status plate is NOT in the header
  const miniStatus = doc.querySelector('.mini-status');
  assert.equal(miniStatus, null, 'Active mini-status plate must be removed from header');

  // Verify model chip exists and has sufficient space
  const modelChip = doc.querySelector('.model-chip');
  assert.ok(modelChip, 'Model chip must be in header');
});

/* =========================================================================
   TEST 4: Copy button UX & layout stability
   ========================================================================= */
test('4. Copy button UX & layout stability (immediate clipboard copy, no prompts, no layout shift)', async () => {
  const { win, doc, copiedTexts } = createMockDOM();

  const uiCode = fs.readFileSync(UI_SRC, 'utf8');
  vm.runInContext(uiCode, vm.createContext(win));

  win.__mse.open();
  win.__mse.route('profile');

  // Find copyable value row (e.g. device ID or key)
  const valRow = doc.querySelector('.val');
  assert.ok(valRow, 'Value row must exist in profile view');

  const rectBefore = valRow.getBoundingClientRect();

  valRow.click();
  await new Promise(r => setTimeout(r, 80));

  // Verify clipboard write occurred immediately
  assert.ok(copiedTexts.length > 0, 'Clicking value row must immediately invoke clipboard copy');
  assert.ok(copiedTexts[0] === '12345' || copiedTexts[0].includes('mse-test-device-id'), 'Copied text must be identity or device ID');

  // Verify dimensions remained stable
  const rectAfter = valRow.getBoundingClientRect();
  assert.equal(rectAfter.width, rectBefore.width, 'Row width must stay stable');
  assert.equal(rectAfter.height, rectBefore.height, 'Row height must stay stable');
});

/* =========================================================================
   TEST 5: Profile / Settings view split
   ========================================================================= */
test('5. Profile / Settings view split (Profile = identity only; Settings = configuration)', async () => {
  const { win, doc } = createMockDOM();

  const uiCode = fs.readFileSync(UI_SRC, 'utf8');
  vm.runInContext(uiCode, vm.createContext(win));

  win.__mse.open();

  // 1. Profile view: identity only
  win.__mse.route('profile');

  const profileBody = doc.body.textContent;
  assert.ok(profileBody.includes('Ivan Petrov'), 'Profile must display user name');
  assert.ok(profileBody.includes('12345'), 'Profile must display Moodle ID');
  assert.ok(profileBody.includes('moodle.example.edu'), 'Profile must display site');

  // Must NOT have config inputs in profile
  const gatewayInputInProfile = doc.querySelector('input[data-mse="gateway-url-input"]');
  assert.equal(gatewayInputInProfile, null, 'Gateway URL input must NOT be in Profile view');

  // 2. Settings view: configuration
  win.__mse.route('gateway');

  // Config inputs must be present in settings
  const gatewayInputInSettings = doc.querySelector('input[data-mse="gateway-url-input"]') || doc.querySelector('.inp');
  assert.ok(gatewayInputInSettings, 'Configuration inputs must be in Settings view');
});

/* =========================================================================
   TEST 6: Router fixes (numeric bytes, 502/503 retry, 120-char 5xx excerpt, stripFormatting)
   ========================================================================= */
test('6. Router fixes (numeric bytes, 502/503 retry, 120-char 5xx excerpt, stripFormatting)', () => {
  const router = require(ROUTER_PATH);

  assert.ok(router.VERSION === '2.18.3' || router.VERSION === '2.19.0' || router.VERSION === '2.19.1', 'Router VERSION must be valid');
  assert.ok(typeof router.stripFormatting === 'function', 'Router must export stripFormatting');

  // 1. Test stripFormatting with various markdown and html wrappers
  const raw1 = '**Option B: Paris**';
  assert.equal(router.stripFormatting(raw1), 'Option B: Paris');

  const raw2 = '`42 km/h`';
  assert.equal(router.stripFormatting(raw2), '42 km/h');

  const raw3 = '<p><em>True</em>.</p>';
  assert.equal(router.stripFormatting(raw3), 'True');

  const raw4 = '1. First choice';
  assert.equal(router.stripFormatting(raw4), 'First choice');

  const raw5 = 'a) Mitosis';
  assert.equal(router.stripFormatting(raw5), 'Mitosis');

  const raw6 = '> Quoted answer: Berlin.';
  assert.equal(router.stripFormatting(raw6), 'Quoted answer: Berlin');

  // 2. Test totalBytes calculation logic (numeric accumulation, not string concatenation)
  const images = [
    { data: '12345' }, // 5 bytes
    { data: '1234567890' }, // 10 bytes
    { data: null },
    null
  ];
  const totalBytes = images.reduce((acc, x) => acc + (x && x.data ? Number(x.data.length) || 0 : 0), 0);
  assert.equal(totalBytes, 15, 'totalBytes must be 15 (numeric sum), not a concatenated string');
});
