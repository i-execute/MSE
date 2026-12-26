'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pw = require('playwright');

const source = fs.readFileSync(path.join(__dirname, '../Extensions/src/mse-ui.js'), 'utf8');
const helper = source.match(/^    function setRichEditorText\(editor, value, multiline\) \{[\s\S]*?^    \}/m)?.[0];
assert.ok(helper, 'plain-text editor helper is present');

test('existing rich editor writes use only the plain-text helper', () => {
  for (const [editor, value, breaks] of [
    ['rEd', 'fullText', 'true'],
    ['richEd', 'act.value', 'false'],
    ['rEd', 'parts[0]', 'false']
  ]) {
    const call = 'setRichEditorText(' + editor + ', ' + value + ', ' + breaks + ');';
    const offset = source.indexOf(call);
    assert.ok(offset >= 0, call);
    assert.equal(source.indexOf(call, offset + 1), -1);
    assert.match(source.slice(offset + call.length), /^\s*\w+\.dispatchEvent\(new win\.Event\('input', \{bubbles:true\}\)\);/);
  }
  assert.doesNotMatch(source, /\b(?:richEd|rEd)\.innerHTML\s*=/);
  for (const relative of ['Android/content.js', 'Desktop/content.js', 'iOS/mse.user.js']) {
    const bundle = fs.readFileSync(path.join(__dirname, '../Extensions', relative), 'utf8');
    assert.match(bundle, /function setRichEditorText\(editor, value, multiline\)/);
    assert.doesNotMatch(bundle, /\b(?:richEd|rEd)\.innerHTML\s*=/);
  }
});

test('neutral contenteditable preserves literal text without executable markup or requests', { timeout: 30000 }, async (t) => {
  const name = process.env.MSE_EDITOR_BROWSER || process.env.SS_BROWSER || 'webkit';
  const executablePath = process.env.MSE_EDITOR_BROWSER_PATH || process.env.MSE_CORE_BROWSER_PATH;
  const browser = await pw[name].launch({ ...(executablePath ? { executablePath } : {}) });
  const context = await browser.newContext();
  const requests = [];
  const page = await context.newPage();
  await context.route('**/*', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const input = '<img src="https://example.org/fixture.png" onerror="window.__editorMarker=1"> &amp; <em>literal</em>\n</p><svg onload="window.__editorMarker=1"></svg> & end';
  try {
    await page.setContent('<!doctype html><meta charset="utf-8"><div id="editor" contenteditable><p>previous value</p></div>');
    await page.addScriptTag({ content: helper + '\nwindow.__editorWrite=setRichEditorText; window.__editorMarker=0;' });
    t.diagnostic(name + ' ' + browser.version());
    for (const [multiline, fallback] of [[true, false], [false, false], [true, true], [false, true]]) {
      await t.test('multiline=' + multiline + ' fallback=' + fallback, async () => {
        const observed = await page.evaluate(({ input, multiline, fallback }) => {
          const prior = document.querySelector('#editor');
          const editor = document.createElement('div');
          editor.id = 'editor';
          editor.setAttribute('contenteditable', 'true');
          const old = document.createElement('p');
          old.textContent = 'previous value';
          editor.appendChild(old);
          prior.replaceWith(editor);
          if (fallback) Object.defineProperty(editor, 'replaceChildren', { value: undefined });
          window.__editorWrite(editor, input, multiline);
          const paragraph = editor.firstChild;
          return {
            editing: editor.getAttribute('contenteditable'),
            root: editor.childNodes.length === 1 && paragraph.nodeName,
            lines: Array.from(paragraph.childNodes, (node) => node.nodeType === 3 ? { text: node.nodeValue } : { tag: node.nodeName }),
            descendants: Array.from(editor.querySelectorAll('*'), (node) => node.nodeName),
            attributes: Array.from(editor.querySelectorAll('*'), (node) => node.attributes.length)
          };
        }, { input, multiline, fallback });
        const lines = input.split('\n').flatMap((line, index) => index ? [{ tag: 'BR' }, { text: line }] : [{ text: line }]);
        assert.equal(observed.editing, 'true');
        assert.equal(observed.root, 'P');
        assert.deepEqual(observed.lines, multiline ? lines : [{ text: input }]);
        assert.deepEqual(observed.descendants, multiline ? ['P', 'BR'] : ['P']);
        assert.deepEqual(observed.attributes, multiline ? [0, 0] : [0]);
        await page.waitForTimeout(50);
        assert.equal(await page.evaluate(() => window.__editorMarker), 0);
        assert.deepEqual(requests, []);
      });
    }
  } finally {
    await context.close();
    await browser.close();
  }
});
