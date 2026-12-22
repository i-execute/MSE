import { h, icon, button } from './ui.js'
import { haptic } from './telegram.js'
import { accessStatus, deviceStatus, deviceName, accountList, validDevices, pendingList, queueTitle, sectionTitle, setText, unavailablePanel, phrase, numberText, orderNodes, setHidden, setAttr } from './overview.js'

const dateFormat = new Intl.DateTimeFormat('en',{dateStyle:'medium',timeStyle:'short'})
const asText = value => ['number','string'].includes(typeof value) ? String(value).trim() : ''
const lower = value => asText(value).normalize('NFC').toLowerCase()
const statusText = (value,t) => value === 'unknown' ? t.accessUnknownStatus : t[value]
function statusPill() {
  const node=h('span',{class:'status-pill'})
  function update(status,t) {
    setHidden(node,!status)
    if(!status || node.dataset.state===status)return
    node.dataset.state=status
    node.replaceChildren(icon(status==='unknown'?'info':status,12),h('span',{text:statusText(status,t)}))
  }
  return {node,update}
}
const filters = ['all','pending','active','revoked']
const pageSize = 25
function siteText(raw) {
  const value=asText(raw)
  if(!value) return ''
  try { const u=new URL(/^https?:\/\//i.test(value)?value:'https://'+value); return !u.username && !u.password && ['https:','http:'].includes(u.protocol) ? u.hostname : '' } catch { return '' }
}
function dateText(value,t) {
  if(value == null || value==='') return t.accessUnknown
  const date=new Date(value)
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : t.accessUnknown
}
function plural(n,one,many) { return n===1 ? one : phrase(many,{count:numberText(n)}) }
function actionRow(symbol,handler) {
  const title=h('bdi',{class:'row-title',dir:'auto'}),meta=h('span',{class:'row-meta',dir:'auto'})
  const state=statusPill()
  const node=h('button',{type:'button',class:'list-row',onClick:handler},h('span',{class:'row-icon'},icon(symbol)),h('span',{class:'row-main'},title,meta),state.node,icon('chevron',16))
  function update(label,caption,status,t) {
    setText(title,label); setText(meta,caption||''); setHidden(meta,!caption)
    state.update(status,t)
  }
  return {node,update}
}
function details(lines) {
  return h('dl',{class:'detail-list'},...lines.filter(([,v])=>v!==null&&v!==undefined&&v!=='').map(([key,value,technical])=>h('div',{},h('dt',{text:key}),h('dd',{class:technical?'technical':'',dir:'auto',text:value}))))
}
function listRows(parent,fallback) {
  const byKey=new Map()
  return (list,make,patch) => {
    const keep=new Set(list.map(item=>item.key))
    for(const key of byKey.keys()) if(!keep.has(key)) byKey.delete(key)
    orderNodes(parent,list.map(item=>{
      let row=byKey.get(item.key)
      if(!row){row=make(item);byKey.set(item.key,row)}
      patch(row,item); return row.node
    }),fallback)
  }
}
function stateLayout(ctx,title,content,updateContent) {
  const header=h('h1',{text:title})
  const unavailable=unavailablePanel(ctx,ctx.t.accessOfflineHint)
  const node=h('div',{class:'page access-page'},header,content,unavailable)
  function update(state) {
    const devices=validDevices(state)
    setHidden(unavailable,!!devices);setHidden(content,!devices)
    if(devices) updateContent(devices,state,header)
    else updateContent([],{},header,true)
  }
  update(ctx.state)
  return {node,update}
}
function accountName(a,t) {return asText(a?.name)||t.accessAccountFallback}
function accountsCaption(d,t) {
  const linked=accountList(d), first=linked[0]
  if(linked.length===1)return asText(first.name)||asText(first.moodleId)||t.accessAccountCountOne
  if(linked.length>1)return plural(linked.length,t.accessAccountCountOne,t.accessAccountCountMany)
  return asText(d.name)||asText(d.moodleId)||t.accessNoLinked
}
function showDetail(ctx,d,a) {
  ctx.navigate('access',a?'account':'device',a?{id:d.deviceId,account:asText(a.moodleId)}:{id:d.deviceId})
}
function searchState(devices,allowed,mode,t) {
  const domains=new Map()
  const host=raw=>{if(!domains.has(raw))domains.set(raw,siteText(raw));return domains.get(raw)}
  const query=values=>lower(values.filter(v=>typeof v==='string'||typeof v==='number').join(' '))
  if(mode==='allowlist') return allowed.filter(a=>asText(a.moodleId)).map(a=>({key:asText(a.moodleId),permission:a,query:query([a.name,a.moodleId])}))
  if(mode==='pending') return pendingList(devices).map(({device:d,account:a})=>({key:JSON.stringify([d.deviceId,a?.moodleId??null]),d,a,query:query([d.deviceName,d.deviceId,d.name,d.moodleId,a?.name,a?.moodleId,host(a?.site||d.site)])}))
  return devices.map(d=>({key:d.deviceId,d,query:query([deviceName(d,t),d.deviceId,d.name,d.moodleId,host(d.site),...accountList(d).flatMap(a=>[a.name,a.moodleId,host(a.site)])])}))
}
async function copy(ctx,value) {
  try { await navigator.clipboard.writeText(value); if(!ctx.signal.aborted) ctx.toast(ctx.t.accessCopied,'success') }
  catch { if(!ctx.signal.aborted) ctx.toast(ctx.t.accessCopyFail,'error') }
}
function affordances(ctx,status,account,target,perform,linked,hasInactive,reactivatesDevice,revokesDevice) {
  const t=ctx.t, controls=[]
  function command(action,title,msg,danger,kind) {
    return button(title,async()=>{
      if(!await ctx.confirm({title,message:phrase(msg,{target}),confirmLabel:title,danger}) || ctx.signal.aborted) return
      await perform(action)
    },{kind})
  }
  if(status!=='active' || hasInactive) controls.push(command('approve',account?t.accessApproveAccount:t.accessApproveDevice,account?(reactivatesDevice?t.accessApproveBlockedAccountMsg:t.accessApproveAccountMsg):t.accessApproveDeviceMsg,false,'primary'))
  if(status!=='revoked') controls.push(command('revoke',account?t.accessRevokeAccount:t.accessRevokeDevice,account?(revokesDevice?t.accessRevokeLastAccountMsg:t.accessRevokeAccountMsg):t.accessRevokeDeviceMsg,true,'danger'))
  if(account && linked) controls.push(command('disassociate',t.unlink,t.accessUnlinkMsg,true,'quiet'))
  return controls
}
function openAllowSheet(ctx) {
  const t=ctx.t
  const field=h('input',{type:'text',name:'id',required:true,autocomplete:'off',autocapitalize:'none',inputmode:'numeric',pattern:'[0-9]{1,12}',maxlength:12,placeholder:t.accessAllowIdHint})
  const name=h('input',{type:'text',name:'name',autocomplete:'off',maxlength:120})
  const error=h('p',{class:'field-error',role:'alert',hidden:true})
  const save=h('button',{type:'submit',class:'btn btn-primary',text:t.allow})
  const form=h('form',{class:'form-grid'},h('label',{class:'field'},h('span',{class:'field-label',text:t.accessAccountId}),field,h('span',{class:'row-meta',text:t.accessAllowIdHint})),h('label',{class:'field'},h('span',{class:'field-label',text:t.accessOptionalName}),name),error,save)
  let busy=false
  const close=ctx.showSheet({title:t.accessAllowNew,body:form,onBeforeClose:()=>!busy})
  form.addEventListener('submit',async e=>{
    e.preventDefault()
    if(busy || ctx.signal.aborted || !field.validity.valid)return
    const id=field.value.trim(), label=name.value.trim()
    error.hidden=true
    if(!validDevices(ctx.state)){error.textContent=t.accessOfflineHint;error.hidden=false;return}
    if(!/^\d{1,12}$/.test(id)) {error.textContent=t.accessAllowIdHint;error.hidden=false;field.focus();return}
    busy=true;save.disabled=true
    try {
      if(!await ctx.confirm({title:t.accessAllowNew,message:phrase(t.accessAllowMsg,{target:id}),confirmLabel:t.allow,danger:false}) || ctx.signal.aborted || !form.isConnected) return
      if(!validDevices(ctx.state)){error.textContent=t.accessOfflineHint;error.hidden=false;return}
      await ctx.action('allow',{id,name:label})
      if(!ctx.signal.aborted){close();ctx.toast(t.accessActionDone,'success')}
    } catch (e) {
      if(e.name!=='AbortError' && form.isConnected){error.textContent=t.accessActionError;error.hidden=false}
    } finally {busy=false;save.disabled=false}
  })
}
function directory(ctx,mode) {
  const {t}=ctx, home=mode==='home', pending=mode==='pending', allow=mode==='allowlist'
  const baseKey='directory-'+mode
  const title=home?t.access:pending?t.accessPendingFilter:t.accessAllowlist
  const titleText=home?t.accessDirectory:pending?t.accessPendingFilter:t.accessAllowlist
  let filter=home && filters.includes(ctx.route.params?.filter) ? ctx.route.params.filter : home && filters.includes(ctx.cache.get(baseKey+'-filter')) ? ctx.cache.get(baseKey+'-filter') : 'all'
  let limit=ctx.cache.get(baseKey+'-limit')||pageSize, records=[], totalDevices=0, quota=null, hasPermissions=false
  let query=ctx.cache.get(baseKey+'-query')||''
  const input=h('input',{type:'search',maxlength:250,autocomplete:'off',autocapitalize:'none',spellcheck:'false',value:query,placeholder:home?t.accessFindDevice:pending?t.accessFindRequest:t.accessFindPermission,'aria-label':home?t.accessFindDevice:pending?t.accessFindRequest:t.accessFindPermission})
  const search=h('label',{class:'search-field'},icon('search'),input)
  const tabs=filters.map(key=>button(key==='all'?t.accessAll:t[key],()=>{
    if(key===filter)return
    haptic('selection');filter=key;ctx.route.params.filter=key;ctx.cache.set(baseKey+'-filter',key);limit=pageSize;ctx.cache.set(baseKey+'-limit',limit);draw()
  },{kind:'quiet'}))
  const segments=h('div',{class:'segmented filter-group',role:'group','aria-label':t.accessFilter},...tabs)
  const qrow=actionRow('clock',()=>ctx.navigate('access','pending'))
  const permissions=actionRow('shield',()=>ctx.navigate('access','allowlist'))
  const rows=h('div',{class:'list'}), patchRows=listRows(rows,input)
  const note=h('h2'), emptyCopy=h('p'), reset=button(t.accessClearFilters,()=>{filter='all';if(home)ctx.route.params.filter='all';input.value=query='';limit=pageSize;ctx.cache.set(baseKey+'-query','');ctx.cache.set(baseKey+'-filter','all');ctx.cache.set(baseKey+'-limit',limit);draw();input.focus()},{kind:'quiet'})
  const empty=h('div',{class:'empty-state'},icon(home?'device':pending?'clock':'shield',24),note,emptyCopy,reset)
  const range=h('span',{class:'row-meta',role:'status','aria-live':'polite'})
  const next=button(t.accessMore,()=>{limit+=pageSize;ctx.cache.set(baseKey+'-limit',limit);draw()},{kind:'quiet'})
  const pagination=h('div',{class:'directory-pagination'},range,next)
  const searchHeading=home?sectionTitle(titleText):null
  const content=h('div',{class:'stack'},home && h('div',{class:'list'},qrow.node,permissions.node),allow && h('p',{class:'muted',text:t.accessPermissionHelp}),allow && h('div',{class:'actions'},button(t.accessAllowNew,()=>openAllowSheet(ctx),{kind:'primary',icon:'plus'})),pending && h('p',{class:'muted',text:t.accessPendingHelp}),h('section',{class:'section'},searchHeading,search,home&&segments,rows,empty,pagination))
  let timer
  input.addEventListener('input',()=>{query=input.value.slice(0,250);limit=pageSize;ctx.cache.set(baseKey+'-limit',limit);ctx.cache.set(baseKey+'-query',query);clearTimeout(timer);timer=setTimeout(draw,75)})
  function create(item) {
    if(allow) return actionRow('key',()=>ctx.navigate('access','permission',{account:item.key}))
    if(pending)return actionRow(item.a?'user':'device',()=>showDetail(ctx,item.d,item.a))
    return actionRow('device',()=>ctx.navigate('access','device',{id:item.key}))
  }
  function patch(row,item) {
    if(allow) {const a=item.permission;row.update(asText(a.name)||t.accessAccountFallback,t.accessAccountId+' '+asText(a.moodleId),'',t);return}
    const {d,a}=item
    if(pending) row.update(a?accountName(a,t):asText(d.name)||deviceName(d,t),a?phrase(t.accessOnDevice,{device:deviceName(d,t)}):[deviceName(d,t),siteText(d.site)].filter(Boolean).join(' · '),'pending',t)
    else {
      const used=numberText(d.quotaUsed)
      const usage=used!==null && quota!==null ? phrase(t.accessUsageToday,{used,limit:quota}):''
      row.update(deviceName(d,t),[accountsCaption(d,t),usage].filter(Boolean).join(' · '),deviceStatus(d),t)
    }
  }
  function draw() {
    const normalized=lower(query), filtered=records.filter(entry=>(!home || filter==='all'||deviceStatus(entry.d)===filter) && (!normalized || entry.query.includes(normalized)))
    const shown=filtered.slice(0,limit)
    if(home) tabs.forEach((b,i)=>setAttr(b,'aria-pressed',String(filter===filters[i])))
    patchRows(shown,create,patch)
    setHidden(rows,!shown.length);setHidden(empty,!!shown.length)
    const narrowed=!!query || (home && filter!=='all')
    setText(note,allow&&!hasPermissions?t.accessUnknown:query?t.accessNoMatches:home?(narrowed?t.accessNoMatchesState:t.noDevices):pending?t.accessNoRequests:t.accessEmptyAllowed)
    setText(emptyCopy,home&&!totalDevices&&!query?t.accessDirectoryEmpty:'');setHidden(emptyCopy,!emptyCopy.textContent)
    setHidden(reset,!narrowed)
    setHidden(next,shown.length===filtered.length)
    setHidden(pagination,filtered.length<=pageSize)
    setText(range,phrase(t.accessShows,{shown:numberText(shown.length),total:numberText(filtered.length)}))
  }
  const view=stateLayout(ctx,title,content,(devices,state)=>{
    totalDevices=devices.length;quota=numberText(state.quota)
    hasPermissions=Array.isArray(state.allow)
    const allowed=hasPermissions?state.allow.filter(a=>a&&asText(a.moodleId)):[]
    if(home){
      const outstanding=pendingList(devices).length
      qrow.update(queueTitle(outstanding,t),t.usageReview,'',t);setHidden(qrow.node,!outstanding)
      permissions.update(t.accessAllowlist,hasPermissions?plural(allowed.length,t.accessAllowedOne,t.accessAllowedMany):t.accessUnknown,'',t)
    }
    records=searchState(devices,allowed,mode,t)
    draw()
  })
  view.dispose=()=>clearTimeout(timer)
  return view
}
function permissionDetail(ctx) {
  const {t}=ctx, id=asText(ctx.route.params?.account)
  const title=h('h2',{class:'section-title'}), facts=h('div')
  const idCopy=button(t.accessCopyId,()=>copy(ctx,id),{kind:'quiet',icon:'copy'})
  const remove=button(t.accessRemoveAllowed,async()=>{
    const confirmed=await ctx.confirm({title:t.accessRemoveAllowed,message:phrase(t.accessDisallowMsg,{target:id}),confirmLabel:t.accessRemoveAllowed,danger:true})
    if(!confirmed || ctx.signal.aborted || !validDevices(ctx.state) || !Array.isArray(ctx.state.allow) || !ctx.state.allow.some(a=>a && asText(a.moodleId)===id)) return
    await ctx.action('disallow',{id});if(!ctx.signal.aborted){ctx.toast(t.accessActionDone,'success');ctx.back()}
  },{kind:'danger',icon:'remove'})
  const full=h('section',{class:'section'},title,facts,h('div',{class:'actions'},idCopy,remove))
  const goneLabel=h('p'),gone=h('div',{class:'empty-state'},goneLabel,button(t.accessAllowlist,()=>ctx.navigate('access','allowlist'),{kind:'quiet'}))
  let stamp=''
  return stateLayout(ctx,t.accessPermissionScope,h('div',{},full,gone),(devices,state)=>{
    const a=Array.isArray(state.allow) ? state.allow.find(item=>item&&asText(item.moodleId)===id) : null
    setText(goneLabel,Array.isArray(state.allow)?t.accessMissingPermission:t.accessUnknown)
    setHidden(full,!a);setHidden(gone,!!a)
    if(!a){facts.replaceChildren();setText(title,'');stamp='';return}
    setText(title,asText(a.name)||t.accessAccountFallback)
    const sig=JSON.stringify([id,a.added]);if(sig===stamp)return
    stamp=sig; facts.replaceChildren(details([[t.accessAccountId,id,true],[t.accessRegistered,a.added?dateText(a.added,t):null]]))
  })
}
function entityDetail(ctx,accountView) {
  const {t}=ctx, deviceId=asText(ctx.route.params?.id), accountId=asText(ctx.route.params?.account)
  const heading=h('h2',{class:'section-title',dir:'auto'}), badge=statusPill(),context=h('p',{class:'row-meta'})
  const factBox=h('div'),actionBox=h('div',{class:'actions'})
  const accounts=h('div',{class:'list'}),patchAccounts=listRows(accounts)
  const emptyAccounts=h('p',{class:'empty-state',text:t.accessNoLinked})
  const linked=h('section',{class:'section'},sectionTitle(t.accessLinked),accounts,emptyAccounts)
  const idToCopy=accountView?accountId:deviceId
  const copyButton=button(t.accessCopyId,()=>copy(ctx,idToCopy),{kind:'quiet',icon:'copy'})
  const viewDevice=accountView && button(t.accessViewDevice,()=>ctx.navigate('access','device',{id:deviceId}),{kind:'quiet',icon:'device'})
  const actionsSection=h('section',{class:'section'},sectionTitle(accountView?t.access:t.accessDeviceRule),!accountView&&h('p',{class:'row-meta',text:t.accessRootWide}),actionBox)
  const detail=h('div',{class:'stack'},h('section',{class:'section'},h('div',{class:'section-heading'},heading,badge.node),context,factBox,h('div',{class:'actions'},copyButton,viewDevice)),!accountView&&linked,actionsSection)
  const missing=h('div',{class:'empty-state'},h('p',{text:accountView?t.accessMissingAccount:t.accessMissing}),button(t.accessReturn,()=>ctx.navigate('access','home'),{kind:'quiet'}))
  let factsKey='',actionKey='',busy=false
  function resolve(state) {
    const d=validDevices(state)?.find(item=>item.deviceId===deviceId)
    const a=d && accountView ? accountList(d).find(item=>asText(item.moodleId)===accountId) : null
    return {d,a,exists:!!d && (!accountView || !!a)}
  }
  function accessStamp(d) {return JSON.stringify([deviceStatus(d),accountList(d).map(a=>[asText(a.moodleId),accessStatus(a.status)])])}
  async function perform(action,expected) {
    if(busy||ctx.signal.aborted)return
    const {d,a,exists}=resolve(ctx.state)
    if(!exists || !d)return
    if(accessStamp(d)!==expected){ctx.toast(t.accessChanged,'info');return}
    const scopeStatus=accountView?accessStatus(a.status):deviceStatus(d)
    const hasInactive=!accountView && accountList(d).some(item=>item.status!=='active')
    if(action==='approve'&&scopeStatus==='active'&&!hasInactive || action==='revoke'&&scopeStatus==='revoked')return
    busy=true;for(const b of actionBox.children)b.disabled=true
    try {
      await ctx.action(action,{device:deviceId,id:accountView?accountId:''})
      if(!ctx.signal.aborted){ctx.toast(t.accessActionDone,'success');if(action==='disassociate')ctx.back()}
    } finally {busy=false;for(const b of actionBox.children)b.disabled=false}
  }
  return stateLayout(ctx,accountView?t.accessAccountDetail:t.accessDetails,h('div',{},detail,missing),(devices,state)=>{
    const {d,a,exists}=resolve(state)
    setHidden(missing,exists);setHidden(detail,!exists)
    if(!exists) {factsKey=actionKey='';setText(heading,'');setText(context,'');factBox.replaceChildren();actionBox.replaceChildren();patchAccounts([],()=>{},()=>{});return}
    const name=accountView?accountName(a,t):deviceName(d,t)
    const status=accountView?accessStatus(a.status):deviceStatus(d)
    const target=accountView?name+' ('+accountId+')':name
    setText(heading,name);badge.update(status,t)
    setText(context,accountView?phrase(t.accessOnDevice,{device:deviceName(d,t)}):'');setHidden(context,!context.textContent)
    const quota=numberText(d.quotaUsed)===null?t.accessUnknown:numberText(state.quota)===null?numberText(d.quotaUsed):phrase(t.accessLimitOf,{used:numberText(d.quotaUsed),limit:numberText(state.quota)})
    const lines=accountView?[[t.accessAccountId,accountId,true],[t.usageDeviceCounts,statusText(deviceStatus(d),t)],[t.accessSite,siteText(a.site)||null],[t.accessRegistered,a.at?dateText(a.at,t):null]]:[[t.accessDeviceId,deviceId,true],[t.accessSite,siteText(d.site)||null],[t.accessSeen,dateText(d.seen,t)],[t.accessRegistered,d.created?dateText(d.created,t):null],[t.accessRequests,numberText(d.requests)??t.accessUnknown],[t.accessQuota,quota]]
    if(!accountView && !accountList(d).length && asText(d.moodleId))lines.push([t.accessAccountId,asText(d.moodleId),true])
    const sig=JSON.stringify(lines)
    if(sig!==factsKey){factBox.replaceChildren(details(lines));factsKey=sig}
    if(!accountView){
      const entries=accountList(d).map(item=>({key:asText(item.moodleId),a:item}))
      setHidden(emptyAccounts,!!entries.length);setHidden(accounts,!entries.length)
      patchAccounts(entries,entry=>actionRow('user',()=>ctx.navigate('access','account',{id:deviceId,account:entry.key})),(row,{a})=>row.update(accountName(a,t),[asText(a.moodleId),siteText(a.site)].filter(Boolean).join(' · '),accessStatus(a.status),t))
    }
    const hasInactive=!accountView && accountList(d).some(item=>item.status!=='active')
    const stamp=accessStamp(d), actionsSig=JSON.stringify([stamp,target])
    if(actionsSig!==actionKey){
      const reactivatesDevice=accountView && deviceStatus(d)==='revoked'
      const revokesDevice=accountView && deviceStatus(d)!=='revoked' && accountList(d).every(item=>asText(item.moodleId)===accountId || item.status==='revoked')
      actionBox.replaceChildren(...affordances(ctx,status,accountView,target,action=>perform(action,stamp),!!a,hasInactive,reactivatesDevice,revokesDevice))
      actionKey=actionsSig
      for(const b of actionBox.children)b.disabled=busy
    }
  })
}
export function render(ctx) {
  const view=ctx.route.view
  if(view==='device'||view==='account')return entityDetail(ctx,view==='account')
  if(view==='permission')return permissionDetail(ctx)
  return directory(ctx,view==='pending'||view==='allowlist'?view:'home')
}
