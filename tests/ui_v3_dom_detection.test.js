'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { instrumentShell } = require('./lib/core_visual_fixture');
const source = fs.readFileSync(path.join(__dirname, '../Extensions/src/mse-ui.js'), 'utf8');
const target = 'https://shell.example.com/local-preview';
const neutralMarkup = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Local preferences</h1><main id="root"></main>`;

test('real DOM discovery respects class order, local labels and native control availability', { timeout: 60000 }, async () => {
  const name = process.env.SS_BROWSER || 'chromium';
  const browser = await ({ chromium, webkit })[name].launch({ executablePath: process.env.MSE_CORE_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width:390, height:844 } });
    const requests = [], errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.route('**/*', r => { requests.push(r.request().url()); return r.request().url() === target ? r.fulfill({ contentType:'text/html', body:neutralMarkup }) : r.abort(); });
    await page.goto(target);
    await page.evaluate(() => { window.MSEBridge = { url:()=>'', meta:()=>null,cachedCheck:()=>null, key:()=>'',debugEnabled:()=>false }; });
    const module = process.env.MSE_DOM_PACKAGED === '1' ? instrumentShell(fs.readFileSync(path.join(__dirname, name === 'webkit' ? '../Extensions/iOS/mse.user.js' : '../Extensions/Desktop/content.js'), 'utf8')) : source;
    await page.addScriptTag({ content: module });
    await page.waitForFunction(() => !!window.__mse);
    async function read(html) {
      return page.evaluate(markup => {
        document.querySelector('#root').innerHTML = markup;
        const q = window.__mse.current();
        return q && {
          type:q.type, text:q.text,
          answers:q.answers.map(a=>({ text:a.text, checked:a.checked, manual:a.manual })),
          controls:q.controls.map(c=>({ kind:c.kind, label:c.label, id:c.node.id, multiple:c.multiple, manual:c.manual, options:c.node.options ? [...c.node.options].map(o=>({ value:o.value, text:o.text, selected:o.selected, disabled:o.disabled || !!o.closest('optgroup')?.disabled })) : null }))
        };
      },html);
    }
    const radio = await read('<section class="que answered multichoice layout"><div class="qtext">Layout</div><input id="q:radio[0]" type="radio" name="layout" value="one" checked><label for="q:radio[0]">List</label><fieldset disabled><input id="q:radio[1]" type="radio" name="layout" value="two"><label for="q:radio[1]">Grid</label></fieldset></section>');
    assert.equal(radio.type,'multichoice'); assert.deepEqual(radio.answers.map(a=>a.text),['List','Grid']); assert.equal(radio.answers[0].checked,true); assert.equal(radio.answers[0].manual.available,true); assert.equal(radio.answers[1].manual.reason,'disabled');
    const quoted = await read('<section class="que answered multichoice"><div class="qtext">Quoted IDs</div><input id="q&quot;radio" type="radio" name="layout" value="one"><label for="q&quot;radio">Quoted label</label><span id="q:aria[0]">Referenced text</span><input type="radio" value="two" aria-labelledby="q:aria[0]"></section>');
    assert.deepEqual(quoted.answers.map(a=>a.text),['Quoted label','Referenced text']);
    const matching = await read('<section class="que complete randomsamatch"><div class="qtext">Match the layouts</div><table><tr><td class="text">Page 1</td><td><select id="q:sel[0]"><option value="">Choose</option><option value="l" selected>List</option><option value="g">Grid</option></select></td></tr><tr><td class="text">Page 2</td><td><select id="q:sel[1]" multiple><option value="l" selected>List</option><option value="g" selected>Grid</option><optgroup label="Unavailable" disabled><option value="a">Archive</option></optgroup></select></td></tr></table></section>');
    assert.equal(matching.type,'randomsamatch'); assert.deepEqual(matching.controls.map(c=>c.label),['Page 1','Page 2']); assert.deepEqual(matching.controls.map(c=>c.multiple),[false,true]); assert.equal(matching.controls[1].options.filter(o=>o.selected).length,2); assert.equal(matching.controls[1].options[2].disabled,true);
    const cloze = await read('<section class="que complete" data-qtype="multianswer"><div class="qtext">Mixed preferences</div><label for="q:note[0]">Note</label><input id="q:note[0]" type="text"><span id="q.desc[1]">Count</span><input id="count" type="number" aria-describedby="q.desc[1]"><input id="locked" type="text" readonly><div hidden><input id="hidden" type="text"></div><div style="display:none"><input id="hiddenStyle" type="text"></div><div role="combobox"><input id="custom" type="text"></div><select id="select" aria-label="Format"><option value="l">List</option></select></section>');
    assert.equal(cloze.type,'multianswer'); const c = Object.fromEntries(cloze.controls.map(x=>[x.id,x]));
    assert.equal(c['q:note[0]'].label,'Note'); assert.equal(c.count.kind,'number'); assert.equal(c.count.label,'Count'); assert.equal(c.locked.manual.reason,'readonly'); assert.equal(c.hidden.manual.reason,'hidden'); assert.equal(c.hiddenStyle.manual.reason,'hidden'); assert.equal(c.custom.manual.reason,'native-widget');assert.equal(c.select.label,'Format');
    const drag = await read('<section class="que invalid ddmarker"><div class="qtext">Place a neutral marker</div><input class="placeinput place1" type="hidden" value=""><div draggable="true">Label</div></section>');
    assert.equal(drag.type,'ddmarker');assert.equal(drag.controls[0].kind,'place');assert.equal(drag.controls[0].manual.reason,'native-drag');
    const ordering = await read('<section class="que complete qtype_ordering"><div class="qtext">Arrange the neutral cards</div><ol><li draggable="true">First</li><li draggable="true">Second</li></ol></section>');
    assert.equal(ordering.type,'ordering');assert.equal(ordering.controls.length,0);
    const unknown = await read('<section class="que answered"><div class="qtext">Unknown widget</div></section>');
    assert.equal(unknown.type,'unknown');
    assert.deepEqual(requests,[target]);assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
