'use strict';

const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ROUTER = path.join(ROOT, 'Server', 'mse-router.js');
const TOKEN = 'adm_proxy_test';

function freePort() {
  return new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function createMockSocksServer(targetPort, fragmented = false) {
  let connectionsCount = 0;
  const sockets = new Set();
  function own(socket) {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    return socket;
  }
  const server = net.createServer((client) => {
    own(client);
    connectionsCount++;
    client.on('error', () => client.destroy());
    client.once('data', (greeting) => {
      if (greeting[0] !== 5) return client.destroy();
      client.write(Buffer.from(fragmented ? [0x05] : [0x05, 0x00]));
      if (fragmented) setTimeout(() => { if (!client.destroyed) client.write(Buffer.from([0x00])); }, 8);
      client.once('data', (req) => {
        if (req[0] !== 5 || req[1] !== 1) return client.destroy();
        client.pause();
        const target = own(net.connect(targetPort, '127.0.0.1', () => {
          const bytes = Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 80]);
          const establish = () => {
            if (client.destroyed || target.destroyed) return;
            if (fragmented) client.write(bytes.subarray(5));
            client.pipe(target);
            target.pipe(client);
          };
          client.write(fragmented ? bytes.subarray(0, 5) : bytes);
          if (fragmented) setTimeout(establish, 8);
          else establish();
        }));
        target.on('error', () => client.destroy());
        client.on('close', () => target.destroy());
        target.on('close', () => client.destroy());
      });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        port: server.address().port,
        getConnections: () => connectionsCount,
        close: () => {
          for (const socket of sockets) socket.destroy();
          server.close();
        }
      });
    });
  });
}

function createMockBackend() {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'test-model' }] }));
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        id: 'chat-1', object: 'chat.completion', model: 'test-model',
        choices: [{ index: 0, message: { role: 'assistant', content: '{"answer": "Option 1"}' }, finish_reason: 'stop' }]
      }));
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, getHits: () => hits });
    });
  });
}

async function startRouter(backendPort, env) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-proxy-'));
  const port = await freePort();
  const child = spawn('node', [ROUTER], {
    env: Object.assign({}, process.env, {
      MSE_PORT: String(port), MSE_DATA_DIR: data, MSE_ADMIN_TOKEN: TOKEN,
      MSE_UPSTREAM_HOST: '127.0.0.1', MSE_UPSTREAM_PORT: String(backendPort),
    }, env || {}),
    cwd: path.join(ROOT, 'Server'), stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.resume();
  child.stderr.resume();
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/health');
      if (r.ok) break;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  return { child, port, data };
}

for (const fragmented of [false, true]) test('B3: AI_PROXY routes upstream requests through SOCKS5 proxy' + (fragmented ? ' with fragmented replies' : ''), { timeout: 60000 }, async () => {
  const backend = await createMockBackend();
  const socks = await createMockSocksServer(backend.port, fragmented);


  const r = await startRouter(backend.port, {
    AI_PROXY: 'socks5://127.0.0.1:' + socks.port,
    MSE_MODEL: 'test-model'
  });

  try {
    const key = 'mse_' + 'c'.repeat(48);

    const registration = await fetch('http://127.0.0.1:' + r.port + '/mse/v1/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, moodleId: '9999', site: 'https://example.edu' })
    });

    await fetch('http://127.0.0.1:' + r.port + '/admin/approve', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': TOKEN },
      body: JSON.stringify({ deviceId: (await registration.json()).device.deviceId, moodleId: '9999', site: 'https://example.edu' })
    });

    const initSocksConns = socks.getConnections();
    assert.ok(initSocksConns > 0, 'SOCKS proxy was used during startup models check');


    const res = await fetch('http://127.0.0.1:' + r.port + '/mse/v1/agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ question: 'Test question', options: ['Option 1', 'Option 2'] })
    });
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.answer, 'Option 1');

    assert.ok(socks.getConnections() > initSocksConns, 'SOCKS proxy saw the agent request');


    const health = await (await fetch('http://127.0.0.1:' + r.port + '/health', { headers: { 'x-admin-token': TOKEN } })).json();
    assert.equal(health.proxy, 'socks5://127.0.0.1:' + socks.port);
  } finally {
    r.child.kill();
    socks.close();
    backend.server.close();
  }
});

