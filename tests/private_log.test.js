'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const log=require('../Server/private-log');
const fixture=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'mse-v7-log-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return path.join(d,'log');};

test('service diagnostics retain status and do not capture raw provider responses or authentication fields',t=>{
  const file=fixture(t), secret='synthetic-key-for-owner';
  const record=log.line('WARN','model_5xx','vendor quoted private-data',{status:503,model:'fixture/one',excerpt:'private-data',raw:'private-data',
    token:secret,deviceId:'mse-fixture'},[secret]);
  assert.match(record,/\[model_5xx\]/);assert.match(record,/status=503/);assert.match(record,/model=fixture\/one/);
  assert.ok(!record.includes('private-data')&&!record.includes(secret));
  log.append(file,record);
  assert.equal(fs.statSync(file).mode&0o777,0o600);
  const text=log.read(file,1024,[secret]);
  assert.ok(text.includes('Provider reported a server error')&&!text.includes(secret));
  assert.equal(log.read(file,16,[secret]),null);
});

test('legacy logs are projected on read without rewriting the original or following indirect files',t=>{
  const file=fixture(t), raw='[2026-01-03T00:00:00.000Z] [WARN] [agent_parse_error] raw=unrestricted-fixture\n'+
    '[2026-01-03T00:00:01.000Z] [INFO] [event] Course notes from https://example.net/v1?key=private-marker\n';
  fs.writeFileSync(file,raw);
  const projected=log.read(file,1024,[]);
  assert.ok(!projected.includes('unrestricted-fixture')&&!projected.includes('private-marker'));
  assert.ok(projected.includes('Course notes'));
  assert.equal(fs.readFileSync(file,'utf8'),raw);
  fs.symlinkSync(file,file+'.alias');
  assert.equal(log.read(file+'.alias',1024,[]),null);
  assert.throws(()=>log.append(file+'.alias','no'));
  assert.equal(fs.readFileSync(file,'utf8'),raw);
});

test('ordinary question labels remain usable; embedded controls do not split a log record',()=>{
  const text=log.safeLine('Question: which note?\nNext choice\t[DEBUG]',[]);
  assert.equal(text,'Question: which note? Next choice [DEBUG]');
  assert.equal(log.safeLine('x'.repeat(8193),[]),'[oversized line omitted]');
});

test('owner state and file tabs retain classroom text without private legacy fields',()=>{
  const marker='synthetic-key-for-owner';
  const original=[{at:'2026-01-03T00:00:00.000Z',text:'Question: Which note? Bearer '+marker,privateField:'legacy-marker',status:200},
    'Valid entry',null,[],{text:'A\nB'}];
  const projected=log.journal(original,[marker]);
  assert.equal(projected.length,3);assert.equal(projected[0].status,200);
  assert.match(projected[0].text,/Question: Which note\?/);
  assert.ok(!JSON.stringify(projected).includes(marker)&&!JSON.stringify(projected).includes('legacy-marker'));
  assert.ok(original[0].text.includes(marker));assert.equal(projected[2].text,'A B');
});
