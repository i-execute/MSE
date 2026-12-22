const ns = 'http://www.w3.org/2000/svg'

const paths = {
  overview: 'M3.5 4h7v7h-7zM14 4h6.5v4H14zM14 11.5h6.5V20H14zM3.5 14.5h7V20h-7z',
  access: 'M14 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM3.5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 5a3.5 3.5 0 0 1 0 6.3M19 14a5 5 0 0 1 2.5 4.5',
  gateway: 'M4 5h16v5H4zM4 14h16v5H4zM7 7.5h1M7 16.5h1M14 7.5h3M14 16.5h3',
  activity: 'M2.5 12h4.8l2.9-7.5 3.4 15 3-7.5h4.9',
  system: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h3m4 0h9M10 4v4M14 10v4M7 16v4',
  refresh: 'M20 5v5h-5M4 19v-5h5M4.6 9a7.6 7.6 0 0 1 12.6-4L20 8M4 16l2.8 3A7.6 7.6 0 0 0 19.4 15',
  back: 'm14.5 5.5-6.5 6.5 6.5 6.5',
  chevron: 'm9 6 6 6-6 6',
  close: 'm6 6 12 12M18 6 6 18',
  check: 'm4.5 12 5 5 10-10',
  warning: 'm10.4 4.4-8 13.9A1.8 1.8 0 0 0 4 21h16a1.8 1.8 0 0 0 1.6-2.7l-8-13.9a1.8 1.8 0 0 0-3.2 0ZM12 9v5M12 17v.2',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5M12 7.5v.1',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  copy: 'M8 8h12v13H8zM16 5V3H4v13h1',
  search: 'M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM14.8 14.8 21 21',
  device: 'M6.5 3.5h11v17h-11zM10.5 17.5h3',
  model: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zM4.3 7.8 12 12l7.7-4.2M12 12v8.5',
  external: 'M13 4h7v7m0-7L10 14M9 5H4v15h15v-5',
  key: 'M14 9a4.5 4.5 0 1 1 2.4 4L9 20H5v-4l6.4-6.4M17.5 7.5h.2',
  shield: 'm12 3 8 3v6c0 3.7-3.2 7-8 9-4.8-2-8-5.3-8-9V6zM8.5 11.7l2.5 2.5 4.5-4.8',
  bell: 'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 20h4',
  diagnostics: 'M3 12h4l2-5 4.5 10 2.3-5H21M5 4h14M5 20h14',
  network: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
  plus: 'M12 5v14M5 12h14',
  remove: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 10v7m4-7v7',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21c0-4 3.3-7 8-7s8 3 8 7',
  log: 'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5',
  offline: 'm3 3 18 18M6.3 8A14 14 0 0 0 2 11m6.8.8A9 9 0 0 0 5 14.5m3.3 3.2A5.2 5.2 0 0 1 12 16m.1 4h.1M10 6.6A14 14 0 0 1 22 11m-7.3.2a9 9 0 0 1 4.4 3.3',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  ban: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM6 6l12 12'
}
const aliases = {file:'log',pending:'clock',revoked:'ban',active:'check'}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue
    if (k === 'text' || k === 'textContent') { el.textContent = String(v); continue }
    if (k === 'class' || k === 'className') { el.className = v; continue }
    if (k === 'dataset') { Object.assign(el.dataset, v); continue }
    if (/^on[A-Z]/.test(k) && typeof v === 'function') { el.addEventListener(k.slice(2).toLowerCase(), v); continue }
    if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') { el[k] = v; continue }
    if (k === 'htmlFor') { el.htmlFor = v; continue }
    el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const v of children.flat(Infinity)) if (v != null && v !== false) el.append(v instanceof Node ? v : document.createTextNode(String(v)))
  return el
}

