import { h, icon, button, pageHeading, statePanel, loadingLine } from './ui.js'
import {observedPeer,sizeText,requestsView} from './requests.js'

const fullTimeFormat=new Intl.DateTimeFormat('en',{dateStyle:'medium',timeStyle:'short'})
const shortTimeFormat=new Intl.DateTimeFormat('en',{timeStyle:'short'})
const dateFormatter=new Intl.DateTimeFormat('en',{dateStyle:'long'})
const secretField = /(?:^|[_-])(token|secret|password|authorization|cookie|credential|initdata|session|ticket|api[_-]?key|api[_-]?hash|admin[_-]?key)(?:$|[_-])/i
const camelSecret = /^(?:apiKey|apiHash|accessToken|refreshToken|botToken|adminToken|authToken|sessionToken|initData|initDataUnsafe|clientSecret|authorization|cookie|setCookie|ticket|previewTicket|deviceKey|deviceKeyHash|keyHash|keyDigest|accessCredential|sesskey|csrf(?:Token)?|xsrf(?:Token)?|key)$/i
export function redactText(value, replacement) {
  return String(value ?? '')
    .replace(/\/dashboard\/[a-f0-9]{64}(?=\/|\s|$|[?#])/gi, '/dashboard/' + replacement)
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer ' + replacement)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|mse_[A-Za-z0-9_-]{32,}|adm_[A-Za-z0-9_-]{24,}|tskey-auth-[A-Za-z0-9_-]{10,}|\d{5,}:[A-Za-z0-9_-]{30,})(?![A-Za-z0-9_-])/g, replacement)
    .replace(/(^|[\r\n])((?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-admin-token|x-csrf-token|x-xsrf-token)\s*:)\s*[^\r\n]*/gi,'$1$2 '+replacement)
    .replace(/(["']?(?:[a-z][a-z0-9_-]*[_-])?(?:token|secret|password|authorization|cookie|credential|ticket|api[_-]?key|api[_-]?hash|initData(?:Unsafe)?|sessionToken|previewTicket|accessToken|refreshToken|clientSecret|botToken|adminToken|deviceKeyHash|deviceKey|keyHash|keyDigest|accessCredential|sesskey|csrf(?:Token)?|xsrf(?:Token)?|key)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,;&}]+)/gi, '$1' + replacement)
    .replace(/([?&#](?:tgWebAppData|initData(?:Unsafe)?|ticket|previewTicket|accessToken|refreshToken|api[_-]?key|deviceKeyHash|deviceKey|keyHash|keyDigest|accessCredential|sesskey|csrf(?:Token)?|xsrf(?:Token)?|token|key|session)\s*=)[^&#\s]*/gi,'$1'+replacement)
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
const objectRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const scalar=value=>typeof value==='string'?value:typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean'?String(value):''
const labelText=(value,ctx,limit=2000)=>{const raw=scalar(value);return redactText(raw.slice(0,limit),ctx.t.redacted)+(raw.length>limit?' '+ctx.t.trimmed:'')}
const eventText=value=>typeof value==='string'?value:scalar(value?.text)||scalar(value?.msg)||scalar(value?.message)
const dumpRecord=value=>objectRecord(value)&&typeof value.id==='string'&&value.id.length>0&&value.id.length<=128&&!/[\x00-\x1f\x7f]/.test(value.id)
const activityRecords=(items,tab)=>items.filter(tab==='dumps'?dumpRecord:value=>typeof value==='string'||objectRecord(value))
function category(item) {
  const level=scalar(item?.level)||scalar(item?.status)
  const msg=eventText(item)||''
  return /(?:error|failed|failure|denied|exception|critical)/i.test(level)||/\b(?:error|failed|denied|timeout)\b/i.test(msg)?'error':'info'
}
const description=(value,ctx)=>labelText(eventText(value)||scalar(value?.type)||ctx.t.event,ctx)
const diagnosticTypes = new Set('calculated calculatedmulti calculatedsimple ddwtos ddmarker ddimageortext description essay match multianswer multichoice ordering shortanswer numerical randomsamatch gapselect truefalse matching dragdrop multichoiceset gapfill other none'.split(' '))
const diagnosticStates = new Set(['idle','busy','ready','error'])
const diagnosticEvents = new Set(['none','enabled','resource','agent','sync'])
const countIn = (raw,max,min=0)=>Number.isInteger(raw)&&raw>=min&&raw<=max?raw:null
function diagnosticProjection(raw){
  if(!objectRecord(raw)||!['mse-diagnostic-2','mse-diagnostic-legacy-summary'].includes(raw.schema))return null
  const counts=objectRecord(raw.counts)?raw.counts:{},activity=objectRecord(raw.activity)?raw.activity:{}
  const diagnostic={
    schema:raw.schema,schema_layer:raw.schema_layer===1?1:null,
    is_known_layer:typeof raw.is_known_layer==='boolean'?raw.is_known_layer:null,
    qtype:diagnosticTypes.has(raw.qtype)?raw.qtype:null,
    counts:Object.fromEntries(['questions','options','controls','images'].map(key=>[key,countIn(counts[key],4096)]))
  }
  if(raw.schema==='mse-diagnostic-2')diagnostic.activity={
    state:diagnosticStates.has(activity.state)?activity.state:null,
    last_event:diagnosticEvents.has(activity.last_event)?activity.last_event:null,
    http_status:countIn(activity.http_status,599,100),elapsed_ms:countIn(activity.elapsed_ms,600000),response_bytes:countIn(activity.response_bytes,16777216)
  }
  return diagnostic
}
function diagnosticMetadata(dump,ctx){
  const t=ctx.t,shown=value=>value==null?t.notRecorded:String(value)
  return [info(ctx,t.questionType,shown(dump.qtype)),info(ctx,t.dumpSchema,dump.schema),info(ctx,t.schemaLayer,shown(dump.schema_layer)),info(ctx,t.imageReferences,shown(dump.counts.images)),
    h('section',{class:'diagnostic-counts','aria-label':t.recordedCounts},
      ...[['questions',t.diagnosticQuestions],['options',t.diagnosticOptions],['controls',t.diagnosticControls]].map(([key,title])=>h('div',{},h('span',{class:'muted'},title),h('strong',{class:'technical'},shown(dump.counts[key])))))
  ]
}
function dumpMetadata(payload,ctx) {
  const dump=objectRecord(payload?.dump)?payload.dump:null
  const protocol=objectRecord(dump?.protocol)?dump.protocol:null
  const question=objectRecord(dump?.question)?dump.question:null
  const identifier=value=>typeof value==='string'&&value.trim()?labelText(value,ctx,180):''
  const protocolType=identifier(protocol?.qtype),pageType=identifier(question?.type)
  const schema=identifier(dump?.schema),layer=Number.isSafeInteger(dump?.schema_layer)&&dump.schema_layer>=0?String(dump.schema_layer):''
  const media=Array.isArray(protocol?.images)?protocol.images.filter(item=>typeof item==='string'&&item.trim()).length:Array.isArray(question?.images)?question.images.filter(item=>objectRecord(item)&&typeof item.src==='string'&&item.src.trim()).length:null
  const rows=[info(ctx,ctx.t.questionType,protocolType||pageType||ctx.t.notRecorded)]
  if(protocolType&&pageType&&protocol?.qtype!==question?.type)rows.push(info(ctx,ctx.t.pageQuestionType,pageType))
  rows.push(info(ctx,ctx.t.dumpSchema,schema||ctx.t.notRecorded),info(ctx,ctx.t.schemaLayer,layer||ctx.t.notRecorded),info(ctx,ctx.t.imageReferences,media===null?ctx.t.notRecorded:String(media)))
  return rows
}
const recordControls=new WeakMap()
const recordId=record=>typeof record?.id==='string'&&record.id.length<=128?record.id:Number.isSafeInteger(record?.id)?record.id:null
function restoreRecord(source,ctx){
  const original=recordControls.get(source)
  if(!original)return null
  const all=[...document.querySelectorAll('main .record-row')].filter(el=>recordControls.get(el)?.mode===original.mode)
  const id=recordId(original.record),label=source.getAttribute('aria-label')
  let matches=id!==null?all.filter(el=>recordId(recordControls.get(el).record)===id):all.filter(el=>el.getAttribute('aria-label')===label&&stamp(recordControls.get(el).record?.at)===stamp(original.record?.at))
  if(matches.length&&(id===null||matches.length>1)){
    const signature=safeJSON(original.record,ctx)
    matches=matches.filter(el=>safeJSON(recordControls.get(el).record,ctx)===signature)
  }
  return matches.length===1?matches[0]:null
}
function detail(ctx, title, payload, rows = [], source = null, rawLabel = ctx.t.rawData) {
  const safe = safeJSON(payload, ctx)
  const raw = h('pre', { class: 'raw-data', tabindex: '0' }, safe)
  const copy = button(ctx.t.copy, async () => {
    try { await navigator.clipboard.writeText(safe); ctx.feedback(ctx.t.copied,'success',copy,'check') }
    catch { if(copy.isConnected)ctx.feedback(ctx.t.copyFailed,'error',copy) }
  },{icon:'copy',kind:'quiet'})
  const body = h('div', { class: 'stack' }, ...rows, h('details', { class: 'surface raw-details' }, h('summary', {}, rawLabel), raw, copy))
  ctx.openPage({title,body,returnFocus:()=>restoreRecord(source,ctx)})
}
function info(ctx, name, value) {
  return h('div', { class: 'row list-row' }, h('span', { class: 'muted' }, name), h('strong', { class: 'row-value' }, redactText(value ?? ctx.t.noData, ctx.t.redacted)))
}
function renderRecord(ctx, record, mode) {
  if (mode === 'dumps') {
    const title = labelText(scalar(record.type)||ctx.t.entry,ctx)
    const meta = formatTime(record.at,ctx.t.unknownTime,true)
    const fullTime=formatTime(record.at,ctx.t.unknownTime)
    const control = h('button', { type: 'button', class: 'list-row record-row','aria-label':title+' · '+fullTime }, h('span', { class: 'row-icon' }, icon('file')), h('span', { class: 'row-main' }, h('strong', {dir:'auto'}, title), h('small', { class: 'muted' }, meta)), icon('chevron'))
    recordControls.set(control,{mode,record})
    control.addEventListener('click', async () => {
      if (control.disabled) return
      const marker={};ctx.cache.set('dump-open',marker)
      const current=()=>ctx.cache.get('dump-open')===marker&&!ctx.signal.aborted&&control.isConnected
      control.disabled = true;control.setAttribute('aria-busy','true')
      try {
        const response = await ctx.request('dump', { id: String(record.id) }, { signal: ctx.signal })
        if (!current()) return
        const dump=response?.dump??{},meta=dump.ipSource==='socket-peer'?dump:record.ipSource==='socket-peer'?record:null
        const diagnostic=diagnosticProjection(dump?.dump)
        const rows=[info(ctx,ctx.t.type,title),info(ctx,ctx.t.timestamp,fullTime),...(diagnostic?diagnosticMetadata(diagnostic,ctx):dumpMetadata(dump,ctx))]
        if(ctx.state?.requestTelemetryVersion===1){
          rows.push(info(ctx,ctx.t.observedPeer,observedPeer(meta?.peerIp)||ctx.t.notRecorded),info(ctx,ctx.t.inputSize,Number.isSafeInteger(meta?.requestBytes)&&meta.requestBytes>=0?sizeText(meta.requestBytes):ctx.t.notRecorded),h('p',{class:'row-meta'},ctx.t.observedPeerHint))
        }
        detail(ctx,ctx.t.dumpDetail,diagnostic||dump,rows,control,diagnostic?ctx.t.diagnosticFields:ctx.t.rawData)
      } catch (e) { if (current()) ctx.feedback(e?.message || ctx.t.unavailable,'error',control) }
      finally { if(ctx.cache.get('dump-open')===marker)ctx.cache.delete('dump-open');control.disabled=false;control.removeAttribute('aria-busy') }
    })
    return control
  }
  const msg = description(record, ctx)
  const at = formatTime(record?.at,ctx.t.unknownTime)
  const shortTime=formatTime(record?.at,ctx.t.unknownTime,true)
  const error = category(record) === 'error'
  const control = h('button', { type: 'button', class: 'list-row record-row','aria-label':msg+' · '+at }, h('span', { class: 'row-icon' }, icon(error ? 'warning' : 'activity')), h('span', { class: 'row-main' }, h('strong', {dir:'auto'}, msg), h('small',{class:'muted'},shortTime)),icon('chevron'))
  recordControls.set(control,{mode,record})
  control.addEventListener('click', () => detail(ctx, ctx.t.eventDetail, record, [info(ctx, ctx.t.type, error ? ctx.t.errorEvent : ctx.t.infoEvent), info(ctx, ctx.t.timestamp, at), h('p', {}, msg)],control))
  return control
}
function projectRecord(record, kind, ctx) {
  const clean=value=>labelText(value,ctx)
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
      ctx.feedback(ctx.t.downloadReady,'success',b)
    } catch { ctx.feedback(ctx.t.unavailable,'error',b) }
    finally { b.disabled = false }
  }, { disabled: !records.length, kind:'quiet', icon:'external' })
  return b
}
export async function render(ctx) {
  const root = h('div', { class: 'page stack activity-page' }, pageHeading(ctx.t.activityTitle,ctx.t.activityHint))
  const tab=['events','requests','dumps','logs'].includes(ctx.route.view)?ctx.route.view:'events'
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
  const labels = [['events',ctx.t.eventsTab], ['requests',ctx.t.requestsTab], ['dumps', ctx.t.dumpsTab], ['logs', ctx.t.logsTab]]
  const tabs = h('div', { class: 'segmented', role: 'group', 'aria-label': ctx.t.activityTitle }, ...labels.map(([id, title]) => {
    const b = button(title, () => { if (id !== tab) ctx.navigate('activity', id) })
    b.setAttribute('aria-pressed', String(id === tab))
    if (id === tab) b.classList.add('selected')
    return b
  }))
  if(tab==='requests'){
    if(ctx.signal.aborted)return root
    const view=requestsView(ctx);root.append(tabs,view.node)
    return {node:root,update:view.update,refresh:view.refresh}
  }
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
    if(reading)return false
    reading=true;reported=false;tools.replaceChildren()
    list.replaceChildren(loadingLine(ctx.t.loadingSection))
    try {
      if(tab==='events'){reported=!ctx.state?.gatewayOffline&&Array.isArray(ctx.state?.log);records=reported?ordered(activityRecords(ctx.state.log,tab).reverse()):[]}
      else if (tab === 'dumps') {
        const result = await ctx.request('dumps', {}, { signal: ctx.signal })
        reported=Array.isArray(result?.dumps);records=reported?ordered(activityRecords(result.dumps,tab)):[]
      } else {
        const result = await ctx.request('log', {}, { signal: ctx.signal })
        const log = result?.log
        reported=Array.isArray(log)||typeof log==='string';records=Array.isArray(log)?activityRecords(log,tab):typeof log==='string'?log.split('\n').filter(Boolean):[]
      }
      if(!ctx.signal?.aborted){reading=false;updateIndex();draw();return reported}
      return false
    } catch (e) {
      reading=false
      if(ctx.signal?.aborted)return
      records=[];index=[];list.replaceChildren(statePanel({symbol:'warning',tone:'problem',message:e?.message||ctx.t.unavailable,actions:button(ctx.t.retry,read)}));return false
    }finally{reading=false}
  }
  function draw() {
    if(reading)return
    if(!reported){tools.replaceChildren();list.replaceChildren(statePanel({symbol:'warning',tone:'problem',message:ctx.t.activityUnavailable,actions:button(ctx.t.retry,tab==='events'?()=>ctx.refresh():read)}));return}
    const items=index.filter(item=>(tab==='dumps'||kind==='all'||item.kind===kind)&&(!query||item.search.includes(query))).map(item=>item.record)
    tools.replaceChildren(exportLocal(ctx, items, tab))
    if (!items.length) { list.replaceChildren(statePanel({symbol:'file',message:query||kind!=='all'?ctx.t.noMatches:tab==='dumps'?ctx.t.noEntries:tab==='logs'?ctx.t.noLog:ctx.t.noEvents})); return }
    const groups = document.createDocumentFragment()
    let previous
    let current
    for (const record of items.slice(0, limit)) {
      const key = group(typeof record==='object' ? record?.at : null, ctx)
      if (key !== previous) {
        current = h('section', { class: 'list' })
        groups.append(h('h2', { class: 'section-title' }, key), current)
        previous = key
      }
      current.append(renderRecord(ctx, record, tab))
    }
    if(items.length>limit&&limit<1000)groups.append(button(ctx.t.showMore, () => {
      const start=limit
      limit=Math.min(1000,limit+50);remember();pendingDraw=false;draw()
      list.querySelectorAll('.record-row')[start]?.focus()
    }))
    list.replaceChildren(groups)
  }
  search.addEventListener('input', () => { queryText=search.value.slice(0,2000);query=queryText.toLowerCase().trim();limit=50;remember();pendingDraw=false;draw() })
  const focusInRenderedItems=()=>list.contains(document.activeElement)||tools.contains(document.activeElement)
  function readingAnchor(){
    if(!list.isConnected||window.scrollY<=0)return null
    const bounds=list.getBoundingClientRect(),top=window.visualViewport?.offsetTop||0
    if(bounds.top>=top||bounds.bottom<=top)return null
    const row=document.elementFromPoint(bounds.left+bounds.width/2,top+12)?.closest('.record-row')
    return row&&list.contains(row)?{row,top:row.getBoundingClientRect().top}:null
  }
  function redrawLive(){
    const anchor=readingAnchor();draw()
    if(!anchor)return
    const next=restoreRecord(anchor.row,ctx)
    if(next){const delta=next.getBoundingClientRect().top-anchor.top;if(Math.abs(delta)>1)window.scrollBy({top:delta,behavior:'instant'})}
  }
  root.addEventListener('focusout',()=>queueMicrotask(()=>{
    if(pendingDraw&&!ctx.signal?.aborted&&!focusInRenderedItems()){pendingDraw=false;redrawLive()}
  }))
  await read()
  return { node: root, refresh:tab==='events'?undefined:read, update(next) {
    if (tab === 'events') {
      const available=Array.isArray(next?.log)&&!next.gatewayOffline
      const nextRecords=available?ordered(activityRecords(next.log,tab).reverse()):[]
      if(available===reported&&JSON.stringify(records)===JSON.stringify(nextRecords))return
      const changed=available!==reported
      reported=available;records=nextRecords;updateIndex()
      if(changed&&!available){pendingDraw=false;draw();return}
      if(focusInRenderedItems())pendingDraw=true
      else {pendingDraw=false;redrawLive()}
    }
  } }
}
