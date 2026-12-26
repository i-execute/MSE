'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('Chromium accessibility tree exposes real names, widget roles, validation and unavailable status inside the closed shadow panel',{skip:process.env.SS_BROWSER==='webkit',timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,version:browser.version(),source:'Chromium native accessibility tree (CDP), not a screen reader session',checks:[],snapshots:{}};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  const dev=await page.context().newCDPSession(page);
  try{
    await dev.send('Accessibility.enable');
    async function read(key,selector){
      const object=await dev.send('Runtime.evaluate',{expression:'window.__mse.root().querySelector('+JSON.stringify('.pop.in '+selector)+')',returnByValue:false});
      assert(object.result.objectId,'No panel element for '+selector);
      try{
        const {nodes}=await dev.send('Accessibility.getPartialAXTree',{objectId:object.result.objectId,fetchRelatives:false});
        const node=nodes[0];assert(node,'Missing native accessibility node');
        const result={role:node.role?.value,name:node.name?.value||'',description:node.description?.value||'',ignored:node.ignored,
          props:Object.fromEntries(node.properties.map(p=>[p.name,p.value.value??p.value.relatedNodes?.length??null]))};report.snapshots[key]=result;return result;
      }finally{await dev.send('Runtime.releaseObject',{objectId:object.result.objectId});}
    }
    await open('<label for="note">Reading title</label><input id="note" type="text" required aria-invalid="true" aria-describedby="hint" aria-errormessage="error"><span id="hint">Use a short title.</span><span id="error">This title is required.</span><label for="format">Layout format</label><select id="format"><option>Print</option><option>Audio</option></select>','multianswer');
    let r=await read('text','[data-mse=manual-input]');expect('native text role/name/description/not ignored',[r.role,r.name,r.description,r.ignored],['textbox','Reading title','Use a short title.',false]);
    expect('native required/invalid',[r.props.required,r.props.invalid],[true,'true']);
    r=await read('single','[data-mse=manual-select]');expect('native collapsed single-choice name',[r.role,r.name,r.ignored],['combobox','Layout format',false]);
    await page.locator('#format').evaluate(n=>{n.multiple=true;n.setAttribute('size','3')});await settle();
    r=await read('multiple','[data-mse=manual-select]');expect('true multi-select role without hint in name',[r.role,r.name,r.props.multiselectable],['listbox','Layout format',true]);
    await page.locator('#note').evaluate(n=>n.replaceWith(n.cloneNode(true)));await settle();
    r=await read('replaced','[data-mse=manual-input]');expect('unavailable status replaces stale accessible label',[r.name,r.props.disabled],['Field unavailable. Open original controls',true]);
    r=await read('handoff','[data-mse=native-controls]');expect('original-page handoff name and role',[r.role,r.name],['button','Open original controls']);
    await open('<div class="r0"><input type="checkbox" id="a" name="check1" value="1"><label for="a">Print</label></div><div class="r1"><input type="checkbox" id="b" name="check2" value="1"><label for="b">Audio</label></div>','multichoice');
    r=await read('option-before','.ans[aria-pressed]');expect('toggle exposes name and unselected state',[r.name,r.props.pressed],['Print','false']);
    const pressed=await page.evaluateHandle(()=>window.__mse.root().querySelector('.pop.in .ans[aria-pressed]'));await pressed.asElement().press('Space');await settle();
    r=await read('option-after','.ans[aria-pressed]');expect('keyboard updates accessibility state',[r.name,r.props.pressed],['Print','true']);expect('only manually activated host choice changed',await page.locator('#fixture input[type=checkbox]').evaluateAll(nodes=>nodes.map(n=>n.checked)),[true,false]);
    expect('only local document',http,[url]);expect('uncaught errors',errors,[]);assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,'chromium-native-ax.json'),JSON.stringify(report,null,2));await dev.detach();await browser.close();}
});
