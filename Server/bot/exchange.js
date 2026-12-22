import { kv } from 'sdk'

export default async function (input) {
  if (input.reply) {
    const { id, part, total, chunk } = input.reply
    await kv.set('mse:reply:' + id + ':' + part, { total, chunk }, { ttl: 180 })
    return true
  }
  const job = await kv.get('mse:pending')
  if (!job || !(await kv.add('mse:claimed:' + job.id, 1, { ttl: 300 }))) return null
  const claim = await kv.compareAndSwap('mse:pending', job, { id: job.id }, { ttl: 2 })
  if (!claim.ok) return null
  await kv.delete('mse:pending')
  return job
}
