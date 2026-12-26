const ns = 'http://www.w3.org/2000/svg'

const paths = {
  expand: 'M8.5 4H4v4.5M15.5 4H20v4.5M20 15.5V20h-4.5M4 15.5V20h4.5',
  contract: 'M4 8.5h4.5V4M15.5 4v4.5H20M20 15.5h-4.5V20M4 15.5h4.5V20',
  overview: 'M3.5 4h7v7h-7zM14 4h6.5v4H14zM14 11.5h6.5V20H14zM3.5 14.5h7V20h-7z',
  access: 'M14 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM3.5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 5a3.5 3.5 0 0 1 0 6.3M19 14a5 5 0 0 1 2.5 4.5',
  gateway: 'M4 5h16v5H4zM4 14h16v5H4zM7 7.5h1M7 16.5h1M14 7.5h3M14 16.5h3',
  activity: 'M2.5 12h4.8l2.9-7.5 3.4 15 3-7.5h4.9',
  system: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h3m4 0h9M10 4v4M14 10v4M7 16v4',
  refresh: 'M20 5v5h-5M4 19v-5h5M4.6 9a7.6 7.6 0 0 1 12.6-4L20 8M4 16l2.8 3A7.6 7.6 0 0 0 19.4 15',
  back: 'm15.25 5.5-6.5 6.5 6.5 6.5',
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

let errorSequence=0
export function inlineFormError(...controls) {
  const node=h('p',{id:'field-error-'+ ++errorSequence,role:'alert',class:'field-error',hidden:true})
  let invalid=null
  const descriptions = field => (field.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean)
  function clear(){
    if(invalid){
      const remaining=descriptions(invalid).filter(id=>id!==node.id)
      if(remaining.length)invalid.setAttribute('aria-describedby',remaining.join(' '));else invalid.removeAttribute('aria-describedby')
      invalid.removeAttribute('aria-invalid');invalid=null
    }
    node.hidden=true;node.textContent=''
  }
  function show(message,field=null){
    clear();node.textContent=message;node.hidden=false
    if(!field)return
    invalid=field;field.setAttribute('aria-invalid','true')
    field.setAttribute('aria-describedby',[...descriptions(field),node.id].join(' '))
    field.focus()
  }
  for(const field of controls)field.addEventListener('input',()=>{if(invalid===field)clear()})
  return {node,show,clear}
}

export function icon(name, size = 20) {
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  for (const [k,v] of Object.entries({class:'icon'+(['back','chevron'].includes(name)?' directional':''),viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) svg.setAttribute(k,String(v))
  path.setAttribute('d', paths[name] || paths[aliases[name]] || paths.info)
  svg.append(path)
  return svg
}

export function coreMark(className, size, motion = false, label = 'MSE') {
  const img = h('img', {class:className, src:'core-static.svg', width:size, height:size, alt:label})
  if (!motion) return img
  const source = h('source', {media:'(prefers-reduced-motion: no-preference)', srcset:'core.svg'})
  const picture = h('picture', {}, source, img)
  img.addEventListener('error', () => source.remove(), {once:true})
  return picture
}

export function createPendingDisplay(enabled,calm=()=>true) {
  const jobs=new Set()
  let connecting=false,timer=0,target=null,kind='',art=null,restored=null,observed=null,intersecting=true,failed=null
  const top=()=>document.querySelector('#main > .task-page')
  const visible=node=>node && node.isConnected && node.getClientRects().length>0
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.target===observed){intersecting=entry.isIntersecting;update()}
  }):null
  function identity() {
    const about=document.querySelector('.about-slot'), node=visible(about)?about:document.querySelector('.brand-slot')
    if(node!==observed){observer?.disconnect();observed=node;intersecting=true;if(node)observer?.observe(node)}
    return intersecting && visible(node)?node:null
  }
  function place(node,next='') {
    if(node===target && next===kind && (!node||art?.parentNode===node))return
    if(target){
      delete target.dataset.coreWait
      if(restored){restored.removeEventListener('error',failed);art.replaceWith(restored)}
      else art?.remove()
    }
    target=node;kind=next;art=null;restored=null;failed=null
    if(!node)return
    if(next==='idle'||next==='identity'){
      restored=node.querySelector('img')
      if(!restored){target=null;return}
      const source=h('source',{media:'(prefers-reduced-motion: no-preference)',srcset:next==='idle'?'core-idle.svg':'core.svg'})
      art=h('picture',{class:next==='idle'?'idle-art':'identity-wait'})
      failed=()=>source.remove();restored.addEventListener('error',failed,{once:true})
      restored.replaceWith(art);art.append(source,restored)
      if(next==='identity')node.dataset.coreWait=next
    }else{
      art=coreMark('wait-mark',28,true,'');art.className='wait-art';art.setAttribute('aria-hidden','true')
      node.dataset.coreWait=next;node.prepend(art)
    }
  }
  function paint() {
    timer=0
    if(!enabled()||document.hidden||!navigator.onLine)return place(null)
    const task=top(),zone=task||document.getElementById('shell')
    if(zone.querySelector('.loading-slot'))return place(null)
    if(jobs.size){
      const area=task||document.getElementById('main')
      const matches=[...area.querySelectorAll('button[aria-busy="true"]')].filter(visible)
      const control=matches.find(node=>node===document.activeElement)||matches[0]
      if(control)return place(control,'control')
      if(task&&[...jobs].some(job=>job.task===task))return place(task.querySelector('.task-heading'),'task')
      const refresh=document.getElementById('refresh')
      if(refresh.getAttribute('aria-busy')==='true'&&visible(refresh))return place(refresh,'control')
    }
    if(!jobs.size&&!connecting&&!calm())return place(null)
    place(identity(),jobs.size||connecting?'identity':'idle')
  }
  function update() {
    if((kind==='idle'&&document.querySelector('.loading-slot'))||!(jobs.size||connecting)||!enabled()||document.hidden||!navigator.onLine){clearTimeout(timer);timer=0;paint()}
    else if(target&&kind!=='idle')paint()
    else if(!timer)timer=setTimeout(paint,120)
  }
  function track(promise,signal) {
    if(signal?.aborted)return promise
    const job={task:top()};jobs.add(job);update()
    const done=()=>{if(jobs.delete(job))update();signal?.removeEventListener('abort',done)}
    signal?.addEventListener('abort',done,{once:true});promise.then(done,done)
    return promise
  }
  function connection(on){if(connecting!==on){connecting=on;update()}}
  function reset(){jobs.clear();connecting=false;clearTimeout(timer);timer=0;observer?.disconnect();observed=null;place(null)}
  return {track,connection,update,reset}
}

