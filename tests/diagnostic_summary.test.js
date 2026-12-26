'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {diagnosticV2,questionTypes}=require('../Server/diagnostic-summary');
const sample=(qtype='match')=>({schema:'mse-diagnostic-2',schema_layer:1,is_known_layer:true,qtype,
  counts:{questions:1,options:4,controls:2,images:0},
  activity:{state:'ready',last_event:'agent',http_status:200,elapsed_ms:410,response_bytes:1024}});

test('all supported names and explicit other/none have the same strict finite packet',()=>{
  assert.equal(questionTypes.size,23);
  for(const name of questionTypes) {
    const input=sample(name), out=diagnosticV2(input);
    assert.deepEqual(out,input);
    assert.notEqual(out,input);assert.notEqual(out.counts,input.counts);assert.notEqual(out.activity,input.activity);
    input.counts.options=9;assert.equal(out.counts.options,4);
  }
  const input=sample('none');
  input.activity={state:'idle',last_event:'none',http_status:null,elapsed_ms:null,response_bytes:null};
  assert.deepEqual(diagnosticV2(input),input);
});

test('out-of-contract fields, free text, invalid metrics and nested shapes are not accepted',()=>{
  const checks=[
    s=>s.identity='not allowed',s=>s.html='private-fixture',s=>s.activity.notes='private-fixture',
    s=>s.counts.images=-1,s=>s.counts.options=4097,s=>s.counts.inputs=[],
    s=>s.qtype='not-in-inventory',s=>s.is_known_layer=1,s=>s.activity.http_status=99,s=>s.activity.elapsed_ms=600001,
    s=>s.activity.response_bytes=16777217,s=>s.activity.http_status=200.5,s=>s.activity.state='private-fixture',
    s=>s.activity.last_event='private-fixture',s=>delete s.counts.controls,s=>s.activity={state:'idle'},
  ];
  for(const mutate of checks) {const s=sample();mutate(s);assert.equal(diagnosticV2(s),null);}
});

test('chunked legacy uploads are bounded with a typed error and no connection reset',async()=>{
  const {Readable}=require('node:stream');
  const {readBody}=require('../Server/diagnostic-summary');
  const seen=[];
  const over=Readable.from([Buffer.alloc(10),Buffer.alloc(12),Buffer.alloc(15)]);
  await assert.rejects(readBody(over,16,n=>seen.push(n)),e=>e.code==='ERR_DIAGNOSTIC_LIMIT');
  assert.equal(over.readableEnded,true);
  assert.deepEqual(seen,[0,10,22,37]);
  const exact=Readable.from([Buffer.from('abc'),Buffer.from('de')]);
  assert.equal(await readBody(exact,5,()=>{}),'abcde');
});
