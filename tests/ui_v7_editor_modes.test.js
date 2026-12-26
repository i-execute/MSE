'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('listboxes and native-only essay variants retain their actual interaction mode', {timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,version:browser.version(),platform,checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    async function readSelect(){
      return page.evaluate(()=>{const p=window.__mse.root().querySelector('.pop.in'),m=p.querySelector('[data-mse=manual-select]'),wrapper=m.closest('label');
        return {size:m.size,multiple:m.multiple,caption:wrapper.querySelector('.mse-manual-label').textContent,hint:wrapper.querySelector('.mse-manual-hint')?.innerText||'',selected:[...m.selectedOptions].map(n=>n.value)};
      });
    }
    await open('<label>Display style<select id="modes" size="4"><option value="paper">Printed notes</option><option value="screen" selected>Digital notes</option><option value="draft">Draft notes</option></select></label>','gapselect','Choose a display style.');
    let select=await readSelect();expect('single-select listbox size',select.size,4);expect('single selection preserved',select.selected,['screen']);expect('wrapping label does not contain every option',select.caption,'Display style');
    await page.evaluate(()=>{const n=document.getElementById('modes');n.multiple=true;n.size=3;n.options[2].selected=true;});await settle();
    select=await readSelect();expect('listbox supports multiple',select.multiple,true);expect('multi hint present',select.hint,'Multiple choices');expect('both values preserved',select.selected,['screen','draft']);
    if(out)await page.screenshot({path:path.join(out,engine+'-multiselect-listbox.png'),animations:'disabled'});
    await page.evaluate(()=>{const n=document.getElementById('modes');n.multiple=false;n.removeAttribute('size');});await settle();
    select=await readSelect();expect('listbox restored to combobox',select.multiple||select.size>1,false);expect('obsolete multi hint removed',select.hint,'');
    const files='<label for="document">Attach a document</label><input id="document" type="file">';
    const plain='<label for="note">Reading notes</label><textarea id="note">Original note</textarea>';
    const frame='<textarea style="display:none" id="backing"></textarea><div class="tox"><button type="button" class="toolbar" id="tool">Format</button><div class="tox-edit-area"><iframe id="writing-area" title="Writing area" srcdoc="<!doctype html><body contenteditable=true>Existing note</body>"></iframe></div></div>';
    const custom='<div contenteditable="plaintext-only" tabindex="0" role="textbox" aria-label="Note" id="plain-editor">Editable note</div>';
    const fileManager='<div class="filemanager"><div class="fp-btn-add"><a id="open-files" role="button" href="#local-files">Add a file</a></div></div>';
    const variants=[
      ['file-only',files,'document',0],['file-manager',fileManager,'open-files',0],['text-and-file',plain+files,'document',1],
      ['tiny-iframe',frame,'writing-area',0],['plain-editor',custom,'plain-editor',0]
    ];
    const chooser=[];
    page.on('filechooser',()=>chooser.push(true));
    for(const [name,markup,focus,fields] of variants){
      await open(markup,'essay','Write or attach your reading notes.');
      const facts=await page.evaluate(()=>{const p=window.__mse.root().querySelector('.pop.in');return {links:p.querySelectorAll('[data-mse=native-controls]').length,fields:p.querySelectorAll('.mse-manual-editor').length,empty:p.innerText.includes('no answers yet')};});
      expect(name+': single host handoff',facts.links,1);expect(name+': no mirrored special widget',facts.fields,fields);expect(name+': no misleading empty cue',facts.empty,false);
      if(out)await page.screenshot({path:path.join(out,engine+'-essay-'+name+'.png'),animations:'disabled'});
      if(facts.links){
        const h=(await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in [data-mse=native-controls]'))).asElement();
        await h.press('Enter');await h.dispose();await settle();
        expect(name+': focus actual host editor',await page.evaluate(()=>document.activeElement?.id||''),focus);
      }
    }
    expect('no automatic file chooser',chooser,[]);expect('no extra requests',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-editor-modes.json'),JSON.stringify(report,null,2));await browser.close();}
});
