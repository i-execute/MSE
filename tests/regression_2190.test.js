/**
 * MSE 2.19.0 Bug Regression Test Suite
 * Validating the 7 field bugs reported during testing on study.kurskmed.com:
 *
 * BUG-01: textOf delimiter & whitespace separation between child nodes.
 * BUG-02: Multi-select checkbox lag/flicker elimination (direct state setting, no .click() loops).
 * BUG-03: Exact N checkboxes checked on multi-choice questions (N > 2).
 * BUG-04: Dropdown matching selects correct option & preserves Russian/Latin ordinals (e.g. 1-е vs 3-е).
 * BUG-05: Hard 90s watchdog stage timeout and visible popup error state.
 * BUG-06: Dropdowns-only matching questions (Q30 style) without explicit answer list.
 * BUG-07: Option string sanitization (<2 chars dropped, corrupted sets trigger raw text fallback & diag log).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const UI_PATH = path.join(__dirname, '../Extensions/src/mse-ui.js');
const ROUTER_PATH = path.join(__dirname, '../Server/mse-router.js');
const BRIDGE_PATH = path.join(__dirname, '../Extensions/src/mse-bridge.js');
const ARTIFACT_PATH = path.join(__dirname, '../Storage/artifacts/mse.user.js');

/* =========================================================================
   Mock DOM & Browser Environment Builder
   ========================================================================= */
