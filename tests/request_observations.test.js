'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {EventEmitter} = require('node:events');
const {journal,bytes,linkDump} = require('../Server/request-observations');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mse-observed-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

const H = 3600000;
const clock = Date.parse('2026-01-03T12:05:00Z');
const id = n => n.toString(16).padStart(24,'0');
const row = (n,ts) => ({id:id(n),at:new Date(ts).toISOString(),type:'agent',outcome:'finished',status:200,
  durationMs:4,sizeBytes:8,peerIp:'192.0.2.10',dumpId:null});

test('socket-only metadata uses observed byte count and does not retain payloads',t=>{
  const dir=fixture(t), j=journal(dir,()=>clock), req={socket:{remoteAddress:'::ffff:192.0.2.10'},headers:{'x-forwarded-for':'198.51.100.1','content-length':'12345'},body:'fixture-private'};
  const res=new EventEmitter();res.statusCode=201;
  j.observe(req,res,'dump');bytes(req,8);linkDump(req,'e'.repeat(32));res.emit('finish');res.emit('close');
  const closed=new EventEmitter();closed.statusCode=200;
  j.observe({socket:{}},closed,'chat');closed.emit('close');closed.emit('finish');
  const page=j.page();
  assert.equal(page.records.length,2);
  assert.deepEqual([page.records[0].outcome,page.records[0].status,page.records[0].sizeBytes,page.records[0].peerIp],['interrupted',null,null,null]);
  assert.deepEqual(j.forDump('e'.repeat(32)),{peerIp:'192.0.2.10',requestBytes:8,ipSource:'socket-peer'});
  assert.deepEqual(j.forDump('f'.repeat(32)),{peerIp:null,requestBytes:null,ipSource:null});
  j.flush();
  const file=path.join(dir,'request-observations-v1.json');
  assert.equal(fs.statSync(file).mode&0o777,0o600);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/fixture-private|198\.51\.100\.1|12345|content-length/);
  assert.deepEqual(journal(dir,()=>clock).page().records,page.records);
});

test('journal retention, cursor and UTC buckets use actual recorded events',t=>{
  const dir=fixture(t); let now=clock;
  const j=journal(dir,()=>now);
  for(let n=0;n<505;n++){now+=10;j.add({...row(n,now),request:'private-ignored'});}
  j.flush();
  const first=j.page(3), second=j.page(3,first.nextCursor);
  assert.deepEqual(first.records.map(r=>r.id),[504,503,502].map(id));
  assert.deepEqual(second.records.map(r=>r.id),[501,500,499].map(id));
  assert.equal(j.page(100,id(1)).cursorExpired,true);
  assert.equal(first.summary.buckets.reduce((n,b)=>n+b.count,0),500);
  assert.equal(first.summary.truncated,true);
  assert.deepEqual(first.summary.kindCounts,{agent:500,chat:0,dump:0});
  assert.deepEqual(j.overview(),{...first.summary,coverage:first.coverage});
  assert.deepEqual(first.coverage,{maxRecords:500,retentionHours:24,scope:'observed-since-update',ipSource:'socket-peer'});
  const reloaded=journal(dir,()=>now);assert.equal(reloaded.page(1).summary.truncated,true);
  now+=H*24+1;
  const old=reloaded.page();
  const stable=old.summary.observedSince;
  now+=3300;assert.equal(reloaded.overview().observedSince,stable);
  assert.deepEqual(old.records,[]);assert.equal(old.summary.truncated,false);
  reloaded.flush();assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'request-observations-v1.json'))).records,[]);
});

