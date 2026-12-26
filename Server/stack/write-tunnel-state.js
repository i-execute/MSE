'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {readPrivate,replacePrivate} = require('../private-files');

const [file,env,mode,rawPort,url] = process.argv.slice(2);
try {
  const port = Number(rawPort);
  if (!file || !env || !['off','serve','funnel'].includes(mode) || !/^\d{1,5}$/.test(rawPort) ||
      !Number.isInteger(port) || port < 1 || port > 65535) throw Error();
  if (mode === 'off' ? url !== '' : !/^https:\/\/[a-z\d][a-z\d.-]{0,251}[a-z\d]$/i.test(url)) throw Error();
  let extra = {};
  try {
    extra = JSON.parse(readPrivate(file,64*1024));
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw Error();
  } catch(e) { if(e.code !== 'ENOENT') throw e; }

  if (url && fs.existsSync(env)) {
    const update = spawnSync(process.execPath,[path.join(__dirname,'edit-env.js'),env,'set','MSE_PUBLIC_URL'],{input:url});
    if (update.error || update.status !== 0) throw Error();
  }
  const record = {...extra,backend:'tailscale',mode,port,url,at:new Date().toISOString()};
  const data = JSON.stringify(record,null,1)+'\n';
  if(Buffer.byteLength(data)>64*1024) throw Error();
  replacePrivate(file,data);
} catch {
  console.error('Tunnel state could not be saved; check the settings and state directories');
  process.exitCode = 1;
}
