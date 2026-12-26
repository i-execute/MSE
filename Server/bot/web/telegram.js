const root = document.documentElement
const sides = ['top', 'right', 'bottom', 'left']
let stop = null
let goBack = null
let registeredBack = null
let dirty = false
let toggleDisplay = null
let nativeActive = true

export function surfaceVisible(){return nativeActive&&!document.hidden}

function host() {
  return window.Telegram?.WebApp || null
}

function version(app, minimum) {
  if (!app) return false
  if (typeof app.isVersionAtLeast === 'function') {
    try { return Boolean(app.isVersionAtLeast(minimum)) } catch {}
  }
  const parse = (value) => typeof value === 'string' && /^\d+(?:\.\d+)*$/.test(value) ? value.split('.').map(Number) : []
  const current = parse(app.version)
  const target = parse(minimum)
  if (!current.length) return false
  for (let i = 0; i < Math.max(current.length, target.length); i++) {
    const diff = (current[i] || 0) - (target[i] || 0)
    if (diff) return diff > 0
  }
  return true
}

function call(object, method, ...args) {
  if (typeof object?.[method] !== 'function') return false
  try { object[method](...args); return true } catch { return false }
}

function px(name, value) {
  if (!Number.isFinite(value) || value < 0) {
    if (root.style.getPropertyValue(name)) root.style.removeProperty(name)
    return
  }
  const result = Math.round(value * 100) / 100 + 'px'
  if (root.style.getPropertyValue(name) !== result) root.style.setProperty(name, result)
}

function chrome(app) {
  if (version(app, '6.1')) {
    call(app, 'setHeaderColor', version(app, '6.9') ? '#000000' : 'bg_color')
    call(app, 'setBackgroundColor', '#000000')
  }
  if (version(app, '7.10')) call(app, 'setBottomBarColor', '#000000')
}

function editor(el) {
  if (!el || el.disabled || el.readOnly) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true
  return el.tagName === 'INPUT' && ['text', 'email', 'password', 'search', 'tel', 'url', 'number'].includes(el.type)
}

function dispatchBack() {
  if (typeof goBack === 'function') goBack()
}