test('router restricts request history to administration and enriches only observed dumps',async t=>{
  const dir=fixture(t);
  const admin='adm_test_fixture', key='mse_'+'5'.repeat(48);
  Object.assign(process.env,{MSE_DATA_DIR:dir,MSE_ADMIN_TOKEN:admin,MSE_UPSTREAM_PORT:'1',MSE_MODEL:'mock'});
  const router=require('../Server/mse-router'), dumpStore=require('../Server/mse-dumps');
  const legacy=dumpStore.store(dir,{moodleId:'42',deviceId:'fixture'},'debug',{sample:'prior'},key);
  const fake=http.createServer((req,res)=>{req.resume();req.once('end',()=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"choices":[{"message":{"content":"fixture"}}]}');});});
  await new Promise(r=>fake.listen(0,'127.0.0.1',r));router.CFG.upstreamUrl='http://127.0.0.1:'+fake.address().port;
  await new Promise(r=>router.server.listen(0,'127.0.0.1',r));
  t.after(async()=>{for(const srv of [router.server,fake]){srv.closeAllConnections();await new Promise(r=>srv.close(r));}});
  const base='http://127.0.0.1:'+router.server.address().port;
  const owner={'x-admin-token':admin}, device={authorization:'Bearer '+key,'x-forwarded-for':'203.0.113.1'};
  const get=(p,h={})=>fetch(base+p,{headers:h});
  const post=(p,o,h={})=>fetch(base+p,{method:'POST',headers:{'content-type':'application/json',...h},body:JSON.stringify(o)});
  assert.equal((await get('/admin/requests')).status,401);
  assert.equal((await post('/mse/v1/dump',{})).status,401);
  const reg=await(await post('/mse/v1/register',{key,moodleId:'42',site:'https://example.net'})).json();
  assert.equal((await get('/admin/requests',device)).status,401);
  assert.equal((await post('/mse/v1/agent',{},device)).status,403);
  assert.deepEqual((await(await get('/admin/requests',owner)).json()).records,[]);
  assert.equal((await post('/admin/approve',{deviceId:reg.device.deviceId,moodleId:'42',site:'https://example.net'},owner)).status,200);
  assert.equal((await(await get('/admin/state',owner)).json()).requestTelemetryVersion,1);
  assert.equal((await(await get('/admin/state',owner)).json()).requestTelemetrySearchVersion,1);
  assert.equal((await post('/admin/requests',{q:'dump'},device)).status,401);
  for(const q of ['x'.repeat(65),'line\nfeed',false,{}]) assert.equal((await post('/admin/requests',{q},owner)).status,400);
  assert.equal((await(await get('/admin/dumps/'+legacy.id,owner)).json()).dump.peerIp,null);
  for(const query of ['limit=0','limit=101','cursor=bad','limit=1&limit=2','device=fixture'])
    assert.equal((await get('/admin/requests?'+query,owner)).status,400);
  const payload={type:'debug',dump:{content:'never-in-journal',identity:'test-private'}};
  const stored=await post('/mse/v1/dump',payload,device);assert.equal(stored.status,201);
  const dump=await stored.json();
  assert.equal((await post('/mse/v1/dump',{},device)).status,400);
  const chat=await post('/v1/chat/completions',{messages:[{role:'user',content:'never-in-journal'}]},device);
  await chat.text();
  const agent=await post('/mse/v1/agent',{},device);await agent.text();
  const history=await get('/admin/requests',owner);assert.equal(history.headers.get('cache-control'),'no-store');
  const page=await history.json();
  assert.deepEqual(page.records.map(x=>x.type),['agent','chat','dump','dump']);
  const filtered=await(await post('/admin/requests',{q:'dump',limit:'1'},owner)).json();
  assert.equal(filtered.matchCount,2);assert.equal(filtered.records.length,1);assert.deepEqual(filtered.summary,page.summary);
  assert.deepEqual((await(await post('/admin/requests',{q:'never-in-journal'},owner)).json()).records,[]);
  const overview=(await(await get('/admin/state',owner)).json()).requestActivitySummary;
  assert.deepEqual(overview.kindCounts,{agent:1,chat:1,dump:2});
  assert.equal(overview.records,undefined);assert.equal(JSON.stringify(overview).includes('127.0.0.1'),false);
  assert.deepEqual(page.records.map(x=>x.status),[agent.status,chat.status,400,201]);
  const actual=page.records.at(-1);
  assert.equal(actual.sizeBytes,Buffer.byteLength(JSON.stringify(payload)));
  assert.equal(actual.peerIp,'127.0.0.1');assert.equal(actual.dumpId,dump.id);
  for(const r of page.records)assert.equal(r.outcome,'finished');
  const dumpIndex=await get('/admin/dumps',owner);assert.equal(dumpIndex.headers.get('cache-control'),'no-store');
  const list=await dumpIndex.json();
  assert.equal(list.dumps.find(x=>x.id===dump.id).requestBytes,actual.sizeBytes);
  assert.equal(list.dumps.find(x=>x.id===legacy.id).peerIp,null);
  assert.equal((await(await get('/admin/dumps/'+dump.id,owner)).json()).dump.ipSource,'socket-peer');
  const raw=JSON.stringify(page);
  for(const s of ['never-in-journal','test-private',key,reg.device.deviceId,'203.0.113.1','moodleId','authorization'])
    assert.ok(!raw.includes(s));
  const first=await(await get('/admin/requests?limit=1',owner)).json();
  assert.equal((await(await get('/admin/requests?cursor='+first.nextCursor,owner)).json()).records.length,3);
  assert.equal((await(await get('/health')).json()).requestTelemetryVersion,undefined);
});

test('missing, corrupt or incompatible snapshots never become plausible history',t=>{
  for (const content of [null,'{','x'.repeat(260*1024),JSON.stringify({version:2,records:[row(1,clock)]})]) {
    const dir=fixture(t), file=path.join(dir,'request-observations-v1.json');
    if(content!==null)fs.writeFileSync(file,content);
    const j=journal(dir,()=>clock);
    assert.deepEqual(j.page().records,[]);
    j.add(row(7,clock));j.flush();
    const saved=JSON.parse(fs.readFileSync(file,'utf8'));
    assert.equal(saved.version,1);assert.deepEqual(saved.records.map(r=>r.id),[id(7)]);
    assert.equal(fs.statSync(file).mode&0o777,0o600);
  }
  const dir=fixture(t), file=path.join(dir,'request-observations-v1.json');
  fs.writeFileSync(file+'.tmp','interrupted-atomic-save');
  fs.writeFileSync(file,JSON.stringify({version:1,since:clock,records:[{...row(7,clock),hiddenField:'private'},{...row(2,clock),type:'unlisted'}]}));
  const j=journal(dir,()=>clock);
  assert.equal(fs.existsSync(file+'.tmp'),false);
  assert.deepEqual(j.page().records,[row(7,clock)]);j.flush();
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private|unlisted|hiddenField/);
});

test('split public listener does not expose owner request telemetry even with the local admin credential',async t=>{
  const dir=fixture(t);
  const {execFile}=require('node:child_process');
  const script=`
    const assert=require('node:assert/strict'),http=require('node:http');
    const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',r));
    const close=s=>new Promise(r=>{s.closeAllConnections();s.close(r);});
    (async()=>{
      let handler;
      const privateServer=http.createServer((req,res)=>handler(req,res));
      await listen(privateServer);process.env.MSE_ADMIN_PORT=String(privateServer.address().port);
      const router=require('./Server/mse-router');handler=router.handler;
      const publicServer=http.createServer(handler);await listen(publicServer);
      try {
        const owner={'x-admin-token':process.env.MSE_ADMIN_TOKEN};
        const pub='http://127.0.0.1:'+publicServer.address().port;
        const priv='http://127.0.0.1:'+privateServer.address().port;
        for(const headers of [{},owner]){
          const blocked=await fetch(pub+'/admin/requests',{headers});assert.equal(blocked.status,404);assert.deepEqual(await blocked.json(),{});
        }
        assert.equal((await fetch(priv+'/admin/requests')).status,401);
        const snapshot=await fetch(priv+'/admin/requests',{headers:owner});assert.equal(snapshot.status,200);assert.deepEqual((await snapshot.json()).records,[]);
      } finally {await close(privateServer);await close(publicServer);}
    })().catch(e=>{console.error(e.message);process.exitCode=1;});
  `;
  await new Promise((ok,fail)=>execFile(process.execPath,['-e',script],{
    cwd:path.join(__dirname,'..'),timeout:5000,env:{...process.env,MSE_DATA_DIR:dir,MSE_ADMIN_TOKEN:'adm_test_private',MSE_UPSTREAM_PORT:'1'}
  },e=>e?fail(e):ok()));
});

test('search filters retained metadata before pagination without changing the aggregate or echoing queries',t=>{
  const j=journal(fixture(t),()=>clock);
  for (let n=0;n<91;n++) j.add({...row(n,clock),type:n%2 ? 'agent':'dump',status:n%3 ? 201:404,peerIp:n===5?'2001:db8::7':'192.0.2.10',body:'never-visible'});
  const all=j.page(), first=j.page(25,'','DuMp'), second=j.page(25,first.nextCursor,'DuMp');
  assert.equal(all.records.length,25);assert.equal(all.matchCount,91);assert.equal(first.matchCount,46);
  assert.equal(first.records.length,25);assert.equal(second.records.length,21);assert.equal(second.nextCursor,null);
  assert.equal(new Set([...first.records,...second.records].map(r=>r.id)).size,46);
  assert.deepEqual(first.summary,all.summary);assert.equal(j.page(25,id(5),'dump').cursorExpired,true);
  assert.deepEqual(j.page(25,'','2001:DB8::7').records.map(r=>r.id),[id(5)]);
  const empty=j.page(25,'','never-visible');assert.equal(empty.matchCount,0);assert.ok(!JSON.stringify(empty).includes('never-visible'));
  assert.ok(j.page(25,'','404').records.every(r=>r.status===404));j.flush();
});

test('restart deduplicates cursor keys, drops impossible calendar dates, and keeps unknown peer/status unknown',t=>{
  const dir=fixture(t), file=path.join(dir,'request-observations-v1.json');
  const old=clock-12000, dumpId='5'.repeat(32);
  fs.writeFileSync(file,JSON.stringify({version:1,since:clock,records:[
    {...row(1,old+1),type:'dump',dumpId,outcome:'interrupted',peerIp:null,status:200},row(2,old),
    row(1,old-1),{...row(11,old),at:'2025-12-34T05:34:12.123Z'}
  ]}));
  const j=journal(dir,()=>clock);
  const a=j.page(1), b=j.page(1,a.nextCursor);
  assert.deepEqual([a.records[0].id,b.records[0].id,b.nextCursor],[id(1),id(2),null]);
  assert.equal(a.summary.observedSince,new Date(old).toISOString());
  assert.equal(a.records[0].status,null);
  assert.deepEqual(j.forDump(dumpId),{peerIp:null,requestBytes:8,ipSource:null});
  j.add(row(2,clock));assert.equal(j.page().records.length,2);
  j.flush();
  assert.equal(journal(dir,()=>clock).page().records.length,2);
});

test('opening unrecognized history leaves the original bytes alone until a new observation',async t=>{
  const dir=fixture(t), file=path.join(dir,'request-observations-v1.json');
  const original=JSON.stringify({version:2,records:[row(4,clock)]});
  fs.writeFileSync(file,original);
  const j=journal(dir,()=>clock);
  assert.equal(j.page().records.length,0);
  await new Promise(resolve=>setTimeout(resolve,560));
  assert.equal(fs.readFileSync(file,'utf8'),original);
  j.add(row(3,clock));j.flush();
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).records.map(r=>r.id),[id(3)]);
});

