'use strict';

























const http = require('http');
const https = require('https');
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { buildInstruction } = require('./instruction-registry');
const { agentType, nonAnswerableType, agentCacheMetadata, serializeAgentQuestionData, parseAgentEnvelope, publicAnswerConfidence, publicAnswerReason, normalizeAgentAnswer, ANSWER_INSTRUCTION_FORMAT } = require('./instruction-request');
const { StringDecoder } = require('string_decoder');
const { EventEmitter } = require('events');
const dumps = require('./mse-dumps');
const diagnostic = require('./diagnostic-summary');
const safeLog = require('./private-log');
const {readPrivate, replacePrivate, adminCredential} = require('./private-files');
const observation = require('./request-observations');

const here = __dirname;



const DATA_DIR = path.resolve(process.env.MSE_DATA_DIR || process.env.MSE_STATE_DIR || path.join(require('os').homedir(), '.local', 'share', 'mse'));
const { Provider, lookup } = require('./mse-provider');
const provider = new Provider(path.join(DATA_DIR, 'provider.json'));
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const operations = observation.journal(DATA_DIR);
const PORT = Number(process.env.MSE_PORT);
const HOST = process.env.MSE_HOST || '127.0.0.1';
const VERSION = '1.0.0';
const UPSTREAM_HOST = process.env.MSE_UPSTREAM_HOST || '127.0.0.1';
const UPSTREAM_PORT = Number(process.env.MSE_UPSTREAM_PORT);
const UPSTREAM_TLS = String(process.env.MSE_UPSTREAM_TLS || '') === '1';
const UPSTREAM_KEY = process.env.MSE_UPSTREAM_KEY || '';


function createSocksConnection(proxyUrlStr, targetHost, targetPort, timeoutMs, onConnect) {
  let proxyUrl;
  try { proxyUrl = new URL(proxyUrlStr); } catch (e) { return onConnect(e); }
  const hostBuf = Buffer.from(String(targetHost), 'utf8');
  if (!hostBuf.length || hostBuf.length > 255 || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return onConnect(new Error('Invalid SOCKS5 destination'));
  }
  let s;
  try { s = net.connect({ host: proxyUrl.hostname, port: Number(proxyUrl.port) || 1080 }); }
  catch (e) { return onConnect(e); }
  let done = false;
  let stage = 'greeting';
  let frame = Buffer.alloc(2);
  let received = 0;
  const deadline = setTimeout(() => finish(new Error('SOCKS5 proxy connection timeout')), Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000);
  function expect(next, bytes) {
    stage = next;
    frame = Buffer.alloc(bytes);
    received = 0;
  }
  function failClosed() { finish(new Error('SOCKS5 proxy disconnected during handshake')); }
  function failSocket(err) { finish(err); }
  function connected() { s.write(Buffer.from([0x05, 0x01, 0x00])); }
  function finish(err, trailing) {
    if (done) return;
    done = true;
    clearTimeout(deadline);
    s.removeListener('connect', connected);
    s.removeListener('data', readHandshake);
    s.removeListener('error', failSocket);
    s.removeListener('end', failClosed);
    s.removeListener('close', failClosed);
    if (err) {
      s.destroy();
      onConnect(err);
      return;
    }
    s.pause();
    if (trailing && trailing.length) s.unshift(trailing);
    onConnect(null, s);
    process.nextTick(() => {
      if (!s.destroyed && s.listenerCount('data') > 0 && s.listenerCount('readable') === 0) s.resume();
    });
  }
  function readHandshake(chunk) {
    let offset = 0;
    while (!done && offset < chunk.length) {
      const take = Math.min(frame.length - received, chunk.length - offset);
      chunk.copy(frame, received, offset, offset + take);
      received += take;
      offset += take;
      if (received !== frame.length) continue;
      if (stage === 'greeting') {
        if (frame[0] !== 0x05 || frame[1] !== 0x00) {
          return finish(new Error('SOCKS5 proxy authentication rejected: ' + frame[1]));
        }
        const reqBuf = Buffer.alloc(7 + hostBuf.length);
        reqBuf.set([0x05, 0x01, 0x00, 0x03, hostBuf.length]);
        hostBuf.copy(reqBuf, 5);
        reqBuf.writeUInt16BE(targetPort, 5 + hostBuf.length);
        expect('reply header', 4);
        s.write(reqBuf);
      } else if (stage === 'reply header') {
        if (frame[0] !== 0x05 || frame[1] !== 0x00 || frame[2] !== 0x00) {
          return finish(new Error('SOCKS5 connection failed, status: ' + frame[1]));
        }
        if (frame[3] === 0x01) expect('reply address', 6);
        else if (frame[3] === 0x04) expect('reply address', 18);
        else if (frame[3] === 0x03) expect('reply domain length', 1);
        else return finish(new Error('Invalid SOCKS5 address type'));
      } else if (stage === 'reply domain length') {
        if (!frame[0]) return finish(new Error('Invalid SOCKS5 domain length'));
        expect('reply address', frame[0] + 2);
      } else {
        return finish(null, chunk.subarray(offset));
      }
    }
  }
  s.on('error', failSocket);
  s.once('end', failClosed);
  s.once('close', failClosed);
  s.on('data', readHandshake);
  s.once('connect', connected);
}



const CFG = {
  upstreamUrl: (UPSTREAM_TLS ? 'https://' : 'http://') + UPSTREAM_HOST + ':' + UPSTREAM_PORT,
  publicUrl: String(process.env.MSE_PUBLIC_URL || '').replace(/\/+$/, ''),
  model: String(process.env.MSE_MODEL || '').trim(),
  models: [],
  modelsSource: 'unknown',
  modelsAt: 0,
  dailyQuota: Number(process.env.MSE_DAILY_QUOTA || 200),
  dumpQuota: Number(process.env.DUMP_QUOTA !== undefined ? process.env.DUMP_QUOTA : (process.env.MSE_DUMP_QUOTA !== undefined ? process.env.MSE_DUMP_QUOTA : 0)),
  allowOrigins: String(process.env.MSE_ALLOW_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean),
  timeoutMs: Number(process.env.MSE_TIMEOUT_MS || 120000),
  aiProxy: String(process.env.AI_PROXY || '').trim()
};

const LAYER_1_TYPES = new Set([
  'multichoice',
  'truefalse',
  'shortanswer',
  'numerical',
  'essay',
  'matching',
  'match',
  'multianswer',
  'ddwtos',
  'ddmarker',
  'ddimageortext',
  'dragdrop',
  'calculated',
  'calculatedmulti',
  'calculatedsimple',
  'multichoiceset',
  'gapselect',
  'gapfill'
]);


function ensureDataDir() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    fs.chmodSync(DATA_DIR, 0o700);
    return true;
  } catch (e) {
    console.error('data directory cannot be created:', DATA_DIR, '-', e.message);
    return false;
  }
}
ensureDataDir();



let state = { devices: {}, allow: [], log: [], applications: [], dumpNotifications: [], settings: {}, answers: {} };
function pendingDumpIds(rows) {
  if(!Array.isArray(rows)) return [];
  const seen=new Set(), output=[];
  for(const entry of rows.slice(-100)) {
    const id=entry?.id;
    if(typeof id==='string' && /^[a-f0-9]{32}$/.test(id) && !seen.has(id)) {
      seen.add(id); output.push({id});
    }
  }
  return output;
}
function loadState() {
  try {
    const parsed = JSON.parse(readPrivate(STATE_FILE));
    const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!record(parsed) || ['devices','settings','answers'].some(k=>k in parsed && !record(parsed[k])) ||
        ['allow','log','applications','dumpNotifications'].some(k=>k in parsed && !Array.isArray(parsed[k])) ||
        Object.values(parsed.devices || {}).some(v=>!record(v))) throw Error('Invalid state');
    state = {
      devices: parsed.devices || {},
      accessGeneration: parsed.accessGeneration === undefined ? 0 : Number.isSafeInteger(parsed.accessGeneration) && parsed.accessGeneration >= 0 ? parsed.accessGeneration : Number.MAX_SAFE_INTEGER,
      allow: Array.isArray(parsed.allow) ? parsed.allow : [],
      log: Array.isArray(parsed.log) ? parsed.log : [],
      applications: Array.isArray(parsed.applications) ? parsed.applications : [],
      dumpNotifications: pendingDumpIds(parsed.dumpNotifications),
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
      answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {}
    };
    for (const rec of Object.values(state.devices)) {
      if (rec && rec.accessShadow === 2) {
        if (!rec.accessHold && !rec.accessLimit && !mixedAccess({...rec,status:rec.ownerStatus})) rec.accessHold = true;
        rec.banned = rec.ownerBanned !== false;
        rec.status = ['active', 'pending', 'revoked'].includes(rec.ownerStatus) ? rec.ownerStatus : 'revoked';
        delete rec.accessShadow; delete rec.ownerBanned; delete rec.ownerStatus;
      }
    }
    if (Number.isFinite(PORT) && PORT > 0) state.settings.msePort = PORT;
    if (Number.isFinite(UPSTREAM_PORT) && UPSTREAM_PORT > 0) state.settings.upstreamPort = UPSTREAM_PORT;
    const q = Number(state.settings.dailyQuota);
    if (Number.isFinite(q) && q >= 0) CFG.dailyQuota = Math.floor(q);
    const dq = process.env.DUMP_QUOTA !== undefined ? Number(process.env.DUMP_QUOTA) : (process.env.MSE_DUMP_QUOTA !== undefined ? Number(process.env.MSE_DUMP_QUOTA) : (state.settings && state.settings.dumpQuota !== undefined ? Number(state.settings.dumpQuota) : 0));
    if (Number.isFinite(dq) && dq >= 0) CFG.dumpQuota = Math.floor(dq);
    else CFG.dumpQuota = 0;
    const envModel = String(process.env.MSE_MODEL || '').trim();
    if (envModel) {
      CFG.model = envModel;
    } else {
      const m = String(state.settings.model || '').trim();
      if (m) CFG.model = m;
    }
    const cached = Array.isArray(state.settings.models) ? state.settings.models.filter((x) => typeof x === 'string' && x.trim()) : [];
    if (cached.length) { CFG.models = cached; CFG.modelsSource = 'state'; }
  } catch (e) {
    if (e.code!=='ENOENT') throw Error('Stored router state is unreadable or invalid; original file was not changed');
  }
}
function storedState() {
  const devices = {};
  for (const [id, rec] of Object.entries(state.devices)) {
    if (!rec || (!accessExhausted() && !rec.accessHold && !rec.accessLimit && !mixedAccess(rec))) { devices[id] = rec; continue; }
    devices[id] = { ...rec, accessShadow: 2, ownerBanned: !!rec.banned, ownerStatus: rec.status, banned: true, status: 'revoked' };
  }
  return JSON.stringify({ ...state, devices }, null, 1);
}
function accessChange(ids) {
  const prior = new Map(Array.from(ids,id => [id, state.devices[id] ? structuredClone(state.devices[id]) : null]));
  const retryPending = !!saveTimer || stateDirty;
  const before = {allow: state.allow.slice(), log: state.log.slice(), applications: state.applications.slice(), accessGeneration: state.accessGeneration || 0};
  return () => {
    try { saveStateNow(); }
    catch (e) {
      for (const [id, value] of prior) {
        if (value) state.devices[id] = value;
        else delete state.devices[id];
      }
      Object.assign(state,before);
      if (retryPending) saveState();
      throw e;
    }
  };
}
function accessNote(text, rec) {
  state.log.push({at:new Date().toISOString(),text,...(rec ? {deviceId:rec.deviceId,moodleId:rec.moodleId} : {})});
  if (state.log.length > 500) state.log = state.log.slice(-400);
}
function accessExhausted() { return state.accessGeneration === Number.MAX_SAFE_INTEGER; }
function advanceAccess() { state.accessGeneration = (state.accessGeneration || 0) + 1; }
function generationMatches(value) {
  const n = typeof value === 'number' || typeof value === 'string' && /^(?:0|[1-9]\d{0,15})$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n >= 0 && n === (state.accessGeneration || 0);
}
let saveTimer = null, stateDirty = false;
function saveState() {
  stateDirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      ensureDataDir();
      replacePrivate(STATE_FILE, storedState(), false);
      stateDirty = false;
    } catch (e) { console.error('state not saved:', e.message); }
  }, 120);
}
function saveStateNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  ensureDataDir();
  replacePrivate(STATE_FILE, storedState());
  stateDirty = false;
}
function saveQuotaSetting(field,value,label) {
  const prior={value:CFG[field],settings:state.settings,log:state.log,dirty:stateDirty};
  CFG[field]=value;
  state.settings={...state.settings,[field]:value};
  state.log=state.log.slice();
  accessNote(label+' '+value);
  try {saveStateNow();}
  catch {
    CFG[field]=prior.value;state.settings=prior.settings;state.log=prior.log;
    if(prior.dirty) saveState();
    return false;
  }
  serverLog('info','event',label+' '+value,{});
  return true;
}

