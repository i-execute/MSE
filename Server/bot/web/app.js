import {t} from './i18n.js'
import {h,icon,button,createTaskPages,createPendingDisplay,coreMark,loadingLine,statePanel} from './ui.js'
import {createClient,validDevices,eachPending} from './api.js'
import {startTelegram,surfaceVisible,getInitData,hasLaunchHint,expiredLaunchHint,canReturnToBot,returnToBot,setDirty,setBackHandler,haptic,toggleFullscreen} from './telegram.js'

const pages = {overview:()=>import('./overview.js'),access:()=>import('./access.js'),gateway:()=>import('./gateway.js'),activity:()=>import('./activity.js'),system:()=>import('./system.js')}
const labels = {overview:t.overview,access:t.access,gateway:t.gateway,activity:t.journal,system:t.system}
const byId = id => document.getElementById(id)
const appbar = byId('appbar'), main = byId('main'), gate = byId('gate'), nav = byId('nav'), reload = byId('refresh'), chip = byId('connection'), previous = byId('route-back')
const routeNotice=byId('route-notice'), syncNotice=byId('sync-notice'), pageStatus=byId('page-status')
const gateEmblem=byId('gate-emblem'), gateMessage=byId('gate-message'), gateActions=byId('gate-actions')
const fullscreen=byId('fullscreen'), fullscreenNote=byId('fullscreen-note')
const expandMark=icon('expand'), contractMark=icon('contract')
fullscreen.append(expandMark,contractMark)
fullscreen.addEventListener('click',toggleFullscreen)
function displayState({available,active,pending,failed}){
  fullscreen.hidden=!available
  fullscreen.setAttribute('aria-pressed',String(active))
  fullscreen.setAttribute('aria-label',active?t.exitFullscreen:t.enterFullscreen)
  fullscreen.title=active?t.exitFullscreen:t.enterFullscreen
  fullscreen.setAttribute('aria-disabled',String(pending))
  if(pending)fullscreen.setAttribute('aria-busy','true');else fullscreen.removeAttribute('aria-busy')
  expandMark.style.display=active?'none':''
  contractMark.style.display=active?'':'none'
  fullscreenNote.hidden=!failed
  fullscreenNote.textContent=failed?t.fullscreenUnavailable:''
}
function placeDisplay(inGate){
  const destination=inGate?byId('gate-controls'):reload.parentElement
  const retained=document.activeElement===fullscreen
  if(fullscreen.parentElement!==destination){
    if(inGate)destination.append(fullscreen);else reload.before(fullscreen)
    if(retained)fullscreen.focus({preventScroll:true})
  }
  const previous=inGate?gateMessage.parentElement:appbar
  if(previous.nextElementSibling!==fullscreenNote)previous.after(fullscreenNote)
}
const tabs = new Map(), memories = new Map(), stacks = new Map(), mutations = new Map()
const navMarker=h('span',{class:'tab-indicator','aria-hidden':'true'})
const home = page => ({page,view:'home',params:{},scroll:0})
let sdkWaitTimer=0, sdkFailed=false
let needsRemount = false, readSerial = 0
let route = home('overview'), snapshot = null, version = 0, lifecycle = 0, mounted = null, current = null, refreshJob = null, manualRefresh = null, starting = false, dirty = false, live = 'connecting', lastSeen = 0
const tasks = createTaskPages(t,syncBack,haptic)
const pendingUI=createPendingDisplay(()=>surfaceVisible() && gate.hidden && !main.hidden,()=>!snapshot?.gatewayOffline&&syncNotice.hidden&&live!=='offline'&&live!=='paused')
const client = createClient(t,{visible:surfaceVisible,snapshot:accept,status(value){live=value;updateStatus()},expired(){resetView();presentGate('sessionExpired',true)}})
const aborted = () => new DOMException('Aborted','AbortError')
const isActive = signal => !signal.aborted && client.active
function touchDirty(value) {
  dirty=Boolean(value)
  setDirty(dirty || tasks.dirty)
  if(!dirty && needsRemount)queueMicrotask(reconcileAvailability)
}
function memory(page) {if(!memories.has(page))memories.set(page,new Map());return memories.get(page)}
function trail(page) {if(!stacks.has(page))stacks.set(page,[home(page)]);return stacks.get(page)}
function updateStatus() {
  const state = !navigator.onLine ? 'offline' : live
  chip.dataset.state = state
  chip.textContent = t[{connected:'panelConnected',offline:'offlineShort',reconnecting:'reconnecting',connecting:'connecting',paused:'connectionLost'}[state]] || t.connecting
  chip.title = t.dashConnection
  chip.setAttribute('aria-label',t.dashConnection+': '+chip.textContent)
  chip.hidden = !client.active
  pendingUI.connection(client.active && (state==='connecting'||state==='reconnecting'))
}
function syncBack() {
  pendingUI.update()
  setDirty(dirty || tasks.dirty)
  const canBack = client.active && (tasks.active || trail(route.page).length>1 || route.view!=='home')
  const native = setBackHandler(canBack ? back : null)
  previous.hidden = !canBack || native || tasks.active
  if(needsRemount && client.active && !tasks.active && !dirty)queueMicrotask(reconcileAvailability)
}
function revealCurrentTab(){
  if(!document.documentElement.hasAttribute('data-compact-dock'))return
  const selected=nav.querySelector('[aria-current="page"]')
  if(!selected||!nav.getClientRects().length)return
  const tab=selected.getBoundingClientRect(),dock=nav.getBoundingClientRect()
  const delta=tab.left<dock.left?tab.left-dock.left:tab.right>dock.right?tab.right-dock.right:0
  if(delta)nav.scrollBy({left:delta,behavior:'instant'})
}
nav.addEventListener('mse:dock-resize',revealCurrentTab)
function updateNav() {
  for(const [page,b] of tabs){
    const selected=page===route.page
    b.classList.toggle('tab-current',selected)
    for(const part of b.querySelectorAll('.tab-icon,.tab-label'))part.classList.toggle('tab-part-current',selected)
    if(selected){b.setAttribute('aria-current','page');if(navMarker.parentNode!==b)b.append(navMarker)}
    else b.removeAttribute('aria-current')
  }
  revealCurrentTab();syncBack()
}
function pendingFormWrite() {
  if(!current)return false
  const names=route.page==='gateway'&&route.view==='home'?['quota','dumpQuota']:route.page==='system'&&route.view==='notifications'?['config']:[]
  return names.some(name=>mutations.get(name)?.signal===current.signal)
}
function reconcileAvailability() {
  if(!needsRemount || !client.active || tasks.active || dirty || pendingFormWrite() || !current || route.page!=='gateway') return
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
  if(badge.hidden!==!n)badge.hidden=!n
  const count=n>99?'99+':String(n)
  if(badge.textContent!==count)badge.textContent=count
  if(old && Boolean(old.gatewayOffline)!==Boolean(next.gatewayOffline) && route.page==='gateway') {
    needsRemount=!needsRemount
    routeNotice.hidden=!(next.gatewayOffline && (dirty || tasks.active))
    if(next.gatewayOffline && tasks.active)tasks.feedback(t.noGateway,'error',null,'route')
  }
  if(mounted?.update && old) mounted.update(next,old)
  if(tasks.revalidate())tasks.feedback(t.accessPermissionChanged,'info',null,'route')
  reconcileAvailability();pendingUI.update()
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
  }).finally(()=>{if(refreshJob===p){refreshJob=null;if(!manualRefresh)reload.removeAttribute('aria-busy')}})
  refreshJob=p
  return pendingUI.track(p)
}
function release() {
  tasks.clearFeedback(true);pageStatus.textContent='';routeNotice.hidden=true
  needsRemount=false
  current?.abort();current=null
  mounted?.dispose?.();mounted=null
  touchDirty(false)
}
function resetView() {
  clearTimeout(sdkWaitTimer);sdkWaitTimer=0
  pendingUI.reset()
  lifecycle++;release();tasks.clear();snapshot=null;lastSeen=0;version=0;refreshJob=null;manualRefresh=null;starting=false;live='connecting'
  for(const cache of memories.values()) cache.clear()
  memories.clear();stacks.clear();mutations.clear();route=home('overview')
  syncNotice.hidden=true;main.replaceChildren();main.hidden=true;nav.hidden=true;reload.hidden=true;chip.hidden=true;previous.hidden=true
  navMarker.remove()
  for(const b of tabs.values()){b.removeAttribute('aria-current');b.classList.remove('tab-current');for(const part of b.querySelectorAll('.tab-icon,.tab-label'))part.classList.remove('tab-part-current');const badge=b.querySelector('.tab-badge');if(badge){badge.hidden=true;badge.textContent=''}}
  chip.textContent='';chip.removeAttribute('aria-label');chip.removeAttribute('title');delete chip.dataset.state;
  reload.removeAttribute('aria-busy');syncBack()
}
function presentGate(key,retry=false) {
  const loading=key==='checking'||key==='loadingDashboard'
  gate.hidden=false;placeDisplay(true);appbar.hidden=true
  if(!gateEmblem.firstElementChild||gate.dataset.busy!==String(loading))gateEmblem.replaceChildren(coreMark('gate-mark',112,loading))
  const reopen=(key==='sessionExpired'||key==='accessDenied')&&expiredLaunchHint()
  gate.dataset.busy=String(loading);gateMessage.textContent=reopen?t.freshLaunchNeeded:t[key]||t.connectionFailed
  gateActions.replaceChildren();gateActions.hidden=reopen?!canReturnToBot():!retry
  if(reopen){
    if(canReturnToBot())gateActions.append(button(t.returnToBot,()=>returnToBot(),{kind:'secondary',icon:'back'}))
  }else if(retry)gateActions.append(button(t.retry,()=>key==='telegramNotReady'?location.reload():client.active?beginView():start(),{kind:'secondary',icon:'refresh'}))
}
function act(signal,action,args={},options={}) {
  if(!isActive(signal))return Promise.reject(aborted())
  if(mutations.has(action))return Promise.reject(Error(t.saving))
  const marker={signal};mutations.set(action,marker)
  return client.request(action,args,{signal}).then(async data=>{
    if(!isActive(signal))throw aborted()
    if(data.ok===false || data.saved===false || data.queued===false)throw Error(t.unavailable)
    if((action==='service'||action==='update')&&data.queued!==true)throw Error(t.invalidResponse)
    if(action==='config'&&data.saved!==true)throw Error(t.invalidResponse)
    if(data.ok!==true && data.saved!==true && data.queued!==true)throw Error(t.invalidResponse)
    if(options.refresh!==false) {
      try{await refresh(true)}catch(e){if(!isActive(signal))throw aborted();tasks.feedback(e.message,'error',null,'route')}
    }
    return data
  }).finally(()=>{if(mutations.get(action)===marker){mutations.delete(action);if(needsRemount)queueMicrotask(reconcileAvailability)}})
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
  return {t,route:entry,signal,cache:memory(entry.page),get state(){return snapshot},navigate:(...args)=>{if(isActive(signal))return navigate(...args)},back:async receipt=>{if(!isActive(signal))return;await back();if(receipt&&client.active&&main.dataset.loaded==='true')tasks.feedback(receipt,'success',null,'route')},
    refresh:()=>isActive(signal)?refresh():Promise.reject(aborted()),request:(action,args,options)=>pendingUI.track(scopedRequest(signal,action,args,options),signal),action:(name,args,options)=>pendingUI.track(act(signal,name,args,options),signal),
    openPage:spec=>isActive(signal)?tasks.openPage(spec):()=>{},confirm:spec=>{if(!isActive(signal))return Promise.resolve(false);const at=snapshot?.accessGeneration;return tasks.confirm(entry.page==='access'?{...spec,validWhile:()=>!!snapshot&&!snapshot.gatewayOffline&&snapshot.accessGeneration===at}:spec)},setDirty:v=>{if(isActive(signal))touchDirty(v)},
    feedback:(message,kind='info',source,mode)=>{if(isActive(signal)){if(kind==='success'||kind==='error')haptic(kind);tasks.feedback(message,kind,source,mode)}}}
}
async function mount(entry,focus=true,preloaded=null) {
  release();route=entry
  const owner=new AbortController(), signal=owner.signal
  current=owner;updateNav()
  main.removeAttribute('data-loaded');main.dataset.page=entry.page;main.dataset.view=entry.view;main.setAttribute('aria-busy','true')
  main.replaceChildren(h('h1',{class:'sr-only'},t.loadingPage),loadingLine(t.loadingPage,()=>{pageStatus.textContent=t.loadingPage}))
  const origin=document.activeElement, initial=version
  try {
    const mod=preloaded || await pages[entry.page]()
    if(!isActive(signal))return
    const result=await mod.render(context(entry,signal))
    if(!isActive(signal)){result?.dispose?.();return}
    const page=result instanceof Element?{node:result}:result
    if(!page || !(page.node instanceof Element)) throw Error(t.invalidResponse)
    mounted=page;main.replaceChildren(page.node);main.dataset.loaded='true'
    if(version!==initial && page.update)page.update(snapshot,snapshot)
    const untouched=document.activeElement===origin||document.activeElement===document.body
    if(focus&&untouched) main.focus({preventScroll:true})
    if(untouched&&(focus||entry.scroll))window.scrollTo(0,entry.scroll||0)
  } catch(e) {
    if(!isActive(signal))return
    main.replaceChildren(statePanel({symbol:'warning',tone:'problem',level:'h1',title:labels[entry.page],message:t.unavailable,actions:button(t.retry,()=>mount(entry))}))
  } finally {if(current===owner){main.removeAttribute('aria-busy');pageStatus.textContent='';pendingUI.update()}}
}
async function allowExit() {
  if(pendingFormWrite()){tasks.feedback(t.settingsAlreadySent,'info',main.querySelector('form button[aria-busy=true]'),'line');return false}
  if(!dirty) return true
  const keep=await tasks.confirm({title:t.discardTitle,message:t.discardMessage,confirmLabel:t.discard,danger:true})
  if(keep)touchDirty(false)
  return keep
}
async function navigate(page,view,params) {
  if(!client.active||!Object.hasOwn(pages,page))return
  const sequence=lifecycle
  if(tasks.active&&!await tasks.leave())return
  if(sequence!==lifecycle||!client.active)return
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
  if(tasks.back()||!client.active||!await allowExit())return
  const stack=trail(route.page)
  if(stack.length>1){stack.pop();haptic('light');await mount(stack.at(-1))}
}
async function beginView() {
  const at=lifecycle
  presentGate('loadingDashboard')
  try {
    const [,bundle]=await Promise.all([refresh(),current?null:pages[route.page]().catch(()=>null)])
    if(at!==lifecycle||!client.active)return
    appbar.hidden=false;placeDisplay(false);gate.hidden=true;gateEmblem.replaceChildren();gateActions.replaceChildren();gateMessage.textContent='';main.hidden=false;nav.hidden=false;reload.hidden=false;chip.hidden=false;updateStatus()
    if(!current)await mount(trail(route.page).at(-1),false,bundle)
    client.sync()
  } catch(e){if(lifecycle===at && client.active)presentGate(e.code||'connectionFailed',true)}
}
async function start() {
  if(starting)return
  resetView();starting=true
  const at=lifecycle
  const initData=getInitData()
  if(!initData&&hasLaunchHint()&&!window.Telegram?.WebApp){
    starting=false;presentGate(sdkFailed?'telegramNotReady':'waitingTelegram',sdkFailed)
    if(!sdkFailed)sdkWaitTimer=setTimeout(()=>{if(at===lifecycle&&!client.active&&!getInitData())presentGate('telegramNotReady',true)},6000)
    return
  }
  presentGate(initData?'checking':'telegramOnly')
  try {await client.login(initData);if(at===lifecycle)await beginView()}
  catch(e){if(at===lifecycle)presentGate(e.code||'connectionFailed',e.code!=='telegramOnly')}
  finally{if(at===lifecycle)starting=false}
}
function resume() {
  pendingUI.update()
  client.sync(surfaceVisible() && navigator.onLine)
  if(client.active && navigator.onLine && surfaceVisible() && Date.now()-lastSeen>30000)void refresh().catch(()=>{})
}
byId('telegram-sdk')?.addEventListener('error',()=>{
  sdkFailed=true
  if(hasLaunchHint()&&!client.active&&!getInitData()){clearTimeout(sdkWaitTimer);presentGate('telegramNotReady',true)}
})
byId('telegram-sdk')?.addEventListener('load',()=>{
  if(hasLaunchHint()&&!client.active&&!getInitData()&&window.Telegram?.WebApp){clearTimeout(sdkWaitTimer);presentGate('telegramOnly')}
})
startTelegram(displayState);void start()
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
  if(!client.active||manualRefresh||refreshJob)return
  const operation={};manualRefresh=operation;reload.setAttribute('aria-busy','true')
  const entry=route,own=current
  client.sync(true)
  try {
    await refresh()
    if(route===entry && current===own && !dirty && !tasks.active && !pendingFormWrite()) {
      if(mounted?.refresh){if(await mounted.refresh()===false)return}
      else if(route.page==='system' && ['home','services','credentials','notifications','about'].includes(route.view) && !main.contains(document.activeElement)) {
        route.scroll=window.scrollY
        memory('system').delete('system-info');await mount(route,false)
      }
    }
    if(manualRefresh===operation&&client.active&&route===entry&&syncNotice.hidden)tasks.feedback(t.refreshDone,'success',reload,'check')
    haptic('light')
  }catch(e){if(manualRefresh===operation&&client.active&&route===entry)tasks.feedback(e.message,'error',null,'route')}
  finally{if(manualRefresh===operation){manualRefresh=null;if(!refreshJob)reload.removeAttribute('aria-busy');pendingUI.update()}}
})
document.addEventListener('mse:local-wait',pendingUI.update)
document.addEventListener('mse:action-error',e=>{if(client.active)tasks.feedback(e.detail?.message||t.unavailable,'error',e.target)})
document.addEventListener('keydown',e=>{if(e.key==='Escape' && (tasks.active || trail(route.page).length>1)){e.preventDefault();void back()}})
window.addEventListener('mse:telegram-ready',()=>{if(!client.active && !starting)void start()})
window.addEventListener('mse:host-visibility',resume);document.addEventListener('visibilitychange',resume);window.addEventListener('online',resume);window.addEventListener('offline',()=>{client.sync();updateStatus()})
window.addEventListener('pagehide',()=>{client.reset();resetView()})
window.addEventListener('pageshow',e=>{if(e.persisted)void start()})
