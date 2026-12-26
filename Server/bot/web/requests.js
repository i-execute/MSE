import {h,button,statePanel,loadingLine} from './ui.js'

const pageSize=25, svgNs='http://www.w3.org/2000/svg'
const utc=new Intl.DateTimeFormat('en',{timeZone:'UTC',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const hour=new Intl.DateTimeFormat('en',{timeZone:'UTC',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const number=new Intl.NumberFormat('en',{maximumFractionDigits:1})
const bounded=(value,limit)=>typeof value==='string'&&value.length<=limit&&!/[\x00-\x1f\x7f]/.test(value)?value:''
const amount=n=>Number.isSafeInteger(n)&&n>=0?n:null
const moment=value=>{const s=bounded(value,40);return /^\d{4}-\d\d-\d\dT/.test(s)&&Number.isFinite(Date.parse(s))?Date.parse(s):null}
const subst=(text,values)=>text.replace(/\{(\w+)\}/g,(_,key)=>String(values[key]??''))
export function observedPeer(value) {
  const s=bounded(value,45)
  if(/^(?:[\da-fA-F:]+:)[\da-fA-F:.]*$/.test(s)){try {new URL('http://['+s+']/');return s}catch{return ''}}
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)&&s.split('.').every(n=>Number(n)<=255)?s:''
}
function record(raw) {
  const id=bounded(raw?.id,128),type=raw?.type
  if(!id||!['agent','chat','dump'].includes(type))return null
  return {id,type,at:moment(raw.at),status:Number.isInteger(raw.status)&&raw.status>=100&&raw.status<=599?raw.status:null,
    interrupted:raw.outcome==='interrupted',duration:typeof raw.durationMs==='number'&&Number.isFinite(raw.durationMs)&&raw.durationMs>=0?raw.durationMs:null,
    size:amount(raw.sizeBytes),peer:observedPeer(raw.peerIp)}
}
export function sizeText(bytes) {
  if(bytes<1024)return number.format(bytes)+' B'
  if(bytes<1048576)return number.format(bytes/1024)+' KiB'
  return number.format(bytes/1048576)+' MiB'
}
function row(entry,t) {
  const fact=(term,value)=>h('div',{},h('dt',{},term),h('dd',{dir:'auto'},value))
  return h('li',{class:'request-row'},h('div',{class:'request-line'},h('strong',{class:'request-kind'},entry.type),
    h('span',{class:'request-code'},entry.status===null?t.noHttpStatus:'HTTP '+entry.status),
    entry.interrupted&&h('span',{class:'request-interrupted'},t.requestInterrupted),
    h('time',{datetime:entry.at===null?null:new Date(entry.at).toISOString()},entry.at===null?t.unknownTime:utc.format(entry.at)+' UTC')),
    h('dl',{class:'request-facts'},fact(t.observedPeer,entry.peer||t.notRecorded),fact(t.duration,entry.duration===null?t.notRecorded:number.format(entry.duration)+' ms'),fact(t.inputSize,entry.size===null?t.notRecorded:sizeText(entry.size))))
}
function svg(tag,props) {
  const el=document.createElementNS(svgNs,tag)
  for(const [key,value] of Object.entries(props))el.setAttribute(key,String(value))
  return el
}
export function requestChart(raw,coverage,t,showValues=false) {
  const since=moment(raw?.observedSince),unique=new Map()
  for(const item of Array.isArray(raw?.buckets)?raw.buckets.slice(-24):[]){
    const start=moment(item?.start),count=amount(item?.count)
    if(start!==null&&count!==null)unique.set(start,count)
  }
  const buckets=[...unique].sort((a,b)=>a[0]-b[0]).map(([start,count])=>({start,count,known:since!==null&&start+3600000>since}))
  const known=buckets.filter(b=>b.known), peak=Math.max(0,...known.map(b=>b.count))
  const figure=h('figure',{class:'request-chart'},h('figcaption',{},h('h2',{},t.requestChart),h('p',{class:'row-meta'},since===null?t.requestNoWindow:subst(t.requestSince,{time:utc.format(since)}))))
  if(known.length){
    const graphic=svg('svg',{viewBox:'0 0 288 48',preserveAspectRatio:'none','aria-hidden':'true',focusable:'false',class:'request-bars'})
    const stride=288/buckets.length, values=h('ul',{class:showValues?'hourly-values':'sr-only'})
    for(const [i,b] of buckets.entries()){
      if(!b.known)continue
      const x=i*stride+1,w=Math.max(1,stride-2)
      graphic.append(svg('rect',{x,y:47,width:w,height:1,class:'request-rail'}))
      if(b.count&&peak){const height=Math.max(1,Math.round(43*b.count/peak));graphic.append(svg('rect',{x,y:46-height,width:w,height,class:'request-fill'}))}
      values.append(h('li',{},h('time',{datetime:new Date(b.start).toISOString()},hour.format(b.start)+' UTC'),h('strong',{},number.format(b.count))))
    }
    const axis=h('div',{class:'request-axis'},h('span',{},hour.format(buckets[0].start)+' UTC'),h('span',{},hour.format(buckets.at(-1).start)+' UTC'))
    figure.append(graphic,axis,h('p',{class:'row-meta chart-peak'},subst(t.requestPeak,{n:number.format(peak)})))
    if(showValues)figure.append(h('details',{class:'hourly-details'},h('summary',{},t.hourlyValues),values))
    else figure.append(values)
  }
  const kinds=['chat','agent','dump'].map(key=>({key,n:amount(raw?.kindCounts?.[key])}))
  if(kinds.every(item=>item.n!==null)&&kinds.some(item=>item.n>0)){
    const total=kinds.reduce((s,item)=>s+item.n,0), mix=h('div',{class:'request-mix',role:'group','aria-label':t.requestMix})
    const strip=svg('svg',{viewBox:'0 0 288 3',preserveAspectRatio:'none','aria-hidden':'true',focusable:'false'})
    let start=0
    for(const {key,n} of kinds){
      if(n){const width=288*n/total;strip.append(svg('rect',{x:start,y:0,width,height:3,class:'mix-'+key}));start+=width}
    }
    const labels=h('dl',{class:'request-legend'},...kinds.map(({key,n})=>h('div',{},h('dt',{},key),h('dd',{},number.format(n)))))
    mix.append(strip,labels);figure.append(mix)
  }
  const hours=amount(coverage?.retentionHours),cap=amount(coverage?.maxRecords)
  const limits=hours!==null&&cap!==null?subst(t.requestCoverage,{hours,cap}):t.requestCoverageUnknown
  return h('div',{class:'request-chart-wrap'},figure,h('p',{class:'row-meta'},limits+' '+(raw?.truncated===true?t.requestRolled:t.requestObservedOnly)))
}

export function requestsView(ctx) {
  const t=ctx.t, root=h('section',{class:'requests-view stack'}),summary=h('div'),tools=h('div',{class:'request-tools'}),session=h('div',{class:'stack'}),result=h('p',{class:'row-meta delivery-result',role:'status',hidden:true})
  const search=h('input',{type:'search',class:'search-field','aria-label':t.searchRequests,placeholder:t.searchRequests,autocomplete:'off',maxlength:64})
  const scope=h('p',{class:'row-meta'},t.requestSearchScope),count=h('p',{class:'row-meta',role:'status'}),list=h('ul',{class:'request-list'}),empty=h('div')
  const back=button(t.newerRequests,()=>turn(Math.max(0,page-1)),{kind:'quiet'})
  const more=button(t.olderRequests,async()=>{
    if(page+1<Math.ceil(matches().length/pageSize)){turn(page+1);return}
    if(!next||reading)return
    const before=matches().length,term=query,originalPage=page
    await load(next)
    if(!ctx.signal.aborted&&term===query&&page===originalPage&&before>=(page+1)*pageSize&&matches().length>(page+1)*pageSize)turn(page+1)
  },{kind:'quiet'})
  const pager=h('div',{class:'request-pager'},back,count,more)
  let serverSearch=false,debounce=0,controller=null,totalMatches=null,lastChart=''
  function updateChart(raw,coverage){
    const signature=JSON.stringify([moment(raw?.observedSince),raw?.truncated===true,(Array.isArray(raw?.buckets)?raw.buckets.slice(-24):[]).map(b=>[moment(b?.start),amount(b?.count)]),['chat','agent','dump'].map(k=>amount(raw?.kindCounts?.[k])),amount(coverage?.retentionHours),amount(coverage?.maxRecords)])
    if(signature===lastChart)return
    lastChart=signature
    const old=summary.querySelector('.hourly-details'),opened=old?.open===true,focused=old?.querySelector('summary')===document.activeElement
    summary.replaceChildren(requestChart(raw,coverage,t,true))
    const next=summary.querySelector('.hourly-details');if(next){next.open=opened;if(focused)next.querySelector('summary')?.focus({preventScroll:true})}
  }
  let entries=[],next='',page=0,query='',reading=false,generation=0,allowed=null,canSend=false,sending=false,moreFailed=false
  const sendCaption=h('span',{'aria-live':'polite','aria-atomic':'true'},t.sendRequestLogs)
  const send=button(sendCaption,async()=>{
    if(!canSend||sending||!capable(ctx.state))return
    const ok=await ctx.confirm({title:t.sendLogsTitle,message:t.sendLogsConfirm,confirmLabel:t.sendRequestLogs})
    if(!ok||ctx.signal.aborted||!canSend||!capable(ctx.state))return
    sending=true;send.disabled=true;sendCaption.textContent=t.sendingLogs;send.setAttribute('aria-busy','true');result.hidden=true;delete result.dataset.confirmed
    try{
      const data=await ctx.action('sendLogs',{}, {refresh:false})
      if(ctx.signal.aborted)return
      const n=amount(data?.count)
      if(data?.ok!==true||n===null||n>100)throw Error()
      result.textContent=subst(t.sendLogsCount,{n});result.dataset.confirmed='true'
      result.hidden=false
    }catch(error){if(!ctx.signal.aborted){const key=({reportRateLimit:'reportRateLimit',reportUnavailable:'reportUnavailable',reportRejected:'reportRejected'})[error?.code];result.textContent=key?t[key]:t.sendLogsUnconfirmed;result.hidden=false}}
    finally{sending=false;send.disabled=!canSend;sendCaption.textContent=t.sendRequestLogs}
  },{kind:'secondary',icon:'external',deferBusy:true})
  const peerNote=h('p',{class:'row-meta'},t.observedPeerHint)
  const ledgerHead=h('div',{class:'ledger-head'},h('div',{},h('h2',{},t.requestLedger),peerNote),send)
  const details=h('details',{class:'ledger-chart'},h('summary',{},t.hourlyBreakdown),summary)
  tools.append(search,scope)
  root.append(session)
  function capable(state){return state?.requestTelemetryVersion===1&&!state.gatewayOffline}
  function matches(){
    return !query||serverSearch?entries:entries.filter(e=>[e.type,e.status,e.peer,e.duration,e.size,e.interrupted?t.requestInterrupted:'',e.at===null?'':new Date(e.at).toISOString(),e.at===null?'':utc.format(e.at)].join(' ').toLowerCase().includes(query))
  }
  function turn(index){
    page=index;draw()
    const first=list.firstElementChild
    if(!first)return
    first.tabIndex=-1;first.focus({preventScroll:true});first.scrollIntoView({block:'start',behavior:'instant'})
  }
  function draw(){
    const filtered=matches(),pages=Math.ceil(filtered.length/pageSize)
    page=Math.min(page,Math.max(0,pages-1))
    const first=page*pageSize,chunk=filtered.slice(first,first+pageSize)
    list.replaceChildren(...chunk.map(e=>row(e,t)))
    count.textContent=chunk.length?subst(t.requestCount,{from:first+1,to:first+chunk.length,n:filtered.length}):subst(t.requestCountZero,{n:entries.length})
    if(serverSearch&&totalMatches!==null)count.textContent=chunk.length?subst(t.requestServerCount,{from:first+1,to:first+chunk.length,n:totalMatches}):subst(t.requestServerEmpty,{n:totalMatches})
    back.disabled=reading||page===0;more.disabled=reading||(!next&&page+1>=pages)
    more.textContent=moreFailed?t.retry:t.olderRequests
    empty.replaceChildren(...(chunk.length?[]:[statePanel({symbol:'file',message:query?t.noMatches:t.noRequestRecords})]))
    send.hidden=!canSend;send.disabled=!canSend||sending
  }
  function stop(){
    ++generation;clearTimeout(debounce);debounce=0;controller?.abort();controller=null;reading=false
  }
  function blankResults(){
    entries=[];next='';page=0;totalMatches=null
    empty.replaceChildren();list.replaceChildren();count.textContent='';back.disabled=true;more.disabled=true
  }
  async function load(cursor=''){
    if(reading||!capable(ctx.state)||ctx.signal.aborted)return false
    const cycle=++generation,abort=new AbortController()
    controller=abort;reading=true;moreFailed=false
    const params={limit:String(pageSize)}
    if(cursor)params.cursor=cursor
    if(serverSearch&&query)params.q=query
    if(!cursor){
      blankResults()
      if(tools.isConnected)empty.replaceChildren(loadingLine(t.loadingSection))
      else session.replaceChildren(loadingLine(t.loadingSection))
    }else{more.disabled=true;back.disabled=true}
    let ok=false
    try{
      const data=await ctx.request('requests',params,{signal:abort.signal})
      if(cycle!==generation||ctx.signal.aborted||!capable(ctx.state))return false
      if(!Array.isArray(data?.records))throw Error()
      totalMatches=serverSearch?amount(data.matchCount):null
      if(cursor&&data.cursorExpired===true){delete result.dataset.confirmed;next='';result.textContent=t.requestCursorExpired;result.hidden=false;ok=true;return}
      const seen=new Set(entries.map(e=>e.id))
      for(const src of data.records.slice(0,pageSize)){const entry=record(src);if(entry&&!seen.has(entry.id)&&entries.length<500){seen.add(entry.id);entries.push(entry)}}
      const candidate=bounded(data.nextCursor,256)
      next=entries.length<500&&candidate&&candidate!==cursor?candidate:''
      if(!cursor){
        canSend=data.canSendLogs===true;updateChart(data.summary,data.coverage)
        if(!tools.isConnected)session.replaceChildren(ledgerHead,result,details,tools,empty,list,pager)
      }
      ok=true;return true
    }catch{
      if(cycle!==generation||ctx.signal.aborted||abort.signal.aborted)return false
      if(!cursor){
        const issue=statePanel({symbol:'warning',tone:'problem',message:t.requestReadFailed,actions:button(t.retry,()=>load())})
        if(tools.isConnected)empty.replaceChildren(issue)
        else session.replaceChildren(issue)
        return false
      }
      delete result.dataset.confirmed;moreFailed=true;result.textContent=t.requestOlderFailed;result.hidden=false;ok=true
    }finally{
      if(cycle===generation&&!ctx.signal.aborted){controller=null;reading=false;if(ok)draw()}
    }
  }
  function update(state){
    const now=capable(state),remote=now&&state.requestTelemetrySearchVersion===1
    if(now===allowed&&remote===serverSearch)return
    stop();allowed=now;serverSearch=remote;canSend=false;query=search.value='';blankResults()
    if(now){
      const label=remote?t.searchRetained:t.searchRequests
      search.placeholder=label;search.setAttribute('aria-label',label);scope.textContent=remote?t.retainedSearchScope:t.requestSearchScope
      void load();return
    }
    lastChart='';summary.replaceChildren();result.hidden=true
    session.replaceChildren(statePanel({symbol:'info',message:t.requestUnsupported}))
  }
  search.addEventListener('input',()=>{
    const term=search.value.trim().slice(0,64)
    const normalized=serverSearch?term:term.toLowerCase()
    if(query===normalized)return
    query=normalized;page=0
    if(!serverSearch){draw();return}
    stop();blankResults()
    debounce=setTimeout(()=>{debounce=0;void load()},240)
  })
  ctx.signal.addEventListener('abort',stop,{once:true})
  update(ctx.state)
  return {node:root,update,refresh:()=>load()}
}
