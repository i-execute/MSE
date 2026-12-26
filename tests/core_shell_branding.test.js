'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { embedTheme } = require('../Extensions/tools/embed-theme');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('Extensions/src/theme.css');
const shell = read('Extensions/src/mse-ui.js');
const packages = ['Android/content.js', 'Desktop/content.js', 'iOS/mse.user.js'].map(name => read('Extensions/' + name));
const assets = process.env.MSE_CORE_ASSETS || path.join(root, 'Storage/branding');

test('offline shell artwork is derived from the committed CORE assets in source and each distribution', () => {
  execFileSync('python3', [path.join(root, 'Extensions/tools/sync-core-shell.py'), '--check', '--assets', assets]);
});

test('both normal and source-only packaging inject the shell theme exactly once', () => {
  const built = embedTheme(shell, css);
  assert.equal((built.match(/^  var CSS = ":host,/gm) || []).length, 1);
  assert.ok(built.includes(JSON.stringify(':host,*{box-sizing:border-box}\n' + css)));
  assert.doesNotThrow(() => new vm.Script(built));
  assert.throws(() => embedTheme('var noTheme = true;', css), /missing empty shell theme declaration/);
  assert.ok(read('Extensions/tools/build-mse.js').includes("require('./embed-theme').embedTheme("));
  assert.ok(read('Extensions/tools/repack-artifact.js').includes("require('./embed-theme').embedTheme("));
});

test('all three shadow UI bundles contain the CORE touch target and reduced motion rules', () => {
  assert.equal(read('Extensions/Android/theme.css'), css);
  assert.equal(read('Extensions/Desktop/theme.css'), css);
  assert.equal(packages[0], packages[1]);
  const start = css.indexOf('.mse .pill{width:44px');
  assert.ok(start !== -1);
  for (const text of packages) {
    const match = text.match(/^  var CSS = (":host,.*");$/m);
    assert.ok(match);
    assert.equal(JSON.parse(match[1]), ':host,*{box-sizing:border-box}\n'+css);
  }
});

test('only the closed launcher and the first open header child own CORE art; status rows keep their native controls', () => {
  for (const text of [shell, ...packages]) {
    assert.equal(text.split("var launcherMark = coreMark(shellCoreArt, 'launcher');").length, 2);
    assert.ok(text.includes("pill.appendChild(el('span', 'mse-core-label', CONFIG.brand))"));
    assert.ok(text.includes("var headerMark = coreMark(shellCoreArt, 'header');"));
    assert.ok(text.includes('h.appendChild(headerMark)'));
    assert.doesNotMatch(text, /function progressMark\(|data-mse-core-progress=/);
    assert.ok(text.includes("row.appendChild(stageGlyph(label))"));
    assert.ok(text.includes("pill.setAttribute('aria-expanded', 'true')"));
    assert.match(text, /function render\(\) \{\s+if \(!pop\) \{ syncCoreActivity\(\); return; \}/);
  }
  for (const text of [read('Extensions/src/debug.js'), ...packages]) {
    assert.ok(text.includes("var core = el('span', 'mse-debug-core')"));
    assert.ok(text.includes('core.innerHTML = debugCoreStill'));
  }
});

test('only the active stage and its little spinner move outside CORE; no permanent chrome effects', () => {
  assert.equal((css.match(/animation:mse-phase-ribbon\b/g)||[]).length,1);
  assert.match(css,/\.agent-status-strip\.mse-phase-live::before\{[^}]*animation:mse-phase-ribbon/);
  assert.match(css,/\.ans\.agent \.mse-agent-outline rect\{animation:mse-agent-border-clockwise/);
  assert.match(css,/\.mse-core-page-hidden \.agent-status-strip\.mse-phase-live::before,[^}]+display:none;animation:none/);
  assert.doesNotMatch(css.replace(/animation:(?:mse-phase-(?:turn|shine|ink|ribbon)|mse-agent-border-clockwise) [^;}]+ infinite/g, ''), /(?:box-shadow|text-shadow):0 0 (?!0 )|drop-shadow\(|(?:backdrop-)?filter:blur\(|--(?:glow|aura)-|animation:[^;}]*infinite/);
  const debug = read('Extensions/src/debug.js');
  assert.doesNotMatch(debug.split('    var CSS = [').at(-1), /backdrop-filter:blur\(/);
});