export function pageHeading(title, caption = '', accessory = null) {
  return h('header', {class:accessory ? 'page-heading overview-heading' : 'page-heading'},
    title instanceof Node ? title : h('h1', {}, title),
    caption && h('p', {class:'muted'}, caption), accessory)
}

export function loadingMark(announce) {
  const slot = h('span', {class:'loading-slot', 'aria-hidden':'true'})
  setTimeout(() => {
    if (slot.isConnected) {
      slot.append(coreMark('loading-mark', 36, true, ''))
      document.dispatchEvent(new Event('mse:local-wait'))
      announce?.()
    }
  }, 120)
  return slot
}

export function loadingLine(message, announce) {
  return h('div', {class:'loading-line', role:announce ? null : 'status'}, loadingMark(announce), h('span', {}, message))
}

export function inlineState(message = '') {
  return h('p', {class:'empty-state', text:message})
}

export function statePanel({symbol = 'info', title, message, actions, level = 'h2', tone = 'neutral'}) {
  const fragment = (tag, value) => value instanceof Node ? value : value ? h(tag, {}, value) : null
  return h('section', {class:'empty-state state-panel', dataset:{tone}},
    h('span', {class:'state-symbol'}, icon(symbol)),
    h('div', {class:'state-copy'}, fragment(level, title), fragment('p', message),
      actions && h('div', {class:'actions state-actions'}, actions)))
}