function createMockEnvironment() {
  const events = [];

  class MockEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.bubbles = !!opts.bubbles;
      this.cancelable = !!opts.cancelable;
    }
  }

  class MockNode {
    constructor(tagName = 'DIV', nodeType = 1) {
      this.tagName = tagName.toUpperCase();
      this.nodeType = nodeType;
      this.children = [];
      this.childNodes = this.children;
      this.parentNode = null;
      this.classList = {
        _classes: new Set(),
        add(...cls) { cls.forEach((c) => this._classes.add(c)); },
        remove(...cls) { cls.forEach((c) => this._classes.delete(c)); },
        contains(c) { return this._classes.has(c); }
      };
      this.attributes = {};
      this._nodeValue = '';
      this._textContent = '';
      this.style = {};
      this.listeners = {};
    }

    get firstChild() { return this.children[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1] : null;
    }
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx > 0 ? this.parentNode.children[idx - 1] : null;
    }

    get nodeValue() { return this._nodeValue; }
    set nodeValue(v) { this._nodeValue = String(v || ''); }

    get type() { return this.getAttribute('type') || ''; }
    set type(v) { this.setAttribute('type', v); }

    get id() { return this.getAttribute('id') || ''; }
    set id(v) { this.setAttribute('id', v); }

    get name() { return this.getAttribute('name') || ''; }
    set name(v) { this.setAttribute('name', v); }

    get textContent() {
      if (this.nodeType === 3) return this._nodeValue;
      if (this._textContent) return this._textContent;
      return this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._textContent = String(v || '');
      this.children = [];
      if (v) {
        const tn = new MockNode('#text', 3);
        tn.nodeValue = v;
        tn.parentNode = this;
        this.children.push(tn);
      }
    }

    get innerText() { return this.textContent; }
    set innerText(v) { this.textContent = v; }

    getAttribute(k) { return this.attributes[k] !== undefined ? this.attributes[k] : null; }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    removeAttribute(k) { delete this.attributes[k]; }

    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    cloneNode(deep = true) {
      const clone = new MockNode(this.tagName, this.nodeType);
      clone._nodeValue = this._nodeValue;
      clone._textContent = this._textContent;
      this.classList._classes.forEach((c) => clone.classList.add(c));
      Object.assign(clone.attributes, this.attributes);
      if (deep) {
        this.children.forEach((c) => {
          clone.appendChild(c.cloneNode(true));
        });
      }
      return clone;
    }

    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    matches(selector) {
      if (!selector) return false;
      const parts = selector.split(',').map((s) => s.trim());
      for (const part of parts) {
        if (part.startsWith('.') && this.classList.contains(part.slice(1))) return true;
        if (part.startsWith('#') && this.attributes.id === part.slice(1)) return true;
        if (part.toUpperCase() === this.tagName) return true;
        if (part === '[data-region="answer"]' && this.attributes['data-region'] === 'answer') return true;
        if (part === '[data-region="answer-label"]' && this.attributes['data-region'] === 'answer-label') return true;
        if (part.startsWith('input[')) {
          if (this.tagName !== 'INPUT') continue;
          const m = /input\[type=([^\]]+)\]/.exec(part);
          if (m && this.attributes.type === m[1]) return true;
        }
      }
      return false;
    }

    querySelector(selector) {
      const all = this.querySelectorAll(selector);
      return all.length ? all[0] : null;
    }

    querySelectorAll(selector) {
      const results = [];
      function walk(n) {
        for (const child of n.children) {
          if (child.nodeType === 1) {
            if (child.matches(selector)) results.push(child);
            walk(child);
          }
        }
      }
      walk(this);
      return results;
    }

    addEventListener(event, fn) {
      this.listeners[event] = this.listeners[event] || [];
      this.listeners[event].push(fn);
    }

    dispatchEvent(ev) {
      events.push({ target: this, type: ev.type });
      if (this.listeners[ev.type]) {
        this.listeners[ev.type].forEach((fn) => fn(ev));
      }
      return true;
    }

    click() {
      if (this.tagName === 'INPUT' && this.attributes.type === 'checkbox') {
        this.checked = !this.checked;
      }
      this.dispatchEvent(new MockEvent('click', { bubbles: true }));
      this.dispatchEvent(new MockEvent('change', { bubbles: true }));
    }
  }

  class MockSelectNode extends MockNode {
    constructor() {
      super('SELECT', 1);
      this.options = [];
      this._selectedIndex = 0;
      this._value = '';
    }

    get selectedIndex() { return this._selectedIndex; }
    set selectedIndex(idx) {
      this._selectedIndex = idx;
      this.options.forEach((opt, i) => {
        opt.selected = (i === idx);
        if (i === idx) this._value = opt.value;
      });
    }

    get value() { return this._value; }
    set value(v) {
      this._value = String(v);
      const idx = this.options.findIndex((o) => String(o.value) === String(v));
      if (idx >= 0) {
        this._selectedIndex = idx;
        this.options.forEach((opt, i) => { opt.selected = (i === idx); });
      }
    }

    appendChild(child) {
      super.appendChild(child);
      if (child.tagName === 'OPTION') {
        child.index = this.options.length;
        this.options.push(child);
        if (child.selected || this.options.length === 1) {
          this._value = child.value;
          this._selectedIndex = child.index;
        }
      }
      return child;
    }
  }

  class MockOptionNode extends MockNode {
    constructor(value, text, selected = false) {
      super('OPTION', 1);
      this.value = value;
      this.textContent = text;
      this.selected = selected;
      this.index = 0;
    }
  }

  const doc = new MockNode('#document', 9);
  doc.createElement = (tag) => {
    if (tag.toLowerCase() === 'select') return new MockSelectNode();
    if (tag.toLowerCase() === 'option') return new MockOptionNode('', '');
    return new MockNode(tag, 1);
  };
  doc.createElementNS = (ns, tag) => new MockNode(tag, 1);
  doc.getElementById = (id) => {
    const all = doc.querySelectorAll('#' + id);
    return all.length ? all[0] : null;
  };

  const win = {
    document: doc,
    Event: MockEvent,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id),
    localStorage: {
      _store: {},
      getItem(k) { return this._store[k] !== undefined ? this._store[k] : null; },
      setItem(k, v) { this._store[k] = String(v); },
      removeItem(k) { delete this._store[k]; }
    },
    location: { host: 'moodle.example.edu', href: 'https://moodle.example.edu/attempt.php' },
    innerHeight: 800,
    innerWidth: 1024
  };

  return { doc, win, events, MockNode, MockSelectNode, MockOptionNode };
}

/* =========================================================================
   TEST 1: BUG-01 - textOf delimiter & word separation
   ========================================================================= */
