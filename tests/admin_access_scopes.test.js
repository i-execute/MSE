'use strict';

const {test, mock} = require('node:test');
const assert = require('node:assert/strict');
const {fork} = require('node:child_process');
const {once} = require('node:events');
const {createHash, randomBytes} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const T0 = Date.UTC(2026, 0, 5, 10);
const HOUR = 3600000;
const north = 'https://example.net';
const south = 'https://example.org';
const token = 'adm_scope_test';
const digest = value => createHash('sha256').update(value).digest('hex');

if (process.argv[2] === 'fixture') {
  mock.timers.enable({apis: ['Date'], now: Number(process.argv[3])});
  const {handler} = require('../Server/mse-router');
  const server = require('node:http').createServer(handler);
  server.listen(0, '127.0.0.1', () => process.send(server.address().port));
  process.once('message', () => {
    server.close(() => process.disconnect());
    server.closeAllConnections();
  });
} else {
  async function openFixture(data, stamp) {
    const child = fork(__filename, ['fixture', String(stamp)], {env: {
      PATH: process.env.PATH, HOME: data, MSE_DATA_DIR: data, MSE_ADMIN_TOKEN: token,
      MSE_PORT: '0', MSE_UPSTREAM_PORT: '1', MSE_HOST: '127.0.0.1'
    }, stdio: ['ignore', 'ignore', 'inherit', 'ipc']});
    const [port] = await Promise.race([
      once(child, 'message'),
      once(child, 'exit').then(() => { throw Error('Fixture stopped before listening'); })
    ]);
    const call = async (action, body) => {
      const route = action === 'register' ? '/mse/v1/register' : '/admin/' + action;
      const response = await fetch('http://127.0.0.1:' + port + route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: action === 'register' ? {'content-type': 'application/json'} : {'x-admin-token': token, 'content-type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      return {code: response.status, data: await response.json()};
    };
    return {call, close: async () => {
      const exit = once(child, 'exit');
      child.send('close');
      assert.deepEqual(await exit, [0, null]);
    }};
  }

  function seeded(name, rows) {
    const keyHash = digest(randomBytes(32));
    const accounts = rows.map(([moodleId, site, status]) => ({moodleId, site, status, name: 'Learner', at: T0 - HOUR}));
    return {deviceId: 'mse-' + keyHash.slice(0, 16), keyHash, deviceName: name, created: T0-HOUR,
      seen: T0-HOUR, moodleId: accounts[0].moodleId, site: accounts[0].site,
      status: 'active', accounts, requests: 0};
  }

  async function boot(t, seeds, applications = []) {
    const data = await fs.mkdtemp(path.join(os.tmpdir(), 'mse-admin-scope-'));
    const devices = Object.fromEntries(seeds.map(d => [d.deviceId, d]));
    await fs.writeFile(path.join(data, 'state.json'), JSON.stringify({devices, applications}), {mode: 0o600});
    let live;
    t.after(async () => { try { if (live) await live.close(); } finally { await fs.rm(data, {recursive: true, force: true}); } });
    async function restart(stamp) {
      if (live) { await live.close(); live = null; }
      live = await openFixture(data, stamp);
    }
    await restart(T0);
    const raw = (action, body) => live.call(body === undefined || ['register', 'applications/ack'].includes(action) ? action : 'access/' + action, body);
    const call = async (action, body) => {
      if (body && !['register', 'applications/ack'].includes(action) && !Object.hasOwn(body, 'generation')) {
        const {data} = await raw('state');
        body = {...body, generation: data.accessGeneration};
      }
      return raw(action, body);
    };
    const snapshot = async () => {
      const response = await call('state');
      assert.equal(response.code, 200);
      return response.data;
    };
    return {call, raw, snapshot, restart, legacy: (action, body) => live.call(action, body)};
  }

  test('account changes target only one device, site and Moodle ID', async t => {
    const a = seeded('A', [['42', north, 'active'], ['42', south, 'active'], ['55', north, 'pending']]);
    const b = seeded('B', [['42', north, 'active']]);
    const app = await boot(t, [a,b]);
    const read = async () => {
      const state = await app.snapshot();
      return Object.fromEntries(state.devices.map(d => [d.deviceName, d.accounts.map(x => [x.moodleId, x.site, x.status])]));
    };
    const exact = {deviceId: a.deviceId, moodleId: '42', site: south};
    const before = await read();
    assert.equal(before.A.length, 3);
    assert.equal((await app.call('allow', {moodleId: '55', name: 'List entry'})).code, 200);
    assert.deepEqual(await read(), before);
    assert.equal((await app.call('disallow', {moodleId: '55'})).code, 200);
    assert.deepEqual(await read(), before);
    for (const body of [{deviceId: a.deviceId, moodleId: '42'}, {deviceId: a.deviceId, moodleId: ''}]) {
      const result = await app.call('revoke', body);
      assert.ok(result.code >= 400 && result.code < 500);
      assert.deepEqual(await read(), before);
    }
    assert.equal((await app.call('revoke', exact)).code, 200);
    const revoked = structuredClone(before);
    revoked.A.find(x => x[0] === '42' && x[1] === south)[2] = 'revoked';
    assert.deepEqual(await read(), revoked);
    assert.equal((await app.call('disassociate', exact)).code, 200);
    const after = {...revoked, A: revoked.A.filter(x => !(x[0] === '42' && x[1] === south))};
    assert.deepEqual(await read(), after);
    await app.restart(T0 + 1);
    assert.deepEqual(await read(), after);
  });

  test('time limit only narrows an active single linkage and expires at the persisted deadline', async t => {
    const a = seeded('A', [['42', north, 'active']]);
    const b = seeded('B', [['42', north, 'active'], ['55', south, 'pending']]);
    const app = await boot(t, [a,b]);
    const target = {deviceId: a.deviceId, moodleId: '42', site: north};
    const account = async () => (await app.snapshot()).devices.find(d => d.deviceId === a.deviceId).accounts[0];
    const before = await account();
    assert.equal(before.status, 'active');
    assert.equal(before.expiresAt, null);
    for (const body of [{...target, hours: 0}, {...target, hours: 25}, {...target, hours: 1.5},
                        {...target, deviceId: b.deviceId}, {moodleId: '42', hours: 2}]) {
      const result = await app.call('temporary', body);
      assert.ok(result.code >= 400 && result.code < 500);
      assert.deepEqual(await account(), before);
    }
    assert.equal((await app.call('temporary', target)).code, 200);
    const deadline = T0 + HOUR;
    const restricted = await account();
    assert.equal(restricted.status, 'active');
    assert.equal(Date.parse(restricted.expiresAt), deadline);
    const renewal = await app.call('temporary', {...target, hours: 2});
    assert.ok(renewal.code >= 400 && renewal.code < 500);
    assert.equal(Date.parse((await account()).expiresAt), deadline);
    for (const [offset, expected] of [[-1, 'active'], [0, 'expired'], [1, 'expired']]) {
      await app.restart(deadline + offset);
      const effective = await account();
      assert.equal(effective.status, expected);
      assert.equal(Date.parse(effective.expiresAt), deadline);
      const other = (await app.snapshot()).devices.find(d => d.deviceId === b.deviceId);
      assert.deepEqual(other.accounts.map(x => x.status), ['active', 'pending']);
    }
  });

  test('an existing active limit can only become shorter', async t => {
    const device = seeded('Narrowed', [['55', north, 'active']]);
    const app = await boot(t, [device]);
    const target = {deviceId: device.deviceId, moodleId: '55', site: north};
    assert.equal((await app.call('temporary', {...target, hours: 24})).code, 200);
    const previous = (await app.snapshot()).devices[0].accounts[0];
    assert.equal(Date.parse(previous.expiresAt), T0 + 24 * HOUR);
    assert.equal((await app.call('temporary', {...target, hours: 2})).code, 200);
    await app.restart(T0 + HOUR);
    const current = (await app.snapshot()).devices[0].accounts[0];
    assert.equal(current.status, 'active');
    assert.equal(Date.parse(current.expiresAt), T0 + 2 * HOUR);
    assert.equal((await app.call('temporary', {...target, hours: 24})).code, 409);
    assert.deepEqual((await app.snapshot()).devices[0].accounts[0], current);
  });

  test('individual record changes reject a stale reviewer and an unversioned request', async t => {
    const device = seeded('A', [['42', north, 'active']]);
    const app = await boot(t, [device]);
    const target = {deviceId: device.deviceId, moodleId: '42', site: north};
    const old = (await app.snapshot()).accessGeneration;
    assert.equal((await app.call('allow', {moodleId: '44'})).code, 200);
    const prior = await app.snapshot();
    for (const action of ['approve', 'revoke', 'disassociate', 'temporary']) {
      const result = await app.raw(action, {...target, generation: old});
      assert.equal(result.code, 409);
      const unversioned = await app.raw(action, target);
      assert.equal(unversioned.code, 409);
    }
    const after = await app.snapshot();
    assert.equal(after.accessGeneration, prior.accessGeneration);
    assert.deepEqual(after.devices, prior.devices);
    assert.deepEqual(after.allow, prior.allow);
  });

  test('registration does not truncate sites or accept port zero', async t => {
    const app = await boot(t, []);
    const key = 'mse_' + randomBytes(32).toString('hex');
    const before = await app.snapshot();
    const oversized = 'https://' + ['a'.repeat(60), 'b'.repeat(60), 'c'.repeat(50), 'd'.repeat(8), 'example.org'].join('.');
    assert.equal(oversized.length, 201);
    for (const site of [oversized, 'https://example.net:0', 'https://example.net:65536']) {
      const result = await app.raw('register', {key, moodleId: '42', site, deviceName: 'Test device'});
      assert.equal(result.code, 400);
      assert.deepEqual((await app.snapshot()).devices, before.devices);
      assert.deepEqual((await app.raw('applications')).data.applications, []);
    }
    const valid = oversized.replace('dddddddd', 'ddddddd');
    assert.equal(valid.length, 200);
    const accepted = await app.raw('register', {key, moodleId: '42', site: valid, deviceName: 'Test device'});
    assert.equal(accepted.code, 202);
    assert.deepEqual((await app.snapshot()).devices[0].accounts.map(a => [a.site, a.status]), [[valid, 'pending']]);
    const queue = (await app.raw('applications')).data.applications;
    assert.deepEqual(queue.map(e => [e.site, e.kind]), [[valid, 'new_device']]);
  });

  test('unidentified legacy account cannot be activated by a device-wide approval', async t => {
    const device = seeded('Unidentified', [['42', '', 'pending']]);
    device.status = 'pending';
    const app = await boot(t, [device]);
    const before = await app.snapshot();
    assert.equal(before.devices[0].canApproveDevice, false);
    for (const approve of [app.call, app.legacy]) {
      assert.equal((await approve('approve', {deviceId: device.deviceId})).code, 409);
      const after = await app.snapshot();
      assert.equal(after.accessGeneration, before.accessGeneration);
      assert.deepEqual(after.devices, before.devices);
    }
  });

  test('global revoke rejects stale generation and retains distinct accounts after restart', async t => {
    const a = seeded('A', [['42', north, 'active']]), b = seeded('B', [['42', south, 'active']]);
    const app = await boot(t, [a,b]);
    const base = await app.snapshot();
    assert.equal(base.accessPolicyVersion, 2);
    const old = base.accessGeneration;
    assert.equal((await app.call('allow', {moodleId: '44'})).code, 200);
    const current = await app.snapshot();
    assert.ok(current.accessGeneration > old);
    assert.equal((await app.call('revoke-all', {generation: old})).code, 409);
    assert.deepEqual((await app.snapshot()).devices, current.devices);
    const result = await app.call('revoke-all', {generation: current.accessGeneration});
    assert.equal(result.code, 200);
    assert.equal(result.data.count, 2);
    const revoked = await app.snapshot();
    assert.deepEqual(revoked.devices.map(d => d.accounts), current.devices.map(d => d.accounts));
    assert.ok(revoked.devices.every(d => d.status === 'revoked' && d.accessMode === 'restricted'));
    assert.equal((await app.call('revoke-all', {generation: current.accessGeneration})).code, 409);
    await app.restart(T0 + 1);
    const restarted = await app.snapshot();
    assert.equal(restarted.accessGeneration, revoked.accessGeneration);
    assert.deepEqual(restarted.devices, revoked.devices);
  });

  test('notification readers acknowledge only delivered application IDs across restart', async t => {
    const a = seeded('A', [['42', north, 'active']]);
    const events = [
      {id: '00000000-0000-4000-8000-000000000001', kind: 'new_device', site: north},
      {id: '00000000-0000-4000-8000-000000000002', kind: 'new_account', site: south}
    ].map(e => ({...e, deviceId: a.deviceId, moodleId: '42', at: T0}));
    const app = await boot(t, [a], events);
    const get = async () => (await app.call('applications')).data.applications;
    const [readerA, readerB] = await Promise.all([get(), get()]);
    assert.deepEqual(readerA, readerB);
    assert.deepEqual(readerA.map(e => e.kind), ['new_device', 'new_account']);
    const first = {id: readerA[0].id};
    assert.equal((await app.call('applications/ack', first)).code, 200);
    assert.equal((await app.call('applications/ack', {id: readerB[0].id})).code, 200);
    await app.restart(T0 + 1);
    const remaining = await get();
    assert.deepEqual(remaining, [readerA[1]]);
    assert.equal((await app.call('applications/ack', {id: remaining[0].id})).code, 200);
    assert.deepEqual(await get(), []);
  });

}
