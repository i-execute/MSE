'use strict';

const inventory = require('./layer1-question-types.json');
const questionTypes = new Set([...inventory.moodle_core_5_3,...inventory.mse_layer1_declared,'other','none']);
const states = new Set(['idle','busy','ready','error']);
const events = new Set(['none','enabled','resource','agent','sync']);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bounded = (value,min,max) => Number.isSafeInteger(value) && value>=min && value<=max;
const maybe = (value,min,max) => value===null || bounded(value,min,max);
const keys = (value,names) => isRecord(value) && names.every(k=>Object.hasOwn(value,k)) && Object.keys(value).length===names.length;
const countNames = ['questions','options','controls','images'];

function diagnosticV2(value) {
  if(!keys(value,['schema','schema_layer','is_known_layer','qtype','counts','activity']) ||
     value.schema!=='mse-diagnostic-2' || value.schema_layer!==1 ||
     typeof value.is_known_layer!=='boolean' || !questionTypes.has(value.qtype) ||
     !keys(value.counts,countNames) || !countNames.every(k=>bounded(value.counts[k],0,4096))) return null;
  const a=value.activity;
  if(!keys(a,['state','last_event','http_status','elapsed_ms','response_bytes']) ||
     !states.has(a.state) || !events.has(a.last_event) || !maybe(a.http_status,100,599) ||
     !maybe(a.elapsed_ms,0,600000) || !maybe(a.response_bytes,0,16777216)) return null;
  return {schema:'mse-diagnostic-2',schema_layer:1,is_known_layer:value.is_known_layer,qtype:value.qtype,
    counts:Object.fromEntries(countNames.map(k=>[k,value.counts[k]])),activity:{state:a.state,last_event:a.last_event,
      http_status:a.http_status,elapsed_ms:a.elapsed_ms,response_bytes:a.response_bytes}};
}
const legacyName='mse-diagnostic-legacy-summary';
const countArray=value=>Array.isArray(value) && value.length<=4096 ? value.length : null;
function legacy(value) {
  const d=isRecord(value)?value:{};
  const p=isRecord(d.protocol)?d.protocol:{}, q=isRecord(d.question)?d.question:{};
  const raw=d.qtype ?? p.qtype ?? q.type;
  const token=typeof raw==='string' && raw.length<=64 ? raw.trim().toLowerCase() : raw;
  const qtype=questionTypes.has(token) ? token : typeof token==='string' && token.trim() ? 'other' : d.question===null?'none':null;
  const previous=d.schema===legacyName && isRecord(d.counts) ? d.counts : null;
  const counts=previous ? Object.fromEntries(countNames.map(k=>[k,bounded(previous[k],0,4096)?previous[k]:null])) :
    {questions:countArray(d.questions),options:countArray(p.options ?? q.options ?? q.answers),
     controls:countArray(q.controls),images:countArray(p.images ?? q.images)};
  return {schema:legacyName,schema_layer:d.schema_layer===1?1:null,
    is_known_layer:typeof d.is_known_layer==='boolean'?d.is_known_layer:null,qtype,counts};
}
function project(value, type='report') {
  if(!isRecord(value)) return null;
  if(value.schema==='mse-diagnostic-2') return type==='report' ? diagnosticV2(value) : null;
  return legacy(value);
}
function readBody(request,limit,onBytes) {
  return new Promise((resolve,reject)=>{
    const parts=[];
    let size=0,tooLarge=false;
    onBytes(0);
    request.on('data',chunk=>{
      size+=chunk.length;
      onBytes(size);
      if(tooLarge) return;
      if(size>limit) {
        tooLarge=true;parts.length=0;
        reject(Object.assign(Error('Diagnostic request too large'),{code:'ERR_DIAGNOSTIC_LIMIT'}));
      } else parts.push(chunk);
    });
    request.once('end',()=>{if(!tooLarge) resolve(Buffer.concat(parts,size).toString('utf8'));});
    request.once('error',reject);
  });
}
module.exports={diagnosticV2,legacy,project,questionTypes,readBody};