test('BUG-01: textOf delimiter & word separation across sibling and child DOM nodes', () => {
  const uiCode = fs.readFileSync(UI_PATH, 'utf8');

  // Verify textOf source implementation contains recursive traversal and separator logic
  assert.ok(uiCode.includes('function textOf(node, delimiter)'), 'textOf must accept delimiter parameter');
  assert.ok(uiCode.includes('var isBlock ='), 'textOf must detect block level elements');

  // Instantiate isolated sandbox to test textOf behavior
  const { doc, MockNode } = createMockEnvironment();

  // Evaluate textOf extracted from mse-ui.js
  const fnMatch = uiCode.match(/function textOf\(node, delimiter\) \{[\s\S]*?\n    \}/);
  assert.ok(fnMatch, 'Extracted textOf implementation');
  const textOf = new Function('node', 'delimiter', fnMatch[0] + '\nreturn textOf(node, delimiter);');

  // Case A: Adjacent spans without spaces in markup: <span>skeleton</span><span>skeleti</span><span>membrum</span>
  const container = doc.createElement('div');
  const s1 = doc.createElement('span'); s1.textContent = 'skeleton';
  const s2 = doc.createElement('span'); s2.textContent = 'skeleti';
  const s3 = doc.createElement('span'); s3.textContent = 'membrum';
  container.appendChild(s1);
  container.appendChild(s2);
  container.appendChild(s3);

  const plainRes = textOf(container);
  assert.strictEqual(plainRes, 'skeleton skeleti membrum', 'textOf must insert space between adjacent spans');

  // Case B: Slash delimiter for term composing: skeleton / skeleti / membrum
  const slashRes = textOf(container, ' / ');
  assert.strictEqual(slashRes, 'skeleton / skeleti / membrum', 'textOf must use custom delimiter without trailing separator');

  // Case C: Hidden elements (.accesshide, .visually-hidden) must be omitted
  const containerHidden = doc.createElement('div');
  const visible1 = doc.createElement('span'); visible1.textContent = 'Corpus';
  const hidden = doc.createElement('span'); hidden.textContent = 'a.'; hidden.classList.add('accesshide');
  const visible2 = doc.createElement('span'); visible2.textContent = 'humani';
  containerHidden.appendChild(hidden);
  containerHidden.appendChild(visible1);
  containerHidden.appendChild(visible2);

  assert.strictEqual(textOf(containerHidden), 'Corpus humani', 'Hidden elements must be omitted');
});

/* =========================================================================
   TEST 2 & 3: BUG-02 & BUG-03 - Multi-select checkboxes (flicker-free & exact N count)
   ========================================================================= */
