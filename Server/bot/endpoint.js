import { kv } from 'sdk'

export default async function (input, ctx) {
  if (ctx.initData?.user?.id !== OWNER_ID) return { error: 'denied' }
  const { id, action, args, auth, part } = input
  if (!/^[a-f0-9]{32}$/.test(id)) return { error: 'invalid' }
  if (Number.isInteger(part) && part >= 0 && part < 1600) {
    return (await kv.get('mse:reply:' + id + ':' + part)) || { waiting: true }
  }
  if (typeof action !== 'string' || typeof auth !== 'string' || JSON.stringify(input).length > 12000)
    return { error: 'invalid' }
  if (!(await kv.add('mse:seen:' + id, 1, { ttl: 300 }))) return { error: 'duplicate' }
  const job = { id, action, args, auth, owner: ctx.initData.user.id, created: Date.now() }
  if (!(await kv.add('mse:pending', job, { ttl: 25 }))) return { error: 'busy' }
  return { waiting: true }
}
