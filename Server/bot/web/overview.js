import { h, icon, button } from './ui.js'
import { haptic } from './telegram.js'
import { validDevices, accountList, eachPending } from './api.js'
export { validDevices, accountList }

const integers = new Intl.NumberFormat('en')
const svgNs = 'http://www.w3.org/2000/svg'
const validCount = n => Number.isSafeInteger(n) && n >= 0
export const numberText = n => validCount(n) ? integers.format(n) : null
export const phrase = (text, args) => text.replace(/\{(\w+)\}/g, (_, key) => String(args[key] ?? ''))
export const accessStatus = value => ['active', 'pending', 'revoked','expired'].includes(value) ? value : 'unknown'
export const deviceStatus = device => device.banned ? 'revoked' : accessStatus(device.status)
export const deviceName = (device, t) => (typeof device.deviceName === 'string' && device.deviceName.trim()) || device.deviceId || t.accessUnnamed
export function pendingList(devices) {
  const rows=[]
  eachPending(devices,(device,account)=>rows.push({device,account}))
  return rows
}
export const queueTitle = (length,t) => length === 1 ? t.usagePendingOne : phrase(t.usagePendingMany, {count:integers.format(length)})
export const sectionTitle = label => h('div',{class:'section-heading'},h('h2',{class:'section-title',text:label}))
export const setAttr = (node,key,value) => { if(node.getAttribute(key)!==value)node.setAttribute(key,value) }
export const setHidden = (node,value) => node.toggleAttribute('hidden',Boolean(value))
export const setText = (node,value) => { if (node.textContent !== value) node.textContent = value }
export function unavailablePanel(ctx, message) {
  return h('section',{class:'empty-state'},icon('offline',26),h('h2',{text:ctx.t.usageGatewayUnavailable}),message && h('p',{text:message}),h('div',{class:'actions'},button(ctx.t.accessRetry,() => ctx.refresh(),{icon:'refresh'}),button(ctx.t.usageSystemLink,() => ctx.navigate('system','diagnostics'),{kind:'quiet',icon:'diagnostics'})))
}
function chartSvg() {
  const svg = document.createElementNS(svgNs,'svg')
  for(const [k,v] of Object.entries({class:'chart-track',viewBox:'0 0 100 2',preserveAspectRatio:'none','aria-hidden':'true',focusable:'false'})) svg.setAttribute(k,v)
  const make = cls => {
    const rect = document.createElementNS(svgNs,'rect')
    rect.setAttribute('class',cls); rect.setAttribute('height','2'); rect.setAttribute('rx','0.5')
    svg.append(rect); return rect
  }
  make('chart-rail').setAttribute('width','100')
  return {svg,fill:make('chart-fill')}
}
function chartRow(id,ctx) {
  const title = h('bdi',{dir:'auto'}),count = h('span',{class:'technical',dir:'ltr'})
  const {svg,fill} = chartSvg()
  const node = h('button',{type:'button',class:'chart-row',onClick:()=>ctx.navigate('access','device',{id})},h('span',{class:'chart-label'},title,count),svg)
  return {node,patch(d,value,max){
    setText(title,deviceName(d,ctx.t)); setText(count,integers.format(value))
    const width=String(Math.round(value/max*10000)/100)
    if(fill.getAttribute('width')!==width) fill.setAttribute('width',width)
  }}
}
export function orderNodes(parent,nodes,fallback) {
  const active=parent.contains(document.activeElement)?document.activeElement:null
  const previous=active ? [...parent.children].findIndex(child=>child.contains(active)) : -1
  let cursor=parent.firstChild
  for(const node of nodes) {
    if(node === cursor) cursor = cursor.nextSibling
    else parent.insertBefore(node,cursor)
  }
  while(cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next }
  if(active && document.activeElement!==active) {
    const next=parent.contains(active)?active:nodes[Math.min(previous,nodes.length-1)]||fallback
    next?.focus({preventScroll:true})
  }
}
export function render(ctx) {
  const {t}=ctx
  const health=h('button',{type:'button',class:'overview-health',onClick:()=>ctx.navigate('gateway','home')},icon('check',15),h('span',{text:t.usageGatewayResponding}))
  const node=h('div',{class:'page overview-page'},h('header',{class:'overview-heading'},h('h1',{text:t.overview}),health))
  const unavailable = unavailablePanel(ctx,t.accessOfflineHint)
  const body = h('div',{class:'overview-content'})
  const metric = h('strong',{class:'hero-value'})
  const caption = h('p',{class:'hero-caption'})
  const today = button(t.usageToday,()=>select('day'),{kind:'quiet'})
  const lifetime = button(t.usageLifetime,()=>select('all'),{kind:'quiet'})
  const periods = h('div',{class:'segmented',role:'group','aria-label':t.usageBreakdownLabel},lifetime,today)
  const hero = h('section',{class:'hero'},h('div',{class:'hero-heading'},h('h2',{class:'eyebrow',text:t.usageLabel}),periods),metric,caption)
  const pendingText=h('span',{class:'row-title'})
  const pendingButton=h('button',{type:'button',class:'list-row queue-callout',onClick:()=>ctx.navigate('access','pending')},h('span',{class:'row-icon'},icon('clock')),h('span',{class:'row-main'},pendingText,h('span',{class:'row-meta',text:t.usageReview})),icon('chevron'))
  const chart=h('div',{class:'usage-chart list',role:'group','aria-label':t.usageDescription})
  const chartEmpty=h('p',{class:'empty-state'})
  const directory=button(t.usageShowDevices,()=>ctx.navigate('access','home'),{kind:'quiet',icon:'access'})
  const rankNote=h('p'), knownNote=h('p'), scaleNote=h('p',{text:t.usageRelativeBars})
  const chartNotes=h('div',{class:'chart-notes row-meta'},rankNote,knownNote,scaleNote)
  const distribution=h('section',{class:'section'},sectionTitle(t.usageByDevice),chart,chartEmpty,chartNotes,directory)
  const deviceStats=['active','pending','revoked'].map(key=>({key,label:t[key],value:h('strong',{class:'metric-value'})}))
  const strip=h('div',{class:'metric-strip'},...deviceStats.map(({key,label,value})=>h('button',{type:'button',class:'metric',onClick:()=>ctx.navigate('access','home',{filter:key})},value,h('span',{class:'metric-label',text:label}))))
  const unknownNote=h('p',{class:'row-meta'})
  const modelText=h('span',{class:'row-meta'})
  const modelLine=h('button',{type:'button',class:'list-row',onClick:()=>ctx.navigate('gateway','home')},h('span',{class:'row-icon'},icon('model')),h('span',{class:'row-main'},h('span',{class:'row-title',text:t.currentModel}),modelText),icon('chevron'))
  const diagnostics=button(t.diagnostics,()=>ctx.navigate('system','diagnostics'),{kind:'quiet',icon:'diagnostics'})
  body.append(hero,pendingButton,distribution,h('section',{class:'section'},sectionTitle(t.usageDeviceCounts),strip,unknownNote),h('section',{class:'section'},sectionTitle(t.usagePanel),h('div',{class:'list'},modelLine),h('div',{class:'actions'},diagnostics)))
  node.append(body,unavailable)
  const rows=new Map()
  let selected=ctx.cache.get('usage-range') === 'day' ? 'day':'all'
  let current=ctx.state
  function select(period) {
    if(selected===period)return
    haptic('selection');selected=period; ctx.cache.set('usage-range',period); update(current)
  }
  function update(state) {
    current=state
    const devices=validDevices(state)
    setHidden(body,!devices);setHidden(health,!devices);setHidden(unavailable,!!devices)
    if(!devices) { chart.replaceChildren(); rows.clear(); return }
    setAttr(today,'aria-pressed',String(selected==='day'));setAttr(lifetime,'aria-pressed',String(selected==='all'))
    const field=selected==='day'?'quotaUsed':'requests'
    const ranked=devices.filter(d=>validCount(d[field]))
    const total=ranked.reduce((acc,d)=>acc+d[field],0)
    const complete=ranked.length===devices.length && validCount(total)
    setAttr(metric,'data-format',!complete?'unavailable':total>=1000000000000?'extended':total>=100000000?'long':'number')
    setText(metric,complete?integers.format(total):t.accessUnknown)
    setText(caption,complete?(selected==='day'?t.usageScopeDay:t.usageScopeAll):t.usageUnavailable)
    const pending=pendingList(devices).length
    setText(pendingText,queueTitle(pending,t)); setHidden(pendingButton,!pending)
    const counts=new Map()
    for(const d of devices) counts.set(deviceStatus(d),(counts.get(deviceStatus(d))||0)+1)
    deviceStats.forEach(({key,value})=>setText(value,integers.format(counts.get(key)||0)))
    const unknown=counts.get('unknown')||0
    setHidden(unknownNote,!unknown);setText(unknownNote,unknown?phrase(t.usageUnknownDevices,{count:integers.format(unknown)}):'')
    const positive=ranked.filter(d=>d[field]>0).sort((a,b)=>b[field]-a[field] || deviceName(a,t).localeCompare(deviceName(b,t)) || a.deviceId.localeCompare(b.deviceId))
    const visible=positive.slice(0,5), max=visible[0]?.[field]||1
    setHidden(rankNote,positive.length<=visible.length)
    setText(rankNote,rankNote.hidden?'':phrase(t.usageRankedDevices,{shown:integers.format(visible.length),total:integers.format(positive.length)}))
    setHidden(knownNote,ranked.length===devices.length)
    setText(knownNote,knownNote.hidden?'':phrase(t.usageKnownDevices,{known:integers.format(ranked.length),total:integers.format(devices.length)}))
    setHidden(scaleNote,visible.length<2)
    setHidden(chartNotes,rankNote.hidden && knownNote.hidden && scaleNote.hidden)
    const keys=new Set(visible.map(d=>d.deviceId))
    for(const [id] of rows) if(!keys.has(id)) rows.delete(id)
    orderNodes(chart,visible.map(d=>{ let r=rows.get(d.deviceId); if(!r) {r=chartRow(d.deviceId,ctx);rows.set(d.deviceId,r)} r.patch(d,d[field],max);return r.node }),selected==='day'?today:lifetime)
    setHidden(chart,!visible.length);setHidden(chartEmpty,!!visible.length)
    setText(chartEmpty,!devices.length?t.usageNoDevices:!complete?t.usageUnavailable:selected==='day'?t.usageNoRequestsDay:t.usageNoRequests)
    setHidden(directory,devices.length===0)
    setText(modelText,state.model||t.noModel)
  }
  update(current)
  return {node,update}
}
