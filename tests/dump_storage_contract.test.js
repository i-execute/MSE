'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const dumps=require('../Server/mse-dumps');
const inventory=require('../Server/layer1-question-types.json');
const owner={moodleId:'42',deviceId:'mse-0123456789abcdef'};
const fixture=t=>{const p=fs.mkdtempSync(path.join(os.tmpdir(),'mse-v7-dumps-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;};
const packet=qtype=>({schema:'mse-diagnostic-2',schema_layer:1,is_known_layer:true,qtype,counts:{questions:1,options:4,controls:2,images:1},
  activity:{state:'ready',last_event:'agent',elapsed_ms:72,http_status:200,response_bytes:120}});

test('current diagnostic endpoint persists and returns only the summary for every registered presentation type',t=>{
  const dir=fixture(t),labels=new Set([...inventory.moodle_core_5_3,...inventory.mse_layer1_declared]);
  assert.equal(labels.size,21);
  for(const label of labels){
    const value=packet(label),meta=dumps.store(dir,owner,'report',value);
    const item=dumps.get(dir,meta.id);
    assert.deepEqual(item.dump,value);
    assert.ok(!Object.hasOwn(item,'identity')&&!Object.hasOwn(item,'deviceKeyHash'));
    assert.equal(item.moodleId,'42');assert.equal(item.deviceId,owner.deviceId);
    assert.ok(meta.bytes<2048);
  }
  assert.equal(dumps.list(dir).length,10);
});

test('legacy inputs retain only observed counts and the known type, not content, identities or links',t=>{
  const dir=fixture(t);
  const sent={schema:'mse-snif-1',schema_layer:1,is_known_layer:true,identity:'987650247193',capturedAt:'private-timestamp',
    questions:[{text:'fixture-private-value'}],question:{type:'multianswer',controls:[{value:'private-control-value'}],html:'<b>private-html</b>'},
    protocol:{qtype:'multianswer',options:['hidden option'],images:['https://example.net/private-image.png']},
    metadata:{accessToken:'fixture-private-value',cookies:{thing:'value'}},agent:{answer:'private-agent-answer'}};
  const meta=dumps.store(dir,owner,'report',sent);
  const expected={schema:'mse-diagnostic-legacy-summary',schema_layer:1,is_known_layer:true,qtype:'multianswer',
    counts:{questions:1,options:1,controls:1,images:1}};
  assert.deepEqual(dumps.get(dir,meta.id).dump,expected);
  const disk=fs.readFileSync(path.join(dir,'dumps',meta.id+'.json'),'utf8');
  for(const value of ['987650247193','private-timestamp','fixture-private-value','private-control-value','private-html','hidden option','private-image','private-agent-answer','accessToken','cookies','identity']){
    assert.ok(!disk.includes(value),value);
  }
  const empty=dumps.get(dir,dumps.store(dir,owner,'debug',{}).id).dump;
  assert.equal(empty.qtype,null);assert.deepEqual(empty.counts,{questions:null,options:null,controls:null,images:null});
  const unknown=dumps.get(dir,dumps.store(dir,owner,'report',{question:{type:'unlisted-custom-fixture'}}).id).dump;
  assert.equal(unknown.qtype,'other');assert.ok(!JSON.stringify(unknown).includes('custom-fixture'));
});

test('one interrupted or unknown legacy row does not hide the rest of the journal',t=>{
  const dir=fixture(t),meta=dumps.store(dir,owner,'report',packet('match')),folder=path.join(dir,'dumps');
  fs.writeFileSync(path.join(folder,'1'.repeat(32)+'.json'),'{"unfinished":');
  fs.writeFileSync(path.join(folder,'2'.repeat(32)+'.json'),'{}');
  assert.equal(dumps.get(dir,'1'.repeat(32)),null);
  assert.equal(dumps.get(dir,'2'.repeat(32)),null);
  assert.deepEqual(dumps.list(dir).map(entry=>entry.id),[meta.id]);
  assert.equal(dumps.get(dir,meta.id).dump.qtype,'match');
});

test('old files remain byte-for-byte identical; raw legacy previews and contents never become owner output',t=>{
  const dir=fixture(t),folder=path.join(dir,'dumps');
  const meta=dumps.store(dir,owner,'report',packet('essay')),target=path.join(folder,meta.id+'.json');
  const row=JSON.parse(fs.readFileSync(target));
  row.deviceKeyHash='fixture-legacy-key';row.dump={identity:12,protocol:{qtype:'essay'},meta:{name:'fixture-private-value'}};
  row.unknown='fixture-private-value';row.moodleId={nested:'fixture-private-value'};row.deviceId='fixture-private-value';
  const original=JSON.stringify(row);
  fs.writeFileSync(target,original);
  const projected=dumps.get(dir,meta.id);
  assert.equal(projected.dump.qtype,'essay');assert.equal(projected.moodleId,null);assert.equal(projected.deviceId,null);
  assert.ok(!JSON.stringify(projected).includes('fixture-private-value')&&!JSON.stringify(projected).includes('fixture-legacy-key'));
  assert.equal(fs.readFileSync(target,'utf8'),original);
  delete row.dump;row.truncated=true;row.preview='legacy partial record with private-text';
  fs.writeFileSync(target,JSON.stringify(row));
  assert.equal(dumps.get(dir,meta.id).preview,undefined);assert.equal(dumps.get(dir,meta.id).dump.qtype,null);
  assert.equal(dumps.list(dir)[0].truncated,true);
  row.dump={...packet('essay'),hidden:'must-not-be-reflected'};
  fs.writeFileSync(target,JSON.stringify(row));
  assert.equal(dumps.get(dir,meta.id).dump,null);
});

test('cached metadata contains no body and invalidates after replacement',t=>{
  const dir=fixture(t), a=dumps.store(dir,owner,'report',packet('match')), b=dumps.store(dir,owner,'report',packet('essay'));
  const read=t.mock.method(fs,'readSync');
  let rows=dumps.list(dir);
  const diskReads=read.mock.callCount();assert.ok(diskReads>=2);
  rows[0].moodleId='caller-edit';rows=dumps.list(dir);
  assert.equal(read.mock.callCount(),diskReads);assert.ok(!JSON.stringify(rows).includes('caller-edit'));
  assert.ok(rows.every(row=>!Object.hasOwn(row,'dump')));
  const target=path.join(dir,'dumps',a.id+'.json'), obj=JSON.parse(fs.readFileSync(target,'utf8'));
  obj.moodleId='43';fs.writeFileSync(target+'.new',JSON.stringify(obj));fs.renameSync(target+'.new',target);
  assert.equal(dumps.list(dir).find(r=>r.id===a.id).moodleId,'43');
  fs.unlinkSync(path.join(dir,'dumps',b.id+'.json'));assert.deepEqual(dumps.list(dir).map(r=>r.id),[a.id]);
});
