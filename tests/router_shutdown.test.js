'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const root=path.dirname(__dirname);

async function freePorts(){
  const held=await Promise.all([0,1].map(async()=>{const s=http.createServer();s.listen(0,'127.0.0.1');await once(s,'listening');return s;}));
  const ports=held.map(s=>s.address().port);await Promise.all(held.map(s=>new Promise(r=>s.close(r))));return ports;
}

test('normal service stop immediately after an acknowledged report retains its journal record and notification on cold restart',{timeout:20000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mse-v7-graceful-'));
  const [pub,priv]=await freePorts(),owner={'x-admin-token':'fixture_admin'},key='mse_'+'5'.repeat(48);
  const post=(route,data,headers)=>fetch('http://127.0.0.1:'+pub+route,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(data)});
  const get=route=>fetch('http://127.0.0.1:'+priv+route,{headers:owner}).then(r=>r.json());
  let child;
  async function begin(){
    child=spawn(process.execPath,['Server/mse-router.js'],{cwd:root,env:{PATH:process.env.PATH,HOME:dir,
      MSE_DATA_DIR:dir,MSE_HOST:'127.0.0.1',MSE_PORT:String(pub),MSE_ADMIN_PORT:String(priv),MSE_UPSTREAM_PORT:'1',MSE_ADMIN_TOKEN:'fixture_admin'},stdio:'ignore'});
    for(let i=0;i<100;i++){
      if(child.exitCode!==null)throw Error('Local service exited during startup');
      try{if((await fetch('http://127.0.0.1:'+pub+'/health')).ok)return;}catch{}
      await delay(20);
    }
    throw Error('Local service failed to listen');
  }
  async function stop(sig){
    if(!child || child.exitCode!==null || child.signalCode!==null)return;
    const exited=once(child,'exit');child.kill(sig);return await exited;
  }
  t.after(async()=>{await stop('SIGKILL');fs.rmSync(dir,{recursive:true,force:true});});
  await begin();
  assert.equal((await post('/mse/v1/register',{key,moodleId:'42',site:'https://example.net'})).status,202);
  const ids=[];
  for(const signal of ['SIGTERM','SIGINT','SIGTERM']){
    const result=await post('/mse/v1/dump',{type:'report',dump:{question:{type:'description'}}},{authorization:'Bearer '+key});
    assert.equal(result.status,201);ids.push((await result.json()).id);
    assert.deepEqual(await stop(signal),[0,null]);
    await begin();
    const page=await get('/admin/requests');
    assert.deepEqual(page.records.map(row=>row.dumpId).sort(),[...ids].sort());
    assert.ok(page.records.every(row=>row.status===201 && row.outcome==='finished' && row.peerIp==='127.0.0.1'));
    assert.deepEqual((await get('/admin/dump-notifications')).notifications,ids.map(id=>({id})));
    const detail=await get('/admin/dumps/'+ids.at(-1));assert.equal(detail.dump.dump.qtype,'description');
  }
  const abrupt=await post('/mse/v1/dump',{type:'report',dump:{question:{type:'essay'}}},{authorization:'Bearer '+key});
  const abruptId=(await abrupt.json()).id;assert.equal(abrupt.status,201);
  assert.deepEqual(await stop('SIGKILL'),[null,'SIGKILL']);await begin();
  const afterKill=await get('/admin/requests'),linked=afterKill.records.find(r=>r.dumpId===abruptId);
  const survived=(await get('/admin/dumps/'+abruptId)).dump;
  assert.equal(survived.dump.qtype,'essay');
  assert.equal(survived.peerIp,linked?'127.0.0.1':null);
  assert.equal(survived.requestBytes,linked?linked.sizeBytes:null);
  assert.ok((await get('/admin/dump-notifications')).notifications.some(row=>row.id===abruptId));
  const beforeDrainCount=afterKill.records.length;
  t.diagnostic('Immediate SIGKILL: stored report and notification survived; observed journal linkage '+(linked?'retained':'absent, shown as unknown'));
  const requestStarted=async()=>{
    const bytes=Buffer.from(JSON.stringify({type:'report',dump:{question:{type:'description'}}}));
    const req=http.request('http://127.0.0.1:'+pub+'/mse/v1/dump',{method:'POST',
      headers:{authorization:'Bearer '+key,expect:'100-continue','content-type':'application/json','content-length':bytes.length}});
    const response=new Promise(resolve=>{
      req.once('response',res=>{let body='';res.setEncoding('utf8');res.on('data',v=>body+=v);res.on('end',()=>resolve({status:res.statusCode,body}));});
      req.once('error',()=>resolve(null));
    });
    const accepted=once(req,'continue');req.flushHeaders();await accepted;
    await new Promise(resolve=>req.write(bytes.subarray(0,8),resolve));
    await get('/admin/requests');
    return {req,response,finish:()=>req.end(bytes.subarray(8))};
  };
  const underway=await requestStarted(), drain=stop('SIGTERM');
  await delay(80);underway.finish();
  assert.equal((await underway.response).status,201);
  assert.deepEqual(await drain,[0,null]);await begin();
  assert.equal((await get('/admin/requests')).records.filter(r=>r.status===201).length,beforeDrainCount+1);
  const abandoned=await requestStarted(), boundedStop=stop('SIGTERM');
  await delay(60);child.kill('SIGTERM');
  assert.deepEqual(await boundedStop,[0,null]);assert.equal(await abandoned.response,null);
  await begin();
  const after=(await get('/admin/requests')).records;
  assert.equal(after.filter(r=>r.status===201).length,beforeDrainCount+1);
  assert.ok(after.some(r=>r.outcome==='interrupted' && r.status===null));
  assert.deepEqual(await stop('SIGTERM'),[0,null]);
  const diskState=path.join(dir,'state.json'),backup=diskState+'.known-good';
  await begin();
  fs.renameSync(diskState,backup);fs.mkdirSync(diskState);
  const me=await fetch('http://127.0.0.1:'+pub+'/mse/v1/me',{headers:{authorization:'Bearer '+key}});
  assert.equal(me.status,403);
  const seen=(await get('/admin/state')).devices[0].seen;
  assert.ok(seen>Object.values(JSON.parse(fs.readFileSync(backup,'utf8')).devices)[0].seen);
  await delay(350);
  fs.rmdirSync(diskState);fs.renameSync(backup,diskState);
  assert.deepEqual(await stop('SIGTERM'),[0,null]);await begin();
  assert.equal((await get('/admin/state')).devices[0].seen,seen);
  assert.deepEqual(await stop('SIGTERM'),[0,null]);
  const journalFile=path.join(dir,'request-observations-v1.json');
  fs.renameSync(journalFile,journalFile+'.known-good');fs.mkdirSync(journalFile);
  await begin();
  assert.equal((await post('/mse/v1/dump',{type:'report',dump:{}},{authorization:'Bearer '+key})).status,201);
  assert.deepEqual(await stop('SIGTERM'),[1,null]);
  assert.ok(fs.statSync(journalFile).isDirectory());
});


