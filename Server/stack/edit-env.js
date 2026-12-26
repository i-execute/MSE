'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {readPrivate,replacePrivate} = require('../private-files');

const LIMIT = 1 << 20;
const args = process.argv.slice(2);
const locked = args[0]==='--locked';
if(locked) args.shift();
const [file, action, key] = args;
const valid = file && ['set','unset','create'].includes(action) &&
  (action==='create' ? args.length===2 : args.length===3 && /^[A-Z][A-Z0-9_]*$/.test(key));
if(!valid) { console.error('Invalid settings operation'); process.exit(2); }

function readInput() {
  const block=Buffer.alloc(16384), parts=[];
  let size=0, n;
  while((n=fs.readSync(0,block,0,block.length,null))){
    size+=n;
    if(size>LIMIT) throw Error();
    parts.push(Buffer.from(block.subarray(0,n)));
  }
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(parts,size));
}

function edit() {
  let source, previous;
  try {
    source=readPrivate(file,LIMIT);
    previous=fs.lstatSync(file);
  } catch(e) { if(e.code!=='ENOENT' || action!=='create') throw e; }
  if(action==='create' && source!==undefined) return;
  const input=action==='unset' ? '' : readInput();
  if(Buffer.byteLength(input)>LIMIT || input.includes('\0')) throw Error();
  if(/[\v\f\x1c-\x1e\x85\u2028\u2029]/.test(input) || (action==='set' && /[\r\n]/.test(input))) throw Error();
  let body=input;
  if(action!=='create') {
    const lines=source.match(/[^\n]*\n|[^\n]+$/g) || [];
    const output=[];
    let found=false;
    for(const line of lines) {
      const field=/^[ \t]*([A-Z][A-Z0-9_]*)[ \t]*=/.exec(line)?.[1];
      if(field!==key) output.push(line);
      else if(action==='set' && !found) {
        output.push(key+'='+input+(line.endsWith('\r\n')?'\r\n':'\n'));
        found=true;
      }
    }
    if(!found && action==='set'){
      if(output.length && !output.at(-1).endsWith('\n')) output.push('\n');
      output.push(key+'='+input+'\n');
    }
    body=output.join('');
    if(body===source) return;
  }
  if(Buffer.byteLength(body)>LIMIT) throw Error();
  replacePrivate(file,body,true,{previous,create:action==='create'});
}

if(locked) {
  try {edit();} catch {console.error('Could not update the settings file; check its type and permissions');process.exitCode=1;}
} else {
  const dir=path.dirname(file), nodeArgs=[process.execPath,__filename,'--locked',...args];
  let p=spawnSync('flock',['-x','--',dir,...nodeArgs],{stdio:'inherit'});
  if(p.error?.code==='ENOENT') {
    const acquire='import fcntl, os, sys; f=os.open(sys.argv[1], os.O_RDONLY | os.O_DIRECTORY); fcntl.flock(f, fcntl.LOCK_EX); os.set_inheritable(f, True); os.execv(sys.argv[2],sys.argv[2:])';
    p=spawnSync('python3',['-c',acquire,dir,...nodeArgs],{stdio:'inherit'});
  }
  if(p.error) console.error('Cannot lock the settings directory');
  process.exitCode=p.status ?? 1;
}
