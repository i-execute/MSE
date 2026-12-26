'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-models-'));
process.env.MSE_DATA_DIR = data;
process.env.MSE_ADMIN_TOKEN = 'adm_models_token';
process.env.MSE_PORT = '0';
process.env.MSE_UPSTREAM_PORT = '1';
process.env.MSE_MODEL = 'primary-model';

const router = require('../Server/mse-router');
const KEY = 'mse_' + '7'.repeat(48);

let base = '';
test.before(async () => {
  router.CFG.models = ['primary-model', 'secondary-model'];
  await new Promise((r) => router.server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + router.server.address().port;


  const registration = await fetch(base + '/mse/v1/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY, moodleId: '9999', site: 'https://example.edu' })
  });
  const device = (await registration.json()).device;
  const approval = await fetch(base + '/admin/approve', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'adm_models_token' },
    body: JSON.stringify({ deviceId: device.deviceId, moodleId: '9999', site: 'https://example.edu' })
  });
  assert.equal(approval.status, 200);
});

test.after(() => {
  router.server.close();
});

test('C: unauthenticated request to /v1/models gets 403', async () => {
  const res = await fetch(base + '/v1/models');
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.error.code, 'admin_restricted');
});

test('C: client key to /v1/models gets 403', async () => {
  const res = await fetch(base + '/v1/models', {
    headers: { authorization: 'Bearer ' + KEY }
  });
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.error.code, 'admin_restricted');
});

test('C: admin token to /v1/models gets 200 with model list', async () => {
  const res = await fetch(base + '/v1/models', {
    headers: { 'x-admin-token': 'adm_models_token' }
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.object, 'list');
  assert.ok(Array.isArray(body.data));
  assert.ok(body.data.some((m) => m.id === 'primary-model'));
});

test('C: extension source code does not call /v1/models', () => {
  const bridgeSrc = fs.readFileSync(path.join(__dirname, '../Extensions/src/mse-bridge.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(__dirname, '../Extensions/src/mse-ui.js'), 'utf8');
  assert.equal(bridgeSrc.includes('/v1/models'), false, 'bridge does not call /v1/models');
  assert.equal(uiSrc.includes('/v1/models'), false, 'ui does not call /v1/models');
});

test('composite device check distinguishes configured model from legacy fallback without changing public health',async()=>{
  const saved={model:router.CFG.model,models:router.CFG.models};
  const get=key=>fetch(base+'/mse/v1/me',{headers:{authorization:'Bearer '+key}});
  try {
    router.CFG.model='';router.CFG.models=[];
    const none=await(await get(KEY)).json();assert.equal(none.configuredModel,null);
    assert.equal(none.model,'qwen-2.5-coder-32b');
    router.CFG.models=['vendor/available:preview'];assert.equal((await(await get(KEY)).json()).configuredModel,'vendor/available:preview');
    router.CFG.model='vendor/selected-v2';assert.equal((await(await get(KEY)).json()).configuredModel,'vendor/selected-v2');
    for (const invalid of ['https://example.net/v1','v1/chat/completions','adm_models_token','sk-'+'a'.repeat(32),'x'.repeat(181)]) {
      router.CFG.model=invalid;assert.equal((await(await get(KEY)).json()).configuredModel,null);
    }
    router.CFG.model='vendor/qwen';
    const pendingKey='mse_'+'a'.repeat(48);
    const reg=await fetch(base+'/mse/v1/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:pendingKey,moodleId:'8888',site:'https://example.net'})});
    assert.equal(reg.status,202);
    const denied=await get(pendingKey);assert.equal(denied.status,403);assert.equal((await denied.json()).configuredModel,null);
    const unknown=await get('fixture-unknown');assert.equal(unknown.status,401);assert.equal((await unknown.json()).configuredModel,undefined);
    const publicHealth=await(await fetch(base+'/health')).json();
    assert.deepEqual(Object.keys(publicHealth).sort(),['layer','name','version']);
  } finally {router.CFG.model=saved.model;router.CFG.models=saved.models;}
});
