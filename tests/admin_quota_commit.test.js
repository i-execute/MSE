'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');

test('quota controls acknowledge only durable changes and leave the prior owner journal untouched on a storage failure',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mse-v7-quota-'));
  Object.assign(process.env,{MSE_DATA_DIR:dir,MSE_ADMIN_TOKEN:'fixture_admin',MSE_UPSTREAM_PORT:'1'});
  const {server}=require('../Server/mse-router');
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port,headers={'content-type':'application/json','x-admin-token':'fixture_admin'};
  const get=async()=>(await fetch(base+'/admin/state',{headers})).json();
  const post=(route,body)=>fetch(base+'/admin/'+route,{method:'POST',headers,body:JSON.stringify(body)});
  const file=path.join(dir,'state.json');
  for(const [route,field,key,initial,change] of [['quota','quota','dailyQuota',42,71],['dump-quota','dumpQuota','dumpQuota',7,18]]){
    const first=await post(route,{[field]:initial});assert.equal(first.status,200);
    const before=await get();
    const snapshot=fs.readFileSync(file,'utf8');
    assert.equal(JSON.parse(snapshot).settings[key],initial);
    const rename=fs.renameSync;
    const fault=t.mock.method(fs,'renameSync',function(src,dest){
      if(dest===file)throw Object.assign(Error('Synthetic storage interruption'),{code:'ENOSPC'});
      return rename.apply(this,arguments);
    });
    try {
      const bad=await post(route,{[field]:change});assert.equal(bad.status,503);
      assert.equal((await bad.json()).error.code,'state_unavailable');
    } finally {fault.mock.restore();}
    const after=await get();assert.equal(after[field],initial);assert.deepEqual(after.log,before.log);
    assert.equal(fs.readFileSync(file,'utf8'),snapshot);
    const good=await post(route,{[field]:change});assert.equal(good.status,200);
    assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).settings[key],change);
    assert.equal((await get())[field],change);
  }
});