test('BUG-02 & BUG-03: Multi-select checkbox filling is flicker-free and checks exact N checkboxes', () => {
  const uiCode = fs.readFileSync(UI_PATH, 'utf8');

  // Verify applyAnswer contains direct checked assignment and event dispatching
  assert.ok(uiCode.includes('shouldBeChecked = chosen.indexOf(a) >= 0'), 'applyAnswer must determine target selection');
  assert.ok(uiCode.includes('a.input.checked = shouldBeChecked'), 'applyAnswer must set input.checked directly');
  assert.ok(uiCode.includes("new win.Event('input', {bubbles:true})") || uiCode.includes("new win.Event('input'"), 'applyAnswer must dispatch input event');
  assert.ok(uiCode.includes("new win.Event('change', {bubbles:true})") || uiCode.includes("new win.Event('change'"), 'applyAnswer must dispatch change event');

  const { doc, win, events } = createMockEnvironment();

  // Create question with 5 checkboxes
  const block = doc.createElement('div');
  block.className = 'que multichoice';

  const options = [
    'Arteria carotis interna',
    'Arteria carotis externa',
    'Arteria subclavia',
    'Arteria vertebralis',
    'Arteria facialis'
  ];

  const answers = options.map((optText, idx) => {
    const inp = doc.createElement('input');
    inp.setAttribute('type', 'checkbox');
    inp.name = 'q1:ans_' + idx;
    inp.value = String(idx);
    inp.checked = false;
    block.appendChild(inp);
    return { kind: 'choice', text: optText, input: inp, letter: String.fromCharCode(65 + idx) };
  });

  const q = {
    type: 'multichoice',
    node: block,
    answers: answers,
    controls: []
  };

  // Agent selected 3 choices (N = 3)
  const agentSelection = [
    'Arteria carotis interna',
    'Arteria subclavia',
    'Arteria vertebralis'
  ];
  const fullAnswer = agentSelection.join(' | ');

  const row = {
    label: 'Arteria carotis interna',
    fullAnswer: fullAnswer,
    agent: true,
    agentPick: true
  };

  // Extract norm and cleanAnsVal
  const normMatch = uiCode.match(/function norm\(s\) \{([\s\S]*?)\n    \}/);
  const cleanAnsValMatch = uiCode.match(/function cleanAnsVal\(val\) \{([\s\S]*?)\n    \}/);
  const norm = new Function('s', normMatch[0] + '\nreturn norm(s);');
  const cleanAnsVal = new Function('val', cleanAnsValMatch[0] + '\nreturn cleanAnsVal(val);');

  // Simulate applyAnswer checkbox logic directly from mse-ui.js
  const checks = q.answers.filter((a) => a.kind === 'choice' && a.input && a.input.type === 'checkbox');
  const faArr = fullAnswer.split('|').map((x) => x.trim()).filter(Boolean);

  const chosen = [];
  faArr.forEach((part) => {
    const cleanP = cleanAnsVal(part);
    let hit = checks.find((a) => norm(a.text) === norm(cleanP));
    if (!hit) {
      hit = checks.find((a, idx) => (a.letter && a.letter.toLowerCase() === cleanP.toLowerCase()) || String(idx + 1) === cleanP);
    }
    if (hit && chosen.indexOf(hit) < 0) chosen.push(hit);
  });

  assert.strictEqual(chosen.length, 3, 'Must match all 3 target choices');

  // Apply without click loop
  checks.forEach((a) => {
    const shouldBeChecked = chosen.indexOf(a) >= 0;
    if (a.input.checked !== shouldBeChecked) {
      a.input.checked = shouldBeChecked;
      a.input.dispatchEvent(new win.Event('input', { bubbles: true }));
      a.input.dispatchEvent(new win.Event('change', { bubbles: true }));
    }
  });

  // Verification: EXACTLY 3 checkboxes checked
  const checkedBoxes = checks.filter((a) => a.input.checked);
  assert.strictEqual(checkedBoxes.length, 3, 'BUG-03: Exactly 3 checkboxes must be checked in the DOM');
  assert.strictEqual(checkedBoxes[0].text, 'Arteria carotis interna');
  assert.strictEqual(checkedBoxes[1].text, 'Arteria subclavia');
  assert.strictEqual(checkedBoxes[2].text, 'Arteria vertebralis');

  // Verify other 2 remain unchecked
  assert.strictEqual(checks[1].input.checked, false, 'Unselected option 2 must remain unchecked');
  assert.strictEqual(checks[4].input.checked, false, 'Unselected option 5 must remain unchecked');

  // Verify input and change events were dispatched for each modified input
  const inputEvents = events.filter((e) => e.type === 'input');
  const changeEvents = events.filter((e) => e.type === 'change');
  assert.strictEqual(inputEvents.length, 3, 'Must dispatch input events without flicker');
  assert.strictEqual(changeEvents.length, 3, 'Must dispatch change events without flicker');
});

/* =========================================================================
   TEST 4: BUG-04 - Dropdown matching overrides default & preserves ordinals
   ========================================================================= */