export function hasLaunchHint(){return /(?:^|[#&?])tgWebApp(?:Platform|Version|Data)=/.test(location.hash)}

export function getInitData() {
  const data = host()?.initData
  return typeof data === 'string' && data.trim() ? data : ''
}

export function expiredLaunchHint(){
  const at=new URLSearchParams(getInitData()).get('auth_date')
  return typeof at==='string'&&/^\d{1,12}$/.test(at)&&Date.now()/1000-Number(at)>=900
}
export function canReturnToBot(){return Boolean(getInitData())&&typeof host()?.close==='function'}
export function returnToBot(){return canReturnToBot()&&call(host(),'close')}

export function supportsBack() {
  const app = host()
  return Boolean(version(app, '6.1') && ['onClick', 'offClick', 'show', 'hide'].every((name) => typeof app.BackButton?.[name] === 'function'))
}

export function setBackHandler(handler) {
  goBack = typeof handler === 'function' ? handler : null
  if (!stop || !supportsBack()) return false
  const back = host().BackButton
  if (goBack) {
    if (registeredBack !== back) {
      if (registeredBack) call(registeredBack, 'offClick', dispatchBack)
      registeredBack = null
      if (!call(back, 'onClick', dispatchBack)) return false
      registeredBack = back
    }
    return call(back, 'show')
  }
  if (registeredBack) call(registeredBack, 'offClick', dispatchBack)
  registeredBack = null
  return call(back, 'hide')
}

export function setDirty(value) {
  const next = Boolean(value)
  if (dirty === next) return
  dirty = next
  const app = host()
  if (stop && version(app, '6.2')) call(app, next ? 'enableClosingConfirmation' : 'disableClosingConfirmation')
}

export function haptic(kind) {
  const app = host()
  if (!version(app, '6.1')) return
  if (kind === 'selection') call(app.HapticFeedback, 'selectionChanged')
  else if (kind === 'light') call(app.HapticFeedback, 'impactOccurred', 'light')
  else if (['error', 'success', 'warning'].includes(kind)) call(app.HapticFeedback, 'notificationOccurred', kind)
}

export function toggleFullscreen() { toggleDisplay?.() }

export function startTelegram(onDisplay=()=>{}) {
  if (stop) return stop
  let app = null
  const viewport = window.visualViewport
  const handles = []
  let frame = 0, swipesOwned=false, firstDisplay=true
  let pending=false, automatic=false, failed=false, active=false, displayTimer=0, displayCycle=0, previous=''
  function displayMode(){
    if(app)return version(app,'8.0')&&typeof app.requestFullscreen==='function'&&typeof app.exitFullscreen==='function'&&typeof app.onEvent==='function'&&typeof app.offEvent==='function'?'telegram':''
    return !hasLaunchHint()&&document.fullscreenEnabled===true&&typeof root.requestFullscreen==='function'&&typeof document.exitFullscreen==='function'?'browser':''
  }
  function readDisplay(){
    const mode=displayMode()
    active=mode==='telegram'?app.isFullscreen===true:mode==='browser'&&Boolean(document.fullscreenElement)
  }
  function display(){
    const mode=displayMode()
    const android=app?['android','android_x'].includes(app.platform):/Android/i.test(navigator.userAgent)
    root.toggleAttribute('data-display-fullscreen',active)
    root.toggleAttribute('data-android-fullscreen',active&&android)
    const state={available:Boolean(mode),active,pending,failed}
    const stamp=JSON.stringify(state)
    if(stamp!==previous){previous=stamp;onDisplay(state)}
  }
  function settleDisplay(problem=false){
    clearTimeout(displayTimer);displayTimer=0;++displayCycle
    pending=false;failed=problem&&!automatic;automatic=false;display();resize()
  }
  function toggle(auto=false){
    const mode=displayMode()
    if(!mode||pending||(auto&&(mode!=='telegram'||active)))return
    const cycle=++displayCycle
    automatic=auto;pending=true;failed=false;display()
    displayTimer=setTimeout(()=>{if(cycle===displayCycle)settleDisplay(true)},4500)
    try{
      if(mode==='telegram')app[active?'exitFullscreen':'requestFullscreen']()
      else Promise.resolve(document.fullscreenElement?document.exitFullscreen():root.requestFullscreen()).catch(()=>{if(cycle===displayCycle)settleDisplay(true)})
    }catch{if(cycle===displayCycle)settleDisplay(true)}
  }
  const initialDisplay=()=>{if(app&&firstDisplay&&surfaceVisible()){firstDisplay=false;toggle(true)}}
  function activity(next){
    if(nativeActive===next)return
    nativeActive=next
    if(next)initialDisplay()
    window.dispatchEvent(new Event('mse:host-visibility'))
  }
  let revealFrame = 0, revealTimer = 0, pointerFocus = false
  let baseline = viewport?.height || window.innerHeight
  const hostHeight = () => Number.isFinite(app?.viewportHeight) && app.viewportHeight > 0 ? app.viewportHeight : Infinity
  let width = window.innerWidth
  const geometry = () => {
    frame = 0
    const focus = editor(document.activeElement)
    const visual = viewport?.height
    const layout = window.innerHeight
    const changedWidth = Math.abs(width - window.innerWidth) > 2
    if (version(app, '8.0')) {
      for (const side of sides) {
        px('--mse-system-inset-' + side, app.safeAreaInset?.[side])
        px('--mse-content-inset-' + side, app.contentSafeAreaInset?.[side])
      }
    }
    const stable=Number.isFinite(app?.viewportStableHeight) && app.viewportStableHeight>0 ? app.viewportStableHeight : null
    px('--mse-stable-height',stable)
    px('--mse-host-occlusion',stable===null?null:Math.max(0,layout-stable))
    const visible = visual || layout
    const displayHeight=Math.min(layout,(viewport?.scale||1)<=1.01?visible:layout,hostHeight())
    if(changedWidth){width=window.innerWidth;baseline=displayHeight}
    px('--mse-visible-height',displayHeight)
    root.toggleAttribute('data-short-display',displayHeight<=430)
    const widthInTextUnits=window.innerWidth/(parseFloat(getComputedStyle(root).fontSize)||16)
    const dense=window.innerWidth<1120&&((displayHeight<=430&&widthInTextUnits<18.5)||(displayHeight<=700&&widthInTextUnits<9))
    const changedDock=dense!==root.hasAttribute('data-compact-dock')
    root.toggleAttribute('data-compact-dock',dense)
    if(changedDock&&dense)document.getElementById('nav')?.dispatchEvent(new Event('mse:dock-resize'))
    if (!focus && (!root.hasAttribute('data-keyboard-open') || displayHeight >= baseline - 64)) baseline = displayHeight
    const missing = baseline - displayHeight
    const open = focus && (viewport?.scale || 1) <= 1.01 && missing > Math.max(72, baseline * 0.13)
    root.toggleAttribute('data-keyboard-open', open)
    px('--mse-editor-height', open ? displayHeight : null)
    px('--mse-editor-offset', open ? viewport?.offsetTop || 0 : null)
    px('--mse-editor-inset', open ? Math.max(0,layout-displayHeight-(viewport?.offsetTop||0)) : null)
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(geometry) }
  const revealFocused = target => {
    if (!target || target !== document.activeElement || !target.isConnected || !target.closest('main') || !target.matches('button,input,select,textarea,a[href],summary,[contenteditable=true]')) return
    const rect=target.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const viewportTop=viewport?.offsetTop||0, nav=document.getElementById('nav')
    const safeTop=root.hasAttribute('data-display-fullscreen')?parseFloat(getComputedStyle(document.getElementById('shell')).paddingTop)||0:0
    const top=viewportTop+safeTop
    const dock=nav?.getClientRects().length&&getComputedStyle(nav).position==='fixed'?nav.getBoundingClientRect().top:Infinity
    const bottom=Math.min(viewportTop+(viewport?.height||window.innerHeight),hostHeight(),dock)
    const margin=6
    let delta=0
    if(rect.height+margin*2>bottom-top || rect.top<top+margin)delta=rect.top-top-margin
    else if(rect.bottom>bottom-margin)delta=rect.bottom-bottom+margin
    if(Math.abs(delta)>1)window.scrollBy({top:delta,behavior:'instant'})
  }
  const scheduleReveal = () => {
    const target=document.activeElement
    cancelAnimationFrame(revealFrame);clearTimeout(revealTimer)
    revealFrame=requestAnimationFrame(()=>{revealFrame=0;revealFocused(target)})
    revealTimer=setTimeout(()=>{revealTimer=0;revealFocused(target)},100)
  }
  const resize = () => { schedule(); if(editor(document.activeElement))scheduleReveal() }
  const settledResize = () => {
    if(frame)cancelAnimationFrame(frame)
    geometry();if(editor(document.activeElement))scheduleReveal()
  }

  const listen = (target, event, fn, capture = false) => {
    if (!target) return
    target.addEventListener(event, fn, { passive: true, capture })
    handles.push(() => target.removeEventListener(event, fn, capture))
  }
  const onHost = (name, fn) => {
    if (typeof app?.offEvent === 'function' && call(app, 'onEvent', name, fn)) handles.push(() => call(app, 'offEvent', name, fn))
  }
  const disposeBridge = () => {
    if (stop !== disposeBridge) return
    if (frame) cancelAnimationFrame(frame)
    clearTimeout(displayTimer);++displayCycle;toggleDisplay=null;nativeActive=true
    if(swipesOwned)call(app,'enableVerticalSwipes')
    root.removeAttribute('data-display-fullscreen');root.removeAttribute('data-android-fullscreen');root.removeAttribute('data-short-display');root.removeAttribute('data-compact-dock')
    cancelAnimationFrame(revealFrame);clearTimeout(revealTimer)
    for (const dispose of handles) dispose()
    setBackHandler(null)
    setDirty(false)
    for (const side of sides) {
      px('--mse-system-inset-' + side, null)
      px('--mse-content-inset-' + side, null)
    }
    for (const name of ['--mse-stable-height', '--mse-host-occlusion', '--mse-visible-height', '--mse-editor-height', '--mse-editor-offset', '--mse-editor-inset']) px(name, null)
    root.removeAttribute('data-keyboard-open')
    stop = null
  }
  stop = disposeBridge
  toggleDisplay=toggle
  const dock=document.getElementById('nav')
  if(dock&&typeof ResizeObserver==='function'){const observer=new ResizeObserver(schedule);observer.observe(dock);handles.push(()=>observer.disconnect())}
  listen(document,'visibilitychange',initialDisplay)
  listen(document,'fullscreenchange',()=>{if(!app){readDisplay();settleDisplay()}})
  listen(document,'fullscreenerror',()=>{if(!app&&pending)settleDisplay(true)})
  listen(window, 'resize', resize)
  listen(viewport, 'resize', resize)
  listen(viewport, 'scroll', schedule)
  listen(document,'pointerdown',()=>{pointerFocus=true;cancelAnimationFrame(revealFrame);clearTimeout(revealTimer)},true)
  listen(document,'keydown',()=>{pointerFocus=false},true)
  listen(document, 'focusin', () => { schedule();if(!pointerFocus||editor(document.activeElement))scheduleReveal() })
  listen(document, 'keyup', event => { if(event.key==='Tab')scheduleReveal() })
  listen(document, 'focusout', schedule)
  const attach = (late = false) => {
    if (app || !getInitData() || !(app = host())) return
    onHost('themeChanged', () => chrome(app))
    onHost('viewportChanged',event=>event?.isStateStable===false?resize():settledResize())
    if (version(app, '8.0')){
      nativeActive=app.isActive!==false
      onHost('activated',()=>activity(true));onHost('deactivated',()=>activity(false))
      for (const event of ['safeAreaChanged','contentSafeAreaChanged']) onHost(event,settledResize)
      onHost('fullscreenChanged',()=>{readDisplay();settleDisplay();settledResize()})
      onHost('fullscreenFailed',()=>{if(pending)settleDisplay(true)})
    }
    if (version(app,'7.7')&&app.isVerticalSwipesEnabled!==false)swipesOwned=call(app,'disableVerticalSwipes')
    clearTimeout(displayTimer);++displayCycle;pending=false;failed=false;readDisplay();display()
    geometry()
    chrome(app)
    call(app, 'ready')
    call(app, 'expand')
    initialDisplay()
    if (goBack) setBackHandler(goBack)
    if (dirty && version(app, '6.2')) call(app, 'enableClosingConfirmation')
    if (late) window.dispatchEvent(new Event('mse:telegram-ready'))
  }
  geometry()
  readDisplay();attach();display()
  if (!app) {
    const adopt = () => attach(true)
    listen(window, 'pageshow', adopt)
    listen(document, 'load', (event) => {
      if (event.target?.tagName === 'SCRIPT') adopt()
    }, true)
  }
  return stop
}
