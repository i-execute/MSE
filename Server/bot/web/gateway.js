import { h, icon, button, pageHeading, statePanel, inlineState, inlineFormError } from './ui.js'
import {haptic} from './telegram.js'
const checkTimeFormat=new Intl.DateTimeFormat('en',{hour:'numeric',minute:'2-digit'})

const text = (value) => typeof value === 'string' ? value : ''
const models = (value) => [...new Set((Array.isArray(value) ? value : []).map(text).filter(Boolean))]
const label = (ctx, key, values = {}) => Object.entries(values).reduce((s, [k, v]) => s.replace('{' + k + '}', String(v)), ctx.t[key])
const modelsLabel=(ctx,count)=>count===1?ctx.t.modelCountOne:label(ctx,'modelCount',{count})
let fieldCounter = 0
function field(title, control, hint) {
  const input = control instanceof HTMLInputElement ? control : control.querySelector('input')
  const id = 'gateway-field-' + ++fieldCounter
  if (input) input.id = id
  if (input && hint) input.setAttribute('aria-describedby',id+'-hint')
  return h('div',{class:'field'},h('label',{class:'field-label',htmlFor:id},title),control,hint?h('small',{class:'muted',id:id+'-hint'},hint):null)
}
const section = (title, ...children) => h('section', { class: 'section stack' }, h('h2', { class: 'section-title' }, title), ...children)
const row = (title, value, extra) => h('div', { class: 'row list-row' }, h('div', { class: 'row-main' }, h('strong', {}, title), extra ? h('small', { class: 'muted' }, extra) : null), h('div', { class: 'row-value technical' }, value))
const status = (title, state) => h('span', { class: 'status-pill', dataset:{state} }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), title)
const connectionFingerprint = ctx => [ctx.state?.providerBase||'',ctx.state?.model||''].join('\0')
function recordCheck(ctx, ok, reason) {
  const value={fingerprint:connectionFingerprint(ctx),ok,reason,at:Date.now()}
  ctx.cache.set('gateway-check',value)
  return value
}
function checkState(ctx) {
  const saved=ctx.cache.get('gateway-check')
  return !saved||saved.fingerprint!==connectionFingerprint(ctx)?'unknown':saved.ok?'active':'failed'
}
function formatCheck(ctx,host) {
  const saved=ctx.cache.get('gateway-check')
  if(!saved||saved.fingerprint!==connectionFingerprint(ctx))return host?ctx.t.configuredNotTested:ctx.t.existingNotTested
  const at=checkTimeFormat.format(saved.at)
  const key=saved.ok?(saved.reason==='models'?'gatewayModelsLoaded':saved.reason==='model'?'gatewayModelTestPassed':'gatewayConnectionSaved'):'gatewayCheckUnsuccessful'
  return ctx.t[key]+' · '+at
}
const localError = (ctx, e) => {
  const message=String(e?.message||'')
  const code=e?.code
  if(code==='rateLimited'||message===ctx.t.rateLimited||message.includes('429'))return ctx.t.providerLimited
  if(message.includes('403'))return ctx.t.providerForbidden
  if(message.includes('401'))return ctx.t.providerUnauthorized
  if(code==='providerRejected'||message===ctx.t.providerRejected)return ctx.t.providerRejected
  if(code==='connectionFailed')return ctx.t.networkError
  if(code==='timeout'||message===ctx.t.timeout)return ctx.t.timeout
  if(message===ctx.t.denied||message===ctx.t.networkError)return message
  return ctx.t.providerUnavailable
}
function providerName(value) {
  try {
    const url = new URL(value)
    return url.host
  } catch {
    return ''
  }
}
function makeList(ctx, items, current, onChoose) {
  let selected = current
  let limit = 80
  const root = h('div', { class: 'stack model-picker' })
  const search = h('input', { type: 'search', class: 'search-field', placeholder: ctx.t.modelSearch, 'aria-label': ctx.t.modelSearch, autocomplete: 'off' })
  const count = h('p', { class: 'muted', role: 'status' })
  const list = h('div', { class: 'list model-list', role: 'group', 'aria-label': ctx.t.modelsStep })
  const more = button(ctx.t.showMore, () => {
    const start=list.children.length
    limit += 80
    draw(start)
    list.children[start]?.focus()
  })
  function draw(start=0) {
    const query = search.value.trim().toLowerCase()
    const matches = items.filter(item => item.toLowerCase().includes(query))
    count.textContent = matches.length>limit ? label(ctx,'modelsWindow',{shown:limit,total:matches.length}) : modelsLabel(ctx,matches.length)
    if(!start)list.replaceChildren()
    list.append(...matches.slice(start, limit).map(item => {
      const opt = button(item, () => {
        if(selected!==item)haptic('selection')
        selected = item
        list.querySelectorAll('button').forEach(el => {
          const yes = el.dataset.model === item
          el.classList.toggle('selected', yes)
          el.setAttribute('aria-pressed', String(yes))
          const check = el.querySelector('.model-check')
          if (check) check.hidden = !yes
        })
        onChoose(item)
      })
      opt.className = 'model-option list-row' + (item === selected ? ' selected' : '')
      opt.dataset.model = item
      opt.setAttribute('aria-pressed', String(item === selected))
      const check = h('span', { class: 'model-check', 'aria-hidden': 'true' }, icon('check'))
      check.hidden = item !== selected
      opt.append(check)
      return opt
    }))
    if (!matches.length) list.append(inlineState(ctx.t.noMatches))
    more.hidden = matches.length <= limit
  }
  search.addEventListener('input',()=>{limit=80;draw()})
  const options=()=>[...list.querySelectorAll('button.model-option')]
  search.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'&&options().length){e.preventDefault();options()[0].focus()}
  })
  list.addEventListener('keydown',e=>{
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
    const buttons=options(), at=buttons.indexOf(document.activeElement)
    if(at<0||!buttons.length)return
    e.preventDefault()
    if(e.key==='ArrowUp'&&at===0){search.focus();return}
    const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:e.key==='ArrowDown'?Math.min(at+1,buttons.length-1):Math.max(0,at-1)
    buttons[next].focus()
  })
  root.append(search,count,list,more)
  draw()
  return root
}
function loading(buttonEl, working) {
  buttonEl.disabled = working
  buttonEl.setAttribute('aria-busy', String(working))
}
function limits(ctx) {
  const updates = []
  const dirty = new Set()
  const notifyDirty = () => ctx.setDirty?.(dirty.size>0)
  const parts = [
    ['quota', ctx.t.requestsPerDevice, ctx.t.requestZero, ctx.t.saveQuota, ctx.state?.quota],
    ['dumpQuota', ctx.t.dumpsPerDevice, ctx.t.dumpZero, ctx.t.saveDumps, ctx.state?.dumpQuota],
  ].map(([action, title, hint, save, initial]) => {
    let baseline = initial == null ? '' : String(initial)
    let deferred = null
    const input = h('input', { name: 'value', type: 'number', inputmode: 'numeric', min: '0', max: '99999999', step: '1', required: true, autocomplete: 'off', value: initial ?? '' })
    const error = inlineFormError(input)
    const submit = h('button', { type: 'submit', class: 'primary' }, save)
    const form = h('form', { novalidate:true, class: 'stack form-grid' }, field(title, input, hint), error.node, submit)
    const reconcile = () => { if(input.value===baseline)dirty.delete(action);else dirty.add(action);notifyDirty() }
    input.addEventListener('input',()=>{if(deferred!=null){baseline=deferred;deferred=null}reconcile()})
    input.addEventListener('blur',()=>{if(deferred!=null&&!dirty.has(action)){baseline=deferred;input.value=deferred;deferred=null;reconcile()}})
    updates.push((next)=>{
      const reported=next?.[action]
      if(reported==null)return
      const value=String(reported)
      if(value===baseline&&deferred==null)return
      if(!dirty.has(action)&&document.activeElement===input){deferred=value;return}
      if(!dirty.has(action))input.value=value
      baseline=value
      reconcile()
    })
    form.addEventListener('submit', async e => {
      e.preventDefault()
      if (submit.disabled) return
      error.clear()
      if (!/^[0-9]{1,8}$/.test(input.value)) {
        error.show(ctx.t.invalidNumber,input)
        return
      }
      loading(submit, true)
      try {
        const value=input.value
        await ctx.action(action, { value })
        if(ctx.signal?.aborted)return
        baseline=value;deferred=null;reconcile()
        if(input.value!==baseline)ctx.feedback(ctx.t.previousSaved,'info',submit,'line');else ctx.feedback(ctx.t.saved,'success',submit,'check')
      } catch (e) {
        error.show(e?.message || ctx.t.unavailable)
      } finally { loading(submit, false) }
    })
    return form
  })
  return {node:section(ctx.t.limits,h('p',{class:'muted'},ctx.t.limitsDescription),h('div',{class:'surface stack'},...parts)),update(next){for(const update of updates)update(next)}}
}
async function selectModel(ctx) {
  const items = models([ctx.state?.model, ...(Array.isArray(ctx.state?.models)?ctx.state.models:[])])
  if (!items.length) { ctx.feedback(ctx.t.noModels, 'error'); return }
  let chosen = ctx.state?.model || ''
  const opened=connectionFingerprint(ctx);let saving=false
  const body = makeList(ctx, items, chosen, model => {
    if(saving)return
    chosen = model
    save.disabled = !chosen || chosen === ctx.state?.model
  })
  const save = button(ctx.t.apply, async () => {
    if (!chosen || save.disabled || saving) return
    const available=models([ctx.state?.model,...(Array.isArray(ctx.state?.models)?ctx.state.models:[])])
    if(ctx.state?.gatewayOffline||opened!==connectionFingerprint(ctx)||!available.includes(chosen)){close();ctx.feedback(ctx.t.modelListChanged,'info');return}
    saving=true;body.inert=true;loading(save, true)
    try {
      await ctx.action('model', { value: chosen })
      if(ctx.signal?.aborted)return
      close()
      ctx.feedback(ctx.t.modelUpdated, 'success')
    } catch (e) {
      if(!ctx.signal?.aborted)ctx.feedback(e?.message || ctx.t.unavailable, 'error')
    } finally { body.inert=false;saving=false;loading(save,false);save.disabled=!chosen||chosen===ctx.state?.model }
  }, { kind: 'primary', disabled: !chosen || chosen === ctx.state?.model })
  const close = ctx.openPage({ title: ctx.t.modelsStep, body, actions: [save], onBeforeClose:()=>!saving })
}
function makeConnection(ctx,onCheck=()=>{}) {
  const base = h('input', { type: 'url', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', inputmode: 'url', name: 'base', placeholder: 'https://api.openai.com/v1', value: ctx.state?.providerBase || '', required: true })
  const key = h('input', { type: 'password', autocomplete: 'off', name: 'key', required: true, spellcheck: 'false', autocapitalize: 'none' })
  const toggle = button(ctx.t.showKey, () => {
    const showing = key.type === 'password'
    key.type = showing ? 'text' : 'password'
    toggle.textContent = showing ? ctx.t.hideKey : ctx.t.showKey
    toggle.setAttribute('aria-pressed', String(showing))
  }, { kind: 'secondary' })
  toggle.classList.add('compact')
  const error = inlineFormError(base,key)
  const submit = h('button', { type: 'submit', class: 'primary' }, ctx.t.connectContinue)
  const form = h('form', { novalidate:true, class: 'stack form-grid' }, h('p', { class: 'muted' }, ctx.t.connectionStepHint), field(ctx.t.baseUrl, base), field(ctx.t.apiKey, h('div', { class: 'input-group' }, key, toggle), ctx.t.keyHint), error.node, submit)
  let ticket = null
  let selected = ''
  let isClosed = false
  let applying = false
  const controller = new AbortController()
  let close = ctx.openPage({ title: ctx.t.connectionStep, body: form, onBeforeClose:()=>!applying, onClose: () => { key.value = ''; ticket = null; isClosed = true; controller.abort() } })
  function showReview(items, host) {
    const body = h('div', { class: 'stack' }, h('div', { class: 'surface stack' }, status(ctx.t.connectionReady), row(ctx.t.connectionType, host)), h('h3', {}, ctx.t.modelsStep))
    const result = h('p', { class: 'field-error', role: 'alert', hidden: true })
    const again = button(ctx.t.checkAgain,()=>{close();makeConnection(ctx,onCheck)},{kind:'quiet'});again.hidden=true
    const reviewed = h('div',{class:'surface stack',hidden:true})
    const commit = button(ctx.t.connectSave, async () => {
      if (!ticket || !selected || applying || isClosed) return
      const ok = await ctx.confirm({ title: ctx.t.connectionReview, message: host + ' · ' + selected, confirmLabel: ctx.t.connectSave })
      if (!ok || isClosed || !ticket) return
      applying = true
      loading(commit, true)
      try {
        await ctx.action('applyProvider', { ticket, model: selected })
        if (isClosed || ctx.signal?.aborted) return
        ticket = null
        recordCheck(ctx,true,'connection');onCheck()
        close()
        ctx.feedback(ctx.t.connectionSaved, 'success')
      } catch (e) {
        if (isClosed) return
        result.hidden = false
        ticket=null
        result.textContent=ctx.t.providerSaveUncertain
        again.hidden=false;commit.disabled=true
        try{await ctx.refresh()}catch{}
      } finally { applying = false; loading(commit, false);if(!again.hidden)commit.disabled=true }
    }, { kind: 'primary', disabled: true })
    body.append(makeList(ctx,items,'',value=>{selected=value;commit.disabled=!ticket;reviewed.hidden=false;reviewed.replaceChildren(h('span',{class:'eyebrow'},ctx.t.connectionReview),row(ctx.t.selectedModel,value))}),reviewed,result,again,commit)
    form.replaceChildren(body)
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled || isClosed) return
    error.clear()
    let url
    try { url = new URL(base.value.trim()); if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash || !url.hostname.includes('.') || /^\d+(?:\.\d+){3}$/.test(url.hostname) || url.hostname.startsWith('[')) throw Error() } catch { error.show(ctx.t.validUrl,base); return }
    const secret = key.value.trim()
    if (!/^[!-~]{1,2048}$/.test(secret)) { error.show(ctx.t.invalidKey,key); return }
    loading(submit, true)
    submit.textContent = ctx.t.checkingConnection
    try {
      const pending = ctx.request('previewProvider', { base: url.href, key: secret }, { signal: controller.signal })
      key.value='';key.type='password';toggle.textContent=ctx.t.showKey;toggle.setAttribute('aria-pressed','false')
      const data=await pending
      if (isClosed) return
      const items = models(data?.models)
      if (!items.length || typeof data?.ticket !== 'string' || !data.ticket) { error.show(ctx.t.modelsUnavailable); return }
      ticket = data.ticket
      showReview(items, providerName(data.base) || url.host)
    } catch (e) {
      if (!isClosed) error.show(localError(ctx, e))
    } finally { loading(submit, false); submit.textContent = ctx.t.connectContinue }
  })
}
async function testModel(ctx, el,onCheck) {
  if (el.disabled) return
  const tested=connectionFingerprint(ctx)
  const current=()=>!ctx.signal?.aborted&&el.isConnected&&tested===connectionFingerprint(ctx)
  const stale=()=>{if(!ctx.signal?.aborted&&el.isConnected){onCheck();ctx.feedback(ctx.t.gatewayCheckChanged,'info',el,'line')}}
  loading(el, true)
  try {
    const data = await ctx.request('test', {}, {signal:ctx.signal})
    if (!current()) {stale();return}
    const ok = data?.ok === true
    recordCheck(ctx,ok,'model');onCheck()
    const body = h('div', { class: 'stack' }, h('p', { class: 'status-pill' }, ok ? ctx.t.checkComplete : ctx.t.checkFailed))
    if (Number.isFinite(data?.latency_ms) && data.latency_ms >= 0) body.append(row(ctx.t.latency, String(data.latency_ms) + ' ms'))
    if (!ok) body.append(h('p', { class: 'muted' }, localError(ctx, Error(String(data?.error || data?.status || '')))))
    ctx.openPage({ title: ctx.t.testResult, body })
  } catch(e) { if (current()) {recordCheck(ctx,false,'model');onCheck();ctx.feedback(localError(ctx,e),'error',el)}else stale() } finally { loading(el,false) }
}
export function render(ctx) {
  const root = h('div', { class: 'page stack gateway-page' })
  const state = ctx.state || {}
  const available = models([state.model,...(Array.isArray(state.models)?state.models:[])])
  if (state.gatewayOffline) {
    root.append(pageHeading(ctx.t.gatewayTitle, ctx.t.connectionDescription), statePanel({symbol:'offline',tone:'problem',title:ctx.t.noGateway,actions:button(ctx.t.system, () => ctx.navigate('system'))}))
    return root
  }
  const provider = providerName(state.providerBase)
  const providerState=status(formatCheck(ctx,provider),checkState(ctx))
  const onCheck=()=>{
    const label=formatCheck(ctx,providerName(ctx.state?.providerBase))
    const next=checkState(ctx)
    if(providerState.dataset.state!==next)providerState.dataset.state=next
    if(providerState.textContent!==label)providerState.replaceChildren(h('span',{class:'status-dot','aria-hidden':'true'}),label)
  }
  const changeConnection=button(provider?ctx.t.replaceConnection:ctx.t.addConnection,()=>makeConnection(ctx,onCheck),{kind:'quiet'})
  const connection=h('div',{class:'provider-connection stack'},h('div',{class:'row list-row'},h('span',{class:'row-icon'},icon('gateway')),h('div',{class:'row-main'},h('strong',{class:'connection-host'},provider||ctx.t.existingConnection),h('small',{class:'muted'},ctx.t.connectionType),providerState)),changeConnection)
  const modelTitle = h('h2', { id:'active-model-'+ ++fieldCounter, class:'technical active-model','data-folded':'true' }, state.model || ctx.t.noModel)
  const modelCount = h('p', { class: 'muted' }, modelsLabel(ctx,available.length))
  const change = button(ctx.t.changeModel, () => selectModel(ctx), {kind:'primary',disabled:!available.length})
  const fold=h('button',{type:'button',class:'model-fold',hidden:true,'aria-controls':modelTitle.id,'aria-expanded':'false'},ctx.t.showModelId)
  const setFold=expanded=>{
    const value=String(expanded)
    if(fold.getAttribute('aria-expanded')!==value)fold.setAttribute('aria-expanded',value)
    const label=expanded?ctx.t.hideModelId:ctx.t.showModelId
    if(fold.textContent!==label)fold.textContent=label
    modelTitle.dataset.folded=String(!expanded)
  }
  fold.addEventListener('click',()=>setFold(fold.getAttribute('aria-expanded')!=='true'))
  const measure=()=>{
    if(!modelTitle.getClientRects().length)return
    const line=parseFloat(getComputedStyle(modelTitle).lineHeight),long=Number.isFinite(line)&&modelTitle.scrollHeight>line*2+2
    if(!long&&document.activeElement===fold)change.focus({preventScroll:true})
    if(fold.hidden===long)fold.hidden=!long
    if(!long&&fold.getAttribute('aria-expanded')==='true')setFold(false)
  }
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null
  observer?.observe(modelTitle);window.addEventListener('resize',measure,{signal:ctx.signal});ctx.signal.addEventListener('abort',()=>observer?.disconnect(),{once:true})
  const active = h('div', { class: 'hero stack model-hero' }, h('span',{class:'eyebrow'},ctx.t.activeModel),modelTitle,h('div',{class:'model-caption'},modelCount,fold),change)
  requestAnimationFrame(measure)
  const refresh = button(ctx.t.refreshModels, async () => {
    if (refresh.disabled) return
    const testedBase=ctx.state?.providerBase||''
    const current=()=>!ctx.signal?.aborted&&refresh.isConnected&&(ctx.state?.providerBase||'')===testedBase
    loading(refresh, true)
    try {
      await ctx.action('models', {})
      if(!current()){if(!ctx.signal?.aborted&&refresh.isConnected){onCheck();ctx.feedback(ctx.t.gatewayCheckChanged,'info',refresh,'line')}return}
      recordCheck(ctx,true,'models');onCheck()
      ctx.feedback(ctx.t.listUpdated,'success',refresh,'check')
    } catch (e) { if(current()){recordCheck(ctx,false,'models');onCheck();ctx.feedback(localError(ctx,e),'error',refresh)}else if(!ctx.signal?.aborted&&refresh.isConnected){onCheck();ctx.feedback(ctx.t.gatewayCheckChanged,'info',refresh,'line')} } finally { loading(refresh, false) }
  }, {kind:'quiet',icon:'refresh'})
  const test = button(ctx.t.testModel, () => testModel(ctx,test,onCheck), {kind:'quiet',icon:'activity'})
  active.append(h('div', { class: 'actions' }, refresh, test))
  const limitSection=limits(ctx)
  root.append(pageHeading(ctx.t.gatewayTitle, ctx.t.connectionDescription), active, section(ctx.t.provider, connection), limitSection.node)
  return { node:root, update(next) {
    if (next?.gatewayOffline) return
    const available = models([next?.model,...(Array.isArray(next?.models)?next.models:[])])
    const title=next?.model||ctx.t.noModel,count=modelsLabel(ctx,available.length)
    if(modelTitle.textContent!==title){modelTitle.textContent=title;setFold(false);measure()}
    if(modelCount.textContent!==count)modelCount.textContent=count
    if(change.disabled!==!available.length)change.disabled=!available.length
    const host = providerName(next?.providerBase)
    const hostLabel = connection.querySelector('.connection-host'),hostText=host||ctx.t.existingConnection,nextLabel=host?ctx.t.replaceConnection:ctx.t.addConnection
    if (hostLabel&&hostLabel.textContent!==hostText)hostLabel.textContent=hostText
    if(changeConnection.textContent!==nextLabel)changeConnection.textContent=nextLabel
    onCheck()
    limitSection.update(next)
  } }
}
