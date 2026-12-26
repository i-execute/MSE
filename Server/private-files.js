'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function invalidFile() { return Object.assign(Error('Invalid private file'),{code:'ERR_PRIVATE_FILE'}); }

function readPrivate(file, limit=Infinity) {
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const info=fs.fstatSync(fd);
    if (!info.isFile() || info.size>limit) throw invalidFile();
    const data=Buffer.alloc(info.size);
    let offset=0;
    while(offset<data.length) {
      const n=fs.readSync(fd,data,offset,data.length-offset,offset);
      if(!n) throw invalidFile();
      offset+=n;
    }
    try { return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data); }
    catch { throw invalidFile(); }
  } finally { fs.closeSync(fd); }
}

function replacePrivate(file, content, durable=true, {previous,create=false}={}) {
  const dir=path.dirname(file);
  const tmp=path.join(dir,'.mse-write-'+crypto.randomUUID());
  const fd=fs.openSync(tmp,'wx',0o600);
  try {
    try {
      if(previous){
        const staged=fs.fstatSync(fd);
        if(staged.uid!==previous.uid || staged.gid!==previous.gid) fs.fchownSync(fd,previous.uid,previous.gid);
        fs.fchmodSync(fd,previous.mode & 0o600);
      }
      fs.writeFileSync(fd,content);
      if(durable) fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if(create) fs.linkSync(tmp,file);
    else fs.renameSync(tmp,file);
    if(durable) {
      let parent;
      try { parent=fs.openSync(dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY); fs.fsyncSync(parent); }
      catch {}
      finally { if(parent!==undefined) fs.closeSync(parent); }
    }
  } finally { try {fs.unlinkSync(tmp);} catch {} }
}

function adminCredential(dir, configured) {
  if(configured) return String(configured);
  const file=path.join(dir,'admin-token.txt');
  function current() {
    const value=readPrivate(file,16*1024).trim();
    if(!value) throw invalidFile();
    return value;
  }
  try {return current();}
  catch(e) {if(e.code!=='ENOENT') throw Error('Stored administration credential is unreadable or invalid');}
  const generated='adm_'+crypto.randomBytes(24).toString('base64url');
  try {replacePrivate(file,generated+'\n',true,{create:true});}
  catch(e) {if(e.code==='EEXIST') return current(); throw e;}
  return generated;
}

module.exports={readPrivate,replacePrivate,adminCredential};
