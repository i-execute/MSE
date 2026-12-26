'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const engine=process.env.SS_BROWSER||'chromium';
const css=fs.readFileSync(path.join(__dirname,'../Extensions/src/theme.css'),'utf8');
test('Offline production theme keeps compact row height and scales multiline leading',async()=>{
  const browser=await ({chromium,webkit})[engine].launch({executablePath:process.env.MSE_CORE_BROWSER_PATH||undefined});
  try{
    const context=await browser.newContext({viewport:{width:360,height:800},deviceScaleFactor:3,isMobile:true,hasTouch:true,offline:true,serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(), requests=[];
    await context.route('**/*',r=>{requests.push(r.request().url());return r.abort();});
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><main id="sample"></main>');
    await page.evaluate(styles=>{
      const root=document.querySelector('#sample').attachShadow({mode:'open'}),style=document.createElement('style');style.textContent=styles;
      root.append(style);
      const shell=document.createElement('div');shell.className='mse';
      shell.innerHTML='<div class="pop in" style="width:300px"><div class="pb"><div class="group">'+['A list','A grid'].map(label=>'<button class="ans"><span class="mark"></span><span class="lbl">'+label+'</span></button>').join('')+'</div></div></div>';
      root.append(shell);
    },css);
    const normal=await page.evaluate(()=>{
      const all=document.querySelector('#sample').shadowRoot.querySelectorAll('.pop.in .group>.ans');
      return [...all].map(row=>[row.offsetHeight,parseFloat(getComputedStyle(row).lineHeight)]);
    });
    assert.deepEqual(normal,[[44,16],[44,16]]);
    const large=await page.evaluate(()=>{
      const row=document.querySelector('#sample').shadowRoot.querySelector('.pop.in .group>.ans'),label=row.querySelector('.lbl');
      row.style.fontSize='22px';label.textContent='В виде последовательного списка с развернутыми пояснениями к каждому пункту';
      const range=document.createRange();range.selectNodeContents(label);
      return {lineHeight:parseFloat(getComputedStyle(row).lineHeight),lines:[...range.getClientRects()].filter(r=>r.width>0).map(r=>[r.top,r.bottom])};
    });
    assert.ok(large.lineHeight>=27.9&&large.lineHeight<=28.3);
    assert.ok(large.lines.length>=3);
    for(let i=1;i<large.lines.length;i++)assert.ok(large.lines[i][0]>=large.lines[i-1][1]-1,JSON.stringify(large.lines));
    assert.deepEqual(requests,[]);
  }finally{await browser.close();}
});
