const allowed = new Set(['state','approve','revoke','revokeAll','temporary','disassociate','allow','disallow','previewProvider','applyProvider','models','model','quota','dumpQuota','requests','sendLogs','dumps','dump','log','diagnostics','ping','test','system','config','service','update','tunnel'])
const aborted = () => new DOMException('Aborted', 'AbortError')

function distinct(rows, key) {
  const seen=new Set()
  return rows.filter(row=>{
    if(!row || typeof row!=='object')return false
    const id=key(row)
    if(!id || seen.has(id))return false
    seen.add(id);return true
  })
}
export function validDevices(state) {
  if(!Array.isArray(state?.devices) || state.gatewayOffline)return null
  return distinct(state.devices,row=>typeof row.deviceId==='string' ? row.deviceId.trim() : '')
}
export function accountOrigin(value) {
  if (typeof value !== 'string' || value.length > 200 || !value || value !== value.trim() || /[\\\s?#]/.test(value)) return '';
  const bare = /^[A-Za-z0-9.-]+(?::[0-9]{1,5})?$/.test(value);
  if (!bare && !/^https:\/\/[^/?#@]+\/?$/i.test(value)) return '';
  try {
    const u = new URL(bare ? 'https://' + value : value);
    if (u.protocol !== 'https:' || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/.test(u.hostname) || u.port === '0' || u.origin.length > 200 || u.username || u.password || u.search || u.hash || u.pathname !== '/') return '';
    return u.origin;
  } catch { return ''; }
}
export function accountList(device) {
  return Array.isArray(device?.accounts) ? distinct(device.accounts,row=>{
    const id=typeof row.moodleId==='string' || Number.isSafeInteger(row.moodleId) ? String(row.moodleId).trim() : ''
    return id?JSON.stringify([accountOrigin(row.site),id]):''
  }) : []
}
export function eachPending(devices, fn) {
  for(const device of devices || []) {
    if(device.banned)continue
    const accounts=accountList(device)
    if(accounts.length) {for(const account of accounts)if(account.status==='pending')fn(device,account)}
    else if(device.status==='pending')fn(device,null)
  }
}

export function createClient(t, events) {
  let token = '', expires = 0, deadline, reconnect, watch, socket, tries = 0, state = '', life = new AbortController()
  const visible=typeof events.visible==='function'?events.visible:()=>!document.hidden
  function status(value) {
    if (value !== state) {state = value; events.status(value)}
  }
  function disconnect() {
    clearTimeout(watch); clearTimeout(reconnect)
    const previous = socket
    socket = null
    if (previous) { previous.onmessage = previous.onclose = previous.onerror = previous.onopen = null; previous.close(1000,'') }
  }
  function reset() {
    clearTimeout(deadline); disconnect(); token = ''; expires = 0; tries = 0
    life.abort(); life = new AbortController(); state = ''
  }
  function expire() {
    if (!token) return
    reset(); events.expired()
  }
  function fail(key, code) {
    return Object.assign(new Error(t[key] || t.unavailable), {code:code || key})
  }
  async function post(path, payload, signal, session = false) {
    const context = life.signal, timer = new AbortController()
    if (signal?.aborted || context.aborted) throw aborted()
    const abort = () => timer.abort()
    signal?.addEventListener('abort',abort,{once:true}); context.addEventListener('abort',abort,{once:true})
    const timeout = setTimeout(abort, ['api/test','api/tunnel','api/diagnostics'].includes(path) ? 135000 : 30000)
    try {
      const headers = {'Content-Type':'application/json'}
      if (!session) headers.Authorization = 'Bearer ' + token
      const res = await fetch(path,{method:'POST',headers,body:JSON.stringify(payload),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:timer.signal})
      if (context.aborted || signal?.aborted) throw aborted()
      if ([401,403,404].includes(res.status)) {
        if (!session) expire()
        throw fail(session ? 'accessDenied' : 'sessionExpired')
      }
      if (res.status === 409 && ['api/approve','api/revoke','api/disassociate','api/temporary','api/revokeAll','api/allow','api/disallow'].includes(path)) throw fail('accessChanged','conflict')
      if(path==='api/sendLogs'&&!res.ok){
        let delivery
        try{delivery=(await res.json())?.delivery}catch{}
        if(context.aborted||signal?.aborted)throw aborted()
        throw fail(delivery==='not_attempted'&&res.status===429?'reportRateLimit':delivery==='not_attempted'&&[502,503].includes(res.status)?'reportUnavailable':delivery==='rejected'&&res.status===502?'reportRejected':'reportUnknown')
      }
      if (res.status === 429) throw fail('rateLimited')
      if (res.status === 408 || res.status === 504) throw fail('timeout')
      if (!res.ok) throw fail(res.status === 400 ? 'invalid' : 'unavailable')
      let data
      try { data = await res.json() } catch { throw fail('invalidResponse') }
      if (context.aborted || signal?.aborted) throw aborted()
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail('invalidResponse')
      if (data.error) {
        const detail = String(data.error)
        if (/429|rate.limit/i.test(detail)) throw fail('rateLimited')
        if (/timeout|timed.out/i.test(detail)) throw fail('timeout')
        if (path === 'api/applyProvider') throw fail('previewExpired')
        if (path === 'api/previewProvider' || /401|403|provider|license/i.test(detail)) throw fail('providerRejected')
        throw fail('unavailable')
      }
      return data
    } catch (e) {
      if (e?.code === 'sessionExpired') throw e
      if (context.aborted || signal?.aborted) throw aborted()
      if(path==='api/sendLogs'&&(timer.signal.aborted||e?.name==='TypeError'))throw fail('reportUnknown')
      if (timer.signal.aborted) throw fail('timeout')
      if (e?.name === 'TypeError') throw fail('connectionFailed')
      throw e
    } finally {
      clearTimeout(timeout); signal?.removeEventListener('abort',abort); context.removeEventListener('abort',abort)
    }
  }
  async function login(initData) {
    reset()
    if (!initData) throw fail('telegramOnly')
    const since = Date.now(), obj = await post('session',{initData},null,true)
    if (typeof obj.token !== 'string' || !obj.token) throw fail('invalidResponse')
    token = obj.token; expires = since + 900000; deadline = setTimeout(expire,Math.max(1,expires-Date.now()))
  }
  function request(action,args = {},opts = {}) {
    if (!token || Date.now() >= expires) {expire(); return Promise.reject(fail('sessionExpired'))}
    if (!allowed.has(action)) return Promise.reject(fail('invalid'))
    const params = {}
    for (const [k,v] of Object.entries(args)) {
      if (!['string','number'].includes(typeof v)) return Promise.reject(fail('invalid'))
      params[k] = String(v)
    }
    return post('api/'+action,params,opts.signal)
  }
  function sync(restart = false) {
    if (restart === true) tries = 0
    clearTimeout(reconnect)
    if (!token) return
    if (Date.now() >= expires) {expire();return}
    if (!visible() || !navigator.onLine || !window.WebSocket) {
      disconnect(); if (visible()) status(navigator.onLine ? 'paused' : 'offline'); return
    }
    if (socket) return
    if (tries >= 6) {status('paused');return}
    const url = new URL('updates',location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    status(tries ? 'reconnecting':'connecting')
    tries++
    function retry() {
      if (!token || !visible()) return
      if (tries >= 6) {status('paused');return}
      status(navigator.onLine ? 'reconnecting' : 'offline')
      if (navigator.onLine) reconnect = setTimeout(()=>sync(),Math.min(30000,1200 * 2**Math.max(0,Math.min(tries-1,5))) + Math.random()*300)
    }
    let ws, established=false
    try {ws = new WebSocket(url)} catch {retry();return}
    socket = ws
    watch = setTimeout(()=>{if(socket === ws) ws.close(1000,'')},15000)
    ws.onopen = () => {if(socket === ws && token) ws.send(token)}
    ws.onmessage = ({data}) => {
      if (ws !== socket || !token || typeof data !== 'string') return
      if (Date.now() >= expires) {expire();return}
      let value
      try {value = JSON.parse(data)} catch {return}
      if (!value || Array.isArray(value) || typeof value !== 'object' || (!Array.isArray(value.devices) && value.gatewayOffline !== true)) return
      if(!established) {
        established=true;clearTimeout(watch)
        watch=setTimeout(()=>{if(socket===ws)tries=0},15000)
      }
      status('connected'); events.snapshot(value)
    }
    ws.onclose = event => {if (ws === socket) {clearTimeout(watch);socket=null;if(event.code===1008)expire();else retry()}}
    ws.onerror = () => {if (ws === socket) ws.close(1000,'')}
  }
  return {login,request,sync,reset,get active(){return Boolean(token)}}
}
