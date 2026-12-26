'use strict';

const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {createWorkspace}=require('./lib/native_field_workspace');
const svg=(w,h)=>'<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="#ddd"/><path d="M0 0L'+w+' '+h+'" stroke="#555"/></svg>';
const data=(w,h)=>'data:image/svg+xml;base64,'+Buffer.from(svg(w,h)).toString('base64');

test('question header never shows hidden source art; slow and failed visible assets settle independently without new requests',{timeout:90000},async()=>{
 const {engine,platform,browser,page,settle,errors,http,url}=await createWorkspace();const out=process.env.MSE_V7_SCHEMA_EVIDENCE;if(out)fs.mkdirSync(out,{recursive:true});
 const result={engine,platform,revision:process.env.MSE_FIXTURE_REV||null,checks:[]};const expect=(name,actual,expected)=>result.checks.push({name,pass:JSON.stringify(actual)===JSON.stringify(expected),actual,expected});
 const inspect=()=>page.evaluate(()=>{const root=window.__mse.root(),block=root.querySelector('.pop.in [data-mse=question-list]');return {names:[...block.querySelectorAll('canvas')].map(c=>c.getAttribute('aria-label')),states:[...block.querySelectorAll('.mse-image-unavailable')].map(n=>n.textContent),panels:root.querySelectorAll('.pop.in').length,overflow:block.scrollWidth>block.clientWidth+1};});
 let release;const imageCalls=[];
 const slow=new URL('/workshop/diagram-pending.svg',url).href;
 await page.route(slow,async route=>{imageCalls.push(route.request().method());await new Promise(r=>release=r);await route.fulfill({contentType:'image/svg+xml',body:svg(31,13)});});
 const add=(id,alt,source,extra='')=>'<img id="'+id+'" alt="'+alt+'" width="70" height="34" src="'+source+'" '+extra+'>';
 try{
  const html='<section class="que" id="question-1-1" data-qtype="shortanswer"><div class="formulation"><div class="qtext">Describe the page layout. '+add('fast','Sample A',data(24,16))+add('concealed','Hidden sample',data(12,21),'hidden')+add('late','Sample B',slow)+add('missing','Sample C','data:image/png;base64,AA==')+add('other','Sample D',data(27,11))+'</div><div class="answer"><label for="title">Title</label><input id="title" type="text"></div></div></section>';
  await page.evaluate(html=>{document.querySelector('#fixture').innerHTML=html;},html);await page.locator('#fast').evaluate(n=>n.decode());await page.locator('#other').evaluate(n=>n.decode());await page.locator('#missing').evaluate(n=>n.decode().catch(()=>{}));
  await page.evaluate(()=>window.__mse.open());await page.waitForFunction(()=>window.__mse.root().querySelector('.pop.in [data-mse=question-text]'));await settle();let r=await inspect();
  expect('hidden picture excluded, fourth visible image not discarded',r.names,['Sample A','Sample D']);expect('pending and failed source both visible without obscuring loaded thumbnails',r.states,['Loading image…','Image unavailable']);
  if(out)await page.screenshot({path:path.join(out,engine+'-question-art-loading.png'),animations:'disabled'});
  assert.equal(typeof release,'function');release();await page.locator('#late').evaluate(n=>n.decode());await settle();r=await inspect();expect('late decode updates without reopening',r.names,['Sample A','Sample B','Sample D']);expect('partial failure remains truthful after a sibling loaded',r.states,['Image unavailable']);expect('panel does not close or overflow after load',[r.panels,r.overflow],[1,false]);
  if(out)await page.screenshot({path:path.join(out,engine+'-question-art-ready.png'),animations:'disabled'});
  await page.locator('#other').evaluate(n=>n.hidden=true);await settle();r=await inspect();expect('subsequent CSS visibility withdraws individual source',r.names,['Sample A','Sample B']);
  await page.locator('#concealed').evaluate(n=>n.hidden=false);await settle();r=await inspect();expect('newly unhidden field appears in own order only',r.names,['Sample A','Hidden sample','Sample B']);
  expect('only original page asks for slow source',imageCalls,['GET']);expect('only intercepted page request otherwise',http,[url]);expect('uncaught errors',errors,[]);expect('never changed original input',await page.locator('#title').inputValue(),'');assert.deepEqual(result.checks.filter(r=>!r.pass),[]);
 }finally{if(release)release();if(out)fs.writeFileSync(path.join(out,engine+'-question-art.json'),JSON.stringify(result,null,2));await browser.close();}
});
