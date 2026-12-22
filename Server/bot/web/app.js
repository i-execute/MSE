import {t} from './i18n.js'
import {h,icon,button,createOverlays} from './ui.js'
import {createClient,validDevices,eachPending} from './api.js'
import {startTelegram,getInitData,setDirty,setBackHandler,setSheetGestureActive,haptic} from './telegram.js'

const pages = {overview:()=>import('./overview.js'),access:()=>import('./access.js'),gateway:()=>import('./gateway.js'),activity:()=>import('./activity.js'),system:()=>import('./system.js')}
const labels = {overview:t.overview,access:t.access,gateway:t.gateway,activity:t.journal,system:t.system}
const byId = id => document.getElementById(id)
const main = byId('main'), gate = byId('gate'), nav = byId('nav'), reload = byId('refresh'), chip = byId('connection'), previous = byId('route-back')
const routeNotice=byId('route-notice'), syncNotice=byId('sync-notice')
const tabs = new Map(), memories = new Map(), stacks = new Map(), mutations = new Map()
const home = page => ({page,view:'home',params:{},scroll:0})
let needsRemount = false, readSerial = 0
let route = home('overview'), snapshot = null, version = 0, lifecycle = 0, mounted = null, current = null, refreshJob = null, starting = false, dirty = false, live = 'connecting', lastSeen = 0
const overlays = createOverlays(t,syncBack,setSheetGestureActive,haptic)
const client = createClient(t,{snapshot:accept,status(value){live=value;updateStatus()},expired(){resetView();presentGate('sessionExpired',true)}})
const aborted = () => new DOMException('Aborted','AbortError')
const isActive = signal => !signal.aborted && client.active
function touchDirty(value) {
  dirty=Boolean(value)
  setDirty(dirty || overlays.dirty)
  if(!dirty && needsRemount)queueMicrotask(reconcileAvailability)
}
function memory(page) {if(!memories.has(page))memories.set(page,new Map());return memories.get(page)}
function trail(page) {if(!stacks.has(page))stacks.set(page,[home(page)]);return stacks.get(page)}
function updateStatus() {
  const state = !navigator.onLine ? 'offline' : live
  chip.dataset.state = state
  chip.textContent = t[{connected:'dashboardLive',offline:'offlineShort',reconnecting:'reconnecting',connecting:'connecting',paused:'connectionLost'}[state]] || t.connecting
  chip.title = t.dashConnection
  chip.setAttribute('aria-label',t.dashConnection+': '+chip.textContent)
  chip.hidden = !client.active
}
function syncBack() {
  setDirty(dirty || overlays.dirty)
  const canBack = client.active && (overlays.active || trail(route.page).length>1 || route.view!=='home')
  const native = setBackHandler(canBack ? back : null)
  previous.hidden = !canBack || native || overlays.active
  if(needsRemount && client.active && !overlays.active && !dirty)queueMicrotask(reconcileAvailability)
}
function updateNav() {
  for(const [page,b] of tabs){if(page===route.page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')}
  syncBack()
}
function reconcileAvailability() {
  if(!needsRemount || !client.active || overlays.active || dirty || !current || route.page!=='gateway') return
  needsRemount=false
  route.scroll=window.scrollY
  void mount(route,false)
}
function accept(next) {
  if (!client.active || !next || typeof next!=='object' || (!Array.isArray(next.devices) && next.gatewayOffline!==true)) throw Error(t.invalidResponse)
  const old = snapshot
  snapshot = next;version++;lastSeen = Date.now();syncNotice.hidden=true
  let n=0
  eachPending(validDevices(next),()=>n++)
  const badge = tabs.get('access').querySelector('.tab-badge')
  badge.hidden = !n
  badge.textContent = n>99?'99+':String(n)
  if(old && Boolean(old.gatewayOffline)!==Boolean(next.gatewayOffline) && route.page==='gateway') {
    needsRemount=!needsRemount
    routeNotice.hidden=!(next.gatewayOffline && (dirty || overlays.active))
    if(next.gatewayOffline && overlays.active)overlays.toast(t.noGateway,'error')
  }
  if(mounted?.update && old) mounted.update(next,old)
  reconcileAvailability()
}
function refresh(afterWrite=false) {
  if(refreshJob && !afterWrite) return refreshJob
  const at=version, cycle=lifecycle, serial=++readSerial
  reload.setAttribute('aria-busy','true')
  const p=client.request('state').then(data=>{
    if(cycle!==lifecycle) throw aborted()
    if(at===version && serial===readSerial) accept(data)
    return snapshot
  }).catch(e=>{
    if(snapshot && client.active && cycle===lifecycle && at===version && serial===readSerial && e.name!=='AbortError')syncNotice.hidden=false
    throw e
  }).finally(()=>{if(refreshJob===p){refreshJob=null;reload.removeAttribute('aria-busy')}})
  refreshJob=p
  return p
}
function release() {
  routeNotice.hidden=true
  needsRemount=false
  current?.abort();current=null
  mounted?.dispose?.();mounted=null
  touchDirty(false)
}
function resetView() {
  lifecycle++;release();overlays.clear();snapshot=null;lastSeen=0;version=0;refreshJob=null;starting=false;live='connecting'
  for(const cache of memories.values()) cache.clear()
  memories.clear();stacks.clear();mutations.clear();route=home('overview')
  syncNotice.hidden=true;main.replaceChildren();main.hidden=true;nav.hidden=true;reload.hidden=true;chip.hidden=true;previous.hidden=true
  reload.removeAttribute('aria-busy');syncBack()
}
function presentGate(key,retry=false) {
  gate.hidden=false;gate.setAttribute('aria-busy',String(key==='checking'))
  const loading=key==='checking'
  gate.replaceChildren(loading?h('div',{class:'skeleton','aria-hidden':'true'}):icon(key==='sessionExpired'||key==='accessDenied'||key==='telegramOnly'?'lock':'warning',28),h('p',{class:'gate-message',text:t[key]||t.connectionFailed}))
  if(retry)gate.append(button(t.retry,()=>client.active?beginView():start(),{kind:'secondary',icon:'refresh'}))
}
function act(signal,action,args={},options={}) {
  if(!isActive(signal))return Promise.reject(aborted())
  if(mutations.has(action))return Promise.reject(Error(t.saving))
  const marker={};mutations.set(action,marker)
  return client.request(action,args,{signal}).then(async data=>{
    if(!isActive(signal))throw aborted()
    if(data.ok===false || data.saved===false || data.queued===false)throw Error(t.unavailable)
    if(data.ok!==true && data.saved!==true && data.queued!==true)throw Error(t.invalidResponse)
    if(options.refresh!==false) {
      try{await refresh(true)}catch(e){if(!isActive(signal))throw aborted();overlays.toast(e.message,'error')}
    }
    return data
  }).finally(()=>{if(mutations.get(action)===marker)mutations.delete(action)})
}
function scopedRequest(signal,action,args,options={}) {
  if(!isActive(signal))return Promise.reject(aborted())
  if(!options.signal || options.signal===signal)return client.request(action,args,{signal})
  const merged=new AbortController(), stop=()=>merged.abort()
  if(options.signal.aborted)stop()
  signal.addEventListener('abort',stop,{once:true});options.signal.addEventListener('abort',stop,{once:true})
  return client.request(action,args,{signal:merged.signal}).finally(()=>{signal.removeEventListener('abort',stop);options.signal.removeEventListener('abort',stop)})
}
function context(entry,signal) {
  return {t,route:entry,signal,cache:memory(entry.page),get state(){return snapshot},navigate:(...args)=>{if(isActive(signal))return navigate(...args)},back:()=>{if(isActive(signal))return back()},
    refresh:()=>isActive(signal)?refresh():Promise.reject(aborted()),request:(action,args,options)=>scopedRequest(signal,action,args,options),action:(name,args,options)=>act(signal,name,args,options),
    showSheet:spec=>isActive(signal)?overlays.showSheet(spec):()=>{},confirm:spec=>isActive(signal)?overlays.confirm(spec):Promise.resolve(false),setDirty:v=>{if(isActive(signal))touchDirty(v)},
    toast:(message,kind='info')=>{if(isActive(signal)){if(kind==='success'||kind==='error')haptic(kind);overlays.toast(message,kind)}}}
}
async function mount(entry,focus=true,preloaded=null) {
  release();route=entry
  const owner=new AbortController(), signal=owner.signal
  current=owner;updateNav()
  main.removeAttribute('data-loaded');main.dataset.page=entry.page;main.dataset.view=entry.view;main.setAttribute('aria-busy','true')
  main.replaceChildren(h('div',{class:'skeleton','aria-label':t.loadingPage,role:'status'}))
  const initial=version
  try {
    const mod=preloaded || await pages[entry.page]()
    if(!isActive(signal))return
    const result=await mod.render(context(entry,signal))
    if(!isActive(signal)){result?.dispose?.();return}
    const page=result instanceof Element?{node:result}:result
    if(!page || !(page.node instanceof Element)) throw Error(t.invalidResponse)
    mounted=page;main.replaceChildren(page.node);main.dataset.loaded='true'
    if(version!==initial && page.update)page.update(snapshot,snapshot)
    if(focus) main.focus({preventScroll:true})
    if(focus || entry.scroll)window.scrollTo(0,entry.scroll||0)
  } catch(e) {
    if(!isActive(signal))return
    main.replaceChildren(h('section',{class:'empty-state'},icon('warning'),h('h1',{text:labels[entry.page]}),h('p',{text:t.unavailable}),button(t.retry,()=>mount(entry))))
  } finally {if(current===owner)main.removeAttribute('aria-busy')}
}
async function allowExit() {
  if(!dirty) return true
  const keep=await overlays.confirm({title:t.discardTitle,message:t.discardMessage,confirmLabel:t.discard,danger:true})
  if(keep)touchDirty(false)
  return keep
}
async function navigate(page,view,params) {
  if(!client.active || !Object.hasOwn(pages,page) || overlays.active)return
  if(page===route.page && view===undefined && trail(page).length===1) {
    if(!dirty && !main.contains(document.activeElement))window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
    return
  }
  if(!await allowExit() || !client.active)return
  route.scroll=window.scrollY
  const stack=trail(page)
  if(view!==undefined) {
    const same=stack.at(-1), next={page,view:view||'home',params:params||{},scroll:0}
    if(next.view==='home') stack.splice(0,stack.length,next)
    else if(same.view===next.view && JSON.stringify(same.params)===JSON.stringify(next.params))stack[stack.length-1]=next
    else stack.push(next)
  } else if(page===route.page && stack.length>1)stack.splice(1)
  haptic('selection');await mount(stack.at(-1))
}
async function back() {
  if(overlays.back()||!client.active||!await allowExit())return
  const stack=trail(route.page)
  if(stack.length>1){stack.pop();haptic('light');await mount(stack.at(-1))}
}
async function beginView() {
  const at=lifecycle
  try {
    const [,bundle]=await Promise.all([refresh(),current?null:pages[route.page]().catch(()=>null)])
    if(at!==lifecycle||!client.active)return
    gate.hidden=true;main.hidden=false;nav.hidden=false;reload.hidden=false;chip.hidden=false;updateStatus()
    if(!current)await mount(trail(route.page).at(-1),false,bundle)
    client.sync()
  } catch(e){if(lifecycle===at && client.active)presentGate(e.code||'connectionFailed',true)}
}
async function start() {
  if(starting)return
  resetView();starting=true
  const at=lifecycle
  presentGate('checking')
  try {await client.login(getInitData());if(at===lifecycle)await beginView()}
  catch(e){if(at===lifecycle)presentGate(e.code||'connectionFailed',e.code!=='telegramOnly')}
  finally{if(at===lifecycle)starting=false}
}
function resume() {
  client.sync(!document.hidden && navigator.onLine)
  if(client.active && navigator.onLine && !document.hidden && Date.now()-lastSeen>30000)void refresh().catch(()=>{})
}
startTelegram();void start()
for(const page of Object.keys(pages)) {
  const b=h('button',{type:'button',class:'tab','data-page':page,onClick:()=>navigate(page)},h('span',{class:'tab-icon'},icon(page),page==='access'?h('span',{class:'tab-badge',hidden:true}):null),h('span',{class:'tab-label',text:labels[page]}))
  tabs.set(page,b);nav.append(b)
}
syncNotice.textContent=t.staleState
routeNotice.textContent=t.noGateway
nav.setAttribute('aria-label',t.primaryNavigation)
reload.append(icon('refresh'));reload.setAttribute('aria-label',t.refreshState)
previous.append(icon('back'));previous.setAttribute('aria-label',t.back);previous.addEventListener('click',back)
reload.addEventListener('click',async()=>{
  if(reload.hasAttribute('aria-busy'))return
  const entry=route, own=current
  client.sync(true)
  try {
    await refresh()
    if(route===entry && current===own && !dirty && !overlays.active) {
      if(mounted?.refresh) await mounted.refresh()
      else if(route.page==='system' && ['home','services','credentials','notifications','about'].includes(route.view) && !main.contains(document.activeElement)) {
        route.scroll=window.scrollY
        memory('system').delete('system-info');await mount(route,false)
      }
    }
    haptic('light')
  } catch(e){if(client.active)overlays.toast(e.message,'error')}
})
document.addEventListener('mse:action-error',e=>{if(client.active)overlays.toast(e.detail?.message||t.unavailable,'error')})
document.addEventListener('keydown',e=>{if(e.key==='Escape' && !overlays.active && trail(route.page).length>1){e.preventDefault();void back()}})
window.addEventListener('mse:telegram-ready',()=>{if(!client.active && !starting)void start()})
document.addEventListener('visibilitychange',resume);window.addEventListener('online',resume);window.addEventListener('offline',()=>{client.sync();updateStatus()})
window.addEventListener('pagehide',()=>{client.reset();resetView()})
window.addEventListener('pageshow',e=>{if(e.persisted)void start()})
