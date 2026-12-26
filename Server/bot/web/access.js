import { h, icon, button, pageHeading, statePanel, inlineState, inlineFormError } from './ui.js'
import { haptic, surfaceVisible } from './telegram.js'
import { accountOrigin } from './api.js'
import { accessStatus, deviceStatus, deviceName, accountList, validDevices, pendingList, queueTitle, sectionTitle, setText, unavailablePanel, phrase, numberText, orderNodes, setHidden, setAttr } from './overview.js'

const expiryFormat=new Intl.DateTimeFormat('en',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'})
const dateFormat = new Intl.DateTimeFormat('en',{dateStyle:'medium',timeStyle:'short'})
const asText = value => ['number','string'].includes(typeof value) ? String(value).trim() : ''
const lower = value => asText(value).normalize('NFC').toLowerCase()
const statusText = (value,t) => value==='blocked' ? t.accessModeRestricted : value === 'unknown' ? t.accessUnknownStatus : t[value]
function statusPill() {
  const node=h('span',{class:'status-pill'})
  function update(status,t) {
    setHidden(node,!status)
    if(!status || node.dataset.state===status)return
    node.dataset.state=status
    node.replaceChildren(icon(({unknown:'info',expiryAwaiting:'clock',expired:'clock',temporary:'clock',blocked:'ban'})[status]||status,12),h('span',{text:statusText(status,t)}))
  }
  return {node,update}
}
const filters = ['all','pending','active','revoked']
const pageSize = 25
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
  const node=h('div',{class:'page access-page'},pageHeading(header),content,unavailable)
  let deadlineTimer
  function update(state) {
    clearTimeout(deadlineTimer)
    const devices=validDevices(state)
    setHidden(unavailable,!!devices);setHidden(content,!devices)
    if(devices) {
      updateContent(devices,state,header)
      const now=Date.now()
      let nearest=Infinity
      for(const d of devices)for(const a of Array.isArray(d.accounts)?d.accounts:[]) {
        if(a?.status!=='active'||!a.expiresAt)continue
        const end=Date.parse(a.expiresAt)
        if(end>now && end<nearest)nearest=end
      }
      if(Number.isFinite(nearest)&&nearest-now<=2147483645)deadlineTimer=setTimeout(()=>{
        if(ctx.signal.aborted)return
        update(ctx.state)
        if(navigator.onLine&&surfaceVisible())void ctx.refresh().catch(()=>{})
      },nearest-now+1)
    }
    else updateContent([],{},header,true)
  }
  ctx.signal.addEventListener('abort',()=>clearTimeout(deadlineTimer),{once:true})
  update(ctx.state)
  return {node,update}
}
function accountName(a,t) {return asText(a?.name)||t.accessAccountFallback}
const pairKey=a=>JSON.stringify([accountOrigin(a?.site),asText(a?.moodleId)])
const policy=state=>state?.accessPolicyVersion===2 && Number.isSafeInteger(state.accessGeneration) && state.accessGeneration>=0 && !state.gatewayOffline
const modeText=(mode,t)=>({single:t.accessModeSingle,shared:t.accessModeShared,restricted:t.accessModeRestricted,unlinked:t.accessModeUnlinked})[mode]||t.accessUnknown
function elapsedExpiry(a){return !!a.expiresAt&&!(Date.parse(a.expiresAt)>Date.now())}
function effectivePair(d,a){return !d.banned && deviceStatus(d)==='active' && ['single','shared'].includes(d.accessMode) && a.status==='active' && !elapsedExpiry(a)}
function accountBadge(d,a) {
  if(a.status==='active'&&(d.banned||d.accessMode==='restricted'))return 'blocked'
  if(a.status==='active'&&elapsedExpiry(a))return 'expiryAwaiting'
  return a.status==='active'&&a.expiresAt?'temporary':accessStatus(a.status)
}
function expiryText(a,t) {
  if(a.expiresAt===null||a.expiresAt===undefined)return null
  const n=Date.parse(a.expiresAt)
  return Number.isFinite(n)?expiryFormat.format(n):t.accessUnknown
}
function accountsCaption(d,t) {
  const links=accountList(d)
  if(links.length>1){
    if(d.banned||!['single','shared'].includes(d.accessMode))return plural(links.length,t.accessAccountCountOne,t.accessAccountCountMany)
    return phrase(t.accessActiveLinks,{active:numberText(links.filter(a=>effectivePair(d,a)).length),total:numberText(links.length)})
  }
  if(links.length===1)return asText(links[0].name)||asText(links[0].moodleId)
  return t.accessNoLinked
}
function tupleRoute(d,a) {return {id:d.deviceId,account:asText(a.moodleId),site:accountOrigin(a.site)}}
function showDetail(ctx,d,a) {ctx.navigate('access',a?'account':'device',a?tupleRoute(d,a):{id:d.deviceId})}
function scopeTarget(d,a,t) {
  return phrase(t.accessScopedSubject,{name:accountName(a,t),id:asText(a.moodleId),site:accountOrigin(a.site)||t.accessSiteUnknown,device:deviceName(d,t),deviceId:d.deviceId})
}
function deviceStamp(d,generation) {return JSON.stringify([generation,d.accessMode,deviceStatus(d),accountList(d).map(a=>[pairKey(a),a.status,a.expiresAt,a.at])])}
function validAccountId(a){return /^(?:[0-9]{1,12})$/.test(String(a?.moodleId)) && ['string','number'].includes(typeof a?.moodleId)}
function uniqueScope(d,a) {
  const key=pairKey(a)
  return validAccountId(a)&&Array.isArray(d.accounts)&&d.accounts.filter(row=>row&&pairKey(row)===key).length===1
}
function remainingLimit(a) {
  if(!a?.expiresAt)return 24
  const end=Date.parse(a.expiresAt)
  return Number.isFinite(end)?Math.max(0,Math.min(24,Math.ceil((end-Date.now())/3600000)-1)):0
}
function eligibleTime(d,a) {
  return d.canLimitAccess===true && d.accessMode==='single' && !d.banned && deviceStatus(d)==='active' && accountList(d).length===1 && a?.status==='active' && !!accountOrigin(a.site) && uniqueScope(d,a) && remainingLimit(a)>0
}
async function mutate(ctx,action,args,matches) {
  if(ctx.signal.aborted)return false
  if(!policy(ctx.state)||!validDevices(ctx.state)){ctx.feedback(ctx.state?.gatewayOffline?ctx.t.accessOfflineHint:ctx.t.accessPolicyOld,'error');return false}
  if(!matches(ctx.state)){ctx.feedback(ctx.t.accessChanged,'info');return false}
  try {await ctx.action(action,{...args,generation:String(ctx.state.accessGeneration)});return !ctx.signal.aborted}
  catch(e) {
    if(e.code!=='conflict')throw e
    try{await ctx.refresh()}catch{}
    if(!ctx.signal.aborted)ctx.feedback(ctx.t.accessPermissionChanged,'info')
    return false
  }
}
function searchState(devices,allowed,mode,t) {
  const domains=new Map(),host=raw=>{if(!domains.has(raw))domains.set(raw,accountOrigin(raw));return domains.get(raw)}
  const query=values=>lower(values.filter(v=>typeof v==='string'||typeof v==='number').join(' '))
  if(mode==='allowlist')return allowed.map(a=>({key:asText(a.moodleId),permission:a,query:query([a.name,a.moodleId])}))
  if(mode==='pending'||mode==='permissions'||mode==='choose'){
    const pairs=mode==='pending'?pendingList(devices):devices.flatMap(device=>accountList(device).filter(a=>mode==='choose'||effectivePair(device,a)).map(account=>({device,account})))
    return pairs.map(({device:d,account:a})=>({key:JSON.stringify([d.deviceId,a?pairKey(a):null]),d,a,query:query([d.deviceName,d.deviceId,a?.name,a?.moodleId,host(a?.site||d.site)])}))
  }
  return devices.map(d=>({key:d.deviceId,d,query:query([deviceName(d,t),d.deviceId,d.name,d.moodleId,host(d.site),...accountList(d).flatMap(a=>[a.name,a.moodleId,host(a.site)])])}))
}
function openTimeEditor(ctx,d,a,commit) {
  const {t}=ctx,subject=scopeTarget(d,a,t),maximum=remainingLimit(a),label=a.expiresAt?t.accessShortenTime:t.accessTimeLimit
  const input=h('input',{type:'number',name:'hours',min:1,max:maximum,step:1,value:'1',required:true,inputmode:'numeric',autocomplete:'off'})
  const problem=inlineFormError(input)
  const save=h('button',{class:'btn btn-primary',type:'submit',text:t.accessReviewTime})
  const form=h('form',{novalidate:true,class:'form-grid'},h('p',{class:'grant-scope',text:subject}),h('p',{class:'muted',text:t.accessTimeHelp}),h('label',{class:'field grant-duration'},h('span',{class:'field-label',text:t.accessDurationHours}),input,h('span',{class:'row-meta',text:maximum===24?t.accessHoursHint:phrase(t.accessShorterHours,{max:maximum})})),a.expiresAt&&h('p',{class:'access-grant-summary',text:t.accessEnds+': '+expiryText(a,t)}),h('p',{class:'row-meta',text:t.accessLocalExpiry}),problem.node,save)
  let busy=false
  const close=ctx.openPage({title:t.accessTimeTitle,body:form,onBeforeClose:()=>!busy})
  form.addEventListener('submit',async event=>{
    event.preventDefault()
    if(busy||ctx.signal.aborted)return
    const hours=Number(input.value)
    if(!input.validity.valid||!Number.isInteger(hours)||hours<1||hours>remainingLimit(a)){problem.show(a.expiresAt?t.accessTimeNoExtend:t.accessHoursHint,input);return}
    busy=true;save.disabled=true;problem.clear()
    try{
      const message=phrase(hours===1?t.accessTimeConfirmOne:t.accessTimeConfirm,{target:subject,hours})
      if(!await ctx.confirm({title:label,message,confirmLabel:label,danger:false})||ctx.signal.aborted)return
      if(await commit(hours)){close();ctx.feedback(t.accessTimeResult,'success')}
      else problem.show(t.accessPolicyDenied)
    }catch(e){if(!ctx.signal.aborted)problem.show(e.message||t.accessActionError)}
    finally{busy=false;save.disabled=false}
  })
}
async function copy(ctx,value,control) {
  try { await navigator.clipboard.writeText(value); if(!ctx.signal.aborted) ctx.feedback(ctx.t.accessCopied,'success',control,'check') }
  catch { if(!ctx.signal.aborted) ctx.feedback(ctx.t.accessCopyFail,'error',control) }
}
function confirmAction(ctx,title,message,danger,kind,action) {
  return button(title,async()=>{
    if(await ctx.confirm({title,message,confirmLabel:title,danger})&&!ctx.signal.aborted)await action()
  },{kind})
}
function openAllowSheet(ctx) {
  const t=ctx.t
  const field=h('input',{type:'text',name:'id',required:true,autocomplete:'off',autocapitalize:'none',inputmode:'numeric',pattern:'[0-9]{1,12}',maxlength:12,placeholder:t.accessAllowIdHint})
  const name=h('input',{type:'text',name:'name',autocomplete:'off',maxlength:120})
  const error=inlineFormError(field)
  const save=h('button',{type:'submit',class:'btn btn-primary',text:t.accessSaveId})
  const form=h('form',{novalidate:true,class:'form-grid'},h('label',{class:'field'},h('span',{class:'field-label',text:t.accessAccountId}),field,h('span',{class:'row-meta',text:t.accessAllowIdHint})),h('label',{class:'field'},h('span',{class:'field-label',text:t.accessOptionalName}),name),error.node,save)
  let busy=false
  const close=ctx.openPage({title:t.accessSaveId,body:form,onBeforeClose:()=>!busy})
  form.addEventListener('submit',async e=>{
    e.preventDefault()
    if(busy || ctx.signal.aborted)return
    const id=field.value.trim(), label=name.value.trim()
    error.clear()
    if(!validDevices(ctx.state)){error.show(t.accessOfflineHint);return}
    if(!field.validity.valid||!/^\d{1,12}$/.test(id)) {error.show(t.accessAllowIdHint,field);return}
    busy=true;save.disabled=true
    try {
      const generation=ctx.state?.accessGeneration
      if(!await ctx.confirm({title:t.accessSaveId,message:phrase(t.accessSaveIdConfirm,{target:id}),confirmLabel:t.accessSaveId,danger:false}) || ctx.signal.aborted || !form.isConnected) return
      if(!validDevices(ctx.state)){error.show(t.accessOfflineHint);return}
      if(await mutate(ctx,'allow',{id,name:label},state=>state.accessGeneration===generation&&Array.isArray(state.allow)&&!state.allow.some(item=>asText(item?.moodleId)===id))){close();ctx.feedback(t.accessSaved,'success')}
    } catch (e) {
      if(e.name!=='AbortError' && form.isConnected){error.show(t.accessActionError)}
    } finally {busy=false;save.disabled=false}
  })
}
function directory(ctx,mode) {
  const {t}=ctx, home=mode==='home', pending=mode==='pending', saved=mode==='allowlist', grants=mode==='permissions', choose=mode==='choose'
  const baseKey='directory-'+mode
  const title=home?t.access:pending?t.accessPendingFilter:saved?t.accessSavedIds:grants?t.accessPermissions:t.accessChooseAccount
  const searchLabel=home?t.accessFindDevice:pending?t.accessFindRequest:saved?t.accessFindPermission:choose?t.accessSelect:t.accessFindGrant
  let filter=home&&filters.includes(ctx.route.params?.filter)?ctx.route.params.filter:home&&filters.includes(ctx.cache.get(baseKey+'-filter'))?ctx.cache.get(baseKey+'-filter'):'all'
  let limit=ctx.cache.get(baseKey+'-limit')||pageSize, records=[], totalDevices=0,quota=null,hasPermissions=false
  let query=ctx.cache.get(baseKey+'-query')||''
  const input=h('input',{type:'search',maxlength:250,autocomplete:'off',autocapitalize:'none',spellcheck:'false',value:query,placeholder:searchLabel,'aria-label':searchLabel})
  const search=h('label',{class:'search-field'},icon('search'),input)
  const tabs=filters.map(key=>button(key==='all'?t.accessAll:t[key],()=>{
    if(key===filter)return
    haptic('selection');filter=key;ctx.route.params.filter=key;ctx.cache.set(baseKey+'-filter',key);limit=pageSize;ctx.cache.set(baseKey+'-limit',limit);draw()
  },{kind:'quiet'}))
  const segments=h('div',{class:'segmented filter-group',role:'group','aria-label':t.accessFilter},...tabs)
  const qrow=actionRow('clock',()=>ctx.navigate('access','pending'))
  const permissions=actionRow('shield',()=>ctx.navigate('access','permissions'))
  const savedIds=actionRow('key',()=>ctx.navigate('access','allowlist'))
  const openSelector=button(t.accessChooseAccount,()=>ctx.navigate('access','choose'),{kind:'primary',icon:'user'})
  const addSaved=button(t.accessSaveId,()=>openAllowSheet(ctx),{kind:'secondary',icon:'plus'})
  const oldNotice=h('p',{class:'inline-note',text:t.accessPolicyOld,hidden:true})
  const rows=h('div',{class:'list'}),patchRows=listRows(rows,input)
  const note=h('h2'),emptyCopy=h('p')
  const reset=button(t.accessClearFilters,()=>{
    filter='all';if(home)ctx.route.params.filter='all';input.value=query='';limit=pageSize
    ctx.cache.set(baseKey+'-query','');ctx.cache.set(baseKey+'-filter','all');ctx.cache.set(baseKey+'-limit',limit);draw();input.focus()
  },{kind:'quiet'})
  const empty=statePanel({symbol:home?'device':pending?'clock':'shield',title:note,message:emptyCopy,actions:reset})
  const range=h('span',{class:'row-meta',role:'status','aria-live':'polite'})
  const next=button(t.accessMore,()=>{
    const start=rows.children.length
    limit+=pageSize;ctx.cache.set(baseKey+'-limit',limit);draw()
    rows.children[start]?.focus()
  },{kind:'quiet'})
  const pagination=h('div',{class:'directory-pagination'},range,next)
  const revokeAll=button(t.accessGlobal,async()=>{
    const initial=ctx.state, devices=validDevices(initial), generation=initial?.accessGeneration
    if(!policy(initial)||!devices||!Number.isSafeInteger(generation)||generation<0)return
    const accounts=devices.reduce((sum,d)=>sum+accountList(d).length,0)
    if(!await ctx.confirm({title:t.accessGlobal,message:phrase(t.accessGlobalConfirm,{devices:numberText(devices.length),accounts:numberText(accounts)}),confirmLabel:t.accessGlobal,danger:true})||ctx.signal.aborted)return
    if(await mutate(ctx,'revokeAll',{generation:String(generation)},state=>state.accessGeneration===generation)){ctx.feedback(t.accessGlobalDone,'success')}
  },{kind:'danger',icon:'ban'})
  const management=h('section',{class:'section permission-maintenance'},sectionTitle(t.accessManaging),h('div',{class:'list'},savedIds.node),h('p',{class:'row-meta',text:t.accessGlobalDetails}),h('div',{class:'actions'},revokeAll))
  const intro=pending?t.accessPendingHelp:saved?t.accessSavedHint:grants?t.accessPermissionsHelp:choose?t.accessChooseHint:''
  const content=h('div',{class:'stack'},oldNotice,home&&h('div',{class:'list'},qrow.node,permissions.node),intro&&h('p',{class:'muted',text:intro}),grants&&h('div',{class:'actions'},openSelector),saved&&h('div',{class:'actions'},addSaved),h('section',{class:'section'},home&&sectionTitle(t.accessDirectory),search,home&&segments,rows,empty,pagination),grants&&management)
  let timer
  input.addEventListener('input',()=>{query=input.value.slice(0,250);limit=pageSize;ctx.cache.set(baseKey+'-limit',limit);ctx.cache.set(baseKey+'-query',query);clearTimeout(timer);timer=setTimeout(draw,75)})
  function create(item) {
    if(saved)return actionRow('key',()=>ctx.navigate('access','permission',{account:item.key}))
    if(!home)return actionRow(item.a?'user':'device',()=>showDetail(ctx,item.d,item.a))
    return actionRow('device',()=>ctx.navigate('access','device',{id:item.key}))
  }
  function patch(row,item) {
    if(saved){const a=item.permission;row.update(asText(a.name)||t.accessAccountFallback,t.accessAccountId+' '+asText(a.moodleId),'',t);return}
    const {d,a}=item
    if(a){
      const what=[t.accessAccountId+' '+asText(a.moodleId),accountOrigin(a.site)||t.accessSiteUnknown,deviceName(d,t)]
      if(a.expiresAt)what.push(t.accessEnds+': '+expiryText(a,t))
      row.update(accountName(a,t),what.join(' · '),accountBadge(d,a),t)
    }else if(pending)row.update(deviceName(d,t),d.deviceId,'pending',t)
    else {
      const used=numberText(d.quotaUsed),usage=used!==null&&quota!==null?phrase(t.accessUsageToday,{used,limit:quota}):''
      row.update(deviceName(d,t),[accountsCaption(d,t),usage].filter(Boolean).join(' · '),d.accessMode==='restricted'?'blocked':deviceStatus(d),t)
    }
  }
  function draw() {
    const normalized=lower(query),filtered=records.filter(entry=>(!home||filter==='all'||deviceStatus(entry.d)===filter)&&(!normalized||entry.query.includes(normalized)))
    const shown=filtered.slice(0,limit)
    if(home)tabs.forEach((b,i)=>setAttr(b,'aria-pressed',String(filter===filters[i])))
    patchRows(shown,create,patch)
    setHidden(rows,!shown.length);setHidden(empty,!!shown.length)
    const narrowed=!!query||(home&&filter!=='all')
    setText(note,saved&&!hasPermissions?t.accessUnknown:query?t.accessNoMatches:home?(narrowed?t.accessNoMatchesState:t.noDevices):pending?t.accessNoRequests:saved?t.accessEmptySaved:choose?t.accessNoAccounts:t.accessNoGranted)
    setText(emptyCopy,home&&!totalDevices&&!query?t.accessDirectoryEmpty:'');setHidden(emptyCopy,!emptyCopy.textContent)
    setHidden(reset,!narrowed);setHidden(next,shown.length===filtered.length);setHidden(pagination,filtered.length<=pageSize)
    setText(range,phrase(t.accessShows,{shown:numberText(shown.length),total:numberText(filtered.length)}))
  }
  const view=stateLayout(ctx,title,content,(devices,state)=>{
    totalDevices=devices.length;quota=numberText(state.quota);hasPermissions=Array.isArray(state.allow)
    const allowed=hasPermissions?state.allow.filter(a=>a&&asText(a.moodleId)):[]
    const v2=policy(state)
    setHidden(oldNotice,v2||!state.devices)
    setHidden(addSaved,!v2);setHidden(revokeAll,!v2||!Number.isSafeInteger(state.accessGeneration)||state.accessGeneration<0)
    const accountCount=devices.reduce((sum,d)=>sum+accountList(d).length,0)
    openSelector.disabled=accountCount===0
    revokeAll.disabled=!devices.some(d=>!d.banned)
    if(home){
      const outstanding=pendingList(devices).length
      qrow.update(queueTitle(outstanding,t),t.usageReview,'',t);setHidden(qrow.node,!outstanding)
      const n=devices.reduce((sum,d)=>sum+accountList(d).filter(a=>effectivePair(d,a)).length,0)
      permissions.update(t.accessPermissions,plural(n,t.accessPairOne,t.accessPairMany),'',t)
    }
    if(grants)savedIds.update(t.accessSavedIds,hasPermissions?plural(allowed.length,t.accessSavedOne,t.accessSavedMany):t.accessUnknown,'',t)
    records=searchState(devices,allowed,mode,t);draw()
  })
  view.dispose=()=>clearTimeout(timer)
  return view
}
function permissionDetail(ctx) {
  const {t}=ctx, id=asText(ctx.route.params?.account)
  const title=h('h2',{class:'section-title'}), facts=h('div')
  const idCopy=button(t.accessCopyId,e=>copy(ctx,id,e.currentTarget),{kind:'quiet',icon:'copy'})
  const remove=button(t.accessRemoveSaved,async()=>{
    const generation=ctx.state?.accessGeneration
    const confirmed=await ctx.confirm({title:t.accessRemoveSaved,message:phrase(t.accessRemoveSavedMessage,{target:id}),confirmLabel:t.accessRemoveSaved,danger:true})
    if(!confirmed || ctx.signal.aborted || !validDevices(ctx.state) || !Array.isArray(ctx.state.allow) || !ctx.state.allow.some(a=>a && asText(a.moodleId)===id)) return
    if(await mutate(ctx,'disallow',{id},state=>state.accessGeneration===generation&&Array.isArray(state.allow)&&state.allow.some(item=>asText(item?.moodleId)===id))){ctx.back(t.accessSavedRemoved)}
  },{kind:'danger',icon:'remove'})
  const full=h('section',{class:'section'},title,facts,h('div',{class:'actions'},idCopy,remove))
  const goneLabel=h('p'),gone=statePanel({symbol:'shield',message:goneLabel,actions:button(t.accessSavedIds,()=>ctx.navigate('access','allowlist'),{kind:'quiet'})})
  let stamp=''
  return stateLayout(ctx,t.accessSavedIds,h('div',{},full,gone),(devices,state)=>{
    setHidden(remove,!policy(state))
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
  const {t}=ctx,deviceId=asText(ctx.route.params?.id),accountId=asText(ctx.route.params?.account),site=accountOrigin(ctx.route.params?.site)
  const heading=h('h2',{class:'section-title',dir:'auto'}),badge=statusPill(),context=h('p',{class:'row-meta'})
  const factBox=h('div'),actionBox=h('div',{class:'actions'}),policyNote=h('p',{class:'row-meta'})
  const accounts=h('div',{class:'list'}),patchAccounts=listRows(accounts)
  const emptyAccounts=inlineState(t.accessNoLinked)
  const linked=h('section',{class:'section'},sectionTitle(t.accessLinked),accounts,emptyAccounts)
  const copyButton=button(t.accessCopyId,e=>copy(ctx,accountView?accountId:deviceId,e.currentTarget),{kind:'quiet',icon:'copy'})
  const viewDevice=accountView&&button(t.accessViewDevice,()=>ctx.navigate('access','device',{id:deviceId}),{kind:'quiet',icon:'device'})
  const actionsSection=h('section',{class:'section'},sectionTitle(accountView?t.access:t.accessDeviceRule),policyNote,actionBox)
  const detail=h('div',{class:'stack'},h('section',{class:'section'},h('div',{class:'section-heading'},heading,badge.node),context,factBox,h('div',{class:'actions'},copyButton,viewDevice)),!accountView&&linked,actionsSection)
  const missing=statePanel({symbol:'device',message:accountView?t.accessMissingAccount:t.accessMissing,actions:button(t.accessReturn,()=>ctx.navigate('access','home'),{kind:'quiet'})})
  let factsKey='',actionKey='',busy=false
  function resolve(state) {
    const d=validDevices(state)?.find(item=>item.deviceId===deviceId)
    const a=accountView&&d?accountList(d).find(item=>asText(item.moodleId)===accountId&&accountOrigin(item.site)===site):null
    return {d,a,exists:!!d&&(!accountView||!!a)}
  }
  async function perform(action,expected,hours) {
    if(busy||ctx.signal.aborted)return false
    const args=accountView?{device:deviceId,id:accountId,site}:{device:deviceId}
    if(action==='temporary')args.hours=String(hours)
    busy=true;for(const btn of actionBox.children)btn.disabled=true
    try {
      const ok=await mutate(ctx,action,args,state=>{
        const {d,a,exists}=resolve(state)
        return exists&&deviceStamp(d,state.accessGeneration)===expected&&(!accountView||(site&&asText(a.moodleId)===accountId))&&(action!=='temporary'||eligibleTime(d,a))
      })
      if(ok&&action!=='temporary'){if(action==='disassociate')ctx.back(t.accessActionDone);else ctx.feedback(t.accessActionDone,'success')}
      return ok
    }finally{busy=false;for(const btn of actionBox.children)btn.disabled=false}
  }
  return stateLayout(ctx,accountView?t.accessAccountDetail:t.accessDetails,h('div',{},detail,missing),(devices,state)=>{
    const {d,a,exists}=resolve(state)
    setHidden(missing,exists);setHidden(detail,!exists)
    if(!exists){factsKey=actionKey='';setText(heading,'');setText(context,'');factBox.replaceChildren();actionBox.replaceChildren();patchAccounts([],()=>{},()=>{});return}
    const entries=accountList(d),name=accountView?accountName(a,t):deviceName(d,t)
    const status=accountView?accountBadge(d,a):d.accessMode==='restricted'?'blocked':deviceStatus(d)
    const target=accountView?scopeTarget(d,a,t):entries.length===1?phrase(t.accessSingleDeviceTarget,{name,id:deviceId,site:accountOrigin(entries[0].site)||t.accessSiteUnknown,account:asText(entries[0].moodleId)}):phrase(t.accessDeviceTarget,{name,id:deviceId,count:numberText(entries.length)})
    setText(heading,name);badge.update(status,t)
    setText(context,accountView?phrase(t.accessOnDevice,{device:deviceName(d,t)}):'');setHidden(context,!context.textContent)
    const quota=numberText(d.quotaUsed)===null?t.accessUnknown:numberText(state.quota)===null?numberText(d.quotaUsed):phrase(t.accessLimitOf,{used:numberText(d.quotaUsed),limit:numberText(state.quota)})
    let lines=accountView?[[t.accessAccountId,accountId,true],[t.accessSite,site||t.accessSiteUnknown,true],[t.accessDeviceId,d.deviceId,true],[t.accessStoredStatus,statusText(accessStatus(a.status),t)],[t.accessDevicePolicy,modeText(d.accessMode,t)],[t.accessRegistered,a.at?dateText(a.at,t):null]]:[[t.accessDeviceId,deviceId,true],[t.accessDevicePolicy,modeText(d.accessMode,t)],[t.accessSeen,dateText(d.seen,t)],[t.accessRegistered,d.created?dateText(d.created,t):null],[t.accessRequests,numberText(d.requests)??t.accessUnknown],[t.accessQuota,quota]]
    if(accountView&&a.expiresAt)lines.push([t.accessEnds,expiryText(a,t)])
    else if(accountView&&policy(state)&&a.status==='active')lines.push([t.accessDuration,t.accessPermanent])
    if(!accountView && !entries.length && asText(d.moodleId))lines.push([t.accessAccountId,asText(d.moodleId),true])
    const sig=JSON.stringify(lines)
    if(sig!==factsKey){factBox.replaceChildren(details(lines));factsKey=sig}
    if(!accountView){
      const rows=entries.map(item=>({key:pairKey(item),a:item}))
      setHidden(emptyAccounts,!!rows.length);setHidden(accounts,!rows.length)
      patchAccounts(rows,entry=>actionRow('user',()=>showDetail(ctx,d,entry.a)),(row,{a})=>row.update(accountName(a,t),[asText(a.moodleId),accountOrigin(a.site)||t.accessSiteUnknown].join(' · '),accountBadge(d,a),t))
    }
    const v2=policy(state),stamp=deviceStamp(d,state.accessGeneration),actionsSig=JSON.stringify([v2,stamp,target,d.canApproveDevice,d.canLimitAccess,accountView&&eligibleTime(d,a)])
    if(actionsSig===actionKey)return
    const note=!v2?t.accessPolicyOld:accountView&&!site?t.accessOriginMissing:accountView&&!validAccountId(a)?t.accessInvalidAccount:accountView&&!uniqueScope(d,a)?t.accessAmbiguousScope:d.accessMode==='restricted'?(d.banned?t.accessBlockedHelp:t.accessRestrictedHelp):d.accessMode==='shared'?t.accessSharedHelp:accountView?t.accessIdentityNote:t.accessRootWide
    setText(policyNote,note)
    const buttons=[]
    function add(label,message,action,danger,kind){buttons.push(confirmAction(ctx,label,message,danger,kind,()=>perform(action,stamp)))}
    if(v2&&accountView&&site&&uniqueScope(d,a)){
      if(['pending','revoked'].includes(a.status)&&d.accessMode==='single'&&!d.banned&&!a.expiresAt)add(t.accessApproveAccount,phrase(t.accessPairApproval,{target}),'approve',false,'primary')
      if(eligibleTime(d,a))buttons.push(button(a.expiresAt?t.accessShortenTime:t.accessTimeLimit,()=>openTimeEditor(ctx,d,a,hours=>perform('temporary',stamp,hours)),{kind:'secondary',icon:'clock'}))
      if(!['revoked','expired'].includes(a.status))add(t.accessRevokeAccount,phrase(entries.length>1?t.accessSharedRevoke:t.accessPairRevoke,{target}),'revoke',true,'danger')
      add(t.unlink,phrase(t.accessPairUnlink,{target}),'disassociate',true,'quiet')
    }else if(v2&&!accountView){
      if(d.canApproveDevice===true)add(t.accessWholeDeviceApprove,phrase(t.accessDeviceApproveBody,{target}),'approve',false,'primary')
      if(!d.banned)add(t.accessWholeDeviceRevoke,phrase(t.accessDeviceRevokeBody,{target}),'revoke',true,'danger')
    }
    actionBox.replaceChildren(...buttons);setHidden(actionBox,!buttons.length)
    for(const b of actionBox.children)b.disabled=busy
    actionKey=actionsSig
  })
}
export function render(ctx) {
  const view=ctx.route.view
  if(view==='device'||view==='account')return entityDetail(ctx,view==='account')
  if(view==='permission')return permissionDetail(ctx)
  return directory(ctx,['pending','allowlist','permissions','choose'].includes(view)?view:'home')
}