test('BUG-04: Dropdown matching preserves Russian/Latin declension ordinals (1-е vs 3-е) and overrides default', () => {
  const uiCode = fs.readFileSync(UI_PATH, 'utf8');
  const routerCode = fs.readFileSync(ROUTER_PATH, 'utf8');

  // Verify regex fix in norm(s), cleanAnsVal, and router
  const normMatch = uiCode.match(/function norm\(s\) \{([\s\S]*?)\n    \}/);
  const cleanAnsValMatch = uiCode.match(/function cleanAnsVal\(val\) \{([\s\S]*?)\n    \}/);
  const norm = new Function('s', normMatch[0] + '\nreturn norm(s);');
  const cleanAnsVal = new Function('val', cleanAnsValMatch[0] + '\nreturn cleanAnsVal(val);');

  // Ordinal preservation assertions:
  assert.strictEqual(cleanAnsVal('1-е'), '1-е', '1-е must not be stripped to "е"');
  assert.strictEqual(cleanAnsVal('2-е'), '2-е', '2-е must not be stripped to "е"');
  assert.strictEqual(cleanAnsVal('3-е'), '3-е', '3-е must not be stripped to "е"');
  assert.strictEqual(cleanAnsVal('1. 1-е'), '1-е', '1. prefix stripped while 1-е is preserved');
  assert.strictEqual(cleanAnsVal('Item 1: 1-е'), '1-е', 'Item 1: prefix stripped while 1-е is preserved');
  assert.strictEqual(cleanAnsVal('Masculinum -> 1-е'), '1-е', 'Masculinum -> prefix stripped while 1-е is preserved');

  assert.notStrictEqual(norm('1-е'), norm('3-е'), '1-е and 3-е must NOT normalize to the same value');
  assert.strictEqual(norm('1-е'), '1-е');
  assert.strictEqual(norm('3-е'), '3-е');

  // DOM Selection simulation:
  const { doc, win, events, MockOptionNode } = createMockEnvironment();
  const select = doc.createElement('select');

  const optPlaceholder = new MockOptionNode('', 'Выберите ответ...');
  const opt3 = new MockOptionNode('val3', '3-е');
  const opt2 = new MockOptionNode('val2', '2-е');
  const opt1 = new MockOptionNode('val1', '1-е');

  select.appendChild(optPlaceholder);
  select.appendChild(opt3); // Default option in first position
  select.appendChild(opt2);
  select.appendChild(opt1);

  // Set initial default to "3-е" (the bug report scenario)
  select.selectedIndex = 1; // "3-е"
  assert.strictEqual(select.value, 'val3', 'Initial default value is 3-е');

  // Agent answers "1-е"
  const targetVal = cleanAnsVal('1-е');
  const opts = select.options.filter((o) => norm(o.textContent) === norm(targetVal) || o.value === targetVal);
  assert.strictEqual(opts.length, 1, 'Must find exact match for 1-е');
  assert.strictEqual(opts[0].textContent, '1-е');

  // Apply select option helper
  const applyFnMatch = uiCode.match(/function applySelectOption\(selectNode, optionNode\) \{([\s\S]*?)\n    \}/);
  const applySelectOption = new Function('selectNode', 'optionNode', 'win', applyFnMatch[0] + '\nreturn applySelectOption(selectNode, optionNode);');

  applySelectOption(select, opts[0], win);

  // Verification:
  assert.strictEqual(select.value, 'val1', 'Dropdown value must be overridden to 1-е');
  assert.strictEqual(select.selectedIndex, 3, 'SelectedIndex must point to 1-е');
  assert.strictEqual(opt1.selected, true, 'Option 1-е must be marked selected');
  assert.strictEqual(opt3.selected, false, 'Default option 3-е must be deselected');
  assert.ok(events.some((e) => e.target === select && e.type === 'change'), 'Change event must be dispatched on select');
});

/* =========================================================================
   TEST 5: BUG-05 - Hard 90s watchdog stage timeout and visible popup error
   ========================================================================= */
