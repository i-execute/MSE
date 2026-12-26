'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');

test('failed state persistence retains every previous report, quota and queued ID; the next retry commits once',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mse-v7-diagnostic-commit-'));
  Object.assign(process.env,{MSE_DATA_DIR:dir,MSE_ADMIN_TOKEN:'fixture_admin',MSE_UPSTREAM_PORT:'1'});
  const {server}=require('../Server/mse-router'),dumps=require('../Server/mse-dumps');
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port,key='mse_'+'4'.repeat(48);
  const admin={'x-admin-token':'fixture_admin'},auth={authorization:'Bearer '+key};
  const get=async p=>(await fetch(base+p,{headers:admin})).json();
  const post=(p,data,headers)=>fetch(base+p,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(data)});
  const packet={type:'report',dump:{schema:'mse-diagnostic-2',schema_layer:1,is_known_layer:true,qtype:'multichoice',
    counts:{questions:1,options:2,controls:2,images:0},activity:{state:'idle',last_event:'none',http_status:null,elapsed_ms:null,response_bytes:null}}};
  const registration=await (await post('/mse/v1/register',{key,moodleId:'42',site:'https://example.net'})).json();
  assert.ok(registration.ok);
  for(let i=0;i<99;i++) dumps.store(dir,{moodleId:'42',deviceId:registration.device.deviceId},'report',packet.dump);
  const before=await post('/mse/v1/dump',packet,auth);assert.equal(before.status,201);
  const beforeId=(await before.json()).id;
  const file=path.join(dir,'state.json'),folder=path.join(dir,'dumps'),readState=()=>JSON.parse(fs.readFileSync(file,'utf8'));
  const listed=()=>fs.readdirSync(folder).sort();
  const beforeList=listed(),prior=fs.readFileSync(file,'utf8');
  assert.equal(beforeList.length,100);
  assert.deepEqual((await get('/admin/dump-notifications')).notifications,[{id:beforeId}]);
  const rename=fs.renameSync;
  const fail=t.mock.method(fs,'renameSync',function(src,dest) {
    if(dest===file) throw Object.assign(Error('Synthetic storage interruption'),{code:'ENOSPC'});
    return rename.apply(this,arguments);
  });
  let rejected;
  try {rejected=await post('/mse/v1/dump',packet,auth);await rejected.text();}
  finally {fail.mock.restore();}
  assert.equal(rejected.status,500);
  assert.equal(fs.readFileSync(file,'utf8'),prior);
  assert.deepEqual(listed(),beforeList);
  assert.deepEqual((await get('/admin/dump-notifications')).notifications,[{id:beforeId}]);
  const failed=(await get('/admin/requests')).records.find(r=>r.status===500);
  assert.ok(failed);assert.ok(!failed.dumpId);
  const retried=await post('/mse/v1/dump',packet,auth);assert.equal(retried.status,201);
  const {id}=await retried.json();assert.notEqual(id,beforeId);
  assert.equal(listed().length,100);
  assert.ok(listed().includes(id+'.json'));
  assert.equal(readState().devices[registration.device.deviceId].dumpUsed,2);
  assert.deepEqual((await get('/admin/dump-notifications')).notifications,[{id:beforeId},{id}]);
});
