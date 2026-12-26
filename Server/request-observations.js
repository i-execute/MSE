'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const {readPrivate,replacePrivate} = require('./private-files');

const MAX = 500, HOURS = 24, HOUR = 3600000, FILE_LIMIT = 256 * 1024;
const trace = Symbol('mse-request-observation');
const searchOk = q => typeof q === 'string' && Array.from(q).length <= 64 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(q);
const idOk = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
const number = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max ? x : null;
function instant(value) {
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return null;
  const time=Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString()===value ? value : null;
}

function peer(value) {
  if (typeof value !== 'string' || value.includes('%')) return null;
  if (value.startsWith('::ffff:') && net.isIPv4(value.slice(7))) return value.slice(7);
  return net.isIP(value) ? value : null;
}

function safe(row) {
  if (!row || !idOk(row.id) || !instant(row.at) || !['agent','dump','chat'].includes(row.type) ||
      !['finished','interrupted'].includes(row.outcome)) return null;
  return {id:row.id, at:row.at, type:row.type, status:row.outcome==='finished' ? number(row.status,100,599) : null, durationMs:number(row.durationMs,0,Number.MAX_SAFE_INTEGER),
    sizeBytes:number(row.sizeBytes,0,Number.MAX_SAFE_INTEGER), peerIp:peer(row.peerIp), outcome:row.outcome,
    dumpId:row.type==='dump' && typeof row.dumpId==='string' && /^[a-f0-9]{32}$/.test(row.dumpId) ? row.dumpId : null};
}

function journal(dir, now = Date.now) {
  const file = path.join(dir,'request-observations-v1.json');
  const active=new Set();
  const tmp = file + '.tmp';
  try { fs.unlinkSync(tmp); } catch {}
  let rows = [], since = now(), clippedUntil = 0, writeTimer = null, expiryTimer = null, dirty = false;
  function trim() {
    const latest = now(), cutoff = latest - HOURS * HOUR;
    rows = rows.filter(r => {const t=Date.parse(r.at);return t > cutoff && t <= latest;});
    if (rows.length > MAX) {
      clippedUntil = Math.max(clippedUntil, Date.parse(rows[MAX].at) + HOURS * HOUR);
      rows.length = MAX;
    }
  }
  let restored = false;
  try {
    const data=JSON.parse(readPrivate(file,FILE_LIMIT));
    if(data?.version===1 && Array.isArray(data.records) && data.records.length<=MAX) {
      const known=new Set();
      const ordered=data.records.map(safe).filter(Boolean).sort((a,b)=>b.at.localeCompare(a.at));
      rows=ordered.filter(row=>{if(known.has(row.id)) return false; known.add(row.id); return true;});
      since=number(data.since,0,now()) ?? since;
      clippedUntil=number(data.clippedUntil,0,now()+HOURS*HOUR) ?? 0;
      trim();
      if(rows.length) since=Math.min(since,Date.parse(rows.at(-1).at));
      restored=true;
    }
  } catch {}
  function expiry() {
    clearTimeout(expiryTimer);
    if (!rows.length) return;
    expiryTimer = setTimeout(()=>{trim();flush();expiry();},Math.max(1,Date.parse(rows.at(-1).at)+HOURS*HOUR-now()+1));
    expiryTimer.unref();
  }
  function flush(durable=false) {
    clearTimeout(writeTimer);writeTimer = null;
    try {
      trim();
      replacePrivate(file,JSON.stringify({version:1,since,clippedUntil,records:rows}),durable);
      dirty=false;return true;
    } catch {dirty=true;return false;}
  }
  function save() {
    dirty=true;
    if (!writeTimer) { writeTimer = setTimeout(flush, 500);writeTimer.unref(); }
  }
  function add(row) {
    const projected = safe(row);
    if (!projected || rows.some(r=>r.id===projected.id)) return;
    rows.unshift(projected);
    trim();save();expiry();
  }
  function observe(req,res,type) {
    const start = performance.now(), address = peer(req.socket?.remoteAddress);
    const state = {bytes:null,dumpId:null};
    req[trace] = state;
    let ended = false;
    function done(finished) {
      if (ended) return; ended = true;
      active.delete(done);
      delete req[trace];
      try { add({id:crypto.randomBytes(12).toString('hex'),at:new Date(now()).toISOString(),type,
        status:finished ? res.statusCode : null,durationMs:Math.round(performance.now()-start),
        sizeBytes:state.bytes,peerIp:address,dumpId:state.dumpId,outcome:finished?'finished':'interrupted'}); } catch {}
    }
    active.add(done);
    res.once('finish',()=>done(true));
    res.once('close',()=>done(false));
  }
  const coverage = () => ({maxRecords:MAX, retentionHours:HOURS, scope:'observed-since-update', ipSource:'socket-peer'});

  function summary() {
    trim();
    const top = Math.floor(now()/HOUR)*HOUR;
    const buckets = Array.from({length:24},(_,i)=>({start:new Date(top-(23-i)*HOUR).toISOString(),count:0}));
    const kindCounts = {agent:0,chat:0,dump:0};
    for (const r of rows) {
      kindCounts[r.type]++;
      const bucket = Math.floor(Date.parse(r.at)/HOUR)*HOUR;
      const i = 23 - (top-bucket)/HOUR;
      if (i>=0 && i<24) buckets[i].count++;
    }
    return {buckets,kindCounts,observedSince:new Date(since).toISOString(),truncated:clippedUntil>now()};
  }

  function page(limit=25,cursor='',query='') {
    const totals = summary();
    const needle = query.trim().toLowerCase();
    const matching = needle ? rows.filter(r =>
      [r.at,r.type,r.status,r.durationMs,r.sizeBytes,r.peerIp,r.outcome,r.id,r.dumpId]
        .some(value => value != null && String(value).toLowerCase().includes(needle))) : rows;
    const start = cursor ? matching.findIndex(r=>r.id===cursor)+1 : 0;
    const available = !cursor || start>0;
    const records = available ? matching.slice(start,start+limit).map(r=>({...r})) : [];
    return {records,matchCount:matching.length,nextCursor:records.length && start+records.length<matching.length ? records.at(-1).id : null,
      cursorExpired:!available,coverage:coverage(),summary:totals};
  }
  function forDump(id) {
    trim();
    const record = rows.find(row=>row.dumpId && row.dumpId===id);
    return {peerIp:record?.peerIp??null,requestBytes:record?.sizeBytes??null,ipSource:record?.peerIp?'socket-peer':null};
  }
  if (restored) {save();expiry();}
  return {observe,page,forDump,flush,flushPending:()=>!dirty||flush(true),interruptPending:()=>{for(const done of active)done(false);},add,overview:()=>({...summary(),coverage:coverage()})};
}

function bytes(req,size) { if (req[trace]) req[trace].bytes=size; }
function linkDump(req,id) { if (req[trace]) req[trace].dumpId=id; }

module.exports={journal,bytes,linkDump,idOk,searchOk};