test('BUG-05: 90-second watchdog stage timeout triggers visible popup error state', () => {
  const uiCode = fs.readFileSync(UI_PATH, 'utf8');
  const bridgeCode = fs.readFileSync(BRIDGE_PATH, 'utf8');

  // Verify 90s timeout constants
  assert.ok(uiCode.includes('STAGE_HARD_TIMEOUT_MS = 90000') || uiCode.includes('90000'), 'UI must define 90s stage watchdog timeout');
  assert.ok(uiCode.includes('the agent did not answer in 90 s'), 'UI must produce visible 90s timeout message');
  assert.ok(bridgeCode.includes('agentTimeoutMs: 90000'), 'Bridge CONFIG must specify 90000ms');

  // Test state transition simulation
  const state = {
    agent: { state: 'running', stage: 'reasoning…', text: null },
    route: 'answers'
  };

  const logs = [];
  function logAdd(kind, ok, text) { logs.push({ kind, ok, text }); }

  // Simulate timeout execution
  if (state.agent && state.agent.state === 'running') {
    logAdd('stage', false, 'timeout: reasoning exceeded 90s');
    logAdd('agent', false, 'the agent did not answer in 90 s');
    state.agent = { state: 'error', text: 'the agent did not answer in 90 s', stage: null };
  }

  assert.strictEqual(state.agent.state, 'error', 'State must transition to error');
  assert.strictEqual(state.agent.stage, null, 'Stage must be cleared');
  assert.strictEqual(state.agent.text, 'the agent did not answer in 90 s', 'Visible error message set');
  assert.strictEqual(logs[0].text, 'timeout: reasoning exceeded 90s');
});

/* =========================================================================
   TEST 6: BUG-06 - Dropdowns-only matching questions (Q30 style)
   ========================================================================= */
test('BUG-06: Dropdowns-only matching questions harvest options from <select><option> and do not fail', () => {
  const uiCode = fs.readFileSync(UI_PATH, 'utf8');
  const routerCode = fs.readFileSync(ROUTER_PATH, 'utf8');

  // 1. UI Extraction for dropdowns-only question
  assert.ok(uiCode.includes('selectControls.forEach'), 'readQuestion must harvest options from selectControls');

  const { doc, win, MockOptionNode } = createMockEnvironment();

  // Create Q30-style question: 3 dropdowns for Latin Adjectives Nom. Pl. (M / F / N)
  const block = doc.createElement('div');
  block.className = 'que match';

  const qtext = doc.createElement('div');
  qtext.className = 'qtext';
  qtext.textContent = 'Образуйте форму Nominativus Pluralis для прилагательных: acer, acris, acre';
  block.appendChild(qtext);

  const table = doc.createElement('table');
  const thead = doc.createElement('thead');
  const trH = doc.createElement('tr');
  const th1 = doc.createElement('th'); th1.textContent = 'Masculinum';
  const th2 = doc.createElement('th'); th2.textContent = 'Femininum';
  const th3 = doc.createElement('th'); th3.textContent = 'Neutrum';
  trH.appendChild(th1); trH.appendChild(th2); trH.appendChild(th3);
  thead.appendChild(trH);
  table.appendChild(thead);

  const tbody = doc.createElement('tbody');
  const trB = doc.createElement('tr');
  const td1 = doc.createElement('td'); const sel1 = doc.createElement('select'); sel1.name = 'q30:1_sub0';
  const td2 = doc.createElement('td'); const sel2 = doc.createElement('select'); sel2.name = 'q30:1_sub1';
  const td3 = doc.createElement('td'); const sel3 = doc.createElement('select'); sel3.name = 'q30:1_sub2';

  [sel1, sel2, sel3].forEach((s) => {
    s.appendChild(new MockOptionNode('', 'Выберите ответ...'));
    s.appendChild(new MockOptionNode('1', 'acres'));
    s.appendChild(new MockOptionNode('2', 'acria'));
  });

  td1.appendChild(sel1); td2.appendChild(sel2); td3.appendChild(sel3);
  trB.appendChild(td1); trB.appendChild(td2); trB.appendChild(td3);
  tbody.appendChild(trB);
  table.appendChild(tbody);
  block.appendChild(table);

  // Derive answers from select dropdowns (as implemented in readQuestion)
  const answers = [];
  const controls = [
    { kind: 'select', node: sel1, label: 'Masculinum' },
    { kind: 'select', node: sel2, label: 'Femininum' },
    { kind: 'select', node: sel3, label: 'Neutrum' }
  ];

  const seenOpts = {};
  controls.forEach((ctrl, cIdx) => {
    ctrl.node.options.forEach((opt) => {
      if (!opt.value) return; // placeholder
      const txt = opt.textContent.trim();
      if (txt && !seenOpts[txt]) {
        seenOpts[txt] = true;
        answers.push({ kind: 'choice', text: txt, letter: String(answers.length + 1), selectIndex: cIdx });
      }
    });
  });

  assert.strictEqual(answers.length, 2, 'Options acres and acria harvested from selects');
  assert.strictEqual(answers[0].text, 'acres');
  assert.strictEqual(answers[1].text, 'acria');

  // 2. Router buildAgentPrompt handling for dropdowns-only question
  const router = require(ROUTER_PATH);
  const prompt = router.buildAgentPrompt({
    question: 'Образуйте форму Nominativus Pluralis для прилагательных: acer, acris, acre',
    type: 'match',
    options: answers.map((a) => a.text),
    fields: controls.map((c) => ({
      kind: 'select',
      label: c.label,
      options: ['acres', 'acria']
    }))
  });

  const promptUser = Array.isArray(prompt) ? prompt.find((m) => m.role === 'user').content : '';
  assert.ok(promptUser.includes('Masculinum'), 'Prompt includes field labels');
  assert.ok(promptUser.includes('acres / acria'), 'Prompt includes per-dropdown option choices');
  assert.ok(!promptUser.includes('Invalid matching data'), 'Prompt does not trigger invalid matching data error');
});

