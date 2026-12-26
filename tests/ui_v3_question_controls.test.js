'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium, webkit, devices } = require('playwright');
const { instrumentShell } = require('./lib/core_visual_fixture');

const {target,neutralPage,questionTypes,special}=require('./lib/native_question_fixtures');
const standardProfiles = [320,390,1280].map(width=>({
  viewport:{width,height:width>500?800:844},deviceScaleFactor:1
}));
function mobileProfile(engine, mode) {
  const name = engine==='webkit' ? 'iPhone 14 Pro Max' : 'Pixel 7';
  const descriptor = devices[name + (mode==='landscape' ? ' landscape' : '')];
  const {defaultBrowserType, ...profile} = descriptor;
  assert.equal(defaultBrowserType,engine);
  if(mode==='full') profile.viewport = { ...profile.screen };
  return { name:name+' '+mode, ...profile };
}
const official = JSON.parse(fs.readFileSync(path.join(__dirname,'../Server/layer1-question-types.json'),'utf8')).moodle_core_5_3;
assert.deepEqual(Object.keys(questionTypes).sort(),official.slice().sort());

function injectActualDetection(source) {
  const marker = 'questions: function (items, active, loading, error) {';
  const extra = `nativeQuestion: function () {
    var q=readQuestions()[0];
    state.question=q||null; state.viewQuestionTexts=q?[q.text]:[]; state.viewQuestionIndex=0;
    state.route='answers'; state.loading=false; state.error=null; state.rows=null; state.agent=null;
    state.agentUnmatched=null; state.tier='base';
    render();
  },
  `;
  const block=instrumentShell(source);
  assert.equal(block.split(marker).length,2);
  return block.replace(marker,extra+marker);
}

const rootSelector = '[data-mse=manual-';
const panelLocator = async (page, selector, index) => {
  const js = await page.evaluateHandle(({selector,index})=>window.__mse.root().querySelectorAll('.pop.in '+selector)[index||0],{selector,index});
  const handle=js.asElement();
  assert.ok(handle, 'Missing panel control '+selector+'['+(index||0)+']');
  return handle;
};
const value = async(page,id) => page.locator('#'+id).inputValue();
const selections = async(page,id) => page.locator('#'+id).evaluate(n=>Array.from(n.selectedOptions,o=>o.value));
const wait = (page,selector) => page.waitForFunction(s=>!!window.__mse.root().querySelector('.pop.in '+s),selector,{timeout:5000});
const inspect = page => page.evaluate(()=>{
  const r=window.__mse.root(), panel=r.querySelector('.pop.in'), body=panel.querySelector('.pb');
  const controls=[...body.querySelectorAll('[data-mse=manual-input],[data-mse=manual-select],[data-mse=manual-textarea]')].map(e=>({type:e.tagName.toLowerCase(),disabled:e.disabled,readOnly:e.readOnly||false,val:e.value,selected:e.selectedOptions?Array.from(e.selectedOptions,o=>o.value):null,label:e.getAttribute('aria-label')||'',w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}));
  return {title:body.querySelector('[data-mse=question-text]')?.textContent,titles:body.querySelectorAll('[data-mse=question-text]').length,controls,native:!!body.querySelector('[data-mse=question-native]'),description:!!body.querySelector('[data-mse=question-description]'),unsupported:!!body.querySelector('[data-mse=question-unsupported]'),overflow:body.scrollWidth>body.clientWidth+1,rows:[...body.querySelectorAll('.group>.ans .lbl')].map(x=>x.textContent), agentRows:body.querySelectorAll('.group>.ans.agent').length, images:body.querySelectorAll('canvas[role=img]').length};
});

async function openFixture(page, name, item) {
  await page.evaluate(({type,body,label})=>{
    if(!window.__mse.root().querySelector('.pop.in')) {
      document.getElementById('fixture').replaceChildren();window.__mse.open();
    }
    const host=document.getElementById('fixture'); host.innerHTML='<section id="question-1-1" class="que notyetanswered '+type+' deferredfeedback"><div class="formulation"><div class="qtext">'+label+'</div><div class="answer">'+body+'</div></div></section>';
    window.fixtureEvents=[];
    host.onchange=e=>window.fixtureEvents.push({kind:'change',id:e.target.id});
    window.__coreVisualFixture.nativeQuestion();
  },{type:item.type||name,body:item.body,label:item.label});
  await wait(page,'[data-mse=question-text]');
  assert.equal(await page.evaluate(()=>window.__mse.current()?.type),item.type||name,'type extraction '+name);
}