export function icon(name, size = 20) {
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  for (const [k,v] of Object.entries({class:'icon',viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) svg.setAttribute(k,String(v))
  path.setAttribute('d', paths[name] || paths[aliases[name]] || paths.info)
  svg.append(path)
  return svg
}

export function button(label, fn, opts = {}) {
  const b = h('button', { type:'button', class:'btn btn-' + (opts.kind || 'secondary'), disabled:opts.disabled, 'aria-label':opts.ariaLabel }, opts.icon && icon(opts.icon), label)
  if (typeof fn === 'function') b.addEventListener('click', async event => {
    if (b.disabled || b.dataset.pending) return
    try {
      const result = fn(event)
      if (!result || typeof result.then !== 'function') return
      b.dataset.pending = 'true'
      b.setAttribute('aria-busy','true')
      await result
    } catch (error) {
      if (error?.name !== 'AbortError' && b.isConnected) b.dispatchEvent(new CustomEvent('mse:action-error',{bubbles:true,detail:error}))
    } finally { delete b.dataset.pending; b.removeAttribute('aria-busy') }
  })
  return b
}

export function createOverlays(strings, notify, gesture, feedback) {
  const stack = []
  const region = document.querySelector('#toasts')
  let notice = null
  let seq = 0
  function toast(message, kind='info') {
    if (!message) return
    if (notice) { clearTimeout(notice.timer); notice.el.remove() }
    const el = h('div',{class:'toast','data-kind':kind,role:kind === 'error' ? 'alert' : 'status'},icon(kind==='success'?'check':kind==='error'?'warning':'info',18),h('span',{text:message}))
    const clear = () => { if (notice?.el === el) notice = null; el.remove() }
    const dismiss = button('', clear,{kind:'quiet',icon:'close',ariaLabel:strings.dismiss})
    el.append(dismiss); region.append(el)
    notice = {el,timer:setTimeout(clear,kind==='error'?7000:4000)}
  }
  function showSheet({title,body,actions=[],onClose,onBeforeClose,initialFocus,urgent=false}) {
    const origin = document.activeElement
    const id = 'sheet-title-' + (++seq)
    const closeButton = button('',() => dismiss(),{kind:'quiet',icon:'close',ariaLabel:strings.close})
    const handle = h('div',{class:'sheet-handle','aria-hidden':'true'})
    const dialog = h('dialog',{class:'sheet','aria-labelledby':id})
    if(urgent){dialog.setAttribute('role','alertdialog');body.id=id+'-detail';dialog.setAttribute('aria-describedby',body.id)}
    const panel = h('section',{class:'sheet-panel'},handle,h('header',{class:'sheet-head'},h('h2',{id,text:title}),closeButton),h('div',{class:'sheet-body'},body))
    if (actions.length) panel.append(h('footer',{class:'sheet-actions'},actions))
    dialog.append(panel)
    const record = {dialog,close,dismiss,get dirty(){return touched}}
    let closed = false, deciding = false, touched = false, pointer = null, exitMotion=null
    function close() {
      if (closed) return
      closed = true
      exitMotion?.cancel();exitMotion=null
      stopGesture()
      const at = stack.indexOf(record)
      const wasTop = at === stack.length-1
      if (at >= 0) stack.splice(at,1)
      if (dialog.open) dialog.close()
      if (region.parentNode === dialog) (stack.at(-1)?.dialog || document.body).append(region)
      dialog.remove()
      document.documentElement.toggleAttribute('data-sheet-open',stack.length > 0)
      if (wasTop && origin?.isConnected && !origin.disabled) origin.focus({preventScroll:true})
      onClose?.()
      notify?.()
    }
    async function dismiss() {
      if (closed || deciding || stack.at(-1)!==record) return
      deciding = true
      try {
        if (typeof onBeforeClose === 'function' && await onBeforeClose() === false) return
        if (touched && !await confirm({title:strings.discardTitle,message:strings.discardMessage,confirmLabel:strings.discard,danger:true})) return
        if(!closed && panel.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          panel.inert=true
          exitMotion=panel.animate([{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(12px)'}],{duration:140,easing:'ease-in',fill:'forwards'})
          await exitMotion.finished.catch(()=>{})
        }
        close()
      } finally { deciding=false }
    }
    dialog.addEventListener('input',e=>{ if (!touched && e.target.closest('form') && e.target.type !== 'search') {touched=true;notify?.()} })
    dialog.addEventListener('cancel',e=>{e.preventDefault(); void dismiss()})
    dialog.addEventListener('click',e=>{if(e.target===dialog)void dismiss()})
    function stopGesture() {if(pointer) {pointer=null;gesture?.(false)}}
    handle.addEventListener('pointerdown',e=>{if(pointer || !e.isPrimary || e.button!==0)return;pointer={id:e.pointerId,x:e.clientX,y:e.clientY};gesture?.(true);handle.setPointerCapture?.(e.pointerId)})
    handle.addEventListener('pointerup',e=>{if(pointer?.id===e.pointerId && e.clientY-pointer.y>58 && Math.abs(e.clientX-pointer.x)<48) void dismiss();stopGesture()})
    handle.addEventListener('pointercancel',stopGesture)
    handle.addEventListener('lostpointercapture',stopGesture)
    stack.push(record)
    document.body.append(dialog)
    dialog.append(region)
    document.documentElement.setAttribute('data-sheet-open','')
    dialog.showModal()
    if(urgent)feedback?.('warning')
    const target=initialFocus && dialog.contains(initialFocus) ? initialFocus : closeButton
    target.focus({preventScroll:true})
    notify?.()
    return close
  }
  function confirm({title,message,confirmLabel,danger=false}) {
    return new Promise(resolve=>{
      let yes=false
      const cancel=button(strings.cancel,()=>close(),{kind:danger?'primary':'secondary'})
      const close=showSheet({title,body:h('p',{text:message}),urgent:danger,initialFocus:cancel,actions:[
        cancel,
        button(confirmLabel || strings.proceed,()=>{yes=true;close()},{kind:danger?'danger':'primary'})
      ],onClose:()=>resolve(yes)})
    })
  }
  function clear() {
    for (const record of [...stack].reverse()) record.close()
    if (notice) {clearTimeout(notice.timer);notice.el.remove();notice=null}
  }
  return {toast,showSheet,confirm,clear,get active(){return stack.length>0},get dirty(){return stack.some(record=>record.dirty)},back(){const record=stack.at(-1);if(record)void record.dismiss();return Boolean(record)}}
}
