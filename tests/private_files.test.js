'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {readPrivate,replacePrivate}=require('../Server/private-files');
const {Provider}=require('../Server/mse-provider');

const fixture = t => {const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mse-v7-file-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true})); return dir;};

test('private snapshots use exact bytes and mode, and preserve the prior file on interrupted replace',t=>{
  const dir=fixture(t), file=path.join(dir,'state.json');
  replacePrivate(file,'{"epoch":1}');
  assert.equal(fs.statSync(file).mode&0o777,0o600);
  assert.equal(readPrivate(file,11),'{"epoch":1}');
  assert.throws(()=>readPrivate(file,10),/Invalid private file/);
  const rename=t.mock.method(fs,'renameSync',()=>{throw Error('interrupted')});
  assert.throws(()=>replacePrivate(file,'{"epoch":2}'),/interrupted/);
  assert.equal(readPrivate(file),'{"epoch":1}');
  assert.deepEqual(fs.readdirSync(dir),['state.json']);
  rename.mock.restore();
  replacePrivate(file,'{"epoch":2}',false);
  assert.equal(readPrivate(file),'{"epoch":2}');
});

test('unreadable saved state stops startup rather than replacing original data',t=>{
  const dir=fixture(t), file=path.join(dir,'state.json');
  const data='{"devices":{"unfinished":';
  fs.writeFileSync(file,data);
  const out=spawnSync(process.execPath,['-e',"require('./Server/mse-router')"],{
    cwd:path.join(__dirname,'..'), env:{PATH:process.env.PATH,MSE_DATA_DIR:dir,MSE_ADMIN_TOKEN:'fixture'},encoding:'utf8',timeout:5000});
  assert.notEqual(out.status,0);
  assert.match(out.stderr,/Stored router state is unreadable or invalid/);
  assert.ok(!out.stderr.includes(data));
  assert.equal(fs.readFileSync(file,'utf8'),data);
});

test('partial provider settings stay untouched and the error contains no stored content',t=>{
  const file=path.join(fixture(t),'provider.json'), original='{"key":"fixture-private-value","base":';
  fs.writeFileSync(file,original);
  assert.throws(()=>new Provider(file),err=>err.message==='Stored provider configuration is unreadable or invalid');
  assert.equal(fs.readFileSync(file,'utf8'),original);
});

test('provider reload validates the same model/base fields as a fresh selection',t=>{
  const file=path.join(fixture(t),'provider.json');
  replacePrivate(file,JSON.stringify({base:'https://example.net/v1/',key:'fixture',model:'fixture/one',extra:'unused'}));
  const provider=new Provider(file);
  assert.deepEqual(provider.active,{base:'https://example.net/v1',key:'fixture',model:'fixture/one'});
  assert.equal(provider.url('/v1/models').toString(),'https://example.net/v1/models');
});

test('concurrent first starts see one fully initialized private credential',async t=>{
  const dir=fixture(t);
  const {execFile}=require('node:child_process');
  const script="require('./Server/mse-router');const fs=require('node:fs');const f=process.env.MSE_DATA_DIR+'/admin-token.txt';const s=fs.readFileSync(f,'utf8');if(!/^adm_[A-Za-z0-9_-]{32}\\n$/.test(s)||((fs.statSync(f).mode&0o777)!==0o600))process.exit(2);";
  const start=()=>new Promise((resolve,reject)=>execFile(process.execPath,['-e',script],
    {cwd:path.join(__dirname,'..'),env:{PATH:process.env.PATH,MSE_DATA_DIR:dir},timeout:6000},
    (error,stdout,stderr)=>error?reject(error):resolve({stdout,stderr})));
  const runs=await Promise.all(Array.from({length:12},start));
  assert.ok(runs.every(r=>!r.stdout.includes('adm_')&&!r.stderr.includes('adm_')));
  const file=path.join(dir,'admin-token.txt'), initial=fs.readFileSync(file);
  await start();
  assert.ok(fs.readFileSync(file).equals(initial));
  assert.equal(fs.readdirSync(dir).filter(name=>name.startsWith('.mse-write-')).length,0);
});

test('standalone npm gateway preserves unreadable data and never starts with an empty administration credential',t=>{
  for(const [name,content,error] of [
    ['state.json','{"devices":"unfinished-fixture','Stored gateway state is unreadable or invalid'],
    ['state.json','{"allow":{}}','Stored gateway state is unreadable or invalid'],
    ['admin-token.txt','   ','Stored administration credential is unreadable or invalid'],
  ]) {
    const dir=fixture(t), file=path.join(dir,name);
    fs.writeFileSync(file,content);
    const run=spawnSync(process.execPath,['-e',"require('./Server/mse-server')"],{
      cwd:path.join(__dirname,'..'),env:{PATH:process.env.PATH,MSE_DATA_DIR:dir},encoding:'utf8'});
    assert.notEqual(run.status,0);assert.ok(run.stderr.includes(error));
    assert.ok(!run.stderr.includes('unfinished-fixture'));assert.equal(fs.readFileSync(file,'utf8'),content);
  }
});

test('both gateway entry points read the same completely initialized fixture configuration',t=>{
  const dir=fixture(t), state=path.join(dir,'state.json');
  fs.writeFileSync(state,JSON.stringify({devices:{},allow:[],log:[],settings:{dailyQuota:27}}));
  const run=spawnSync(process.execPath,['-e',`
    const assert=require('node:assert/strict');
    const old=require('./Server/mse-server'), modern=require('./Server/mse-router');
    assert.match(old.ADMIN_TOKEN,/^adm_[a-zA-Z0-9_-]{32}$/);
    assert.ok(require('node:fs').readFileSync(process.env.MSE_DATA_DIR+'/admin-token.txt','utf8').trim()===old.ADMIN_TOKEN);
    assert.equal(modern.CFG.dailyQuota,27);
  `],{cwd:path.join(__dirname,'..'),env:{PATH:process.env.PATH,MSE_DATA_DIR:dir},encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.ok(!run.stdout.includes('adm_'));
});