test('calendar normalization does not create fictitious request times',t=>{
  const now=Date.parse('2026-03-02T00:02:00.000Z'), j=journal(fixture(t),()=>now);
  j.add({...row(1,now),at:'2026-02-30T00:01:00.000Z'});
  j.add({...row(2,now),at:'2026-03-02T00:01:00.000Z'});
  assert.deepEqual(j.page().records.map(r=>r.id),[id(2)]);j.flush();
});

test('restoring legacy dump notifications exposes only distinct opaque IDs until a confirmed acknowledgement',async t=>{
  const dir=fixture(t), first='a'.repeat(32), second='b'.repeat(32);
  fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify({
    devices:{},allow:[],log:[],dumpNotifications:[{id:first,deviceKeyHash:'retired-fixture',detail:'retired-detail'},null,{id:first},{id:second},{id:'invalid'}]
  }));
  const {execFile}=require('node:child_process');
  const program=`
    const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
    (async()=>{
      const router=require('./Server/mse-router'),srv=http.createServer(router.handler);
      await new Promise(r=>srv.listen(0,'127.0.0.1',r));
      const base='http://127.0.0.1:'+srv.address().port+'/admin/dump-notifications';
      const headers={'x-admin-token':'fixture','content-type':'application/json'};
      const rows=async()=>(await(await fetch(base,{headers})).json()).notifications;
      const ack=(data,method='POST')=>fetch(base+'/ack',{method,headers,...(method==='POST'?{body:JSON.stringify(data)}:{})});
      try{
        const a='a'.repeat(32),b='b'.repeat(32);
        assert.deepEqual(await rows(),[{id:a},{id:b}]);
        assert.equal((await ack(null,'GET')).status,405);
        assert.equal((await ack({id:b,unrelated:'fixture'})).status,400);
        assert.deepEqual(await rows(),[{id:a},{id:b}]);
        const rename=fs.renameSync;
        fs.renameSync=()=>{throw Error('interrupted write')};
        try{assert.equal((await ack({id:a})).status,500);}finally{fs.renameSync=rename;}
        assert.deepEqual(await rows(),[{id:a},{id:b}]);
        assert.equal((await ack({id:a})).status,200);assert.equal((await ack({id:a})).status,200);
        assert.deepEqual(await rows(),[{id:b}]);
        assert.deepEqual(JSON.parse(fs.readFileSync(process.env.MSE_DATA_DIR+'/state.json')).dumpNotifications,[{id:b}]);
      }finally{srv.closeAllConnections();await new Promise(r=>srv.close(r));}
    })().catch(e=>{console.error(e.message);process.exitCode=1;});
  `;
  await new Promise((ok,fail)=>execFile(process.execPath,['-e',program],{cwd:path.join(__dirname,'..'),timeout:6000,
    env:{PATH:process.env.PATH,MSE_DATA_DIR:dir,MSE_ADMIN_TOKEN:'fixture',MSE_UPSTREAM_PORT:'1'}},err=>err?fail(err):ok()));
});