export function button(label, fn, opts = {}) {
  const b = h('button', { type:'button', class:'btn btn-' + (opts.kind || 'secondary'), disabled:opts.disabled, 'aria-label':opts.ariaLabel }, opts.icon && icon(opts.icon), label)
  if (typeof fn === 'function') b.addEventListener('click', async event => {
    if (b.disabled || b.dataset.pending) return
    try {
      const result = fn(event)
      if (!result || typeof result.then !== 'function') return
      b.dataset.pending = 'true'
      if(!opts.deferBusy)b.setAttribute('aria-busy','true')
      await result
    } catch (error) {
      if (error?.name !== 'AbortError' && b.isConnected) b.dispatchEvent(new CustomEvent('mse:action-error',{bubbles:true,detail:error}))
    } finally { delete b.dataset.pending; b.removeAttribute('aria-busy') }
  })
  return b
}

export function createTaskPages(strings, notify, tactile) {
  const stack = []
  const region = document.querySelector('#feedback-live')
  const main=document.querySelector('main')
  const anchors=new WeakMap()
  let notice=null,spoken=0,base=null,seq=0,leaving=false
  function clearFeedback(announce=false){
    if(notice){
      clearTimeout(notice.timer);notice.note?.remove()
      if(notice.target){delete notice.target.dataset.actionFeedback;notice.target.removeAttribute('data-feedback-kind')}
      notice=null
    }
    if(announce){cancelAnimationFrame(spoken);spoken=0;region.textContent=''}
  }
  function feedback(message,kind='info',source=null,mode='auto'){
    if(!message)return
    const zone=stack.at(-1)?.page||main
    const usable=el=>el instanceof Element&&el.isConnected&&(zone.contains(el)||(zone===main&&el===document.getElementById('refresh')))&&el.getClientRects().length>0
    if(source&&mode==='check'&&!usable(source))return
    clearFeedback()
    const target=mode==='route'?null:[source,zone.querySelector('button[aria-busy="true"]'),anchors.get(zone)].find(usable)
    const compact=(mode==='check'||mode==='auto')&&kind==='success'&&target
    if(target&&kind==='success'){target.dataset.actionFeedback='confirmed';target.dataset.feedbackKind=compact?'check':'line'}
    let note=null
    if(!compact){
      note=h('p',{class:'action-feedback',dataset:{kind},role:kind==='error'?'alert':undefined},kind==='success'&&icon('check',14),h('span',{},message))
      const local=target?.closest('.actions,.task-actions,.filter-group')||target
      if(local&&zone.contains(local))local.after(note)
      else{
        const head=zone.querySelector('.task-heading,.page-heading')
        if(head)head.after(note)
        else zone.prepend(note)
      }
      if(kind==='error'&&target){
        const nav=document.querySelector('nav')
        if(nav&&nav.getClientRects().length&&getComputedStyle(nav).position==='fixed'){
          const control=target.getBoundingClientRect(),messageBox=note.getBoundingClientRect()
          const top=window.visualViewport?.offsetTop||0
          const bottom=Math.min(top+(window.visualViewport?.height||innerHeight),nav.getBoundingClientRect().top)
          if(control.bottom>top&&control.top<bottom&&messageBox.bottom>bottom-8){
            const distance=Math.min(messageBox.bottom-bottom+8,Math.max(0,control.top-top-8))
            if(distance>0)window.scrollBy({top:distance,behavior:'instant'})
          }
        }
      }
    }
    cancelAnimationFrame(spoken);spoken=0
    const speech=kind==='error'?'':String(message)
    if(speech&&region.textContent===speech){region.textContent='';spoken=requestAnimationFrame(()=>{spoken=0;region.textContent=speech})}
    else region.textContent=speech
    const current={note,target,timer:0}
    notice=current
    if(kind==='success')current.timer=setTimeout(()=>{if(notice===current)clearFeedback()},compact?1500:4500)
  }
  document.addEventListener('click',event=>{
    const action=event.target?.closest?.('button')
    if(!action)return
    const zone=action.closest('.task-page,main')
    if(zone)anchors.set(zone,action)
  },true)
  function openPage({title,body,actions=[],onClose,onBeforeClose,initialFocus,returnFocus,urgent=false,confirmation=false,validWhile}) {
    const parent=stack.at(-1)
    const source=parent?.page||main
    const focused=document.activeElement
    const origin=source.contains(focused)&&focused!==source?focused:anchors.get(source)||null
    const scroll=window.scrollY
    const previous=source.querySelector('h1')?.textContent?.trim()||strings.back
    const back=button(previous,()=>dismiss(),{kind:'quiet',icon:'back',ariaLabel:previous===strings.back?strings.back:strings.back+': '+previous})
    back.className='task-return'
    const titleId='task-title-'+(++seq)
    const titleEl=h('h1',{id:titleId,tabindex:'-1'},title)
    const page=h('section',{class:'page task-page',dataset:{task:confirmation?'review':'detail'},'aria-labelledby':titleId},
      h('header',{class:'task-heading'},back,titleEl),h('div',{class:'task-body'},body))
    if(actions.length)page.append(h('footer',{class:'task-actions'},actions))
    const record={page,close,dismiss,onBeforeClose,get dirty(){return touched},confirmation,origin,scroll,onClose,validWhile}
    let touched=false,deciding=false
    function close(){
      const at=stack.indexOf(record)
      if(at<0)return
      const children=stack.splice(at)
      clearFeedback(true)
      for(const child of children.reverse()){anchors.delete(child.page);child.page.remove();child.onClose?.()}
      const restored=stack.at(-1)?.page||base
      if(restored)main.replaceChildren(restored)
      if(!stack.length)base=null
      window.scrollTo({top:scroll,behavior:'instant'})
      const fallback=origin?.isConnected?null:returnFocus?.()
      const focus=origin?.isConnected&&!origin.disabled?origin:fallback?.isConnected&&!fallback.disabled?fallback:stack.at(-1)?.page.querySelector('h1')||main
      focus.focus({preventScroll:true});notify?.()
    }
    async function dismiss(){
      if(stack.at(-1)!==record||deciding)return false
      deciding=true
      try{
        if(typeof onBeforeClose==='function'&&await onBeforeClose()===false)return false
        if(touched&&!await confirm({title:strings.discardTitle,message:strings.discardMessage,confirmLabel:strings.discard,danger:true}))return false
        if(stack.at(-1)!==record)return false
        close();return true
      }finally{deciding=false}
    }
    page.addEventListener('input',e=>{if(!touched&&e.target.closest('form')&&e.target.type!=='search'){touched=true;notify?.()}})
    if(!parent){base=document.createDocumentFragment();base.append(...main.childNodes)}
    stack.push(record);main.replaceChildren(page)
    clearFeedback(true);window.scrollTo({top:0,behavior:'instant'})
    if(urgent)tactile?.('warning')
    const focus=initialFocus&&page.contains(initialFocus)?initialFocus:titleEl
    focus.focus({preventScroll:true});notify?.()
    return close
  }
  function confirm({title,message,confirmLabel,danger=false,validWhile}) {
    return new Promise(resolve=>{
      let yes=false
      const cancel=button(strings.cancel,()=>close(),{kind:danger?'primary':'secondary'})
      const explanation=h('p',{id:'task-review-'+(seq+1),class:'review-copy'},message);cancel.setAttribute('aria-describedby',explanation.id)
      const close=openPage({title,body:explanation,urgent:danger,confirmation:true,validWhile,initialFocus:cancel,actions:[
        cancel,button(confirmLabel||strings.proceed,()=>{yes=true;close()},{kind:danger?'danger':'primary'})
      ],onClose:()=>resolve(yes)})
    })
  }
  async function leave(){
    if(leaving)return false
    leaving=true
    try{
      while(stack.length){const ok=await stack.at(-1).dismiss();if(!ok)return false}
      return true
    }finally{leaving=false}
  }
  function clear(){
    const records=stack.splice(0);base=null
    for(const record of records.reverse()){anchors.delete(record.page);record.page.remove();record.onClose?.()}
    clearFeedback(true);anchors.delete(main)
  }
  return {feedback,clearFeedback,openPage,confirm,leave,clear,revalidate(){const r=stack.at(-1);if(!r?.validWhile)return false;if(r.validWhile()&&r.origin?.parentNode&&!r.origin.closest('[hidden]'))return false;r.close();return true},get active(){return stack.length>0},get dirty(){return stack.some(record=>record.dirty)},back(){const record=stack.at(-1);if(record)void record.dismiss();return Boolean(record)}}
}
