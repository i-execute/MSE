import { cache } from 'sdk'

export default async function (input) {
  if (input.reply) {
    const { id, part, total, chunk } = input.reply
    await cache.set('mse:reply:' + id + ':' + part, { total, chunk }, { ttl: 180 })
    return true
  }
  const { value: job } = await cache.compareAndSwap('mse:pending', false, false, { ttl: 1 })
  if (!job || !(await cache.add('mse:claimed:' + job.id, 1, { ttl: 300 }))) return null
  const claim = await cache.compareAndSwap('mse:pending', job, { id: job.id }, { ttl: 2 })
  if (!claim.ok) return null
  await cache.delete('mse:pending')
  return job
}