async function act(page,name,item,touch) {
  const pressControl=async (selector,index)=>{const target=await panelLocator(page,selector,index);return touch ? target.tap() : target.click()};
  const editable=selector=>panelLocator(page,selector);
  if(item.edit==='text') {
    const input=await editable(rootSelector+'input]'); await input.fill('Sample note'); await input.press('End'); await input.press('KeyX'); await input.press('Backspace');
    assert.equal(await value(page,item.body.includes('id="sample"')?'sample':'note'),'Sample note');
  } else if(item.edit==='number') {
    const input=await editable(rootSelector+'input]');
    await input.fill('4.5');
    assert.equal(await value(page,'number'),'4.5');
    await input.press('Tab');
  } else if(item.edit==='textarea') {
    await (await editable(rootSelector+'textarea]')).fill('A sample\nsecond line');
    assert.equal(await value(page,'essay'),'A sample\nsecond line');
  } else if(item.edit==='select'||item.edit==='mixed'||item.edit==='matching') {
    const first=await editable(rootSelector+'select]');
    const firstId=item.edit==='select'?'gap':item.edit==='mixed'?'clozeA':'matchA';
    await first.selectOption({label:'Detailed'});
    assert.equal(await value(page,firstId),'d');
    assert.ok(await page.evaluate(id=>window.fixtureEvents.some(e=>e.id===id),firstId),'native change event dispatched');
    if(item.edit==='matching'){
      await (await panelLocator(page,rootSelector+'select]',1)).selectOption({label:'Simple'});
      assert.equal(await value(page,'matchA'),'d');assert.equal(await value(page,'matchB'),'s');
    }
    if(item.edit==='mixed'){
      await (await editable(rootSelector+'input]')).fill('An example');
      assert.equal(await value(page,'clozeB'),'An example');assert.equal(await value(page,'clozeA'),'d');
    }
    await page.locator('#'+firstId).selectOption('s');
    await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in [data-mse=manual-select]')?.selectedOptions[0]?.textContent.trim()==='Simple',{},{timeout:2000});
    await page.locator('#'+firstId).selectOption('d');
    await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in [data-mse=manual-select]')?.selectedOptions[0]?.textContent.trim()==='Detailed',null,{timeout:2000});
  } else if(item.edit==='multi'){
    const select=await editable(rootSelector+'select]');
    assert.equal(await select.getAttribute('multiple')!==null,true);
    await select.selectOption([{label:'Paper'},{label:'Audio'}]);
    assert.deepEqual(await selections(page,'multi'),['a','c']);
    await page.locator('#multi').selectOption(['b','c']);
    await page.waitForFunction(()=>Array.from(window.__mse.root().querySelector('.pop.in [data-mse=manual-select]').selectedOptions,o=>o.textContent.trim()).join('|')==='Digital|Audio',null,{timeout:2000});
  } else if(item.edit==='duplicate'){
    const select=await editable(rootSelector+'select]');
    assert.equal(await select.evaluate(n=>n.options.length),3);
    assert.equal(await select.evaluate(n=>n.options[2].parentElement.disabled),true);
    await select.selectOption('second');
    assert.equal(await value(page,'dup'),'second');
    await select.evaluate(n=>{n.selectedIndex=2;n.dispatchEvent(new Event('change',{bubbles:true}));});
    assert.equal(await value(page,'dup'),'second','disabled optgroup rejects edit');
  } else if(item.edit==='replaced'){
    await (await editable(rootSelector+'select]')).selectOption('d');
    await page.locator('#gap').evaluate(n=>{const replacement=n.cloneNode(true);replacement.value='s';n.replaceWith(replacement);});
    await page.waitForFunction(()=>window.__mse.root().querySelector('[data-mse=manual-select]')?.disabled&&!!window.__mse.root().querySelector('[data-mse=question-native]'),null,{timeout:2000});
    const old=await editable(rootSelector+'select]');
    await old.evaluate(n=>{n.value='d';n.dispatchEvent(new Event('change',{bubbles:true}));});
    assert.equal(await value(page,'gap'),'s','stale mirror cannot update replacement control');
  } else if(item.edit==='radio'||item.edit==='checks'){
    await pressControl('.group>.ans',0);
    assert.equal(await page.locator('#a0').isChecked(),true);
    await pressControl('.group>.ans',1);
    assert.equal(await page.locator('#a1').isChecked(),true);
    assert.equal(await page.locator('#a0').isChecked(),item.edit==='checks');
    if(item.edit==='checks'){
      await pressControl('.group>.ans',1);
      assert.equal(await page.locator('#a0').isChecked(),true);assert.equal(await page.locator('#a1').isChecked(),false);
    }
  } else if(item.edit==='disabled'){
    const facts=await inspect(page);
    assert.equal(facts.controls.length,2,'hidden controls excluded');
    assert.equal(facts.controls[0].disabled,true);assert.equal(facts.controls[1].readOnly||facts.controls[1].disabled,true);
    assert.equal(await value(page,'hiddenText'),'Private placeholder');
    assert.equal(await value(page,'hiddenValue'),'keep');
    await page.locator('#disabledSelect').evaluate(n=>n.disabled=false);
    await page.waitForFunction(()=>!window.__mse.root().querySelector('[data-mse=manual-select]').disabled);
    await (await editable(rootSelector+'select]')).selectOption({label:'Detailed'});
    assert.equal(await value(page,'disabledSelect'),'d');
  } else if(item.edit==='hiddenonly'){
    const f=await inspect(page);
    assert.equal(f.controls.length,0,'hidden native select has no editable mirror');
    assert.equal(f.rows.length,0,'hidden options produce no misleading rows');
    assert.equal(f.native,true,'hidden only offers original controls fallback');
    assert.equal(await value(page,'hiddenSelect'),'');
  } else if(item.edit==='missing'){
    assert.equal((await inspect(page)).controls.length,0);
  }
  if(item.edit==='native'){
    const f=await inspect(page);assert.equal(f.native,true);assert.equal(f.controls.length,0);
    const before=await page.locator('#hiddenPlace').count()?await value(page,'hiddenPlace'):null;
    await pressControl('[data-mse=native-controls]');
    await page.waitForFunction(()=>!window.__mse.root().querySelector('.pop.in'),null,{timeout:5000});
    assert.equal(await page.locator('#question-1-1').isVisible(),true);
    if(before!==null)assert.equal(await value(page,'hiddenPlace'),before);
  } else if(item.edit==='description'){
    const f=await inspect(page);assert.equal(f.description,true);assert.equal(f.controls.length,0);
  }
}