test('standalone npm gateway preserves a newly acknowledged registration at immediate SIGTERM',{timeout:10000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mse-v7-standalone-stop-'));
  const [port]=await freePorts(),base='http://127.0.0.1:'+port,key='mse_'+'8'.repeat(48);
  let child;
  async function begin(){
    child=spawn(process.execPath,['Server/mse-server.js'],{cwd:root,env:{PATH:process.env.PATH,HOME:dir,
      MSE_DATA_DIR:dir,MSE_HOST:'127.0.0.1',MSE_PORT:String(port),MSE_UPSTREAM_URL:'http://127.0.0.1:1/v1',MSE_ADMIN_TOKEN:'fixture_admin'},stdio:'ignore'});
    for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error('Local service exited during startup');
      try{if((await fetch(base+'/health')).ok)return;}catch{}await delay(20);}
    throw Error('Local service failed to listen');
  }
  async function finish(signal){
    if(child && child.exitCode===null && child.signalCode===null){const exit=once(child,'exit');child.kill(signal);return await exit;}
  }
  t.after(async()=>{await finish('SIGKILL');fs.rmSync(dir,{recursive:true,force:true});});
  await begin();
  const response=await fetch(base+'/mse/v1/register',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({key,moodleId:'42',site:'https://example.net'})});
  assert.equal(response.status,202);const identity=(await response.json()).device.deviceId;
  const stopped=await finish('SIGTERM');
  await begin();
  const me=await fetch(base+'/mse/v1/me',{headers:{authorization:'Bearer '+key}});
  assert.equal(me.status,403);const body=await me.json();assert.equal(body.device.deviceId,identity);assert.equal(body.device.status,'pending');
  assert.deepEqual(stopped,[0,null]);
});
