'use strict';

const fs=require('node:fs');
const {readPrivate}=require('./private-files');
const {clean}=require('./mse-dumps');
const MAX_LINE=8192;
const privateEvents=new Map([
  ['model_5xx','Provider reported a server error'],
  ['backend_unreachable','Upstream connection failed'],
  ['agent_parse_error','Provider returned an unreadable response'],
  ['agent_error_fallback','Provider returned an application error'],
]);
const detailFields=new Set(['raw','excerpt','error','reasonText']);
const safeLine=(value,secrets=[])=>{
  if(typeof value!=='string') return '';
  if(value.length>MAX_LINE) return '[oversized line omitted]';
  let text=value;
  for(const s of secrets) if(typeof s==='string' && s.length>=8) text=text.split(s).join('[redacted]');
  return clean(text).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g,' ');
};

function line(level,event,message,meta,secrets) {
  const cleanMessage=safeLine(privateEvents.get(event) || message,secrets);
  const fields=[];
  for(const [key,value] of Object.entries(meta || {})) {
    if(detailFields.has(key) || !/^[a-zA-Z0-9_]{1,32}$/.test(key) || value===null) continue;
    if(typeof value==='number' && Number.isFinite(value) || typeof value==='boolean') fields.push(key+'='+value);
    else if(typeof value==='string') {
      const field=clean({[key]:value});
      fields.push(key+'='+safeLine(field[key],secrets));
    }
  }
  const record='['+new Date().toISOString()+'] ['+level+'] ['+event+'] '+cleanMessage+(fields.length?' '+fields.join(' '):'');
  return record.slice(0,MAX_LINE)+'\n';
}

function append(file,value) {
  const f=fs.openSync(file,fs.constants.O_APPEND|fs.constants.O_CREAT|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK,0o600);
  try {
    const info=fs.fstatSync(f);
    if(!info.isFile()) throw Error('Invalid log file');
    if((info.mode&0o077)!==0) fs.fchmodSync(f,info.mode&0o600);
    fs.writeFileSync(f,value);
  } finally {fs.closeSync(f);}
}

function journal(rows,secrets) {
  const keys=['at','text','msg','message','deviceId','moodleId','type','level','status'];
  return rows.flatMap(row=>{
    if(typeof row==='string') return [safeLine(row,secrets)];
    if(!row || typeof row!=='object' || Array.isArray(row)) return [];
    const projected={};
    for(const key of keys) {
      const value=row[key];
      if(typeof value==='string') projected[key]=safeLine(value,secrets);
      else if(typeof value==='number' && Number.isFinite(value)) projected[key]=value;
    }
    return [projected];
  });
}

function read(file,maxBytes,secrets) {
  let text;
  try {text=readPrivate(file,maxBytes);}
  catch(e) {return e.code==='ENOENT' ? '' : null;}
  return text.split('\n').map(s=>{
    const prefix=/^(\[[^\]]{1,40}\] \[[A-Z]{1,8}\] \[([a-z0-9_]{1,64})\] )/.exec(s);
    if(prefix && privateEvents.has(prefix[2])) {
      const status=/(?:^| )status=([1-5][0-9]{2})(?: |$)/.exec(s);
      return prefix[1]+privateEvents.get(prefix[2])+(status?' status='+status[1]:'');
    }
    return safeLine(s,secrets);
  }).join('\n');
}

module.exports={append,journal,line,read,safeLine,MAX_LINE};