test('v3: real native controls, all 17 standard question type names, mobile and desktop presentation', {timeout:180000}, async()=>{
  const engine=process.env.SS_BROWSER||'chromium';
  const browserType=({chromium,webkit})[engine];
  const mobile = process.env.MSE_V7_SCHEMA_MOBILE || '';
  if(mobile) assert.ok(['full','browser','landscape'].includes(mobile),'MSE_V7_SCHEMA_MOBILE: full, browser or landscape');
  const profiles = mobile ? [mobileProfile(engine,mobile)] : standardProfiles;
  const bundledPath=path.join(__dirname,'../Extensions',engine==='webkit'?'iOS/mse.user.js':mobile?'Android/content.js':'Desktop/content.js');
  const bundled=fs.readFileSync(bundledPath);
  const actualHash=crypto.createHash('sha256').update(bundled).digest('hex');
  const browser=await browserType.launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  const result={engine,version:browser.version(),artifact:path.relative(path.join(__dirname,'..'),bundledPath),sha256:actualHash,scope:'neutral local fixtures, packaged UI module, actual DOM detection, no quiz submission or external service',profiles,checks:[],requests:[],errors:[]};
  const directory=process.env.MSE_V3_EVIDENCE;
  if(directory)fs.mkdirSync(directory,{recursive:true});
  try{
    for(const profile of profiles){
      const context={...profile};delete context.name;
      const width=context.viewport.width;
      const page=await browser.newPage({...context,reducedMotion:'reduce'});
      let requests=[],errors=[];
      page.on('pageerror',e=>errors.push(String(e)));
      await page.route('**/*',route=>{const url=route.request().url();requests.push({url,method:route.request().method()});return url===target?route.fulfill({contentType:'text/html',body:neutralPage}):route.abort();});
      await page.goto(target);
      await page.evaluate(()=>{window.MSEBridge={url:()=>'',meta:()=>null,cachedCheck:()=>null,key:()=>'',debugEnabled:()=>false,status:()=>({})};});
      await page.addScriptTag({content:injectActualDetection(bundled.toString('utf8'))});
      await page.waitForFunction(()=>!!window.__coreVisualFixture);
      await page.evaluate(()=>window.__mse.open());
      for(const [name,item] of Object.entries({...questionTypes,...special})){
        await openFixture(page,name,item);
        if(item.body.includes('<img')) {
          await page.waitForFunction(()=>[...document.images].every(i=>i.complete&&i.naturalWidth>0));
          await page.evaluate(()=>window.__coreVisualFixture.nativeQuestion());
        }
        let fact=await inspect(page);
        assert.equal(fact.titles,1,name+' current title');
        assert.equal(fact.title,item.label,name+' title');
        assert.equal(fact.overflow,false,name+' panel overflow '+width);
        assert.ok(fact.controls.every(c=>c.w>0&&c.h>0),name+' native field dimensions');
        if(name==='multichoice')assert.ok(fact.images>=1,'option image preview available');
        if(directory)await page.screenshot({path:path.join(directory,`${engine}-${width}-${name}-initial.png`),animations:'disabled'});
        await act(page,name,item,context.hasTouch);
        if(item.edit!=='native'){
          fact=await inspect(page);assert.equal(fact.overflow,false,name+' post-interaction overflow');
          if(directory)await page.screenshot({path:path.join(directory,`${engine}-${width}-${name}-interaction.png`),animations:'disabled'});
        } else if(directory)await page.screenshot({path:path.join(directory,`${engine}-${width}-${name}-native.png`),animations:'disabled'});
        result.checks.push({width,type:name,interaction:item.edit,passed:true,overflow:false});
      }
      await openFixture(page,'gapselect',questionTypes.gapselect);
      await page.evaluate(()=>{window.v3Stage=window.__coreVisualFixture.start();window.__mse.route('answers');window.__coreVisualFixture.stage(window.v3Stage,'reasoning','server-stage');});
      await wait(page,'[data-mse=agent-status]');
      const reasoning=await page.evaluate(()=>window.__mse.root().querySelector('[data-mse=agent-status]').textContent);
      assert.match(reasoning,/reasoning|thinking/i);
      if(directory)await page.screenshot({path:path.join(directory,`${engine}-${width}-agent-reasoning.png`),animations:'disabled'});
      await page.evaluate(()=>window.__coreVisualFixture.stage(window.v3Stage,'looking at image','server-stage'));
      const imageStage=await page.evaluate(()=>window.__mse.root().querySelector('[data-mse=agent-status]')?.textContent||'');
      assert.match(imageStage,/looking at image/i);
      if(directory)await page.screenshot({path:path.join(directory,`${engine}-${width}-agent-image.png`),animations:'disabled'});
      await page.evaluate(()=>window.__coreVisualFixture.stage(window.v3Stage,'writing answer','content-delta'));
      const writing=await page.evaluate(()=>window.__mse.root().querySelector('[data-mse=agent-status]')?.textContent||'');
      assert.match(writing,/writing/i);
      if(directory)await page.screenshot({path:path.join(directory,`${engine}-${width}-agent-writing.png`),animations:'disabled'});
      await page.evaluate(()=>window.__coreVisualFixture.end(window.v3Stage,'ok'));
      result.checks.push({width,type:'agent phases',interaction:'fixture stream',passed:true});
      assert.deepEqual(errors,[]);
      assert.deepEqual(requests,[{url:target,method:'GET'}]);
      result.requests.push(...requests);result.errors.push(...errors);
      await page.close();
    }
    assert.ok(official.every(type=>result.checks.filter(r=>r.type===type).length===profiles.length));
    console.log(JSON.stringify({engine:result.engine,version:result.version,checks:result.checks.length,artifact:actualHash}));
  } finally{
    if(directory)fs.writeFileSync(path.join(directory,`${engine}-controls-report.json`),JSON.stringify(result,null,2));
    await browser.close();
  }
});
