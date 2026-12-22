const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

function load(name, kv) {
  const source = fs.readFileSync(path.join(__dirname, '../Server/bot', name), 'utf8')
  return Function('kv', 'OWNER_ID', source.replace("import { kv } from 'sdk'", '').replace('export default', 'return'))(kv, 42)
}

test('Serverless authorizes requests, claims once and returns only owner replies', async () => {
  const data = new Map()
  const kv = {
    get: key => data.get(key),
    delete: key => data.delete(key),
    set(key, value, options) {
      assert.ok(options.ttl > 0 && options.ttl <= 300)
      data.set(key, value)
    },
    add(key, value, opts) {
      if (data.has(key)) return false
      this.set(key, value, opts)
      return true
    },
    compareAndSwap(key, before, value, opts) {
      if (data.get(key) !== before) return {ok:false}
      this.set(key, value, opts)
      return {ok:true}
    },
  }
  const endpoint = load('endpoint.js', kv)
  const exchange = load('exchange.js', kv)
  const ctx = {initData:{user:{id:42}}}
  const job = {id:'a'.repeat(32),action:'state',args:{},auth:'fixture'}
  assert.equal((await endpoint(job, {})).error, 'denied')
  assert.equal(data.size, 0)
  assert.equal((await endpoint(job, ctx)).waiting, true)
  assert.equal((await endpoint(job, ctx)).error, 'duplicate')
  const jobs = await Promise.all([exchange({}), exchange({})])
  assert.equal(jobs.filter(Boolean).length, 1)
  assert.equal(jobs.find(Boolean).owner,42)
  assert.equal(await exchange({}), null)
  const read = {id:job.id,part:0}
  await exchange({reply:{...read,chunk:'ok',total:1}})
  assert.equal((await endpoint(read, {initData:{user:{id:7}}})).error,'denied')
  assert.equal((await endpoint(read, ctx)).chunk, 'ok')
})