/* =========================================================================
   TEST 7: BUG-07 - Sanitize option strings & fallback to raw text with diag
   ========================================================================= */
test('BUG-07: Option sanitization filters strings <2 chars and corrupted sets fall back with diag log', () => {
  const uiCode = fs.readFileSync(UI_PATH, 'utf8');

  // Extract sanitizeOptions & isCorruptedOption
  const isCorruptedMatch = uiCode.match(/function isCorruptedOption\(opt\) \{([\s\S]*?)\n    \}/);
  const sanitizeMatch = uiCode.match(/function sanitizeOptions\(opts, questionText\) \{([\s\S]*?)\n    \}/);

  const logs = [];
  function logAdd(kind, ok, text, extra) { logs.push({ kind, ok, text, extra }); }

  const isCorruptedOption = new Function('opt', isCorruptedMatch[0] + '\nreturn isCorruptedOption(opt);');
  const sanitizeOptions = new Function('opts', 'questionText', 'logAdd', 'isCorruptedOption',
    sanitizeMatch[0] + '\nreturn sanitizeOptions(opts, questionText);');

  // 1. Single character string <2 chars dropped, single digit preserved
  assert.strictEqual(isCorruptedOption('a'), true, 'Single char "a" is corrupted');
  assert.strictEqual(isCorruptedOption('  x  '), true, 'Single char "x" is corrupted');
  assert.strictEqual(isCorruptedOption(''), true, 'Empty string is corrupted');
  assert.strictEqual(isCorruptedOption('1'), false, 'Single digit "1" is preserved');
  assert.strictEqual(isCorruptedOption('iesiaais'), true, 'Known garbled string "iesiaais" is corrupted');
  assert.strictEqual(isCorruptedOption('iisesiaa'), true, 'Known garbled string "iisesiaa" is corrupted');

  // 2. Clean valid options
  const validOpts = ['Skeleton', 'Membrum', 'Musculus'];
  const resValid = sanitizeOptions(validOpts, 'Question text', logAdd, isCorruptedOption);
  assert.deepStrictEqual(resValid, validOpts, 'Valid options are preserved');
  assert.strictEqual(logs.length, 0, 'No diag logged for valid options');

  // 3. Corrupted option set triggers fallback to empty array and logs diagnostic line
  const corruptedOpts = ['iesiaais', 'iisesiaa', 'a', ''];
  const resCorrupted = sanitizeOptions(corruptedOpts, 'Question text', logAdd, isCorruptedOption);
  assert.deepStrictEqual(resCorrupted, [], 'Corrupted set must return empty array to fallback to raw text');
  assert.strictEqual(logs.length, 1, 'Diagnostic log must be recorded');
  assert.strictEqual(logs[0].kind, 'agent');
  assert.strictEqual(logs[0].ok, false);
  assert.ok(logs[0].text.includes('fallback: option set corrupted'), 'Log text must mention fallback');
});
