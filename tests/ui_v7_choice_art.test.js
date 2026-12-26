'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

const art=(w,h)=>'data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="50%" height="100%" fill="#777"/><rect x="50%" width="50%" height="100%" fill="#d5d5d5"/></svg>').toString('base64');
const image=(id,w,h,extra='')=>'<img id="'+id+'" alt="Layout sample" width="76" height="36" src="'+art(w,h)+'" '+extra+'>';
const pick=(row,id,html)=>'<div class="r'+row+'"><input type="radio" name="format" id="'+id+'" value="'+row+'"><label for="'+id+'">Sample '+html+'</label></div>';

test('manual duplicate choice captions show only their own current, visible local pictures without revising host selections',{timeout:90000},async()=>{
 const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();const out=process.env.MSE_V7_SCHEMA_EVIDENCE;if(out)fs.mkdirSync(out,{recursive:true});
 const result={engine,platform,revision:process.env.MSE_FIXTURE_REV||null,checks:[]};const expect=(name,actual,expected)=>result.checks.push({name,pass:JSON.stringify(actual)===JSON.stringify(expected),actual,expected});
 const inspect=()=>page.evaluate(()=>Array.from(window.__mse.root().querySelectorAll('.pop.in .ans[aria-pressed]'),b=>({art:Array.from(b.querySelectorAll('canvas'),c=>[c.width,c.height]),missing:!!b.querySelector('.mse-image-unavailable'),pick:b.getAttribute('aria-pressed')})));
 const pictures=async()=>{await page.evaluate(()=>Promise.all(Array.from(document.querySelectorAll('#fixture img'),i=>i.decode().catch(()=>{}))));await settle();return await inspect();};
 try{
  const html=pick(0,'first',image('a',32,16))+pick(1,'second',image('b',18,27))+pick(0,'third','');
  await open(html,'multichoice','Which sample layout do you prefer?');let rows=await pictures();
  expect('three identical local labels with distinct per-choice art',rows.map(r=>r.art),[[[32,16]],[[18,27]],[]]);expect('no warnings when third label has no image',rows.map(r=>r.missing),[false,false,false]);
  if(out)await page.screenshot({path:path.join(out,engine+'-choice-art.png'),animations:'disabled'});
  await page.locator('#b').evaluate((n,src)=>n.src=src,art(26,12));rows=await pictures();expect('late new source cannot leave old thumbnail',rows.map(x=>x.art),[[[32,16]],[[26,12]],[]]);
  await page.locator('#a').evaluate(n=>n.hidden=true);await settle();rows=await inspect();expect('hidden illustration is neither shown nor labeled missing',rows[0],{art:[],missing:false,pick:'false'});
  await page.locator('#a').evaluate(n=>n.hidden=false);await settle();rows=await inspect();expect('revealed local sample restores correct first row',rows[0].art,[[32,16]]);
  await page.locator('#b').evaluate(n=>n.src='data:image/png;base64,AA==');rows=await pictures();expect('broken picture only affects the matching row',rows.map(x=>[x.art.length,x.missing]),[[1,false],[0,true],[0,false]]);
  await page.locator('#b').evaluate(n=>n.remove());await settle();rows=await inspect();expect('removed source removes stale missing marker',rows[1],{art:[],missing:false,pick:'false'});
  await page.locator('label[for=third]').evaluate((n,html)=>n.insertAdjacentHTML('beforeend',html),image('c',15,11));rows=await pictures();expect('late inserted illustration appears only on originally empty third row',rows.map(x=>x.art),[[[32,16]],[],[[15,11]]]);
  expect('nothing selected automatically',await page.evaluate(()=>Array.from(document.querySelectorAll('#fixture input[type=radio]'),n=>n.checked)),[false,false,false]);
  const scoped='<fieldset><legend>'+image('legend',9,9)+'</legend><div class="r0"><input id="pick-a" type="checkbox" aria-labelledby="choice-a" value="a"><div id="choice-a">Shape '+image('aa',22,13)+'</div><span class="feedback">'+image('feedback',5,5)+'</span></div><div class="r1"><input id="pick-b" type="checkbox" aria-labelledby="choice-b" value="b"><div id="choice-b">Shape '+image('bb',17,12)+'</div></div><div class="r0"><input id="pick-c" type="checkbox" aria-labelledby="choice-c" value="c"><div id="choice-c">Shape</div><span class="feedback">'+image('mark',3,3)+'</span><img role="presentation" alt="" src="'+art(7,7)+'"></div></fieldset>';
  await open(scoped,'multichoice','Inspect the available layouts.');rows=await pictures();expect('Moodle aria-labelledby captions isolate feedback, decorative icons and fieldset heading',rows.map(r=>[r.art,r.missing]),[[[[22,13]],false],[[[17,12]],false],[[],false]]);
  await page.locator('#pick-b').evaluate(n=>n.disabled=true);await settle();expect('read-only row still displays its native illustration', (await inspect())[1].art,[[17,12]]);
  const detached=await page.evaluate(()=>{const q=document.querySelector('.que'),a=document.querySelector('#choice-a');const x=document.createElement('span');x.id='not-this-question';x.innerHTML=a.innerHTML;document.body.appendChild(x);const n=q.querySelector('#pick-c');n.setAttribute('aria-labelledby',x.id);return x.id;});await settle();expect('label outside the current question never supplies artwork',(await inspect())[2].art,[]);await page.locator('#'+detached).evaluate(n=>n.remove());
  expect('only authorized local page',http,[url]);expect('uncaught errors',errors,[]);assert.deepEqual(result.checks.filter(r=>!r.pass),[]);
 }finally{if(out)fs.writeFileSync(path.join(out,engine+'-choice-art.json'),JSON.stringify(result,null,2));await browser.close();}
});
