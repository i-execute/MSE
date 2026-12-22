const root = document.documentElement
const sides = ['top', 'right', 'bottom', 'left']
let stop = null
let goBack = null
let registeredBack = null
let dirty = false
let capturedSwipe = false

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

export function getInitData() {
  const data = host()?.initData
  return typeof data === 'string' ? data : ''
}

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

export function setSheetGestureActive(value) {
  const app = host()
  if (!stop || !version(app, '7.7')) return
  if (value && !capturedSwipe && app.isVerticalSwipesEnabled !== false) {
    capturedSwipe = call(app, 'disableVerticalSwipes')
  } else if (!value && capturedSwipe) {
    call(app, 'enableVerticalSwipes')
    capturedSwipe = false
  }
}

export function haptic(kind) {
  const app = host()
  if (!version(app, '6.1')) return
  if (kind === 'selection') call(app.HapticFeedback, 'selectionChanged')
  else if (kind === 'light') call(app.HapticFeedback, 'impactOccurred', 'light')
  else if (['error', 'success', 'warning'].includes(kind)) call(app.HapticFeedback, 'notificationOccurred', kind)
}

export function startTelegram() {
  if (stop) return stop
  let app = null
  const viewport = window.visualViewport
  const handles = []
  let frame = 0
  let baseline = viewport?.height || window.innerHeight
  let width = window.innerWidth
  const geometry = () => {
    frame = 0
    const focus = editor(document.activeElement)
    const visual = viewport?.height
    const layout = window.innerHeight
    const changedWidth = Math.abs(width - window.innerWidth) > 2
    if (changedWidth) {
      width = window.innerWidth
      baseline = visual || layout
    }
    if (version(app, '8.0')) {
      for (const side of sides) {
        px('--mse-system-inset-' + side, app.safeAreaInset?.[side])
        px('--mse-content-inset-' + side, app.contentSafeAreaInset?.[side])
      }
    }
    px('--mse-stable-height', app?.viewportStableHeight > 0 ? app.viewportStableHeight : null)
    const visible = visual || layout
    if (!focus && (!root.hasAttribute('data-keyboard-open') || visible >= baseline - 64)) baseline = visible
    const missing = Math.max(layout, baseline) - visible
    const open = focus && (viewport?.scale || 1) <= 1.01 && missing > Math.max(72, baseline * 0.13)
    root.toggleAttribute('data-keyboard-open', open)
    px('--mse-editor-height', open ? visible : null)
    px('--mse-editor-offset', open ? viewport?.offsetTop || 0 : null)
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(geometry) }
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
    for (const dispose of handles) dispose()
    setBackHandler(null)
    setDirty(false)
    setSheetGestureActive(false)
    for (const side of sides) {
      px('--mse-system-inset-' + side, null)
      px('--mse-content-inset-' + side, null)
    }
    for (const name of ['--mse-stable-height', '--mse-editor-height', '--mse-editor-offset']) px(name, null)
    root.removeAttribute('data-keyboard-open')
    stop = null
  }
  stop = disposeBridge
  listen(window, 'resize', schedule)
  listen(viewport, 'resize', schedule)
  listen(viewport, 'scroll', schedule)
  listen(document, 'focusin', schedule)
  listen(document, 'focusout', schedule)
  const attach = (late = false) => {
    if (app || !(app = host())) return
    onHost('themeChanged', () => chrome(app))
    onHost('viewportChanged', (state) => { if (state?.isStateStable !== false) schedule() })
    if (version(app, '8.0')) for (const event of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged']) onHost(event, schedule)
    geometry()
    chrome(app)
    call(app, 'ready')
    call(app, 'expand')
    if (goBack) setBackHandler(goBack)
    if (dirty && version(app, '6.2')) call(app, 'enableClosingConfirmation')
    if (late) window.dispatchEvent(new Event('mse:telegram-ready'))
  }
  geometry()
  attach()
  if (!app) {
    const adopt = () => attach(true)
    listen(window, 'pageshow', adopt)
    listen(document, 'load', (event) => {
      if (event.target?.tagName === 'SCRIPT') adopt()
    }, true)
  }
  return stop
}
