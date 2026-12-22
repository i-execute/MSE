import { h, icon, button } from './ui.js'

const fullTimeFormat=new Intl.DateTimeFormat('en',{dateStyle:'medium',timeStyle:'short'})
const shortTimeFormat=new Intl.DateTimeFormat('en',{timeStyle:'short'})
const dateFormatter=new Intl.DateTimeFormat('en',{dateStyle:'long'})
const secretField = /(?:^|[_-])(token|secret|password|authorization|cookie|credential|initdata|session|ticket|api[_-]?key|api[_-]?hash|admin[_-]?key)(?:$|[_-])/i
const camelSecret = /^(?:apiKey|apiHash|accessToken|refreshToken|botToken|adminToken|authToken|sessionToken|initData|initDataUnsafe|clientSecret|authorization|cookie|setCookie|ticket|previewTicket|deviceKey|keyHash|keyDigest|accessCredential|key)$/i
export function redactText(value, replacement) {
  return String(value ?? '')
    .replace(/\/dashboard\/[a-f0-9]{64}(?=\/|\s|$|[?#])/gi, '/dashboard/' + replacement)
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer ' + replacement)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|mse_[A-Za-z0-9_-]{32,}|adm_[A-Za-z0-9_-]{24,}|tskey-auth-[A-Za-z0-9_-]{10,}|\d{5,}:[A-Za-z0-9_-]{30,})(?![A-Za-z0-9_-])/g, replacement)
    .replace(/(^|[\r\n])((?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-admin-token)\s*:)\s*[^\r\n]*/gi,'$1$2 '+replacement)
    .replace(/(["']?(?:[a-z][a-z0-9_-]*[_-])?(?:token|secret|password|authorization|cookie|credential|ticket|api[_-]?key|api[_-]?hash|initData(?:Unsafe)?|sessionToken|previewTicket|accessToken|refreshToken|clientSecret|botToken|adminToken|deviceKey|keyHash|keyDigest|accessCredential|key)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,;&}]+)/gi, '$1' + replacement)
    .replace(/([?&#](?:tgWebAppData|initData(?:Unsafe)?|ticket|previewTicket|accessToken|refreshToken|api[_-]?key|deviceKey|keyHash|keyDigest|accessCredential|token|key|session)\s*=)[^&#\s]*/gi,'$1'+replacement)
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1' + replacement + '@')
}
function redact(value,label,depth=0,budget={nodes:0,chars:0}) {
  if(depth>12||++budget.nodes>3000||budget.chars>100000)return label.trimmed
  if (typeof value==='string'){const remaining=Math.max(0,100000-budget.chars);const safe=redactText(value.slice(0,Math.min(remaining,30000)),label.redacted);budget.chars+=safe.length;return safe+(value.length>Math.min(remaining,30000)?' '+label.trimmed:'')}
  if (Array.isArray(value)) return value.slice(0, 1000).map(v => redact(v,label,depth+1,budget))
  if (value && typeof value === 'object') {
    const safe = Object.create(null)
    for (const [k,v] of Object.entries(value).slice(0,1000)) {
      safe[k] = secretField.test(k) || camelSecret.test(k) ? label.redacted : redact(v,label,depth+1,budget)
    }
    return safe
  }
  return value
}
const heading = (ctx) => h('div', { class: 'page-heading' }, h('h1', {}, ctx.t.activityTitle), h('p', { class: 'muted' }, ctx.t.activityHint))
function stamp(value) {
  if(typeof value==='number')value=value<10000000000?value*1000:value
  if(typeof value!=='string'&&typeof value!=='number')return null
  const n=new Date(value).getTime()
  return Number.isFinite(n)?n:null
}
function ordered(items) {
  return items.map((record,index)=>({record,index,time:stamp(typeof record==='object'?record?.at:null)})).sort((a,b)=>(b.time??-Infinity)-(a.time??-Infinity)||a.index-b.index).map(x=>x.record)
}
const formatTime=(value,fallback,short=false)=>{
  const at=stamp(value)
  if(at===null)return fallback
  return (short?shortTimeFormat:fullTimeFormat).format(at)
}
const group = (value, ctx) => {
  const at=stamp(value)
  if(at===null)return ctx.t.undated
  const d=new Date(at)
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return ctx.t.todaySection
  if (d.toDateString() === yesterday.toDateString()) return ctx.t.yesterday
  return dateFormatter.format(d)
}
function safeJSON(data, ctx) { return JSON.stringify(redact(data, ctx.t), null, 2) }
function category(item) {
  const level = typeof item === 'object' && item ? item.level || item.status || '' : ''
  const msg = typeof item === 'string' ? item : item?.text || item?.msg || item?.message || ''
  return /(?:error|failed|failure|denied|exception|critical)/i.test(String(level)) || /\b(?:error|failed|denied|timeout)\b/i.test(msg) ? 'error' : 'info'
}
const description=(v,ctx)=>{const raw=String(typeof v==='string'?v:v?.text||v?.msg||v?.message||v?.type||ctx.t.event);return redactText(raw.slice(0,2000),ctx.t.redacted)+(raw.length>2000?' '+ctx.t.trimmed:'')}
function detail(ctx, title, payload, rows = []) {
  const safe = safeJSON(payload, ctx)
  const raw = h('pre', { class: 'raw-data', tabindex: '0' }, safe)
  const copy = button(ctx.t.copy, async () => {
    try { await navigator.clipboard.writeText(safe); ctx.toast(ctx.t.copied, 'success') }
    catch { ctx.toast(ctx.t.copyFailed, 'error') }
  })
  const body = h('div', { class: 'stack sheet-body' }, ...rows, h('details', { class: 'surface raw-details' }, h('summary', {}, ctx.t.rawData), raw, copy))
  ctx.showSheet({ title, body })
}
function info(ctx, name, value) {
  return h('div', { class: 'row list-row' }, h('span', { class: 'muted' }, name), h('strong', { class: 'row-value' }, redactText(value ?? ctx.t.noData, ctx.t.redacted)))
}
function renderRecord(ctx, record, mode) {
  if (mode === 'dumps') {
    const title = redactText(record.type || ctx.t.entry, ctx.t.redacted)
    const meta = formatTime(record.at,ctx.t.unknownTime,true)
    const fullTime=formatTime(record.at,ctx.t.unknownTime)
    const control = h('button', { type: 'button', class: 'list-row record-row','aria-label':title+' · '+fullTime }, h('span', { class: 'row-icon' }, icon('file')), h('span', { class: 'row-main' }, h('strong', {}, title), h('small', { class: 'muted' }, meta)), icon('chevron'))
    control.addEventListener('click', async () => {
      if (control.disabled) return
      control.disabled = true
      try {
        const response = await ctx.request('dump', { id: String(record.id) }, { signal: ctx.signal })
        if (ctx.signal?.aborted) return
        detail(ctx, ctx.t.dumpDetail, response?.dump ?? {}, [info(ctx, ctx.t.type, title), info(ctx, ctx.t.timestamp, fullTime)])
      } catch (e) { if (!ctx.signal?.aborted) ctx.toast(e?.message || ctx.t.unavailable, 'error') }
      finally { control.disabled = false }
    })
    return control
  }
  const msg = description(record, ctx)
  const at = formatTime(record?.at,ctx.t.unknownTime)
  const shortTime=formatTime(record?.at,ctx.t.unknownTime,true)
  const error = category(record) === 'error'
  const control = h('button', { type: 'button', class: 'list-row record-row','aria-label':msg+' · '+at }, h('span', { class: 'row-icon' }, icon(error ? 'warning' : 'activity')), h('span', { class: 'row-main' }, h('strong', {}, msg), h('small',{class:'muted'},shortTime)),icon('chevron'))
  control.addEventListener('click', () => detail(ctx, ctx.t.eventDetail, record, [info(ctx, ctx.t.type, error ? ctx.t.errorEvent : ctx.t.infoEvent), info(ctx, ctx.t.timestamp, at), h('p', {}, msg)]))
  return control
}
function projectRecord(record, kind, ctx) {
  const clean = value => redactText(String(value ?? '').slice(0,2000),ctx.t.redacted)
  if (kind === 'dumps') return {id:clean(record?.id),type:clean(record?.type),at:clean(record?.at)}
  if (kind === 'logs') return {text:description(record,ctx).slice(0,2000),at:clean(record?.at)}
  return {text:description(record,ctx).slice(0,2000),at:clean(record?.at),level:category(record)}
}
function exportLocal(ctx, records, kind) {
  const b = button(ctx.t.exportSafe, async () => {
    if (b.disabled || !records.length) return
    const approved = await ctx.confirm({ title: ctx.t.exportSafe, message: ctx.t.exportConfirm, confirmLabel: ctx.t.exportSafe })
    if (!approved || ctx.signal?.aborted) return
    b.disabled = true
    try {
      const content = safeJSON({ kind, records:records.map(record=>projectRecord(record,kind,ctx)) }, ctx)
      const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
      const a = h('a', { href: url, download: 'mse-activity.json' })
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      ctx.toast(ctx.t.downloadReady, 'success')
    } catch { ctx.toast(ctx.t.unavailable, 'error') }
    finally { b.disabled = false }
  }, { disabled: !records.length, kind:'quiet', icon:'external' })
  return b
}
export async function render(ctx) {
  const root = h('div', { class: 'page stack activity-page' }, heading(ctx))
  const tab=['events','dumps','logs'].includes(ctx.route.view)?ctx.route.view:'events'
  const cacheKey='activity-view:'+tab
  const saved=ctx.cache.get(cacheKey)||{}
  let queryText=typeof saved.queryText==='string'?saved.queryText.slice(0,2000):''
  let query=queryText.toLowerCase().trim()
  let kind=['all','error','info'].includes(saved.kind)?saved.kind:'all'
  let limit=Number.isSafeInteger(saved.limit)?Math.max(50,Math.min(saved.limit,1000)):50
  const remember=()=>ctx.cache.set(cacheKey,{queryText,kind,limit})
  let records=[]
  let index=[]
  let pendingDraw=false
  let reported=false
  let reading=false
  function updateIndex(){index=records.map(record=>({record,kind:category(record),search:JSON.stringify(projectRecord(record,tab,ctx)).toLowerCase()}))}
  const labels = [['events', ctx.t.eventsTab], ['dumps', ctx.t.dumpsTab], ['logs', ctx.t.logsTab]]
  const tabs = h('div', { class: 'segmented', role: 'group', 'aria-label': ctx.t.activityTitle }, ...labels.map(([id, title]) => {
    const b = button(title, () => { if (id !== tab) ctx.navigate('activity', id) })
    b.setAttribute('aria-pressed', String(id === tab))
    if (id === tab) b.classList.add('selected')
    return b
  }))
  const search = h('input', { type: 'search', class: 'search-field', 'aria-label': ctx.t.activitySearch, placeholder: ctx.t.activitySearch, autocomplete:'off',value:queryText })
  const filter = h('div', { class: 'activity-filter actions', role: 'group', 'aria-label': ctx.t.type })
  for (const [id, title] of [['all',ctx.t.filterAll],['error',ctx.t.filterErrors],['info',ctx.t.filterNormal]]) {
    const b = button(title, () => { kind = id; limit = 50;remember(); for (const child of filter.children) { const yes = child === b; child.classList.toggle('selected',yes); child.setAttribute('aria-pressed',String(yes)) } draw() },{kind:'quiet'})
    b.setAttribute('aria-pressed', String(id === kind))
    if (kind === id) b.classList.add('selected')
    filter.append(b)
  }
  const list = h('div', { class: 'stack activity-list' })
  const tools = h('div', { class: 'actions' })
  root.append(tabs, search)
  root.append(h('div',{class:'activity-tools row'},tab !== 'dumps'?filter:null,tools),list)
  const read = async () => {
    if(reading)return
    reading=true;reported=false;tools.replaceChildren()
    list.replaceChildren(h('div', { class: 'skeleton', role: 'status' }, ctx.t.loadingSection))
    try {
      if(tab==='events'){reported=!ctx.state?.gatewayOffline&&Array.isArray(ctx.state?.log);records=reported?ordered([...ctx.state.log].reverse()):[]}
      else if (tab === 'dumps') {
        const result = await ctx.request('dumps', {}, { signal: ctx.signal })
        reported=Array.isArray(result?.dumps);records=reported?ordered(result.dumps):[]
      } else {
        const result = await ctx.request('log', {}, { signal: ctx.signal })
        const log = result?.log
        reported=Array.isArray(log)||typeof log==='string';records=Array.isArray(log)?log:typeof log==='string'?log.split('\n').filter(Boolean):[]
      }
      if(!ctx.signal?.aborted){reading=false;updateIndex();draw()}
    } catch (e) {
      reading=false
      if(ctx.signal?.aborted)return
      records=[];index=[];list.replaceChildren(h('div',{class:'empty-state'},icon('warning'),h('p',{},e?.message||ctx.t.unavailable),button(ctx.t.retry,read)))
    }finally{reading=false}
  }
  function draw() {
    if(reading)return
    if(!reported){tools.replaceChildren();list.replaceChildren(h('div',{class:'empty-state'},icon('warning'),h('p',{},ctx.t.activityUnavailable),button(ctx.t.retry,tab==='events'?()=>ctx.refresh():read)));return}
    const items=index.filter(item=>(tab==='dumps'||kind==='all'||item.kind===kind)&&(!query||item.search.includes(query))).map(item=>item.record)
    tools.replaceChildren(exportLocal(ctx, items, tab))
    list.replaceChildren()
    if (!items.length) { list.append(h('div', { class: 'empty-state' }, icon('file'), h('p', {}, query||kind!=='all'?ctx.t.noMatches:tab === 'dumps' ? ctx.t.noEntries : tab === 'logs' ? ctx.t.noLog : ctx.t.noEvents))); return }
    let previous
    let current
    for (const record of items.slice(0, limit)) {
      const key = group(typeof record==='object' ? record?.at : null, ctx)
      if (key !== previous) {
        current = h('section', { class: 'list' })
        list.append(h('h2', { class: 'section-title' }, key), current)
        previous = key
      }
      current.append(renderRecord(ctx, record, tab))
    }
    if(items.length>limit&&limit<1000)list.append(button(ctx.t.showMore, () => {limit=Math.min(1000,limit+50);remember();draw()}))
  }
  search.addEventListener('input', () => { queryText=search.value.slice(0,2000);query=queryText.toLowerCase().trim();limit=50;remember();pendingDraw=false;draw() })
  const focusInRenderedItems=()=>list.contains(document.activeElement)||tools.contains(document.activeElement)
  root.addEventListener('focusout',()=>queueMicrotask(()=>{
    if(pendingDraw&&!ctx.signal?.aborted&&!focusInRenderedItems()){pendingDraw=false;draw()}
  }))
  await read()
  return { node: root, refresh:tab==='events'?undefined:read, update(next) {
    if (tab === 'events') {
      const available=Array.isArray(next?.log)&&!next.gatewayOffline
      const nextRecords=available?ordered([...next.log].reverse()):[]
      if(available===reported&&JSON.stringify(records)===JSON.stringify(nextRecords))return
      const changed=available!==reported
      reported=available;records=nextRecords;updateIndex()
      if(changed&&!available){pendingDraw=false;draw();return}
      if(focusInRenderedItems())pendingDraw=true
      else {pendingDraw=false;draw()}
    }
  } }
}
