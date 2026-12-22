'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const https = require('node:https')
const { Readable } = require('node:stream')
const { EventEmitter } = require('node:events')
const { Provider, lookup } = require('../Server/mse-provider')

test('Provider checks addresses, previews without switching and persists only an accepted model', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-provider-'))
  process.env.MSE_DATA_DIR = dir
  process.env.MSE_UPSTREAM_PORT = '1'
  process.env.MSE_ADMIN_TOKEN = 'fixture-admin'
  const router = require('../Server/mse-router')
  await new Promise(resolve => router.server.listen(0, '127.0.0.1', resolve))
  await router.modelsReady
  t.after(async () => {
    router.server.close()
    await new Promise(resolve => setTimeout(resolve, 200))
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const post = async (route, body, token = 'fixture-admin') => {
    const response = await fetch('http://127.0.0.1:' + router.server.address().port + '/admin/provider/' + route, {
      method: 'POST', headers: { 'x-admin-token': token }, body: JSON.stringify(body)
    })
    const data = await response.text()
    assert.ok(!data.includes('fixture-key'))
    return { status: response.status, ...JSON.parse(data) }
  }
  await new Promise(resolve => lookup('localhost', {all:true}, err => { assert.ok(err); resolve() }))
  const original = router.CFG.upstreamUrl
  const input = { base: 'https://example.com/api/v1/', key: 'fixture-key' }
  assert.equal((await post('preview', input, 'invalid')).status, 401)
  for (const base of ['http://example.com', 'https://127.0.0.1', 'https://u:p@example.com', 'https://example.com/?key=x']) {
    assert.equal((await post('preview', { ...input, base })).status, 400)
  }
  t.mock.method(https, 'get', (url, opts, callback) => {
    assert.equal(url, 'https://example.com/api/v1/models')
    assert.equal(opts.headers.authorization, 'Bearer fixture-key')
    assert.equal(opts.lookup, lookup)
    const stream = Readable.from([JSON.stringify({data: [{id:'first'}, {id:'second'}]})])
    stream.statusCode = 200
    callback(stream)
    return new EventEmitter()
  })
  const draft = await post('preview', input)
  assert.deepEqual(draft.models, ['first', 'second'])
  const file = path.join(dir, 'provider.json')
  assert.equal(fs.existsSync(file), false)
  const selection = { ticket: draft.ticket, model: 'second' }
  assert.equal((await post('apply', {...selection, model: 'missing'})).status, 400)
  assert.equal(router.CFG.upstreamUrl, original)
  assert.equal((await post('apply', selection)).status, 200)
  assert.equal((await post('apply', selection)).status, 400)
  assert.equal(router.CFG.model, 'second')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  t.mock.method(https, 'request', (opts, callback) => {
    assert.equal(opts.path, '/api/v1/chat/completions')
    assert.equal(opts.headers.authorization, 'Bearer fixture-key')
    assert.equal(opts.lookup, lookup)
    const req = new EventEmitter()
    req.write = body => assert.equal(JSON.parse(body).model, 'second')
    req.end = () => {
      const stream = Readable.from([Buffer.from(JSON.stringify({choices:[{message:{content:'ok'}}]}))])
      stream.statusCode = 200
      callback(stream)
    }
    return req
  })
  const check = await fetch('http://127.0.0.1:' + router.server.address().port + '/admin/test-model', {
    method: 'POST', headers: { 'x-admin-token': 'fixture-admin' }
  })
  assert.equal((await check.json()).choices[0].message.content, 'ok')
  assert.equal((await router.refreshModels()).ok, true)
  assert.equal(router.CFG.model, 'second')
  const restored = new Provider(file)
  assert.equal(restored.active.model, 'second')
  assert.equal(restored.url('/v1/chat/completions').href, input.base + 'chat/completions')
})
