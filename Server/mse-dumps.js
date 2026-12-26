'use strict';

const fs = require('fs');
const path = require('path');
const {readPrivate,replacePrivate} = require('./private-files');
const {project,legacy}=require('./diagnostic-summary');
const crypto = require('crypto');
const MAX_BYTES = 256 * 1024;
const KEEP = 100;
const SECRET_FIELD = /^(?:authorization|proxy[-_]?authorization|cookie(?:s)?|set[-_]?cookie|key|device[-_]?key(?:[-_]?hash)?|key[-_]?(?:hash|digest)|(?:api|admin)[-_]?(?:key|hash)|(?:access|refresh|bot|admin|auth|session|csrf|xsrf)[-_]?token|password|passwd|(?:client[-_]?)?secret|token|sesskey|session|csrf|xsrf|(?:access[-_]?)?credential|initData(?:Unsafe)?|tgWebAppData|(?:preview[-_]?)?ticket|inlineMoodleScripts)$/i;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function cleanText(input, deviceKey) {
  let s = String(input);
  if (deviceKey) s = s.split(deviceKey).join('[redacted]');
  s = s.replace(/\b(?:mse_[A-Za-z0-9_-]{20,}|adm_[A-Za-z0-9_-]{24,}|sk-[A-Za-z0-9_-]{16,}|tskey-auth-[A-Za-z0-9_-]{10,}|\d{5,}:[A-Za-z0-9_-]{30,})/g, '[redacted]');
  s = s.replace(/(https?:\/\/)[^\s\/@:]+:[^\s\/@]+@/gi, '$1[redacted]@');
  s = s.replace(/\bBearer\s+[A-Za-z0-9_.-]+/gi, 'Bearer [redacted]');

  s = s.replace(/(https?:\/\/[^\s"'<>?#]+)[?#][^\s"'<>]*/gi, '$1?[redacted]');
  s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '[script removed]');
  s = s.replace(/<input\b[^>]*(?:type\s*=\s*["']?(?:hidden|password)|name\s*=\s*["']?(?:sesskey|token|password|csrf))[^>]*>/gi, '[hidden input removed]');
  s = s.replace(/((?:sesskey|password|token|secret|csrf|session|authorization)\s*["']?\s*[:=]\s*["']?)[^\s"'&,<>}]+/gi, '$1[redacted]');
  return s;
}
function clean(value, deviceKey, depth = 0) {
  if (depth > 30) return '[depth limit]';
  if (typeof value === 'string') return cleanText(value, deviceKey);
  if (Array.isArray(value)) return value.slice(0, 10000).map(v => clean(v, deviceKey, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const out = Object.create(null);
  const sensitiveInput = /^(hidden|password)$/i.test(String(value.type || '')) || /sess|token|secret|pass|csrf|auth|cookie/i.test(String(value.name || ''));
  for (const [k,v] of Object.entries(value)) out[k] = (sensitiveInput && /^(value|text)$/i.test(k)) || SECRET_FIELD.test(k) ? '[redacted]' : clean(v, deviceKey, depth + 1);
  return out;
}
function dumpFiles(dir) {
  const files=[];
  for(const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{32}\.json$/.test(name)) continue;
    try {
      const info=fs.lstatSync(path.join(dir,name),{bigint:true});
      if(info.isFile()) files.push({name,info});
    } catch(e) { if(e.code!=='ENOENT') throw e; }
  }
  return files;
}
function rotate(dataDir, keep = KEEP) {
  const dir = path.join(dataDir, 'dumps');
  try {
    const files=dumpFiles(dir).sort((a,b)=>a.info.mtimeNs>b.info.mtimeNs?-1:a.info.mtimeNs<b.info.mtimeNs?1:0);
    for(const entry of files.slice(keep)) {
      try {fs.unlinkSync(path.join(dir,entry.name));} catch {}
    }
    return Math.max(0,files.length-keep);
  } catch(e) { if(e.code==='ENOENT') return 0; throw e; }
}
const safeMoodleId=value=>typeof value==='string' && /^[0-9]{1,16}$/.test(value) ? value : null;
const safeDeviceId=value=>typeof value==='string' && /^mse-[a-f0-9]{16}$/.test(value) ? value : null;
function store(dataDir, rec, type, dump, options={}) {
  const summary=project(dump,type);
  if(!summary || !['debug','report'].includes(type)) throw TypeError('Invalid diagnostic summary');
  const dir=path.join(dataDir,'dumps');
  fs.mkdirSync(dir,{recursive:true,mode:0o700}); fs.chmodSync(dir,0o700);
  const id=crypto.randomBytes(16).toString('hex');
  const meta={id,type,at:new Date().toISOString(),moodleId:safeMoodleId(rec.moodleId),deviceId:safeDeviceId(rec.deviceId),
    truncated:summary.schema==='mse-diagnostic-legacy-summary' && dump.clientTruncated===true};
  const bytes=Buffer.from(JSON.stringify({...meta,dump:summary},null,2));
  const file=path.join(dir,id+'.json');
  const result={...meta,bytes:bytes.length,qtype:summary.qtype,is_known_layer:summary.is_known_layer};
  replacePrivate(file,bytes,true,{create:true});
  if(typeof options?.commit==='function') {
    try { options.commit(result); }
    catch(e) { fs.unlinkSync(file); throw e; }
  }
  rotate(dataDir,KEEP);
  return result;
}
function readStored(dir,id,detail=false) {
  try {
    const row=JSON.parse(readPrivate(path.join(dir,id+'.json'),MAX_BYTES));
    const stamp=typeof row?.at==='string' && row.at.length<=40 ? Date.parse(row.at) : NaN;
    if(!isRecord(row) || row.id!==id || !['debug','report'].includes(row.type) || !Number.isFinite(stamp)) return null;
    const meta={id,type:row.type,at:new Date(stamp).toISOString(),moodleId:safeMoodleId(row.moodleId),
      deviceId:safeDeviceId(row.deviceId),truncated:row.truncated===true};
    if(detail) meta.dump=row.dump?.schema==='mse-diagnostic-2' ? project(row.dump,row.type) : legacy(row.dump);
    return meta;
  } catch(e) {
    if(['ENOENT','ELOOP','ERR_PRIVATE_FILE'].includes(e.code) || e instanceof SyntaxError) return null;
    throw e;
  }
}
let cachedDirectory = null, cache = new Map();
function list(dataDir) {
  const dir=path.join(dataDir,'dumps');
  try {
    if(cachedDirectory!==dir){cachedDirectory=dir;cache=new Map();}
    const next=new Map(), rows=[];
    for(const {name,info} of dumpFiles(dir)) {
      const stamp=[info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].join(':');
      const cached=cache.get(name);
      const row=cached?.stamp===stamp ? cached.row : readStored(dir,name.slice(0,-5));
      if(next.size<KEEP) next.set(name,{stamp,row});
      if(row) rows.push(row);
    }
    cache=next;
    return rows.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,10).map(row=>({...row}));
  } catch (e) { if (e.code==='ENOENT') return []; throw e; }
}
function get(dataDir,id) {
  return typeof id==='string' && /^[a-f0-9]{32}$/.test(id) ? readStored(path.join(dataDir,'dumps'),id,true) : null;
}
module.exports={store,list,get,clean,rotate,project,MAX_BYTES,KEEP};