const ADMIN_TOKEN = adminCredential(DATA_DIR, process.env.MSE_ADMIN_TOKEN);

const now = () => Date.now();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const day = () => new Date().toISOString().slice(0, 10);


function cors(req, res) {
  const origin = req.headers.origin || '';
  const allowed = CFG.allowOrigins.includes('*') ? (origin || '*') : (CFG.allowOrigins.includes(origin) ? origin : '');
  if (allowed) {
    res.setHeader('access-control-allow-origin', allowed);
    res.setHeader('vary', 'Origin');
    res.setHeader('access-control-allow-headers', 'content-type,authorization,x-api-key,x-admin-token,x-requested-with');
    res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
    res.setHeader('access-control-expose-headers', 'x-quota-left,x-mse-status,retry-after');
  }
}
function send(req, res, status, obj, extra) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) }, extra || {}));
  res.end(body);
}
function oaiError(req, res, status, message, code) {
  return send(req, res, status, { error: { message, type: 'mse_router', code: code || 'error' } });
}
function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    observation.bytes(req,0);
    req.on('data', (c) => {
      size += c.length;
      observation.bytes(req,size);
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const parseJson = (t) => { try { return JSON.parse(t || '{}'); } catch (e) { return null; } };
const deviceIdOf = (key) => 'mse-' + sha256(key).slice(0, 16);
function keyOf(req) {
  const auth = String(req.headers.authorization || '');
  const m = /^Bearer\s+([A-Za-z0-9_\-\.]+)$/i.exec(auth.trim());
  if (m) return m[1];
  const api = req.headers['x-api-key'];
  return api ? String(api).trim() : '';
}
function deviceByKey(key) {
  const rec = key ? state.devices[deviceIdOf(key)] : null;
  if (!rec) return null;
  const digest = sha256(key);
  if (rec.keyHash) {
    const a = Buffer.from(rec.keyHash), b = Buffer.from(digest);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  } else { return null; }
  return guarded(rec) ? { ...rec, status: 'revoked', banned: true } : rec;
}
function getQuotaResetInfo() {
  const nowD = new Date();
  const nextUtc = new Date(Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate() + 1, 0, 0, 0));
  const diffMs = Math.max(0, nextUtc.getTime() - nowD.getTime());
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return {
    resetsIn: `${hours}h ${mins}m`,
    resetsInSec: Math.floor(diffMs / 1000),
    resetsAt: nextUtc.toISOString()
  };
}

function quotaOf(rec) {
  if (!rec) return 0;
  if (rec.quotaDay !== day()) { rec.quotaDay = day(); rec.quotaUsed = 0; }
  return Math.max(0, CFG.dailyQuota - (rec.quotaUsed || 0));
}

const LOG_FILE = path.join(DATA_DIR, 'mse-router.log');
const MAX_LOG_SIZE = 5 * 1024 * 1024;

function rotateLogIfNeeded() {
  try {
    if (fs.existsSync(LOG_FILE)) {
      const stats = fs.lstatSync(LOG_FILE);
      if (stats.isFile() && stats.size > MAX_LOG_SIZE) {
        const log2 = LOG_FILE + '.2';
        const log1 = LOG_FILE + '.1';
        if (fs.existsSync(log1)) {
          try { fs.renameSync(log1, log2); } catch (_) {}
        }
        try { fs.renameSync(LOG_FILE, log1); } catch (_) {}
      }
    }
  } catch (_) {}
}

const logSecrets = () => [ADMIN_TOKEN, CFG.upstreamKey, provider.active?.key];
function serverLog(level, event, message, meta) {
  const lvl=String(level || 'info').toUpperCase();
  const line=safeLog.line(lvl,event,message,meta,logSecrets());
  rotateLogIfNeeded();
  try {safeLog.append(LOG_FILE,line);} catch {}
  if(lvl==='WARN' || lvl==='ERROR') process.stderr.write(line);
}

function note(text, rec) {
  const line = { at:new Date().toISOString(), text:safeLog.safeLine(text,logSecrets()) };
  if (rec) { line.deviceId = rec.deviceId; line.moodleId = rec.moodleId; }
  state.log.push(line);
  if (state.log.length > 500) state.log = state.log.slice(-400);
  saveState();
  serverLog('info', 'event', text, rec ? { deviceId: rec.deviceId, moodleId: rec.moodleId } : null);
}
const adminPort = Number(process.env.MSE_ADMIN_PORT || 0);
function isAdmin(req) {
  if (adminPort && req.socket.localPort !== adminPort) return false;
  const t = String(req.headers['x-admin-token'] || req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!t) return false;
  const a = Buffer.from(t), b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const applicationId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function originScope(value) {
  if (typeof value !== 'string' || value.length > 200 || !value || value !== value.trim() || /[\\\s?#]/.test(value)) return '';
  const bare = /^[A-Za-z0-9.-]+(?::[0-9]{1,5})?$/.test(value);
  if (!bare && !/^https:\/\/[^/?#@]+\/?$/i.test(value)) return '';
  try {
    const u = new URL(bare ? 'https://' + value : value);
    if (u.protocol !== 'https:' || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/.test(u.hostname) || u.port === '0' || u.origin.length > 200 || u.username || u.password || u.search || u.hash || u.pathname !== '/') return '';
    return u.origin;
  } catch { return ''; }
}
function links(rec) { return Array.isArray(rec.accounts) ? rec.accounts : []; }
function mixedAccess(rec) {
  const rows = links(rec), seen = new Set();
  for (const a of rows) {
    if (!a || !['active','pending','revoked'].includes(a.status) || !/^\d{1,12}$/.test(String(a.moodleId))) return true;
    const site = originScope(a.site);
    if (!site && (a.site || rows.length > 1)) return true;
    const scope = site + ':' + a.moodleId;
    if (seen.has(scope)) return true;
    seen.add(scope);
  }
  if (rec.status === 'active' && (!rows.length || rows.some(a => a.status !== 'active'))) return true;
  return rows.length > 1 && rows.some(a => a.status === 'revoked');
}
function limitExpired(rec) {
  if (!rec.accessLimit) return false;
  const end = Date.parse(rec.accessLimit.expiresAt);
  return !Number.isFinite(end) || end <= Date.now();
}
function guarded(rec) {
  if (accessExhausted() || rec.banned || rec.accessHold || !/^[0-9a-f]{64}$/.test(rec.keyHash || '') || mixedAccess(rec)) return true;
  if (!rec.accessLimit) return false;
  const rows = links(rec), limit = rec.accessLimit;
  return limitExpired(rec) || rows.length !== 1 || !rows[0] || rows[0].status !== 'active' || !originScope(rows[0].site) || originScope(rows[0].site) !== limit.site || String(rows[0].moodleId) !== limit.moodleId;
}
function scopeMode(rec) {
  if (guarded(rec)) return 'restricted';
  return links(rec).length === 1 ? 'single' : links(rec).length > 1 ? 'shared' : 'unlinked';
}
function exactAccount(rec, id, site) {
  const origin = originScope(site);
  if (!origin || !/^\d{1,12}$/.test(id)) return null;
  const found = links(rec).filter(a => a && String(a.moodleId) === id && originScope(a.site) === origin);
  return found.length === 1 ? found[0] : null;
}
function recordStatus(rec) {
  const rows = links(rec);
  rec.status = rec.banned || rec.accessHold ? 'revoked' : rows.some(a => a.status === 'active') ? 'active' : rows.length && rows.every(a => a.status === 'revoked') ? 'revoked' : 'pending';
}
function eventRecord(a) {
  return {id:a.id, kind:['new_device','new_account'].includes(a.kind) ? a.kind : 'access_request', deviceId:a.deviceId, moodleId:a.moodleId, name:a.name, site:originScope(a.site), deviceName:a.deviceName, at:a.at};
}
function publicDevice(rec) {
  const accounts = links(rec).filter(a => a && typeof a === 'object').map((a) => ({
    moodleId: String(a.moodleId || ''),
    name: String(a.name || ''),
    site: originScope(a.site),
    status: rec.accessLimit && String(a.moodleId) === rec.accessLimit.moodleId && originScope(a.site) === rec.accessLimit.site && limitExpired(rec) ? 'expired' : a.status || 'pending',
    expiresAt: rec.accessLimit && String(a.moodleId) === rec.accessLimit.moodleId && originScope(a.site) === rec.accessLimit.site ? rec.accessLimit.expiresAt : null,
    at: a.at || rec.created
  }));
  return {
    deviceId: rec.deviceId, moodleId: rec.moodleId, name: rec.name, site: originScope(rec.site), deviceName: rec.deviceName || "",
    status: guarded(rec) ? 'revoked' : rec.status, accessMode: scopeMode(rec), created: rec.created, seen: rec.seen, requests: rec.requests || 0,
    quota: quotaOf(rec), quotaUsed: rec.quotaUsed || 0, banned: !!rec.banned,
    canApproveDevice: !accessExhausted() && links(rec).length === 1 && !!originScope(links(rec)[0]?.site) && /^[0-9a-f]{64}$/.test(rec.keyHash || '') && !rec.accessLimit && !rec.accessHold && !mixedAccess(rec) && (rec.banned || rec.status !== 'active'),
    canLimitAccess: scopeMode(rec) === 'single' && /^[0-9a-f]{64}$/.test(rec.keyHash || '') && rec.status === 'active' && accounts[0]?.status === 'active' && !!originScope(accounts[0].site),
    accounts: accounts
  };
}


function isDeviceAllowed(rec, moodleId) {
  if (!rec || guarded(rec) || rec.status !== 'active') return false;
  if (!moodleId) return true;
  const rows = links(rec).filter(a => String(a.moodleId) === String(moodleId).trim());
  return rows.length === 1 && rows[0].status === 'active';
}

function registerDevice(body) {
  const key = String(body.key || '');
  const moodleId = String(body.moodleId || '').trim();
  const name = String(body.name || '').trim().slice(0, 120);
  const site = body.site === undefined ? '' : body.site;
  if (typeof site !== 'string' || site.length > 200) return {error:'site must be a complete HTTPS origin or hostname'};
  const deviceName = String(body.deviceName || '').trim().slice(0, 120);
  if (!/^mse_[A-Za-z0-9_-]{32,}$/.test(key)) return { error: 'invalid key' };
  if (!/^\d{1,12}$/.test(moodleId)) return { error: 'moodleId must be a number' };
  const deviceId = deviceIdOf(key);
  const existing = state.devices[deviceId];
  if (existing && !deviceByKey(key)) return { error: 'invalid key' };
  if (existing && existing.banned) return { error: 'this key was revoked', device: existing };
  const origin = originScope(site);
  if (site && !origin) return {error:'site must be an HTTPS origin or hostname'};
  if (existing?.accessLimit && (existing.accessLimit.moodleId !== moodleId || existing.accessLimit.site !== origin)) return {error:'this installation is bound to an existing account'};
  if (existing && !origin && existing.site === site && existing.moodleId !== moodleId) {
    return { error: 'key already bound to another identity' };
  }
  const persist = accessChange([deviceId]);
  const rec = existing || {
    deviceId, keyHash: sha256(key), moodleId, name, site, deviceName, status: 'pending',
    created: now(), seen: now(), requests: 0, quotaDay: day(), quotaUsed: 0,
    accounts: []
  };
  rec.seen = now();
  if (deviceName) rec.deviceName = deviceName;
  if (!Array.isArray(rec.accounts)) {
    rec.accounts = [];
    if (rec.moodleId) {
      rec.accounts.push({ moodleId: String(rec.moodleId), name: rec.name || '', site: rec.site || '', status: 'pending', at: rec.created || now() });
    }
  }

  if (rec.accounts.some(a => !a || typeof a !== 'object')) return {error:'invalid stored account'};
  const matching = rec.accounts.filter(a => String(a.moodleId) === moodleId && (origin ? originScope(a.site) === origin : a.site === site));
  if (matching.length > 1) return {error:'ambiguous stored account'};
  let acc = matching[0];
  if (!acc && existing && !origin) return {error:'a complete site is required for a new binding'};
  if (!acc && accessExhausted()) return {error:'access changes require owner maintenance',status:503};
  const queued = !acc && state.applications.some(a => a?.deviceId === deviceId && String(a.moodleId) === moodleId && (origin ? originScope(a.site) === origin : a.site === site));
  if (!acc && !queued && state.applications.length >= 256) return {error:'the request queue is full', status:503};
  let isNewAccount = false;
  if (!acc) {
    acc = { moodleId, name, site, status: 'pending', at: now() };
    rec.accounts.push(acc);
    isNewAccount = true;
  } else {
    acc.seen = now();
    if (name) acc.name = name;
    if (site) acc.site = site;
  }

  rec.moodleId = moodleId;
  if (name) rec.name = name;
  if (site) rec.site = site;

  if (!existing) recordStatus(rec);
  state.devices[deviceId] = rec;
  if (isNewAccount || !existing) {
    accessNote('register ' + deviceId + ' moodle ' + moodleId, rec);
    if (!queued) state.applications.push({id:crypto.randomUUID(),kind:existing?'new_account':'new_device',deviceId,moodleId,name,site,deviceName,at:now()});
    advanceAccess();
    persist();
  } else saveState();
  return { device: rec, account: acc };
}

function configuredModelLabel() {
  const value = CFG.model || CFG.models?.[0];
  if (typeof value !== 'string' || value.length > 180 || !/^[a-z0-9][a-z0-9_.+:-]*(?:\/[a-z0-9][a-z0-9_.+:-]*)*$/i.test(value)) return null;
  if (value.includes('..') || /^(?:(?:https?|file):|sk-|mse_|adm_|tskey-|ghp_|github_pat_|[0-9]+:[a-z0-9_-]{20,}$|admin\/|mse\/v[0-9]+\/|v[0-9]+\/(?:chat|models|responses)(?:\/|$))/i.test(value)) return null;
  if ([UPSTREAM_KEY,provider.active?.key,ADMIN_TOKEN].includes(value)) return null;
  return value;
}

function getCandidateModels(requestedModel) {
  const primary = requestedModel || CFG.model || (CFG.models && CFG.models[0]) || '';
  const candidates = [];
  if (primary) candidates.push(primary);
  (CFG.models || []).forEach((m) => {
    if (m && !candidates.includes(m)) candidates.push(m);
  });
  return candidates;
}


function proxyStream(req, res, bodyText, rec) {
  let bodyObj = null;
  if (bodyText && req.method === 'POST' && req.url.startsWith('/v1/chat/completions')) {
    bodyObj = parseJson(bodyText);
  }
  const isChat = !!(bodyObj && typeof bodyObj === 'object');
  if (isChat && (!bodyObj.model || !String(bodyObj.model).trim())) {
    bodyObj.model = CFG.model || (CFG.models && CFG.models[0]) || '';
  }
  const candidates = isChat ? getCandidateModels(bodyObj.model) : [null];
  let candidateIdx = 0;

  function trySend() {
    const activeModel = candidates[candidateIdx];
    let activeBody = bodyText;
    if (isChat && activeModel) {
      bodyObj.model = activeModel;
      activeBody = JSON.stringify(bodyObj);
    }
    const url = provider.active ? provider.url(req.url) : new URL(CFG.upstreamUrl + req.url);
    const lib = url.protocol === 'https:' ? https : http;
    const headers = { 'content-type': req.headers['content-type'] || 'application/json', accept: req.headers.accept || '*/*' };
    const apiKey = provider.active?.key || UPSTREAM_KEY;
    if (apiKey) headers.authorization = 'Bearer ' + apiKey;
    if (activeBody) headers['content-length'] = Buffer.byteLength(activeBody);

    const reqOpts = {
      method: req.method, hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, headers, timeout: CFG.timeoutMs
    };
    if (provider.active) reqOpts.lookup = lookup;
    else if (CFG.aiProxy) {
      reqOpts.createConnection = (options, cb) => {
        createSocksConnection(CFG.aiProxy, options.hostname || url.hostname, Number(options.port) || (url.protocol === 'https:' ? 443 : 80), CFG.timeoutMs, cb);
      };
    }

    const upstream = lib.request(reqOpts, (up) => {
      if (isChat && up.statusCode === 503 && candidateIdx + 1 < candidates.length) {
        candidateIdx++;
        note('chat model ' + activeModel + ' 503 → fallback to ' + candidates[candidateIdx], rec);
        up.resume();
        return trySend();
      }
      const pass = {};
      for (const [k, v] of Object.entries(up.headers)) {
        if (['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding'].includes(k)) continue;
        pass[k] = v;
      }
      pass['x-quota-left'] = String(quotaOf(rec));
      res.writeHead(up.statusCode || 502, pass);
      up.pipe(res);
      up.on('end', () => { try { res.end(); } catch (e) {} });
      up.on('error', () => { try { res.end(); } catch (e) {} });
    });
    upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')));
    upstream.on('error', (e) => {
      if (isChat && candidateIdx + 1 < candidates.length) {
        candidateIdx++;
        return trySend();
      }
      if (!res.headersSent) return oaiError(req, res, 502, 'AI backend is unreachable: ' + e.message, 'upstream_down');
      try { res.end(); } catch (x) {}
    });
    req.on('close', () => { try { upstream.destroy(); } catch (e) {} });
    if (activeBody) upstream.write(activeBody);
    upstream.end();
  }

  trySend();
  rec.requests = (rec.requests || 0) + 1;
  rec.seen = now();

  quotaOf(rec);
  rec.quotaUsed = (rec.quotaUsed || 0) + 1;
  saveState();
  note('proxy ' + req.method + ' ' + req.url.split(/[?#]/,1)[0].slice(0,80), rec);
}




function modelsFallback() {
  const saved = Array.isArray(state.settings && state.settings.models) ? state.settings.models : [];
  return saved.filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim());
}
function refreshModels() {
  const current = provider.active;
  return new Promise((resolve) => {
    let done = false;
    const finish = (list, source, reason) => {
      if (done) return;
      done = true;
      if (current !== provider.active) return resolve({ok:false});
      if (list && list.length) {
        CFG.models = list;
        CFG.modelsSource = source;
        CFG.modelsAt = now();
        state.settings = Object.assign({}, state.settings, { models: list.slice(0, 100) });
        const wanted = CFG.model;
        if (wanted && list.includes(wanted)) {
          CFG.model = wanted;
        } else if (!wanted) {
          CFG.model = list[0];
          note('model default taken from the backend: ' + CFG.model);
        } else {
          const previous = wanted;
          CFG.model = list[0];
          console.error('model "' + previous + '" is not offered by the backend; using "' + CFG.model + '"');
          note('model ' + previous + ' is not offered by the backend → ' + CFG.model);
        }
        saveState();
      } else {
        CFG.models = [];
        CFG.modelsSource = 'none';
        if (reason) console.error('the backend did not answer /v1/models:', reason);
      }
      resolve({ ok: !!(list && list.length), models: CFG.models, source: CFG.modelsSource, reason: reason || null });
    };
    if (current) {
      provider.models().then(ids => finish(ids, 'backend'), () => finish(null, 'none', 'Provider unavailable'));
      return;
    }
    const url = new URL(CFG.upstreamUrl + '/v1/models');
    const lib = url.protocol === 'https:' ? https : http;
    const headers = { accept: 'application/json' };
    if (UPSTREAM_KEY) headers.authorization = 'Bearer ' + UPSTREAM_KEY;
    const reqOpts = {
      method: 'GET', hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname, headers, timeout: 8000
    };
    if (CFG.aiProxy) {
      reqOpts.createConnection = (options, cb) => {
        createSocksConnection(CFG.aiProxy, options.hostname || url.hostname, Number(options.port) || (url.protocol === 'https:' ? 443 : 80), 8000, cb);
      };
    }
    const req = lib.request(reqOpts, (up) => {
      const chunks = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = parseJson(raw);
        if (up.statusCode >= 400) return finish(null, 'none', 'the backend answered ' + up.statusCode);
        const rows = parsed && Array.isArray(parsed.data) ? parsed.data : (Array.isArray(parsed) ? parsed : []);
        const ids = rows.map((r) => (typeof r === 'string' ? r : r && (r.id || r.name))).filter(Boolean).map(String);
        if (!ids.length) return finish(null, 'none', 'the backend named no model');
        finish(Array.from(new Set(ids)), 'backend', null);
      });
      up.on('error', (e) => finish(null, 'none', e.message));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => finish(null, 'none', e.message));
    req.end();
  });
}





const RU_LETTERS = 'абвгдежзийклмнопрстуфхцчшщэюя';
const TRUE_VALS = ['true', 'верно', 'правда', 'да', 't'];
const FALSE_VALS = ['false', 'неверно', 'ложь', 'нет', 'f'];

const HOMOGLYPHS = {
  '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c',
  '\u0443': 'y', '\u0445': 'x', '\u0456': 'i', '\u0458': 'j', '\u0455': 's',
  '\u0410': 'a', '\u0412': 'b', '\u0421': 'c', '\u0415': 'e', '\u041d': 'h',
  '\u041a': 'k', '\u041c': 'm', '\u041e': 'o', '\u0420': 'p', '\u0422': 't',
  '\u0425': 'x',
  '\u03b1': 'a', '\u03b2': 'b', '\u03b3': 'g',
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2212': '-',
  '\u00a0': ' '
};

function homoglyphNorm(s) {
  return String(s || '').replace(/[\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0456\u0458\u0455\u0410\u0412\u0421\u0415\u041d\u041a\u041c\u041e\u0420\u0422\u0425\u03b1\u03b2\u03b3\u2010-\u2014\u2212\u00a0]/g, (c) => HOMOGLYPHS[c] || c);
}

const TRUE_SET = new Set([...TRUE_VALS, ...TRUE_VALS.map(homoglyphNorm)]);
const FALSE_SET = new Set([...FALSE_VALS, ...FALSE_VALS.map(homoglyphNorm)]);

function stripFormatting(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[\s>*\-•#]+/gm, '')
    .replace(/^\s*(\([a-zа-я0-9]{1,2}\)|[a-zа-я0-9]{1,2}[\.\)\:])\s+/i, '')
    .replace(/^["'«»“„”`]+|["'«»“„”`]+$/g, '')
    .replace(/[.,;:!?'"«»]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normOpt(s) {
  const stripped = stripFormatting(s);
  const h = homoglyphNorm(stripped);
  return h.trim().toLowerCase()
    .replace(/^(\([a-zа-я0-9]{1,2}\)|[a-zа-я0-9]{1,2}[\.\)\:])\s+/i, '')
    .replace(/[.,;:!?'\"«»()]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinDist(a, b) {
  const al = a.length, bl = b.length;
  if (!al) return bl;
  if (!bl) return al;
  let prev = new Array(bl + 1);
  let curr = new Array(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = (ca === cb) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev; prev = curr; curr = tmp;
  }
  return prev[bl];
}

function makeMatch(opt, matchedKind, score) {
  const s = new String(opt);
  s.option = opt;
  s.matched = matchedKind;
  if (score !== undefined) s.score = score;
  return s;
}

function findBestMatch(part, options) {
  if (!Array.isArray(options) || !options.length) return null;
  const pRaw = String(part || '').trim();
  const np = normOpt(pRaw);
  let bestOpt = null;
  let bestScore = -1;
  for (const o of options) {
    const no = normOpt(o);
    const maxLen = Math.max(np.length, no.length, 1);
    const dist = levenshteinDist(np, no);
    let score = Math.max(0, 1 - (dist / maxLen));
    if (np && no && (no.includes(np) || np.includes(no))) {
      const subScore = Math.min(np.length, no.length) / maxLen;
      if (subScore > score) score = subScore;
    }
    score = Math.round(score * 100) / 100;
    if (score > bestScore) {
      bestScore = score;
      bestOpt = o;
    }
  }
  return { option: bestOpt, score: Math.max(0, bestScore) };
}

function matchOption(part, options) {
  if (!Array.isArray(options) || !options.length) return null;
  const pRaw = String(part || '').trim();
  let m = options.filter((o) => o.trim().toLowerCase() === pRaw.toLowerCase());
  if (m.length === 1) return makeMatch(m[0], 'exact', 1.0);
  if (m.length > 1) return null;
  const np = normOpt(pRaw);
  if (np) {
    m = options.filter((o) => normOpt(o) === np);
    if (m.length === 1) return makeMatch(m[0], 'exact', 1.0);
    if (m.length > 1) return null;
  }
  const pClean = pRaw.toLowerCase().replace(/[\.\)\:]$/, '');
  const isTrue = TRUE_SET.has(pClean) || TRUE_SET.has(homoglyphNorm(pClean));
  const isFalse = FALSE_SET.has(pClean) || FALSE_SET.has(homoglyphNorm(pClean));
  if (isTrue || isFalse) {
    const truthy = options.filter((o) => TRUE_SET.has(normOpt(o)) || TRUE_SET.has(stripFormatting(o).toLowerCase()));
    const falsy = options.filter((o) => FALSE_SET.has(normOpt(o)) || FALSE_SET.has(stripFormatting(o).toLowerCase()));
    if (truthy.length > 1 || falsy.length > 1) return null;
    if (truthy.length === 1 && falsy.length === 1) return makeMatch(isTrue ? truthy[0] : falsy[0], 'exact', 1.0);
  }
  if (/^\d+$/.test(pRaw)) {
    const idx = parseInt(pRaw, 10);
    if (idx >= 1 && idx <= options.length) return makeMatch(options[idx - 1], 'exact', 1.0);
  }
  const latMatch = /^[a-z]$/i.exec(pRaw.replace(/[\.\)\:]$/, ''));
  if (latMatch) {
    const code = latMatch[0].toUpperCase().charCodeAt(0) - 65;
    if (code >= 0 && code < options.length) return makeMatch(options[code], 'exact', 1.0);
  }
  const ruMatch = /^[а-я]$/i.exec(pRaw.replace(/[\.\)\:]$/, ''));
  if (ruMatch) {
    const ruCode = RU_LETTERS.indexOf(ruMatch[0].toLowerCase());
    if (ruCode >= 0 && ruCode < options.length) return makeMatch(options[ruCode], 'exact', 1.0);
  }


  if (np && np.length >= 3) {

    const subMatches = options.filter((o) => {
      const no = normOpt(o);
      return no && (no.includes(np) || np.includes(no));
    });
    if (subMatches.length === 1) {
      const no = normOpt(subMatches[0]);
      const score = Math.round((Math.min(np.length, no.length) / Math.max(np.length, no.length)) * 100) / 100;
      return makeMatch(subMatches[0], 'fuzzy', score);
    }


    let bestDist = Infinity;
    let candidates = [];
    for (const o of options) {
      const no = normOpt(o);
      const d = levenshteinDist(np, no);
      if (d <= 2) {
        if (d < bestDist) {
          bestDist = d;
          candidates = [{ option: o, dist: d }];
        } else if (d === bestDist) {
          candidates.push({ option: o, dist: d });
        }
      }
    }
    if (candidates.length === 1) {
      const maxLen = Math.max(np.length, normOpt(candidates[0].option).length, 1);
      const score = Math.round((1 - (bestDist / maxLen)) * 100) / 100;
      return makeMatch(candidates[0].option, 'fuzzy', score);
    }
  }

  return null;
}

function validAgentImages(body) {
  if (body.image == null) return [];
  if (!Array.isArray(body.image) || body.image.length > 5) throw new TypeError('image format or size unsupported');
  let total = 0;
  for (const image of body.image) {
    if (!image || typeof image.data !== 'string' || !/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(image.data)) throw new TypeError('image format or size unsupported');
    total += image.data.length;
    if (total > 1500000) throw new TypeError('image format or size unsupported');
  }
  return body.image;
}

function buildAgentPrompt(body) {
  const images = validAgentImages(body);
  const type = agentType(body);
  const text = serializeAgentQuestionData(body, images.length > 0);
  const content = images.length ? images.map((image) => ({ type: 'image_url', image_url: { url: image.data } })).concat([{ type: 'text', text }]) : text;
  return [{ role: 'system', content: buildInstruction(type) }, { role: 'user', content }];
}

function upstreamJson(method, pathname, payload, onContent, abortEmitter) {
  return new Promise((resolve) => {
    const url = provider.active ? provider.url(pathname) : new URL(CFG.upstreamUrl + pathname);
    const lib = url.protocol === 'https:' ? https : http;
    const body = payload ? JSON.stringify(payload) : null;
    const headers = { accept: onContent ? 'text/event-stream, application/json' : 'application/json' };
    if (body) { headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(body); }
    const apiKey = provider.active?.key || UPSTREAM_KEY;
    if (apiKey) headers.authorization = 'Bearer ' + apiKey;
    let finished = false;
    function finish(result) { if (!finished) { finished = true; resolve(result); } }
    const reqOpts = {
      method, hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, headers, timeout: CFG.timeoutMs
    };
    if (provider.active) reqOpts.lookup = lookup;
    else if (CFG.aiProxy) {
      reqOpts.createConnection = (options, cb) => {
        createSocksConnection(CFG.aiProxy, options.hostname || url.hostname, Number(options.port) || (url.protocol === 'https:' ? 443 : 80), CFG.timeoutMs, cb);
      };
    }
    const req = lib.request(reqOpts, (up) => {
      const streaming = onContent && /text\/event-stream/i.test(String(up.headers['content-type'] || ''));
      const decoder = new StringDecoder('utf8');
      let raw = '', pending = '', content = '', backendModel = null;
      function lines(chunk) {
        pending += chunk;
        const split = pending.split(/\r?\n/);
        pending = split.pop();
        for (const line of split) {
          if (!line.startsWith('data:')) continue;
          const trimmed = line.slice(5).trim();
          if (trimmed === '[DONE]') continue;
          const item = parseJson(trimmed);
          if (item && typeof item.model === 'string' && item.model) backendModel = item.model;
          const delta = item && item.choices && item.choices[0] && item.choices[0].delta;
          if (delta) {
            const reasonChunk = delta.reasoning_content || delta.thought || '';
            if (typeof reasonChunk === 'string' && reasonChunk) onContent('reasoning');
            if (typeof delta.content === 'string' && delta.content) {
              content += delta.content;
              if (content.length > 1024 * 1024) { req.destroy(new Error('upstream answer too large')); return; }
              onContent('writing answer', up.statusCode >= 200 && up.statusCode < 300);
            }
          }
        }
      }
      up.on('data', (c) => {
        const text = decoder.write(c);
        if (streaming) lines(text);
        else { raw += text; if (raw.length > 2 * 1024 * 1024) req.destroy(new Error('upstream answer too large')); }
      });
      up.on('end', () => {
        const tail = decoder.end();
        if (streaming) {
          lines(tail + '\n');
          raw = JSON.stringify({ model: backendModel, choices: [{ message: { content } }] });
        } else {
          raw += tail;
          if (onContent && up.statusCode >= 200 && up.statusCode < 300) onContent('writing answer');
        }
        finish({ status: up.statusCode || 502, text: raw, model: backendModel });
      });
      up.on('error', (e) => finish({ status: 0, text: '', error: e.message }));
    });
    if (abortEmitter) {
      abortEmitter.on('abort', () => {
        req.destroy(new Error('client aborted'));
        finish({ status: 499, text: '', error: 'client aborted' });
      });
    }
    req.on('timeout', () => req.destroy(new Error('the model did not answer in time')));
    req.on('error', (e) => finish({ status: 0, text: '', error: e.message }));
    if (body) req.write(body);
    req.end();
  });
}

function computeQuestionIdentity(textOrQ, options, images) {
  let text = '';
  let opts = [];
  let imgs = [];
  if (textOrQ && typeof textOrQ === 'object') {
    text = textOrQ.text || textOrQ.question || '';
    opts = textOrQ.options || (textOrQ.answers ? textOrQ.answers.map((a) => (a.text || '') + (a.imgSrc ? '::' + a.imgSrc : '')) : []);
    if (Array.isArray(textOrQ.selects)) {
      textOrQ.selects.forEach((sel) => {
        if (Array.isArray(sel)) opts = opts.concat(sel);
      });
    }
    if (Array.isArray(textOrQ.fields)) {
      textOrQ.fields.forEach((f) => {
        if (f && Array.isArray(f.options)) opts = opts.concat(f.options);
      });
    }
    imgs = textOrQ.images || textOrQ.image || [];
  } else {
    text = String(textOrQ || '');
    if (Array.isArray(options)) opts = options;
    if (Array.isArray(images)) imgs = images;
  }
  const normText = text.trim().toLowerCase().replace(/[\s:.,!?*+\/-]/g, '');
  const normOpts = opts.map((o) => {
    const str = (typeof o === 'string') ? o : (o && (o.text || o.label || o.data || o.src) || '');
    return String(str || '').trim().toLowerCase().replace(/[\s:.,!?*+\/-]/g, '');
  }).sort().join('|');
  const normImgs = imgs.map((im) => {
    const src = (typeof im === 'string') ? im : (im && (im.src || im.data || im.url || im.alt) || '');
    return String(src || '').trim().slice(0, 200);
  }).join('|');
  let payload = normText;
  if (normOpts || normImgs) {
    payload += '#' + normOpts + '#' + normImgs;
  }
  let n = 7;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    n = (n + (c << 5) - c) | 0;
  }
  return Math.abs(n | 0);
}

async function handleAgent(req, res, rec) {
  const left = quotaOf(rec);
  res.setHeader('x-quota-left', String(left));
  if (left <= 0) {
    serverLog('warn', 'rate_limit', 'daily quota used up', {
      deviceId: rec.deviceId, moodleId: rec.moodleId, quotaUsed: rec.quotaUsed, quotaLimit: CFG.dailyQuota
    });
    res.setHeader('retry-after', '60');
    return send(req, res, 429, { ok: false, code: 'rate_limited', retry_after: 60, message: 'the daily quota is used up' });
  }
  const body = parseJson(await readBody(req, 4 * 1024 * 1024));
  if (!body || typeof body !== 'object' || Array.isArray(body)) return oaiError(req, res, 400, 'question is required', 'bad_request');
  const unsupported = nonAnswerableType(agentType(body));
  if (unsupported) return send(req, res, 200, { ok: false, code: 'agent_error', ms: 0, message: unsupported });
  let messages;
  try { validAgentImages(body); }
  catch (error) {
    serverLog('warn', 'agent_bad_image', 'invalid image format or size', { deviceId: rec.deviceId });
    return oaiError(req, res, 400, 'image format or size unsupported', 'bad_image');
  }
  try { messages = buildAgentPrompt(body); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    serverLog('warn', 'agent_bad_request', error.message, { deviceId: rec.deviceId });
    return oaiError(req, res, 400, error.message, 'bad_request');
  }

  const qtype = String(body.type || 'multichoice').toLowerCase();
  const cacheMetadata = agentCacheMetadata(body);
  const site = (cacheMetadata.site || (typeof rec.site === 'string' && rec.site) || 'default').toLowerCase();
  const identity = cacheMetadata.identity ?? computeQuestionIdentity({ question: body.question, options: body.options, fields: body.fields, selects: body.selects, image: Array.isArray(body.image) ? body.image.map((entry) => ({ data: entry.data })) : [] });
  const cacheKey = [qtype, site, identity].join(':');

  if (state.answers && state.answers[cacheKey]) {
    const cached = state.answers[cacheKey];
    if (cached && cached.answer) {
      serverLog('info', 'cache_hit', 'answer resolved from cache', {
        deviceId: rec.deviceId,
        moodleId: rec.moodleId,
        identity,
        cacheKey,
        model: cached.model
      });
      note('agent cache_hit ' + String(body.question).slice(0, 40), rec);
      return send(req, res, 200, {
        ok: true,
        code: 'ok',
        ms: 1,
        answer: cached.answer,
        confidence: publicAnswerConfidence(cached.confidence),
        reasoning: cached.instructionFormat === ANSWER_INSTRUCTION_FORMAT ? publicAnswerReason(cached.reasoning) : null,
        model: cached.model || 'cached',
        cached: true
      });
    }
  }

  const candidateModels = getCandidateModels(CFG.model);
  if (!candidateModels.length) return send(req, res, 503, { ok: false, code: 'no_model', retry_after: 5, message: 'the backend offered no model yet' });

  const streaming = /text\/event-stream/i.test(String(req.headers.accept || ''));
  const payload = { model: candidateModels[0], temperature: 0, messages };
  const abortEmitter = new EventEmitter();
  let pingTimer = null;
  if (streaming) {
    payload.stream = true;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', 'connection': 'keep-alive', 'x-accel-buffering': 'no' });
    pingTimer = setInterval(() => {
      if (!res.destroyed) res.write(': ping\n\n');
    }, 10000);
    req.on('close', () => {
      if (pingTimer) clearInterval(pingTimer);
      abortEmitter.emit('abort');
    });
  }

  function event(type, value) {
    if (!res.destroyed) res.write('event: ' + type + '\ndata: ' + JSON.stringify(value) + '\n\n');
  }

  function reply(status, result) {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (!streaming) return send(req, res, status, result);
    if (result && result.reasoning) {
      result.reasoning = String(result.reasoning).slice(0, 400);
    }
    if (status >= 200 && status < 300 && currentStage !== 'writing answer') {
      currentStage = 'writing answer';
      event('stage', { stage: 'writing answer' });
    }
    event('result', result);
    return res.end();
  }

  const initialStage = body.image && body.image.length ? 'looking at image' : 'receiving response';
  if (streaming) event('stage', { stage: initialStage });
  let currentStage = initialStage;
  const onContent = streaming ? (stage, streamedOutput = false) => {
    if (stage !== currentStage && !(currentStage === 'writing answer' && stage === 'reasoning')) {
      currentStage = stage;
      event('stage', streamedOutput === true && stage === 'writing answer' ? { stage, phaseSource: 'content-delta' } : { stage });
    }
  } : null;

  const started = now();
  rec.requests = (rec.requests || 0) + 1;
  rec.quotaUsed = (rec.quotaUsed || 0) + 1;
  saveState();
  note('agent ' + String(body.question).slice(0, 40), rec);

  let up = null;
  let chosenModel = candidateModels[0];
  let answerObj = null;
  let parsed = null;
  let prose = '';

  for (let ci = 0; ci < candidateModels.length; ci++) {
    chosenModel = candidateModels[ci];
    payload.model = chosenModel;
    up = await upstreamJson('POST', '/v1/chat/completions', payload, onContent, abortEmitter);
    if (up && up.status === 499) {
      if (pingTimer) clearInterval(pingTimer);
      return;
    }
    if (up && (up.status === 502 || up.status === 503) && ci + 1 < candidateModels.length) {
      const excerpt = String(up.text || up.error || '').trim().slice(0, 120);
      serverLog('warn', 'model_5xx', 'model ' + chosenModel + ' ' + up.status + (excerpt ? ' (' + excerpt + ')' : '') + ' -> fallback to ' + candidateModels[ci + 1], {
        deviceId: rec.deviceId,
        status: up.status,
        excerpt
      });
      note('agent model ' + chosenModel + ' ' + up.status + ' → fallback to ' + candidateModels[ci + 1], rec);
      continue;
    }
    if (up && up.status >= 200 && up.status < 300) {
      parsed = parseJson(up.text);
      const message = parsed && Array.isArray(parsed.choices) && parsed.choices[0] && parsed.choices[0].message;
      if (message && typeof message.content === 'string') {
        prose = message.content;
        answerObj = parseAgentEnvelope(prose);
        const noImageMsg = (answerObj && typeof answerObj.error === 'string' && /no image|cannot see (the )?image|no figure/i.test(answerObj.error)) ||
          (answerObj && typeof answerObj.answer === 'string' && /no image provided|cannot see (the )?image|no image was provided|no figure provided/i.test(answerObj.answer)) ||
          (!answerObj && /no image provided|cannot see (the )?image|no image was provided|no figure provided/i.test(prose));
        if (noImageMsg && body.image && body.image.length) {
          serverLog('warn', 'agent_no_image', 'model ' + chosenModel + ' missed image', { deviceId: rec.deviceId });
          if (ci + 1 < candidateModels.length) {
            note('model ' + chosenModel + ' missed image -> fallback to ' + candidateModels[ci + 1], rec);
            continue;
          }
        }
      }
    }
    break;
  }
  const ms = now() - started;
  if (!up.status) {
    serverLog('error', 'backend_unreachable', 'model unavailable: ' + (up.error || 'network'), { deviceId: rec.deviceId, model: chosenModel });
    if (!streaming) res.setHeader('retry-after', '5');
    return reply(502, { ok: false, code: 'upstream_down', retry_after: 5, message: 'the model is unavailable: ' + (up.error || 'network') });
  }
  if (up.status === 429) {
    serverLog('warn', 'model_rate_limit', 'upstream 429', { deviceId: rec.deviceId, model: chosenModel });
    if (!streaming) res.setHeader('retry-after', '5');
    return reply(429, { ok: false, code: 'rate_limited', retry_after: 5, message: 'the model rate-limited the call' });
  }
  if (up.status >= 500) {
    const excerpt = String(up.text || up.error || '').trim().slice(0, 120);
    serverLog('error', 'model_5xx', 'upstream ' + up.status + (excerpt ? ': ' + excerpt : ''), {
      deviceId: rec.deviceId,
      model: chosenModel,
      status: up.status,
      excerpt
    });
    if (!streaming) res.setHeader('retry-after', '5');
    return reply(503, { ok: false, code: 'model_unavailable', retry_after: 5, message: 'model unavailable, try another model', excerpt });
  }
  if (up.status < 200 || up.status >= 300) {
    serverLog('error', 'upstream_error', 'upstream ' + up.status, { deviceId: rec.deviceId, model: chosenModel });
    return reply(502, { ok: false, code: 'upstream_error', message: 'AI backend rejected the request (HTTP ' + up.status + ')' });
  }
  if (!parsed) parsed = parseJson(up.text);
  const message = parsed && Array.isArray(parsed.choices) && parsed.choices[0] && parsed.choices[0].message;
  if (!message || typeof message.content !== 'string') {
    serverLog('error', 'upstream_bad', 'unexpected format', { deviceId: rec.deviceId, model: chosenModel });
    return reply(502, { ok: false, code: 'upstream_bad', retry_after: 5, message: 'the model answered in an unexpected format' });
  }
  prose = message.content;
  if (!answerObj) answerObj = parseAgentEnvelope(prose);
  const options = Array.isArray(body.options) ? body.options : [];
  if (!answerObj) {
    serverLog('warn', 'agent_parse_error', 'could not parse JSON', { deviceId: rec.deviceId });
    return reply(200, { ok: false, code: 'agent_error', ms, message: 'the agent could not parse the task' });
  }
  const result = normalizeAgentAnswer(answerObj, body, { matchOption, normOpt });
  if (!result.ok) {
    serverLog('warn', 'agent_error', result.message.slice(0, 100), { deviceId: rec.deviceId });
    return reply(200, { code: 'agent_error', ms, ...result });
  }
  if (/no image provided|cannot see (the )?image|no image was provided|no figure provided/i.test(result.answer) && body.image && body.image.length) {
    serverLog('warn', 'agent_no_image_refusal', 'model claimed no image was provided', { deviceId: rec.deviceId, model: chosenModel });
    return reply(200, { ok: false, code: 'agent_error', ms, message: 'the model reported no image was provided' });
  }
  serverLog('info', 'agent_ok', 'agent answered', { deviceId: rec.deviceId, model: chosenModel, ms });
  const upstreamModel = (up && up.model) || (parsed && typeof parsed.model === 'string' && parsed.model) || chosenModel;
  const resPayload = {
    ok: true, code: 'ok', ms, answer: result.answer,
    confidence: result.confidence,
    reasoning: result.reasoning,
    model: upstreamModel
  };
  if (result.isFuzzyMatched) {
    resPayload.matched = 'fuzzy';
  }

  if (!state.answers) state.answers = {};
  state.answers[cacheKey] = {
    identity: Number(identity),
    cacheKey,
    qtype,
    site,
    question: String(body.question || '').slice(0, 2000),
    options: options.slice(0, 50),
    answer: resPayload.answer,
    confidence: resPayload.confidence,
    reasoning: resPayload.reasoning,
    instructionFormat: ANSWER_INSTRUCTION_FORMAT,
    model: resPayload.model,
    course: cacheMetadata.context.course || null,
    quiz: cacheMetadata.context.quiz || null,
    timestamp: new Date().toISOString(),
    moodleId: rec.moodleId || null,
    deviceId: rec.deviceId || null
  };
  saveState();
  serverLog('info', 'cache_store', 'stored answer in cache', {
    deviceId: rec.deviceId,
    identity,
    cacheKey,
    model: resPayload.model
  });

  return reply(200, resPayload);
}


async function handleAdmin(req, res, url) {
  if (!isAdmin(req)) return oaiError(req, res, 401, 'admin token required', 'admin_denied');

  if (url.pathname === '/admin/test-model' && req.method === 'POST') {
    const result = await upstreamJson('POST', '/v1/chat/completions', {
      model: CFG.model || CFG.models[0], messages: [{ role: 'user', content: 'Ping' }], max_tokens: 10
    });
    const answer = parseJson(result.text || '')?.choices?.[0]?.message?.content;
    if (!answer) return oaiError(req, res, 502, 'model test failed', 'test_failed');
    return send(req, res, 200, { choices: [{ message: { content: String(answer).slice(0, 500) } }] });
  }
  if (url.pathname === '/admin/applications' && req.method === 'GET') {
    const take = url.searchParams.get('take') === '1';
    const persist = accessChange([]), seen = new Set();
    let changed = false;
    const isEntry = entry => !!entry && typeof entry === 'object' && !Array.isArray(entry);
    state.applications = state.applications.map(entry => {
      if (!isEntry(entry)) return entry;
      if (typeof entry.id !== 'string' || !applicationId.test(entry.id) || seen.has(entry.id)) {
        entry = {...entry,id:crypto.randomUUID()};
        changed = true;
      }
      seen.add(entry.id);
      return entry;
    });
    const items = state.applications.filter(isEntry).map(eventRecord);
    if (take && items.length) {state.applications = state.applications.filter(entry => !isEntry(entry));changed = true;}
    if (changed) persist();
    return send(req, res, 200, { ok: true, applications: items, pending: Object.values(state.devices).filter((d) => d.status === 'pending').length });
  }
  if (url.pathname === '/admin/requests' || req.method === 'GET' && (url.pathname === '/admin/state' ||
      url.pathname === '/admin/dumps' || /^\/admin\/dumps\/[a-f0-9]{32}$/.test(url.pathname))) {
    res.setHeader('cache-control','no-store');
  }
  if (url.pathname === '/admin/requests' && (req.method === 'GET' || req.method === 'POST')) {
    const invalid = () => oaiError(req,res,400,'invalid request log parameters','bad_request');
    let args;
    if (req.method === 'GET') {
      if (Array.from(url.searchParams.keys()).some(k => !['limit','cursor'].includes(k) || url.searchParams.getAll(k).length !== 1)) return invalid();
      args = Object.fromEntries(url.searchParams);
    } else {
      if (url.search) return invalid();
      args = parseJson(await readBody(req,2048));
      if (!args || typeof args !== 'object' || Array.isArray(args) ||
          Object.keys(args).some(k => !['limit','cursor','q'].includes(k))) return invalid();
    }
    const {limit='25',cursor='',q=''} = args;
    if (typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(limit) ||
        typeof cursor !== 'string' || (cursor && !observation.idOk(cursor)) || !observation.searchOk(q)) return invalid();
    return send(req,res,200,operations.page(Number(limit),cursor,q));
  }
  if (url.pathname === '/admin/dumps' && req.method === 'GET') {
    return send(req, res, 200, { ok: true, dumps: dumps.list(DATA_DIR).map(row=>({...row,...operations.forDump(row.id)})) });
  }
  if (url.pathname === '/admin/dump-notifications' && req.method === 'GET') {
    const items = state.dumpNotifications.slice();
    return send(req, res, 200, { ok: true, notifications: items });
  }
  if (/^\/admin\/dumps\/[a-f0-9]{32}$/.test(url.pathname) && req.method === 'GET') {
    const item = dumps.get(DATA_DIR, url.pathname.split('/').pop());
    return item ? send(req, res, 200, { ok: true, dump: {...item,...operations.forDump(item.id)} }) : oaiError(req, res, 404, 'dump not found', 'not_found');
  }
  if (url.pathname === '/admin/log' && req.method === 'GET') {
    const log=safeLog.read(LOG_FILE,MAX_LOG_SIZE+safeLog.MAX_LINE*4+1,logSecrets());
    return send(req,res,200,{ok:true,journal:safeLog.journal(state.log.slice(-500),logSecrets()),log});
  }
  if (url.pathname === '/admin/state' && req.method === 'GET') {
    return send(req, res, 200, {
      version: VERSION,
      backend: 'tailscale',
      publicUrl: CFG.publicUrl || null,
      upstream: CFG.upstreamUrl,
      providerBase: provider.active?.base || null,
      proxy: CFG.aiProxy || null,
      model: CFG.model,
      models: CFG.models, modelsCount: CFG.models.length, modelsSource: CFG.modelsSource,
      quota: CFG.dailyQuota,
      dumpQuota: CFG.dumpQuota,
      requestTelemetryVersion: 1, requestTelemetrySearchVersion: 1, requestActivitySummary: operations.overview(),
      accessPolicyVersion: 2, accessGeneration: state.accessGeneration || 0,
      allow: state.allow,
      devices: Object.values(state.devices).map(publicDevice),
      log: safeLog.journal(state.log.slice(-50),logSecrets())
    });
  }
  const body = parseJson(await readBody(req)) || {};
  if (url.pathname === '/admin/dump-notifications/ack') {
    if(req.method!=='POST') return send(req,res,405,{ok:false});
    if(Object.keys(body).length!==1 || typeof body.id!=='string' || !/^[a-f0-9]{32}$/.test(body.id)) {
      return oaiError(req,res,400,'invalid notification id','bad_notification');
    }
    const before=state.dumpNotifications, remaining=before.filter(item=>item.id!==body.id);
    if(remaining.length!==before.length) {
      state.dumpNotifications=remaining;
      try {saveStateNow();} catch(e) {state.dumpNotifications=before;throw e;}
    }
    return send(req,res,200,{ok:true});
  }
  const versionedAccess = url.pathname.startsWith('/admin/access/');
  const route = versionedAccess ? '/admin/' + url.pathname.slice('/admin/access/'.length) : url.pathname;
  const keysOnly = (...keys) => Object.keys(body).every(key => keys.includes(key));
  const accessFields = (...keys) => keysOnly(...keys,'generation');
  const accessRoutes = ['/admin/allow','/admin/disallow','/admin/approve','/admin/revoke','/admin/disassociate','/admin/temporary','/admin/revoke-all','/admin/applications/ack'];
  if (accessRoutes.includes(route) && req.method !== 'POST') return oaiError(req,res,405,'POST required','method_not_allowed');
  if (accessRoutes.includes(route) && route !== '/admin/applications/ack') {
    if (accessExhausted() || (versionedAccess || Object.hasOwn(body,'generation') || route === '/admin/revoke-all') && !generationMatches(body.generation)) return oaiError(req,res,409,'review the current installation list','state_changed');
  }
  if (route === '/admin/applications/ack') {
    if (!keysOnly('id') || typeof body.id !== 'string' || !applicationId.test(body.id)) return oaiError(req,res,400,'application id required','bad_id');
    const persist = accessChange([]), before = state.applications.length;
    state.applications = state.applications.filter(a=>a?.id !== body.id);
    if (state.applications.length !== before) persist();
    return send(req,res,200,{ok:true});
  }
  if (route === '/admin/revoke-all') {
    if (!keysOnly('generation')) return oaiError(req,res,400,'invalid action fields','bad_scope');
    const persist = accessChange(Object.keys(state.devices));
    let count=0;
    for (const rec of Object.values(state.devices)) if (!rec.banned || rec.status !== 'revoked') {rec.banned=true;rec.status='revoked';count++;}
    if (count) {advanceAccess();accessNote('revoke all installations');persist();}
    return send(req,res,200,{ok:true,count,accessGeneration:state.accessGeneration || 0});
  }
  if (route === '/admin/allow' || route === '/admin/disallow') {
    const moodleId = typeof body.moodleId === 'string' ? body.moodleId.trim() : '';
    if (!accessFields(...(route === '/admin/allow' ? ['moodleId','name'] : ['moodleId'])) || !/^\d{1,12}$/.test(moodleId)) return oaiError(req,res,400,'moodleId must be a number','bad_id');
    const persist=accessChange([]);
    if (route === '/admin/allow') {
      if (Object.values(state.devices).filter(d=>links(d).some(a=>String(a.moodleId)===moodleId && a.status==='pending')).length>1) return oaiError(req,res,409,'ambiguous account label','ambiguous_device');
      if (!state.allow.some(a=>String(a.moodleId)===moodleId)) state.allow.push({moodleId,name:String(body.name || '').trim().slice(0,120),added:now()});
    } else state.allow = state.allow.filter(a=>String(a.moodleId)!==moodleId);
    advanceAccess();persist();
    return send(req,res,200,{ok:true,allow:state.allow});
  }
  if (['/admin/approve','/admin/revoke','/admin/disassociate','/admin/temporary'].includes(route)) {
    const device = typeof body.deviceId==='string' ? body.deviceId : '';
    if (!accessFields(...(route === '/admin/temporary' ? ['deviceId','moodleId','site','hours'] : ['deviceId','moodleId','site']))) return oaiError(req,res,400,'invalid action fields','bad_scope');
    if (!Object.hasOwn(state.devices,device)) return oaiError(req,res,404,'no such device','no_device');
    const rec = state.devices[device], action = route.slice(7);
    const persist = accessChange([device]);
    const scoped = Object.hasOwn(body,'site') || Object.hasOwn(body,'moodleId');
    if (scoped || action === 'disassociate' || action === 'temporary') {
      const id = typeof body.moodleId === 'string' ? body.moodleId.trim() : '';
      if (!/^\d{1,12}$/.test(id) || (!originScope(body.site) || versionedAccess && originScope(body.site) !== body.site)) return oaiError(req,res,400,'complete account scope required','bad_scope');
      const acc = exactAccount(rec,id,body.site);
      if (!acc) return oaiError(req,res,409,'account scope is unavailable or ambiguous','unknown_scope');
      if (action === 'temporary') {
        const hours = Object.hasOwn(body,'hours') ? body.hours : 1;
        if (!['string','number'].includes(typeof hours) || !/^(?:[1-9]|1\d|2[0-4])$/.test(String(hours))) return oaiError(req,res,400,'hours must be 1 through 24','bad_duration');
        if (scopeMode(rec)!=='single' || !/^[0-9a-f]{64}$/.test(rec.keyHash || '') || rec.status!=='active' || acc.status!=='active') return oaiError(req,res,409,'only an active single-account installation can be limited','scope_unavailable');
        const end=Date.now()+Number(hours)*3600000;
        if (rec.accessLimit && end>=Date.parse(rec.accessLimit.expiresAt)) return oaiError(req,res,409,'a time limit cannot extend access','cannot_extend');
        rec.accessLimit={moodleId:id,site:originScope(body.site),expiresAt:new Date(end).toISOString()};
      } else if (action === 'approve') {
        if (rec.banned || rec.accessHold || rec.accessLimit || links(rec).length!==1 || mixedAccess(rec) || !/^[0-9a-f]{64}$/.test(rec.keyHash || '')) return oaiError(req,res,409,'review the installation scope first','scope_unavailable');
        acc.status='active';
        recordStatus(rec);
      } else {
        if (action==='revoke') acc.status='revoked';
        else {
          rec.accounts=links(rec).filter(a=>a!==acc);
          if (String(rec.moodleId)===id && originScope(rec.site)===originScope(acc.site)) {
            const next=rec.accounts[0];rec.moodleId=next?.moodleId || '';rec.site=next?.site || '';rec.name=next?.name || '';
          }
        }
        if (links(rec).length>1 || action==='disassociate' || rec.accessLimit) rec.accessHold=true;
        recordStatus(rec);
      }
    } else if (action==='revoke') {
      rec.banned=true;rec.status='revoked';
    } else {
      if (links(rec).length>1 || rec.accessLimit || rec.accessHold || mixedAccess(rec) || !/^[0-9a-f]{64}$/.test(rec.keyHash || '')) return oaiError(req,res,409,'review each installation binding','scope_unavailable');
      if (links(rec).length!==1 || !originScope(links(rec)[0]?.site)) return oaiError(req,res,409,'no unique registered site and account','scope_unavailable');
      delete rec.banned;rec.accounts[0].status='active';recordStatus(rec);
    }
    advanceAccess();accessNote(action+' installation '+device,rec);persist();
    return send(req,res,200,{ok:true,device:publicDevice(rec),allow:state.allow});
  }
  if (req.method === 'POST' && url.pathname === '/admin/provider/preview') {
    try {
      return send(req, res, 200, await provider.preview(body));
    } catch {
      return oaiError(req, res, 400, 'Cannot load provider models', 'provider_failed');
    }
  }
  if (req.method === 'POST' && url.pathname === '/admin/provider/apply') {
    ensureDataDir();
    try {
      CFG.models = provider.apply(body);
    } catch {
      return oaiError(req, res, 400, 'Cannot save provider', 'provider_failed');
    }
    CFG.model = provider.active.model;
    CFG.upstreamUrl = provider.active.base;
    CFG.modelsSource = 'backend';
    CFG.modelsAt = now();
    Object.assign(state.settings, { model: CFG.model, models: CFG.models.slice(0, 100) });
    saveState();
    return send(req, res, 200, { ok: true, model: CFG.model, providerBase: CFG.upstreamUrl });
  }
  if (url.pathname === '/admin/models') {

    const r = req.method === 'POST' ? await refreshModels() : { ok: CFG.models.length > 0, models: CFG.models, reason: null };
    return send(req, res, 200, { ok: r.ok, models: CFG.models, count: CFG.models.length, providerBase: provider.active?.base || null, source: CFG.modelsSource, model: CFG.model, reason: r.reason });
  }
  if (url.pathname === '/admin/model') {
    const wanted = String(body.model || '').trim();
    if (!wanted) return oaiError(req, res, 400, 'model is required', 'bad_model');
    if (CFG.models.length && !CFG.models.includes(wanted)) {
      return oaiError(req, res, 400, 'the backend does not offer "' + wanted + '": ' + CFG.models.slice(0, 5).join(', '), 'unknown_model');
    }
    if (provider.active) provider.persist({ ...provider.active, model: wanted });
    CFG.model = wanted;
    state.settings = Object.assign({}, state.settings, { model: wanted });
    saveState();
    note('model ' + wanted);
    return send(req, res, 200, { ok: true, model: CFG.model, models: CFG.models });
  }
  if (url.pathname === '/admin/quota') {
    const n = Number(body.quota);
    if (!Number.isFinite(n) || n < 0) return oaiError(req, res, 400, 'quota must be a number >= 0', 'bad_quota');
    if(!saveQuotaSetting('dailyQuota',Math.floor(n),'quota'))
      return oaiError(req,res,503,'Settings could not be saved','state_unavailable');
    return send(req, res, 200, { ok: true, quota: CFG.dailyQuota });
  }
  if (url.pathname === '/admin/dump-quota') {
    const n = Number(body.dumpQuota !== undefined ? body.dumpQuota : body.quota);
    if (!Number.isFinite(n) || n < 0) return oaiError(req, res, 400, 'dumpQuota must be a number >= 0', 'bad_quota');
    if(!saveQuotaSetting('dumpQuota',Math.floor(n),'dumpQuota'))
      return oaiError(req,res,503,'Settings could not be saved','state_unavailable');
    return send(req, res, 200, { ok: true, dumpQuota: CFG.dumpQuota });
  }
  return oaiError(req, res, 404, 'no such admin endpoint', 'not_found');
}


const handler = async (req, res) => {
  cors(req, res);
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (url.pathname === '/miniapp' || url.pathname.startsWith('/MSE/') ||
      (adminPort && req.socket.localPort !== adminPort && url.pathname.startsWith('/admin/'))) {
    return send(req, res, 404, {});
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  try {
    if (url.pathname === '/health' || url.pathname === '/') {
      res.setHeader('cache-control', 'no-store');
      if (isAdmin(req)) {
        return send(req, res, 200, {
          ok: true, name: 'MSE gateway', version: VERSION, role: 'router',
          backend: 'tailscale', publicUrl: CFG.publicUrl || null,
          upstream: { host: UPSTREAM_HOST, port: UPSTREAM_PORT, tls: UPSTREAM_TLS },
          proxy: CFG.aiProxy || null,
          model: CFG.model,
          models: CFG.models, modelsCount: CFG.models.length, modelsSource: CFG.modelsSource,
          quota: CFG.dailyQuota, devices: Object.keys(state.devices).length, allow: state.allow.length,
          time: new Date().toISOString()
        });
      }
      return send(req, res, 200, {
        name: 'MSE',
        version: VERSION,
        layer: 1
      });
    }
    if (url.pathname.startsWith('/admin/')) return await handleAdmin(req, res, url);
    if (url.pathname === '/mse/v1/register' && req.method === 'POST') {
      const body = parseJson(await readBody(req));
      if (!body) return oaiError(req, res, 400, 'body must be JSON', 'bad_json');
      const r = registerDevice(body);
      if (r.error) return oaiError(req, res, r.status || 400, r.error, 'bad_register');
      const effStatus = r.account.status === 'pending' && !r.device.banned ? 'pending' : guarded(r.device) ? 'revoked' : r.account.status === 'active' ? r.device.status : r.account.status;
      res.setHeader('x-mse-status', effStatus);
      return send(req, res, effStatus === 'active' ? 200 : 202, {
        ok: true,
        status: effStatus,
        state: effStatus,
        message: effStatus === 'active' ? 'key accepted' : (effStatus === 'revoked' ? 'key revoked' : 'waiting for approval'),
        device: publicDevice(r.device),
        hint: effStatus === 'active'
          ? 'the key is live: use it as the api key of any OpenAI-compatible client'
          : 'awaiting owner review of this installation'
      });
    }
    if (url.pathname === '/mse/v1/me' && req.method === 'GET') {
      const rec = deviceByKey(keyOf(req));
      if (!rec) return oaiError(req, res, 401, 'unknown key: register the device first', 'invalid_key');
      rec.seen = now(); saveState();
      const moodleHeader = req.headers['x-moodle-id'];
      const allowed = isDeviceAllowed(rec, moodleHeader);
      const effStatus = allowed ? 'active' : (rec.status === 'revoked' ? 'revoked' : 'pending');
      res.setHeader('x-mse-status', effStatus);
      const resetInfo = getQuotaResetInfo();
      const left = quotaOf(rec);
      const used = rec.quotaUsed || 0;
      const quotaObj = {
        used,
        left,
        limit: CFG.dailyQuota,
        resets_after: resetInfo.resetsIn,
        resets_in_sec: resetInfo.resetsInSec,
        resets_at: resetInfo.resetsAt
      };
      const effModel = CFG.model || (CFG.models && CFG.models[0]) || 'qwen-2.5-coder-32b';
      const effModels = (CFG.models && CFG.models.length) ? CFG.models : [effModel];
      const compositeBase = {
        name: 'MSE gateway',
        version: VERSION,
        schema_layer: 1,
        layer: 1,
        status: effStatus,
        state: effStatus,
        device: publicDevice(rec),
        model: effModel,
        configuredModel: allowed ? configuredModelLabel() : null,
        models: effModels,
        modelsCount: effModels.length,
        quota: left,
        quotaUsed: used,
        quotaLimit: CFG.dailyQuota,
        resets_after: resetInfo.resetsIn,
        quotaResetsAfter: resetInfo.resetsIn,
        resets_at: resetInfo.resetsAt,
        quotaDetails: quotaObj
      };
      if (!allowed) {
        compositeBase.ok = false;
        compositeBase.message = effStatus === 'revoked' ? 'key revoked' : 'waiting for approval';
        compositeBase.hint = rec.status === 'revoked' ? 'the key was revoked' : 'waiting for approval';
        return send(req, res, 403, compositeBase);
      }
      compositeBase.ok = true;
      compositeBase.message = 'key accepted';
      return send(req, res, 200, compositeBase);
    }
    if (url.pathname === '/mse/v1/quota' && req.method === 'GET') {
      const rec = deviceByKey(keyOf(req));
      if (!rec) return oaiError(req, res, 401, 'unknown key: register the device first', 'invalid_key');
      if (rec.banned || rec.status === 'revoked') return oaiError(req,res,403,'installation access is restricted','device_revoked');
      rec.seen = now();
      const resetInfo = getQuotaResetInfo();
      const left = quotaOf(rec);
      const used = rec.quotaUsed || 0;
      return send(req, res, 200, {
        ok: true,
        quota: {
          used,
          left,
          limit: CFG.dailyQuota,
          resets_after: resetInfo.resetsIn,
          resets_in_sec: resetInfo.resetsInSec,
          resets_at: resetInfo.resetsAt
        }
      });
    }
    if (url.pathname === '/v1/models' && req.method === 'GET') {
      if (!isAdmin(req)) {
        return oaiError(req, res, 403, 'models endpoint is restricted to admin', 'admin_restricted');
      }
      const ids = CFG.models.length ? CFG.models : (CFG.model ? [CFG.model] : []);
      return send(req, res, 200, { object: 'list', data: ids.map((id) => ({ id, object: 'model', created: 1700000000, owned_by: 'backend' })) });
    }


    if (url.pathname === '/mse/v1/dump' && req.method === 'POST') {
      const key = keyOf(req), rec = deviceByKey(key);
      if (!rec) {
        serverLog('warn', 'invalid_key', 'dump rejected: unknown key', { ip: req.socket && req.socket.remoteAddress });
        return oaiError(req, res, 401, 'unknown key', 'invalid_key');
      }
      if (rec.banned || rec.status === 'revoked' || (rec.status !== 'active' && rec.status !== 'pending')) {
        serverLog('warn', 'device_forbidden', 'dump rejected: device is ' + rec.status, { deviceId: rec.deviceId, status: rec.status });
        return oaiError(req, res, 403, 'device is ' + rec.status, 'device_' + rec.status);
      }
      operations.observe(req,res,'dump');
      const maxDumpBody=4*1024*1024;
      if(Number(req.headers['content-length'])>maxDumpBody) {
        req.resume();
        return oaiError(req,res,413,'diagnostic request is too large','bad_dump');
      }
      let body;
      try {body=parseJson(await diagnostic.readBody(req,maxDumpBody,n=>observation.bytes(req,n)));}
      catch(e) {
        if(e.code==='ERR_DIAGNOSTIC_LIMIT') return oaiError(req,res,413,'diagnostic request is too large','bad_dump');
        throw e;
      }
      if(!body || !['report','debug'].includes(body.type) || !dumps.project(body.dump,body.type) ||
         (body.dump.schema==='mse-diagnostic-2' && Object.keys(body).some(k=>k!=='type'&&k!=='dump'))) {
        return oaiError(req,res,400,'invalid diagnostic summary','bad_dump');
      }
      const stamp=day(), used=rec.dumpDay===stamp ? rec.dumpUsed || 0 : 0;
      const isPending = rec.status === 'pending';
      const quotaLimit = isPending ? 50 : CFG.dumpQuota;
      if (quotaLimit > 0 && used >= quotaLimit) {
        serverLog('warn', 'dump_quota', 'dump quota reached for ' + rec.status, { deviceId: rec.deviceId, status: rec.status, used, limit: quotaLimit });
        return oaiError(req, res, 429, 'dump quota reached', 'dump_quota');
      }
      const meta = dumps.store(DATA_DIR, rec, body.type, body.dump, {commit(saved) {
        const previous=state.dumpNotifications, pending=Boolean(saveTimer)||stateDirty;
        const snapshot=Object.fromEntries(['dumpDay','dumpUsed','seen'].filter(k=>Object.hasOwn(rec,k)).map(k=>[k,rec[k]]));
        rec.dumpDay=stamp; rec.dumpUsed=used+1; rec.seen=now();
        state.dumpNotifications=[...previous.slice(-99),{id:saved.id}];
        try { saveStateNow(); }
        catch(e) {
          for(const k of ['dumpDay','dumpUsed','seen']) {
            if(Object.hasOwn(snapshot,k)) rec[k]=snapshot[k]; else delete rec[k];
          }
          state.dumpNotifications=previous;
          if(pending) saveState();
          throw e;
        }
      }});
      observation.linkDump(req,meta.id);
      const qtype=meta.qtype;
      const isKnown=typeof meta.is_known_layer==='boolean' ? meta.is_known_layer : qtype ? LAYER_1_TYPES.has(qtype) : null;
      serverLog('info', 'dump_received', 'dump stored', {
        deviceId: rec.deviceId,
        moodleId: rec.moodleId,
        type: body.type,
        dumpId: meta.id,
        qtype,
        is_known_layer: isKnown
      });
      return send(req, res, 201, {ok:true, id:meta.id, truncated:meta.truncated});
    }
    if (url.pathname === '/mse/v1/agent' && req.method === 'POST') {
      const rec = deviceByKey(keyOf(req));
      if (!rec) {
        serverLog('warn', 'invalid_key', 'agent rejected: unknown key', { path: url.pathname, ip: req.socket && req.socket.remoteAddress });
        return oaiError(req, res, 401, 'unknown key: register the device first', 'invalid_key');
      }
      if (rec.status !== 'active') {
        serverLog('warn', 'device_forbidden', 'agent rejected: device is ' + rec.status, { deviceId: rec.deviceId, status: rec.status });
        return oaiError(req, res, 403, 'device is ' + rec.status, 'device_' + rec.status);
      }
      operations.observe(req,res,'agent');
      return await handleAgent(req, res, rec);
    }

    const key = keyOf(req);
    const rec = deviceByKey(key);
    if (!rec) {
      serverLog('warn', 'invalid_key', 'chat rejected: unknown key', { path: url.pathname, ip: req.socket && req.socket.remoteAddress });
      return oaiError(req, res, 401, 'unknown key: register the device first', 'invalid_key');
    }
    if (rec.status !== 'active') {
      serverLog('warn', 'device_forbidden', 'chat rejected: device is ' + rec.status, { deviceId: rec.deviceId, status: rec.status });
      return oaiError(req, res, 403, 'device is ' + rec.status, 'device_' + rec.status);
    }
    if (req.method==='POST' && url.pathname==='/v1/chat/completions') operations.observe(req,res,'chat');
    const left = quotaOf(rec);
    res.setHeader('x-quota-left', String(left));
    if (left <= 0) {
      serverLog('warn', 'rate_limit', 'daily quota is over', {
        deviceId: rec.deviceId, moodleId: rec.moodleId, quotaUsed: rec.quotaUsed, quotaLimit: CFG.dailyQuota
      });
      res.setHeader('retry-after', '60');
      return oaiError(req, res, 429, 'daily quota is over', 'quota_exceeded');
    }
    if (provider.active && (req.method !== 'POST' || req.url !== '/v1/chat/completions')) {
      return oaiError(req, res, 404, 'Unsupported provider route', 'not_found');
    }
    const bodyText = req.method === 'POST' ? await readBody(req) : '';
    return proxyStream(req, res, bodyText, rec);
  } catch (e) {
    console.error('unhandled:', (e && e.stack) || e);
    if (!res.headersSent) return oaiError(req, res, 500, 'internal error', 'internal');
    try { res.end(); } catch (x) {}
  }
};

loadState();
if (provider.active) {
  CFG.upstreamUrl = provider.active.base;
  CFG.model = provider.active.model;
}
const server = http.createServer(handler);


let modelsReady = Promise.resolve({ ok: false, models: [], source: 'none', reason: 'not asked yet' });
if (require.main !== module) {
  server.on('listening', () => { modelsReady = refreshModels(); });
}
function askModelsAtStart() {
  modelsReady = refreshModels().then((r) => {
    if (r.ok) console.log('  models    :', CFG.models.length, 'from the backend ·', CFG.model);
    else console.error('  models    : the backend did not answer /v1/models (' + r.reason + ')');
    return r;
  });
  return modelsReady;
}
if (require.main === module) {
  if (![PORT, UPSTREAM_PORT].every((p) => Number.isInteger(p) && p > 0 && p <= 65535) || PORT === UPSTREAM_PORT) {
    console.error('MSE_PORT and MSE_UPSTREAM_PORT must be distinct valid ports');
    process.exit(1);
  }
  const listeners=[server];
  if (adminPort) {
    if (!Number.isInteger(adminPort) || adminPort < 1 || adminPort > 65535 || [PORT, UPSTREAM_PORT].includes(adminPort)) {
      throw new Error('Invalid local administration port');
    }
    const local=http.createServer(handler);
    listeners.push(local);local.listen(adminPort,'127.0.0.1');
  }
  require('./service-lifecycle').onServiceStop(listeners,()=>{
    operations.interruptPending();
    let saved=operations.flushPending();
    if(saveTimer || stateDirty) {try {saveStateNow();} catch {saved=false;}}
    return saved;
  });
  askModelsAtStart();
  server.listen(PORT, HOST, () => {
    console.log('MSE router ' + VERSION + ' on http://' + HOST + ':' + PORT + '  (public: ' + (CFG.publicUrl || 'not set yet') + ')');
    console.log('  AI backend:', CFG.upstreamUrl);
    console.log('  model     :', CFG.model || '(the backend names it)', '· quota', CFG.dailyQuota, '/day');
    console.log('  admin     :', process.env.MSE_ADMIN_TOKEN ? 'MSE_ADMIN_TOKEN' : path.join(DATA_DIR, 'admin-token.txt'));
  console.log('  state     :', STATE_FILE);
  });
}
module.exports = { VERSION, server, CFG, createSocksConnection, state: () => state, deviceIdOf, registerDevice, deviceByKey, ADMIN_TOKEN, handler, refreshModels, get modelsReady() { return modelsReady; }, handleAgent, buildAgentPrompt, matchOption, findBestMatch, normOpt, levenshteinDist, computeQuestionIdentity, stripFormatting };
