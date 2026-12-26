'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createWorkspace}=require('./lib/native_field_workspace');

test('matching field photos follow only their own labeled row and stay current when the host changes the image',{timeout:90000},async()=>{
  const {engine,platform,browser,page,open,settle,errors,http,url}=await createWorkspace();
  const out=process.env.MSE_V7_SCHEMA_EVIDENCE;
  if(out)fs.mkdirSync(out,{recursive:true});
  const report={engine,platform,version:browser.version(),checks:[]};
  const expect=(id,actual,expected)=>report.checks.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
  try{
    const img=(w,h)=>'data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="'+w+'" height="'+h+'" fill="#777"/></svg>').toString('base64');
    const row=(id,art)=>'<tr><td class="text" id="row-'+id+'">'+art+'</td><td class="control"><select id="menu-'+id+'" aria-describedby="row-'+id+' row-'+id+'"><option>Print</option><option>Screen</option></select></td></tr>';
    const body='<table><tbody>'+row('a','<img id="a" alt="Sample" width="72" height="44" src="'+img(32,16)+'"><img hidden alt="Decorative" src="'+img(4,4)+'">')+row('b','<img id="b" alt="Sample" width="72" height="44" src="'+img(61,23)+'">')+row('c','No image')+'</tbody></table>';
    await open(body,'match');
    await page.locator('#fixture img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode().catch(()=>{}))));await settle();
    const snapshot=()=>page.evaluate(()=>{
      const body=window.__mse.root().querySelector('.pop.in .pb');
      return [...body.querySelectorAll('.mse-manual-field')].map(f=>({
        images:[...f.querySelectorAll('canvas')].map(c=>[c.getAttribute('aria-label'),c.width,c.height]),missing:f.textContent.includes('Image preview unavailable'),
        head:f.querySelector('.mse-manual-label').textContent,flow:[...f.querySelectorAll('.mse-manual-art-head')].every(x=>x.offsetHeight<=52),select:f.querySelector('select').value
      }));
    });
    let r=await snapshot();
    expect('identical alt texts still map different pixels by row',r.map(x=>x.images),[[['Sample',32,16]],[['Sample',61,23]],[]]);
    expect('only compact, local row image headings',r.every(x=>x.flow),true);
    await page.locator('#a').evaluate((n,src)=>{n.alt='Changed sample';n.src=src;},img(27,12));await page.locator('#a').evaluate(n=>n.decode());await settle();
    r=await snapshot();expect('late image decode and alt change update first row',r[0].images,[['Changed sample',27,12]]);expect('second row stays unchanged',r[1].images,[['Sample',61,23]]);
    await page.locator('#a').evaluate(n=>{n.src='data:image/png;base64,AA==';});await page.locator('#a').evaluate(n=>n.decode().catch(()=>{}));await settle();
    r=await snapshot();expect('failed image honest marker',r[0].missing,true);expect('failed image no stale pixels',r[0].images,[]);
    await page.locator('#a').evaluate((n,src)=>{n.alt='';n.src=src;},img(23,11));await page.locator('#a').evaluate(n=>n.decode());await settle();
    r=await snapshot();expect('URL not shown as label',/^data:/.test(r[0].head),false);expect('recovered original image',r[0].images,[['Image from this page',23,11]]);expect('stale failure removed',r[0].missing,false);
    await page.locator('#b').evaluate(n=>n.hidden=true);await settle();r=await snapshot();expect('newly hidden source stops being mirrored',r[1].images,[]);
    await page.locator('#b').evaluate(n=>n.hidden=false);await settle();r=await snapshot();expect('visible again',r[1].images,[['Sample',61,23]]);
    expect('image replacement did not alter inputs',r.map(x=>x.select),['Print','Print','Print']);expect('only synthetic fixture fetch',(http),[url]);expect('uncaught errors',errors,[]);
    assert.deepEqual(report.checks.filter(r=>!r.pass),[]);
  }finally{if(out)fs.writeFileSync(path.join(out,engine+'-matching-images.json'),JSON.stringify(report,null,2));await browser.close();}
});
