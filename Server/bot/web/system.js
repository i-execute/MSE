import { h, icon, button, coreMark, pageHeading, loadingLine, loadingMark, statePanel, inlineFormError } from './ui.js'
import { redactText } from './activity.js'

const units = ['mse-router', 'mse-bot']
const fields = [
  ['MSE_BOT_TOKEN','botToken'], ['MSE_API_ID','apiId'], ['MSE_API_HASH','apiHash'], ['MSE_TAILSCALE_KEY','tailscaleKey'],
]
const routeNames = {
  services: ['services','gateway'],
  diagnostics: ['diagnostics','activity'],
  network: ['network','network'],
  telegram: ['telegramSettings','device'],
  notifications: ['notifications','bell'],
  credentials: ['credentials','key'],
  maintenance: ['maintenance','system'],
  about: ['about','info'],
}
const format = (template,values) => Object.entries(values).reduce((s,[k,v])=>s.replace('{'+k+'}',String(v)),template)
const local = (ctx, value) => redactText(value, ctx.t.redacted)
function item(ctx, title, value) {
  return h('div', { class: 'row list-row' }, h('span', { class: 'muted' }, title), h('strong', { class: 'row-value' }, local(ctx, value ?? ctx.t.noData)))
}
function errorBox(ctx, e, retry) {
  return statePanel({symbol:'warning',tone:'problem',level:'h3',title:ctx.t.checkFailed,message:e?.message ? local(ctx,e.message) : ctx.t.systemUnavailable,actions:retry && button(ctx.t.retry,retry)})
}
function stateOf(ctx, value) {
  if (value === 'active') return ctx.t.serviceActive
  if (value === 'inactive') return ctx.t.serviceInactive
  if (value === 'failed') return ctx.t.serviceFailed
  return ctx.t.serviceUnknown
}
function serviceIndicator(ctx,value) {
  const state=['active','inactive','failed'].includes(value)?value:'unknown'
  return h('span',{class:'status-pill',dataset:{state}},icon(state==='active'?'check':state==='failed'?'warning':state==='inactive'?'offline':'info',12),h('span',{text:stateOf(ctx,value)}))
}
function serviceRow(ctx,id,value) {
  return h('div',{class:'list-row'},h('span',{class:'row-icon'},icon(id==='mse-router'?'gateway':'device')),h('span',{class:'row-main'},h('strong',{class:'technical',text:id})),serviceIndicator(ctx,value))
}
function rowLink(ctx, view, meta) {
  const [key, symbol] = routeNames[view]
  return h('button', { type:'button', class: 'list-row setting-link', onClick: () => ctx.navigate('system',view) },
    h('span', {class:'row-icon'},icon(symbol)), h('span', {class:'row-main'}, h('strong', {}, ctx.t[key]), meta ? h('small', {class:'muted'},meta) : null), icon('chevron'))
}
function runButton(ctx, label, fn, options = {}) {
  const b = button(label, async () => {
    if(b.disabled)return
    if(!options.deferBusy)b.setAttribute('aria-busy','true')
    try{await fn(b)}catch(e){if(!ctx.signal?.aborted)ctx.feedback(local(ctx,e?.message||ctx.t.unavailable),'error',b)}
    finally{b.removeAttribute('aria-busy')}
  }, options)
  return b
}
async function systemInfo(ctx, refresh = false) {
  const cached = ctx.cache.get('system-info')
  if (!refresh && cached && Date.now() - cached.at < 15000) return cached.value
  const data = await ctx.request('system', {}, { signal: ctx.signal })
  if (!ctx.signal?.aborted) {
    const value = { services: Object.fromEntries(units.filter(k => typeof data?.services?.[k] === 'string').map(k => [k, data.services[k]])), config: Object.fromEntries(fields.map(([id]) => [id, typeof data?.config?.[id] === 'boolean' ? data.config[id] : null])), interval: typeof data?.interval === 'string' || typeof data?.interval === 'number' ? String(data.interval) : null, owner: typeof data?.owner === 'string' || typeof data?.owner === 'number' ? String(data.owner) : null }
    ctx.cache.set('system-info', { at: Date.now(), value })
    return value
  }
  throw new DOMException('Aborted','AbortError')
}
async function home(ctx) {
  const root = h('div', { class: 'page stack system-page' }, pageHeading(ctx.t.systemTitle,ctx.t.systemHint))
  const service = h('div', { class:'surface stack' })
  const info = await systemInfo(ctx).catch(() => null)
  const count = info && units.every(id=>['active','inactive','failed'].includes(info.services[id])) ? units.filter(id=>info.services[id]==='active').length : null
  const summary = count == null ? ctx.t.servicesUnavailable : format(ctx.t.serviceCount,{active:count,total:units.length})
  service.className='surface stack service-overview'
  service.append(h('span',{class:'eyebrow'},ctx.t.operatorServices),h('h2',{class:'service-count'},summary),h('div',{class:'list'},...units.map(id=>serviceRow(ctx,id,info?.services?.[id]))),rowLink(ctx,'services'))
  root.append(h('div',{class:'system-main-grid'},service,h('div',{class:'stack system-directory'},h('section',{class:'list'},...['diagnostics','network','telegram','notifications','credentials'].map(view=>rowLink(ctx,view))),h('section',{class:'list'},...['maintenance','about'].map(view=>rowLink(ctx,view))))))
  return root
}
async function services(ctx) {
  const root = h('div',{class:'page stack system-page'},pageHeading(ctx.t.services,ctx.t.serviceHint))
  const list = h('section',{class:'stack'})
  async function load(refresh) {
    list.replaceChildren(loadingLine(ctx.t.loadingSection))
    try {
      const data = await systemInfo(ctx,refresh)
      if (ctx.signal?.aborted) return
      list.replaceChildren()
      for (const id of units) {
        const value=data.services[id]
        const panel = h('article',{class:'surface stack'},h('div',{class:'row'},h('strong',{class:'technical'},id),serviceIndicator(ctx,value)))
        const controls = h('div',{class:'actions'})
        const actions = value === 'active' ? ['restart','stop'] : ['inactive','failed'].includes(value) ? ['start','restart'] : []
        for (const action of actions) {
          controls.append(runButton(ctx,ctx.t[action],async control => {
            const desc=action==='start'?'startService':action==='stop'?(id==='mse-router'?'stopRouter':'stopBot'):(id==='mse-router'?'restartRouter':'restartBot')
            const accepted=await ctx.confirm({title:format(ctx.t.serviceConfirmTitle,{action:ctx.t[action],service:id}),message:ctx.t[desc],confirmLabel:ctx.t[action],danger:action==='stop'})
            if (!accepted || ctx.signal?.aborted) return
            control.setAttribute('aria-busy','true')
            await ctx.action('service',{id,value:action},{refresh:false})
            if(ctx.signal?.aborted)return
            ctx.cache.delete('system-info')
            ctx.feedback(ctx.t.serviceQueued,'success',control,'line')
          }, {kind:action==='stop'?'danger':'secondary',deferBusy:true}))
        }
        if(actions.length)panel.append(controls);else panel.append(h('p',{class:'muted',text:ctx.t.serviceStatusUnavailable}));list.append(panel)
      }
    } catch (e) { if (!ctx.signal?.aborted) list.replaceChildren(errorBox(ctx,e,()=>load(true))) }
  }
  root.append(list,h('div',{class:'actions'},button(ctx.t.refresh,()=>load(true)),button(ctx.t.viewServerLog,()=>ctx.navigate('activity','logs'),{kind:'quiet',icon:'file'})))
  await load(false)
  return root
}
function diagnostics(ctx) {
  const root=h('div',{class:'page stack system-page'},pageHeading(ctx.t.diagnostics,ctx.t.diagnosticsHint))
  const results=h('section',{class:'stack'},statePanel({symbol:'activity',message:ctx.t.diagnosticsPending}))
  const run=runButton(ctx,ctx.t.runDiagnostics,async()=>{
    let report=null
    const checks=[], mark=loadingMark()
    function display(stage){
      if(ctx.signal?.aborted)return
      const passed=checks.filter(c=>c?.ok===true).length
      const unknown=checks.some(c=>c?.ok!==true&&c?.ok!==false)
      const summary=stage?stage:report?.verdict==='CRITICAL'?ctx.t.diagnosticsCritical:checks.some(c=>c?.ok===false)?ctx.t.diagnosticsDegraded:unknown?ctx.t.diagnosticsPartial:report?.verdict==='DEGRADED'?ctx.t.diagnosticsDegraded:report?.verdict==='HEALTHY'?ctx.t.diagnosticsHealthy:ctx.t.checksReported
      const headline=h('div',{class:'surface stack'},h('span',{class:'eyebrow'},ctx.t.diagnosticsResult),stage?h('div',{class:'diagnostic-loading'},mark,h('h2',{role:'status'},summary)):h('h2',{},summary),checks.length?h('div',{class:'metric'},format(ctx.t.checksCount,{passed,total:checks.length})):null)
      const list=h('div',{class:'list'})
      for(const c of checks){
        const known=c?.ok===true||c?.ok===false
        const title=c?.ok===true?ctx.t.passed:c?.ok===false?ctx.t.failedCheck:ctx.t.statusUnknown
        list.append(h('article',{class:'list-row'},h('span',{class:'row-icon'},icon(c?.ok===true?'check':known?'warning':'info')),h('div',{class:'row-main'},h('strong',{},local(ctx,c?.name||ctx.t.check)),h('small',{class:'muted'},local(ctx,c?.detail||ctx.t.noData))),h('span',{class:'badge'},title)))
      }
      results.replaceChildren(headline)
      if(checks.length)results.append(list)
      if(Number.isFinite(report?.gateway?.latency_ms)&&report.gateway.latency_ms>=0)results.append(item(ctx,ctx.t.gatewayLatency,report.gateway.latency_ms+' ms'))
      if(Number.isFinite(report?.router?.latency_ms)&&report.router.latency_ms>=0)results.append(item(ctx,ctx.t.providerLatency,report.router.latency_ms+' ms'))
      if(report?.timestamp)results.append(item(ctx,ctx.t.timestamp,report.timestamp))
    }
    display(ctx.t.diagnosticsGatewayStep)
    try{
      report=await ctx.request('diagnostics',{}, {signal:ctx.signal})
      if(Array.isArray(report?.checks))checks.push(...report.checks)
    }catch(e){if(ctx.signal?.aborted)return;checks.push({name:ctx.t.gateway,ok:false,detail:e?.message||ctx.t.unavailable})}
    if(ctx.signal?.aborted)return
    display(ctx.t.diagnosticsServicesStep)
    try{
      const data=await systemInfo(ctx,true)
      if(ctx.signal?.aborted)return
      const value=data.services['mse-bot']
      checks.push({name:ctx.t.telegramBot,ok:value==='active'?true:['inactive','failed'].includes(value)?false:null,detail:stateOf(ctx,value)})
      checks.push({name:ctx.t.dashboardService,ok:true,detail:ctx.t.diagnosticsFromServer})
    }catch(e){if(ctx.signal?.aborted)return;checks.push({name:ctx.t.telegramBot,ok:null,detail:ctx.t.serviceStatusUnavailable},{name:ctx.t.dashboardService,ok:null,detail:ctx.t.serviceStatusUnavailable})}
    display(ctx.t.diagnosticsTunnelStep)
    try{
      const data=await ctx.request('tunnel',{value:''},{signal:ctx.signal})
      if(ctx.signal?.aborted)return
      const ok=typeof data?.running==='boolean'?data.running:null
      checks.push({name:ctx.t.tunnelService,ok,detail:ok===true?ctx.t.serviceActive:ok===false?ctx.t.notRunning:ctx.t.serviceStatusUnavailable})
    }catch(e){if(ctx.signal?.aborted)return;checks.push({name:ctx.t.tunnelService,ok:null,detail:ctx.t.serviceStatusUnavailable})}
    display(null)
  },{kind:'primary'})
  root.append(run,results)
  return root
}
function network(ctx) {
  const root = h('div',{class:'page stack system-page'},pageHeading(ctx.t.network,ctx.t.networkHint))
  const result = h('section',{class:'stack'})
  function present(data) {
    if (ctx.signal?.aborted) return
    const labels={backend:'networkBackend',status:'status',url:'networkAddress',mode:'networkMode',running:'networkRunning',installed:'networkInstalled',ip:'networkIp',expiry:'networkExpiry',gateway_port:'networkPort',hostname:'networkHost',domain:'networkHost'}
    const rows = Object.entries(data || {}).filter(([k,v]) => Object.hasOwn(labels,k) && ['string','boolean','number'].includes(typeof v)).map(([k,v])=>item(ctx,ctx.t[labels[k]],typeof v==='boolean'?(v?ctx.t.networkYes:ctx.t.networkNo):v))
    if (typeof data?.error==='string') rows.push(h('p',{class:'field-error',role:'alert'},local(ctx,data.error.slice(0,800))))
    if (typeof data?.result==='string') rows.push(h('details',{class:'raw-details'},h('summary',{},ctx.t.networkResult),h('pre',{class:'raw-data',tabindex:'0'},local(ctx,data.result.slice(0,800)))))
    if (typeof data?.ok==='boolean') rows.unshift(h('p',{class:'status-pill'},data.ok?ctx.t.passed:ctx.t.failedCheck))
    result.replaceChildren(h('section',{class:'surface stack'},h('h2',{class:'section-title'},ctx.t.status),...(rows.length?rows:[h('p',{class:'muted'},ctx.t.noData)])))
  }
  const check = runButton(ctx,ctx.t.status,async () => {
    result.replaceChildren(loadingLine(ctx.t.loadingSection))
    try { present(await ctx.request('tunnel',{value:''},{signal:ctx.signal})) }
    catch (e) { if(!ctx.signal?.aborted) result.replaceChildren(errorBox(ctx,e)) }
  },{kind:'primary'})
  const operations = h('section',{class:'surface stack'},h('h2',{class:'section-title'},ctx.t.network))
  for (const [value,name] of [['doctor','check'],['up','login'],['funnel','funnel'],['serve','serve'],['funnel-reset','reset'],['off','off']]) {
    const dangerous = value !== 'doctor'
    operations.append(runButton(ctx,ctx.t[name],async control => {
      if (dangerous && !await ctx.confirm({title:ctx.t[name],message:ctx.t.networkWarning,confirmLabel:ctx.t[name],danger:true})) return
      if (ctx.signal?.aborted) return
      control.setAttribute('aria-busy','true')
      present(await ctx.request('tunnel',{value},{signal:ctx.signal}))
    },{kind:dangerous?'secondary':'quiet',deferBusy:dangerous}))
  }
  root.append(check,result,operations)
  return root
}
async function telegram(ctx) {
  const root=h('div',{class:'page stack system-page'},pageHeading(ctx.t.telegramSettings,ctx.t.telegramSettingsHint))
  try {
    const data=await systemInfo(ctx)
    root.append(h('section',{class:'surface stack'},item(ctx,ctx.t.telegramBot,stateOf(ctx,data.services['mse-bot'])),item(ctx,ctx.t.ownerLabel,data.owner),h('p',{class:'muted'},ctx.t.ownerManaged)),h('section',{class:'list'},rowLink(ctx,'credentials'),rowLink(ctx,'notifications')))
  } catch(e) {root.append(errorBox(ctx,e,()=>ctx.navigate('system','telegram')))}
  return root
}
async function notifications(ctx) {
  const root = h('div',{class:'page stack system-page'},pageHeading(ctx.t.notifications,ctx.t.notificationHint))
  try {
    const data = await systemInfo(ctx)
    let baseline=data.interval??''
    const input = h('input',{type:'number',inputmode:'numeric',min:'0',max:'99999999',step:'1',required:true,name:'value',value:baseline})
    input.addEventListener('input',()=>ctx.setDirty?.(input.value!==baseline))
    const error=inlineFormError(input)
    const save = h('button',{type:'submit',class:'btn btn-primary'},ctx.t.save)
    const form = h('form',{novalidate:true,class:'surface stack'},h('label',{class:'field'},ctx.t.interval,input,h('small',{class:'muted'},ctx.t.notificationZero)),error.node,save)
    form.addEventListener('submit',async e=>{
      e.preventDefault(); if(save.disabled)return
      if(!/^[0-9]{1,8}$/.test(input.value)){error.show(ctx.t.invalidNumber,input);return}
      const submitted=input.value;save.disabled=true;save.setAttribute('aria-busy','true');error.clear()
      try { await ctx.action('config',{id:'MSE_REQUEST_NOTIFY_EVERY',value:submitted},{refresh:false});if(ctx.signal?.aborted)return;baseline=submitted;const changed=input.value!==baseline;ctx.setDirty?.(changed);ctx.cache.delete('system-info');if(changed)ctx.feedback(ctx.t.previousSaved,'info',save);else ctx.feedback(ctx.t.saved,'success',save,'check') }
      catch(e){error.show(local(ctx,e?.message||ctx.t.unavailable))}finally{save.disabled=false;save.removeAttribute('aria-busy')}
    })
    root.append(form)
  } catch(e){root.append(errorBox(ctx,e,()=>ctx.navigate('system','notifications')))}
  return root
}
async function credentials(ctx) {
  const root = h('div',{class:'page stack system-page'},pageHeading(ctx.t.credentials,ctx.t.credentialHint))
  try {
    const data = await systemInfo(ctx)
    const list = h('section',{class:'list'})
    for (const [id,name] of fields) {
      const b = h('button',{type:'button',class:'list-row setting-link'},h('span',{class:'row-icon'},icon('key')),h('span',{class:'row-main'},h('strong',{},ctx.t[name]),h('small',{class:'muted'},data.config[id]===true?ctx.t.configured:data.config[id]===false?ctx.t.notConfigured:ctx.t.statusUnknown)),icon('chevron'))
      b.addEventListener('click',()=>{
        const input = h('input',{name:'value',type:'password',required:true,autocomplete:'off',spellcheck:'false',autocapitalize:'none',placeholder:ctx.t.newSecret})
        const err=inlineFormError(input)
        const replace = h('button',{type:'submit',class:'btn btn-primary'},ctx.t.replace)
        const form = h('form',{novalidate:true,class:'stack'},h('p',{class:'muted'},ctx.t.credentialHint),h('label',{class:'field'},ctx.t.newSecret,input),err.node,replace)
        let closed=false,saving=false
        const close = ctx.openPage({title:ctx.t[name],body:form,onBeforeClose:()=>!saving,onClose:()=>{closed=true;input.value=''}})
        form.addEventListener('submit',async event=>{
          event.preventDefault();if(replace.disabled||closed)return
          if(!input.value.trim()){err.show(ctx.t.invalid,input);return}
          const ok=await ctx.confirm({title:ctx.t.replace,message:ctx.t.credentialConfirm,confirmLabel:ctx.t.replace,danger:true})
          if(!ok||closed)return
          const raw=input.value.trim();if(!raw)return
          saving=true;input.disabled=true;input.value='';replace.disabled=true;err.clear()
          try{await ctx.action('config',{id,value:raw},{refresh:false});if(closed||ctx.signal?.aborted)return;ctx.cache.delete('system-info');const tag=b.querySelector('small');if(tag)tag.textContent=ctx.t.configured;close();ctx.feedback(ctx.t.credentialSaved,'success',b,'check')}
          catch(e){if(!closed&&!ctx.signal.aborted){err.show(e.code==='invalid'?ctx.t.invalid:ctx.t.credentialUnconfirmed)}}finally{saving=false;input.disabled=false;replace.disabled=false}
        })
      })
      list.append(b)
    }
    root.append(list)
  } catch(e){root.append(errorBox(ctx,e,()=>ctx.navigate('system','credentials')))}
  return root
}
function maintenance(ctx) {
  const root=h('div',{class:'page stack system-page'},pageHeading(ctx.t.maintenance,ctx.t.maintenanceHint))
  root.append(h('section',{class:'surface stack'},h('h2',{},ctx.t.update),h('p',{class:'muted'},ctx.t.updatePrompt),runButton(ctx,ctx.t.updateMse,async control=>{
    if(!await ctx.confirm({title:ctx.t.updateMse,message:ctx.t.updatePrompt,confirmLabel:ctx.t.updateMse,danger:true}))return
    if(ctx.signal?.aborted)return
    control.setAttribute('aria-busy','true')
    await ctx.action('update',{}, {refresh:false});if(ctx.signal?.aborted)return;ctx.feedback(ctx.t.serviceQueued,'success',control,'line')
  },{kind:'danger',deferBusy:true})))
  return root
}
async function about(ctx) {
  const root=h('div',{class:'page stack system-page'},h('div',{class:'about-heading'},h('span',{class:'about-slot'},coreMark('about-mark',72)),pageHeading(ctx.t.about,ctx.t.aboutHint)))
  const data=await systemInfo(ctx).catch(()=>null)
  root.append(h('section',{class:'list'},
    item(ctx,ctx.t.version,ctx.state?.version),item(ctx,ctx.t.publicEndpoint,ctx.state?.publicUrl),item(ctx,ctx.t.ownerLabel,data?.owner),item(ctx,ctx.t.gateway,ctx.state?.gatewayOffline?ctx.t.noGateway:Array.isArray(ctx.state?.devices)?ctx.t.gatewayResponding:ctx.t.gatewayUnverified)))
  return root
}
export function render(ctx) {
  const map={home,services,diagnostics,network,telegram,notifications,credentials,maintenance,about}
  return (map[ctx.route.view]||home)(ctx)
}
