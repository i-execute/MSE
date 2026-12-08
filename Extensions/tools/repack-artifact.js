'use strict';
/* Repack the maintained MSE sources into the existing one-file artifact.
   The original vendor build input is not bundled; this does not rebuild vendor chunks. */
const fs=require('fs'), path=require('path'), crypto=require('crypto');
const {sanitize,verifySanitized}=require('./sanitize');
const {patchBundle,stripSerializedLocales}=require('./silence-vendor');
const root=path.resolve(__dirname,'../..'), src=path.join(root,'Extensions/src'), artifact=path.join(root,'Storage/artifacts/mse.user.js'), reportPath=path.join(root,'Storage/artifacts/build-report.json');
const read=p=>fs.readFileSync(p,'utf8'); const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const version=JSON.parse(read(path.join(root,'package.json'))).version;
let script=read(artifact), report=JSON.parse(read(reportPath));
// Patch the vendor functions already embedded in this artifact. Boundaries are checked.
const bundles=['commons','background','quiz_attempt','quiz_overview','quiz_board','popup','popper','bootstrap'];
for (let i=0;i<5;i++) {
 const name=bundles[i], start=name+':function(){\n', end='\n},\n'+bundles[i+1]+':function(){\n';
 const a=script.indexOf(start), b=script.indexOf(end,a+start.length);
 if(a<0||b<0) throw Error('vendor bundle boundaries missing: '+name);
 const out=patchBundle(name,script.slice(a+start.length,b));
 script=script.slice(0,a+start.length)+out+script.slice(b);
 report.bundles[name].bytes=Buffer.byteLength(out);report.bundles[name].sha256=sha(out);
}
script=stripSerializedLocales(script);
function rebrand(s) {
  const domains=['syncshare.ru','syncshare.naloaty.me'];
  domains.forEach((d,i)=>{s=s.split(d).join('\u0000D'+i+'\u0000')});
  s=s.split('SyncShare').join('MSE').split('syncshare').join('mse');
  domains.forEach((d,i)=>{s=s.split('\u0000D'+i+'\u0000').join(d)});return s;
}
const begin='var __mseCreate=(function(){\n', end='\nreturn createMSERuntime;';
const a=script.indexOf(begin), b=script.indexOf(end,a+begin.length);
if(a<0||b<0)throw Error('runtime boundary not found');
const runtime=sanitize(rebrand(read(path.join(src,'runtime.js')))).code.replace(/\n$/,'');
script=script.slice(0,a+begin.length)+runtime+script.slice(b);
const marker=';(function(){\nvar __ssW=window,__msePageWindow=window;\n';
const positions=[];for(let p=0;;){let i=script.indexOf(marker,p);if(i<0)break;positions.push(i);p=i+marker.length;}
if(positions.length!==4)throw Error('expected four page scripts');
const css=read(path.join(src,'theme.css'));
for(const [index,name] of [[3,'mse-ui'],[0,'mse-bridge']]) {
 let source=read(path.join(src,name+'.js'));
 if(name==='mse-ui')source=source.replace('  var CSS = [ /* @theme */ ];','  var CSS = '+JSON.stringify(':host,*{box-sizing:border-box}\n'+css)+';');
 const clean=sanitize(source);verifySanitized(source,clean);
 const limit=index===3?script.indexOf('\ntry{ var __mseReady',positions[index]):positions[index+1];
 const close=script.lastIndexOf('\n})();\n',limit);
 if(limit<0||close<positions[index])throw Error('page script boundary missing: '+name);
 const block=marker+clean.code+'\n})();\n';
 script=script.slice(0,positions[index])+block+script.slice(close+'\n})();\n'.length);
 report.pageScripts[name]={bytes:clean.code.length,sha256:sha(clean.code),sanitizer:clean.stats};
}
function monochromeVendorAssets(text) {
  let s = text
    // Bootstrap CSS custom properties
    .replace(/--bs-blue:\s*#[0-9a-fA-F]+/g, '--bs-blue:#ffffff')
    .replace(/--bs-indigo:\s*#[0-9a-fA-F]+/g, '--bs-indigo:#c8c8c8')
    .replace(/--bs-purple:\s*#[0-9a-fA-F]+/g, '--bs-purple:#c8c8c8')
    .replace(/--bs-pink:\s*#[0-9a-fA-F]+/g, '--bs-pink:#c8c8c8')
    .replace(/--bs-red:\s*#[0-9a-fA-F]+/g, '--bs-red:#888888')
    .replace(/--bs-orange:\s*#[0-9a-fA-F]+/g, '--bs-orange:#c8c8c8')
    .replace(/--bs-yellow:\s*#[0-9a-fA-F]+/g, '--bs-yellow:#c8c8c8')
    .replace(/--bs-green:\s*#[0-9a-fA-F]+/g, '--bs-green:#ffffff')
    .replace(/--bs-teal:\s*#[0-9a-fA-F]+/g, '--bs-teal:#c8c8c8')
    .replace(/--bs-cyan:\s*#[0-9a-fA-F]+/g, '--bs-cyan:#c8c8c8')
    .replace(/--bs-primary:\s*#[0-9a-fA-F]+/g, '--bs-primary:#ffffff')
    .replace(/--bs-secondary:\s*#[0-9a-fA-F]+/g, '--bs-secondary:#c8c8c8')
    .replace(/--bs-success:\s*#[0-9a-fA-F]+/g, '--bs-success:#ffffff')
    .replace(/--bs-info:\s*#[0-9a-fA-F]+/g, '--bs-info:#c8c8c8')
    .replace(/--bs-warning:\s*#[0-9a-fA-F]+/g, '--bs-warning:#c8c8c8')
    .replace(/--bs-danger:\s*#[0-9a-fA-F]+/g, '--bs-danger:#888888')
    .replace(/--bs-primary-rgb:\s*[\d,\s]+/g, '--bs-primary-rgb:255,255,255')
    .replace(/--bs-success-rgb:\s*[\d,\s]+/g, '--bs-success-rgb:255,255,255')
    .replace(/--bs-info-rgb:\s*[\d,\s]+/g, '--bs-info-rgb:200,200,200')
    .replace(/--bs-warning-rgb:\s*[\d,\s]+/g, '--bs-warning-rgb:200,200,200')
    .replace(/--bs-danger-rgb:\s*[\d,\s]+/g, '--bs-danger-rgb:136,136,136')
    .replace(/--bs-link-color:\s*#[0-9a-fA-F]+/g, '--bs-link-color:#ffffff')
    .replace(/--bs-link-hover-color:\s*#[0-9a-fA-F]+/g, '--bs-link-hover-color:#c8c8c8')
    .replace(/--bs-link-color-rgb:\s*[\d,\s]+/g, '--bs-link-color-rgb:255,255,255')
    .replace(/--bs-link-hover-color-rgb:\s*[\d,\s]+/g, '--bs-link-hover-color-rgb:200,200,200')
    .replace(/--bs-focus-ring-color:\s*rgba\([^)]+\)/g, '--bs-focus-ring-color:rgba(255,255,255,.25)')
    // Known hex & rgb colors mapped to true neutral grays
    .replace(/#2196[fF]3/g, '#ffffff')
    .replace(/#64[bB]5[fF]6/g, '#c8c8c8')
    .replace(/#0d6efd/g, '#ffffff')
    .replace(/13,\s*110,\s*253/g, '255,255,255')
    .replace(/#26b916/g, '#ffffff')
    .replace(/#bf4eef/g, '#626262')
    .replace(/#38bdf8/g, '#ffffff')
    .replace(/56,\s*189,\s*248/g, '255,255,255')
    .replace(/#0ea5e9/g, '#ffffff')
    .replace(/#1e88e5/g, '#ffffff')
    .replace(/#4fc3f7/g, '#ffffff')
    .replace(/#3b82f6/g, '#ffffff')
    .replace(/#667eea/g, '#3a3a3a')
    .replace(/#5b8def/g, '#ffffff')
    .replace(/#4aa3f0/g, '#ffffff')
    .replace(/#7ee0a0/g, '#ffffff')
    .replace(/#9fe6b4/g, '#c8c8c8')
    .replace(/#9ec1ff/g, '#ffffff')
    .replace(/#cbd6ff/g, '#ffffff')
    .replace(/#dfe6f6/g, '#ffffff')
    .replace(/#f4f6ff/g, '#121212')
    .replace(/#eef1fa/g, '#1c1c1c')
    .replace(/#12141a/g, '#121212')
    .replace(/#1c1f28/g, '#1c1c1c')
    .replace(/#0b0c10/g, '#0b0b0b')
    .replace(/#2a2e3b/g, '#2a2a2a')
    .replace(/#3a4052/g, '#3a3a3a')
    .replace(/#626877/g, '#626262')
    .replace(/#8d96ad/g, '#8d8d8d')
    .replace(/#c8cdd8/g, '#c8c8c8')
    .replace(/#f2f4f8/g, '#ffffff')
    .replace(/#ffd479/g, '#eab308');

  // Universal CSS hex converter: any color with non-neutral RGB is converted to grayscale luminance
  s = s.replace(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g, function (match, hex) {
    if (/^#eab308$/i.test(match) || /^#ef4444$/i.test(match) || /^#888888$/i.test(match)) return match;
    let full = hex;
    if (full.length === 3) full = full[0] + full[0] + full[1] + full[1] + full[2] + full[2];
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    if (Math.abs(r - g) <= 2 && Math.abs(g - b) <= 2 && Math.abs(r - b) <= 2) return match;
    const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const gh = gray.toString(16).padStart(2, '0');
    return '#' + gh + gh + gh;
  });

  return s;
}
script=script.replace(/^(\/\/ @version\s+)\S+/m,'$1'+version);
script=script.replace(/"manifest":\{"name":"MSE","description":"__MSG_extensionDescription__","version":"[^"]+"/, '"manifest":{"name":"MSE","description":"__MSG_extensionDescription__","version":"' + version + '"');
script=monochromeVendorAssets(script);
script=script.replace(/^\/\/\s*@name:ru\s+.*\n/m, '');
if(!script.includes('*://*/course/view.php*')){
 script=script.replace('// @match        *://*/my/index.php*\n','// @match        *://*/my/index.php*\n// @match        *://*/course/view.php*\n// @match        *://*/course/index.php*\n');
}
report.version=version;report.oneFile.bytes=script.length;report.userscript.bytes=Buffer.byteLength(script);report.userscript.sha256=sha(script);
fs.writeFileSync(artifact,script);fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
console.log('repacked one-file artifact',version,report.userscript.sha256);