test('B3: empty AI_PROXY connects directly without SOCKS proxy', { timeout: 60000 }, async () => {
  const backend = await createMockBackend();
  const r = await startRouter(backend.port, { AI_PROXY: '', MSE_MODEL: 'test-model' });

  try {
    const health = await (await fetch('http://127.0.0.1:' + r.port + '/health', { headers: { 'x-admin-token': TOKEN } })).json();
    assert.equal(health.proxy, null);

    const key = 'mse_' + 'd'.repeat(48);
    const registration = await fetch('http://127.0.0.1:' + r.port + '/mse/v1/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, moodleId: '8888', site: 'https://example.edu' })
    });
    await fetch('http://127.0.0.1:' + r.port + '/admin/approve', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': TOKEN },
      body: JSON.stringify({ deviceId: (await registration.json()).device.deviceId, moodleId: '8888', site: 'https://example.edu' })
    });

    const res = await fetch('http://127.0.0.1:' + r.port + '/mse/v1/agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ question: 'Test question', options: ['Option 1', 'Option 2'] })
    });
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.answer, 'Option 1');
  } finally {
    r.child.kill();
    backend.server.close();
  }
});

function loadSocksHelper() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-socks-unit-'));
  const saved = {...process.env};
  try {
    for (const key of Object.keys(process.env)) if (key.startsWith('MSE_') || key === 'AI_PROXY') delete process.env[key];
    Object.assign(process.env, {MSE_DATA_DIR: data, MSE_ADMIN_TOKEN: TOKEN, MSE_UPSTREAM_PORT: '1'});
    return require('../Server/mse-router').createSocksConnection;
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    fs.rmSync(data, {recursive: true, force: true});
  }
}

async function handshakeServer(t, reply) {
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.once('data', greeting => {
      assert.deepEqual(greeting, Buffer.from([5,1,0]));
      socket.write(Buffer.from([5]));
      setTimeout(() => { if (!socket.destroyed) socket.write(Buffer.from([0])); }, 8);
      socket.once('data', request => {
        assert.equal(request[0], 5);
        assert.equal(request[1], 1);
        reply(socket);
      });
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    for (const socket of sockets) socket.destroy();
    server.close(resolve);
  }));
  return 'socks5://127.0.0.1:' + server.address().port;
}

for (const address of [Buffer.from([1,127,0,0,1]), Buffer.from([4,...Array(16).fill(0)]), Buffer.from([3,3,97,98,99])]) {
  test('SOCKS5 assembles fragmented variable reply and preserves trailing application bytes, address type ' + address[0], {timeout: 3000}, async t => {
    const connect = loadSocksHelper();
    const payload = Buffer.from('local application data');
    const reply = Buffer.concat([Buffer.from([5,0,0]), address, Buffer.from([0,80])]);
    const proxy = await handshakeServer(t, socket => {
      socket.write(reply.subarray(0, 1));
      setTimeout(() => { if (!socket.destroyed) socket.write(reply.subarray(1, 4)); }, 8);
      setTimeout(() => { if (!socket.destroyed) socket.write(reply.subarray(4, reply.length - 1)); }, 16);
      setTimeout(() => { if (!socket.destroyed) socket.write(Buffer.concat([reply.subarray(reply.length - 1), payload])); }, 24);
    });
    const data = await new Promise((resolve, reject) => {
      connect(proxy, 'example.org', 80, 1000, (error, socket) => {
        if (error) return reject(error);
        const chunks = [];
        let count = 0;
        socket.on('error', reject);
        socket.on('data', chunk => {
          chunks.push(chunk);
          count += chunk.length;
          if (count >= payload.length) {
            socket.destroy();
            resolve(Buffer.concat(chunks));
          }
        });
      });
    });
    assert.deepEqual(data, payload);
  });
}

for (const scenario of [
  {name: 'unsupported address', reply: socket => socket.write(Buffer.from([5,0,0,9])), expected: /address type/},
  {name: 'invalid domain length', reply: socket => socket.write(Buffer.from([5,0,0,3,0])), expected: /domain length/},
  {name: 'connection refused', reply: socket => socket.write(Buffer.from([5,5,0,1])), expected: /status: 5/},
  {name: 'truncated reply and close', reply: socket => socket.end(Buffer.from([5,0,0,1,127])), expected: /disconnected/},
  {name: 'incomplete reply timeout', reply: socket => socket.write(Buffer.from([5,0,0,1,127])), expected: /timeout/}
]) {
  test('SOCKS5 rejects ' + scenario.name + ' and calls back once', {timeout: 3000}, async t => {
    const connect = loadSocksHelper();
    const proxy = await handshakeServer(t, scenario.reply);
    let callbacks = 0;
    await assert.rejects(new Promise((resolve, reject) => {
      connect(proxy, 'example.org', 80, 180, (error, socket) => {
        callbacks++;
        if (error) return reject(error);
        socket.destroy();
        resolve();
      });
    }), scenario.expected);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(callbacks, 1);
  });
}
