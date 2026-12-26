'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('conditionally available fields appear and withdraw without reopening or changing original values',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,version:browser.version(),checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    const body='<label for="title">Reading label</label><input id="title" type="text" value="Quiet page"><div id="dependency" hidden><label for="spacing">Spacing</label><select id="spacing"><option>Single</option><option>Double</option></select></div>';
    const snapshot=()=>page.evaluate(()=>{
      const body=window.__mse.root().querySelector('.pop.in .pb'),active=body?.getRootNode().activeElement;
      return body&&{names:[...body.querySelectorAll('.mse-manual-label')].map(n=>n.textContent),menus:body.querySelectorAll('[data-mse=manual-select]').length,
        hints:[...body.querySelectorAll('[data-mse=native-controls]')].map(n=>n.textContent),focused:active?.getAttribute('data-mse'),caret:active?.selectionStart,over:body.scrollWidth>body.clientWidth+1};
    });
    await open(body,'multianswer');
    expect('initially hidden dependency omitted',(await snapshot()).names,['Reading label']);
    const calls=await page.evaluate(()=>window.fixtureRequests.length);
    await page.evaluate(()=>{const n=window.__mse.root().querySelector('.pop.in [data-mse=manual-input]');n.focus();n.setSelectionRange(3,3);});
    await page.locator('#dependency').evaluate(n=>n.hidden=false);await settle();
    let r=await snapshot();expect('newly visible sibling gets editor',r.names,['Reading label','Spacing']);expect('preserve focused field',r.focused,'manual-input');expect('preserve focused caret',r.caret,3);expect('not marked as unsupported',r.hints,[]);
    if(out)await page.screenshot({path:path.join(out,engine+'-conditionally-visible-field.png'),animations:'disabled'});
    await page.evaluate(()=>{const f=window.__mse.root().querySelector('.pop.in [data-mse=manual-select]');if(f){f.selectedIndex=1;f.dispatchEvent(new Event('change',{bubbles:true}));}});await settle();
    expect('manual edit of newly shown field remains explicit',await page.locator('#spacing').inputValue(),'Double');
    await page.locator('#dependency').evaluate(n=>n.setAttribute('aria-hidden','true'));await settle();r=await snapshot();
    expect('conditionally hidden sibling no longer presented in the panel',r.names,['Reading label']);expect('no stale warning for a hidden sibling',r.hints,[]);
    await page.locator('#dependency').evaluate(n=>n.removeAttribute('aria-hidden'));await settle();
    expect('repeat reveal does not duplicate controls',(await snapshot()).menus,1);
    await page.locator('#fixture .answer').evaluate(n=>n.setAttribute('inert',''));await settle();r=await snapshot();
    expect('all hidden gives a single original controls option',[r.names,r.hints.length],[[],1]);
    await page.locator('#fixture .answer').evaluate(n=>n.removeAttribute('inert'));await settle();r=await snapshot();
    expect('all controls restore from a zero-binding state',[r.names,r.hints.length],[['Reading label','Spacing'],0]);
    expect('visibility did not issue another query',await page.evaluate(()=>window.fixtureRequests.length),calls);
    expect('text draft remains in the host',await page.locator('#title').inputValue(),'Quiet page');
    await page.addStyleTag({content:'@media(max-width:599px){.only-wide{display:none!important}}@media(min-width:600px){.only-narrow{display:none!important}}'});
    await open('<div class="only-narrow"><label for="p">Phone title</label><input id="p" type="text" value="Compact"></div><div class="only-wide"><label for="w">Wide title</label><input id="w" type="text" value="Large"></div>','multianswer');
    expect('initial responsive field set',(await snapshot()).names,['Phone title']);
    const start=await page.evaluate(()=>window.fixtureRequests.length);
    await page.setViewportSize({width:840,height:410});await page.waitForTimeout(200);await settle();
    expect('original desktop branch visible',await page.locator('#w').isVisible(),true);expect('pure CSS layout switch updates dialog',(await snapshot()).names,['Wide title']);
    await page.setViewportSize({width:395,height:760});await page.waitForTimeout(200);await settle();
    expect('portrait CSS branch restored',(await snapshot()).names,['Phone title']);expect('resize does not request another answer',await page.evaluate(()=>window.fixtureRequests.length),start);
    expect('only local document',http,[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-conditional-fields.json'),JSON.stringify(report,null,2));await browser.close();}
});
