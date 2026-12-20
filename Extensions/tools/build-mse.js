'use strict';


















const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sanitize, verifySanitized } = require('./sanitize.js');
const { patchBundle, stripLocales } = require('./silence-vendor.js');

const LAYOUT = require('./env.js');
const ROOT = LAYOUT.ROOT;
const VENDOR = LAYOUT.VENDOR;
const OUT = LAYOUT.OUT;
const SRC = LAYOUT.SRC;
const BRAND = 'MSE';
const VERSION = '2.17.0';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const read = (p) => fs.readFileSync(path.join(VENDOR, p), 'utf8');

const manifest = JSON.parse(read('manifest.json'));
const report = { version: VERSION, brand: BRAND, base: manifest.version, bundles: {}, branding: { strings: 0, locales: 0, files: [] } };



const WORD = /SyncShare/g;

const DOMAINS = ['syncshare.ru', 'syncshare.naloaty.me'];
function rebrand(text, where) {
  let protectedText = text;
  DOMAINS.forEach((d, i) => { protectedText = protectedText.split(d).join('\u0000D' + i + '\u0000'); });
  const before = (text.match(WORD) || []).length;
  let out = protectedText.split('SyncShare').join(BRAND).split('syncshare').join('mse');
  DOMAINS.forEach((d, i) => { out = out.split('\u0000D' + i + '\u0000').join(d); });
  if (before) { report.branding.strings += before; report.branding.files.push({ where, replaced: before }); }
  return out;
}


const locales = {};
for (const loc of fs.readdirSync(path.join(VENDOR, '_locales'))) {
  const data = JSON.parse(read(`_locales/${loc}/messages.json`));
  for (const k of Object.keys(data)) {
    if (data[k] && typeof data[k].message === 'string') data[k].message = rebrand(data[k].message, `_locales/${loc}/${k}`);
  }
  locales[loc] = data;
  report.branding.locales++;
}



const DROP_MESSAGES = [/^install(Title|Content|Button)$/, /^changelog(Title|Content)$/, /^docs(Btn|Link|Title)$/];
let dropped = 0;
for (const loc of Object.keys(locales)) {
  for (const k of Object.keys(locales[loc])) {
    if (DROP_MESSAGES.some((re) => re.test(k))) { delete locales[loc][k]; dropped++; }
  }
}
stripLocales(locales);
report.branding.droppedMessages = dropped;




const SETTINGS_PRESET = {
  installationMessage: manifest.version,
  hideNotifications: true,
  hideWidgetByDefault: true,
  allowTechnicalDataCollection: false,
  privacyPolicyAcceptedByUser: true,
};


const BUNDLES = {
  commons: 'js/commons.js',
  background: 'js/background.js',
  quiz_attempt: 'js/quiz_attempt.js',
  quiz_overview: 'js/quiz_overview.js',
  quiz_board: 'js/quiz_board.js',
  popup: 'js/popup.js',
  popper: 'js/popper.min.js',
  bootstrap: 'js/bootstrap.min.js',
};
const CHUNK_GLOBAL = 'self.webpackChunksyncshare_extension';
const CHUNK_LOCAL = '__mseCtx.chunks';
const SUFFIX = { popper: ';Popper=globalThis.Popper;', bootstrap: ';bootstrap=globalThis.bootstrap;' };
const ASSET_RE = /\b[A-Za-z_$][\w$]*\.p\+"([0-9a-f]{16,}\.(png|svg|jpe?g|gif|webp))"/g;
const MIME = { png: 'image/png', svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };


const SERVICE = { serviceUrl: 'https://syncshare.ru/api/', accountsUrl: 'https://syncshare.ru/api/' };

function bundleBody(name) {
  const raw = read(BUNDLES[name]);
  const count = raw.split(CHUNK_GLOBAL).length - 1;
  const expected = name === 'popper' || name === 'bootstrap' ? 0 : 2;
  if (count !== expected) throw new Error(`${name}: expected ${expected} chunk refs, found ${count}`);
  
  let out = rebrand(raw.split(CHUNK_GLOBAL).join(CHUNK_LOCAL), BUNDLES[name]);
  const assets = [];
  out = out.replace(ASSET_RE, (m, file, ext) => {
    const bin = fs.readFileSync(path.join(VENDOR, file));
    assets.push({ file, bytes: bin.length, sha256: sha(bin) });
    return JSON.stringify('data:' + MIME[ext] + ';base64,' + bin.toString('base64'));
  });
  if (/\.p\+"/.test(out)) throw new Error(name + ': unhandled asset reference');
  
  for (const [k, v] of Object.entries(SERVICE)) {
    if (name === 'background' && !out.includes(v)) throw new Error('background.js lost the answer service URL: ' + v);
  }
  out = patchBundle(name, out);
  report.bundles[name] = { file: BUNDLES[name], bytes: Buffer.byteLength(out), sha256: sha(out), assets };
  return out + (SUFFIX[name] || '');
}


const fontDataUrl = (f) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(VENDOR, 'fonts', f)).toString('base64');
function cssText(p) {
  let css = read(p);
  css = css.replace(/url\(\.\.\/fonts\/([a-z0-9-]+)\.woff2\)/g, (m, f) => `url(${fontDataUrl(f + '.woff2')})`);
  css = css.replace(/,url\(\.\.\/fonts\/[a-z0-9-]+\.ttf\) format\("truetype"\)/g, '');
  if (/url\(\.\.\//.test(css)) throw new Error('unresolved url() in ' + p);
  return rebrand(css, p);
}
const resources = {};
const addCss = (p) => { resources[p] = { type: 'text/css', text: cssText(p) }; };

function parsePage(p, extra) {
  const html = rebrand(read(p), p);
  const dir = path.posix.dirname(p);
  const rel = (u) => path.posix.normalize(path.posix.join(dir, u));
  const js = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"[^>]*><\/script>/g)].map((m) => {
    const file = rel(m[1]);
    const name = Object.keys(BUNDLES).find((k) => BUNDLES[k] === file);
    if (!name) throw new Error('unknown script ' + file + ' in ' + p);
    return name;
  });
  const css = [...html.matchAll(/<link[^>]*\shref="([^"]+)"[^>]*rel="stylesheet"[^>]*>/g)].map((m) => rel(m[1]));
  css.forEach(addCss);
  const body = /<body([^>]*)>([\s\S]*)<\/body>/.exec(html);
  if (!body) throw new Error('no body in ' + p);
  const bodyAttrs = {};
  for (const m of body[1].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) bodyAttrs[m[1]] = m[2];
  const lang = (/<html[^>]*\slang="([^"]+)"/.exec(html) || [])[1] || 'en';
  const title = (/<title>([^<]*)<\/title>/.exec(html) || [])[1] || BRAND;
  return Object.assign({ lang, title, bodyAttrs, bodyHtml: body[2], js, css }, extra);
}
const pages = { 'html/popup/popup.html': parsePage('html/popup/popup.html', { popup: true }) };
addCss('css/widgets/context_menu.css');


const REALM_NAMES = [
  'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLAnchorElement', 'HTMLDivElement', 'HTMLOptionElement',
  'HTMLUListElement', 'HTMLLIElement', 'HTMLFormElement', 'HTMLCanvasElement', 'HTMLImageElement', 'Node',
  'Document', 'Event', 'CustomEvent', 'MouseEvent', 'ShadowRoot', 'getComputedStyle',
];
const runtimeSrc = rebrand(fs.readFileSync(path.join(SRC, 'runtime.js'), 'utf8'), 'src/runtime.js');
for (const n of REALM_NAMES) if (!runtimeSrc.includes(`'${n}'`)) throw new Error('REALM_NAMES out of sync: ' + n);
const scopeVars = ['browser', 'chrome', 'fetch', 'window', 'self', 'globalThis', 'document', ...REALM_NAMES].map((n) => `${n}${n === 'window' ? '__msePageWindow' : ''}=E.${n}`).join(',');
const bundleFns = Object.keys(BUNDLES).map((name) => `${name}:function(){\n${bundleBody(name)}\n}`).join(',\n');


['name', 'short_name', 'description'].forEach((k) => { if (typeof manifest[k] === 'string') manifest[k] = rebrand(manifest[k], 'manifest.' + k); });
for (const k of ['action', 'browser_action', 'page_action', 'sidebar_action']) {
  if (manifest[k] && typeof manifest[k].default_title === 'string') manifest[k].default_title = rebrand(manifest[k].default_title, 'manifest.' + k + '.default_title');
}
const data = { manifest, locales, resources, pages };


const shellSrc = (() => {
  const css = fs.readFileSync(path.join(SRC, 'theme.css'), 'utf8');
  const shell = fs.readFileSync(path.join(SRC, 'mse-ui.js'), 'utf8');
  const marker = '  var CSS = [ /* @theme */ ];';
  if (!shell.includes(marker)) throw new Error('the theme marker is gone from src/mse-ui.js');
  return shell.replace(marker, '  var CSS = ' + JSON.stringify(':host,*{box-sizing:border-box}\n' + css) + ';');
})();
const debugSrc = rebrand(fs.readFileSync(path.join(SRC, 'debug.js'), 'utf8'), 'src/debug.js');
const authSrc = fs.readFileSync(path.join(SRC, 'mse-auth.js'), 'utf8');
const bridgeSrc = fs.readFileSync(path.join(SRC, 'mse-bridge.js'), 'utf8');








function pageScript(src, name) {
  const clean = sanitize(src);
  verifySanitized(src, clean);
  report.pageScripts = report.pageScripts || {};
  report.pageScripts[name] = { bytes: clean.code.length, sha256: sha(clean.code), sanitizer: clean.stats };
  
  return 'var __ssW=window,__msePageWindow=window;\n' + clean.code;
}



function scoped(src, name) {
  return ';(function(){\n' + pageScript(src, name) + '\n})();\n';
}

const shellClean = scoped(shellSrc, 'mse-ui');
const authClean = scoped(authSrc, 'mse-auth');
const bridgeClean = scoped(bridgeSrc, 'mse-bridge');

const debugClean = scoped(
  debugSrc
    .split('__SS_EXPECT_SHA256__').join(process.env.MSE_EXPECT_SHA || '')
    .replace('showFab: true', 'showFab: false'),
  'debug'
);

const body = `(function(){
var __ssW=window;
var __mseW=__ssW;
var __msePageWindow=__ssW;
var __mseCreate=(function(){
${runtimeSrc}
return createMSERuntime;
})();
function __mseVendorScope(E){
var __mseCtx=E.ctx,${scopeVars};
var __msePageWin=E.windowMembers||__msePageWindow;
var define,module,exports,require,bootstrap,Popper;
return {
${bundleFns}
};
}
var __mseData=${JSON.stringify(data)};
var __mseGm={};
try{if(typeof GM_getValue==="function")__mseGm.getValueSync=GM_getValue;}catch(e){}
try{if(typeof GM_setValue==="function")__mseGm.setValueSync=GM_setValue;}catch(e){}
try{if(typeof GM_deleteValue==="function")__mseGm.deleteValueSync=GM_deleteValue;}catch(e){}
try{if(typeof GM_listValues==="function")__mseGm.listValuesSync=GM_listValues;}catch(e){}
try{if(typeof GM_xmlhttpRequest==="function")__mseGm.xhr=GM_xmlhttpRequest;}catch(e){}
try{if(typeof GM_registerMenuCommand==="function")__mseGm.registerMenuCommand=GM_registerMenuCommand;}catch(e){}
try{if(typeof GM_unregisterMenuCommand==="function")__mseGm.unregisterMenuCommand=GM_unregisterMenuCommand;}catch(e){}
try{if(typeof GM_openInTab==="function")__mseGm.openInTab=GM_openInTab;}catch(e){}
var __mseConfig=${JSON.stringify({ consentGate: false, welcomePage: false, noTelemetry: true, hideHostWidget: true, settingsPreset: SETTINGS_PRESET })};
var __mseRuntime=__mseCreate({
win:__mseW,doc:document,gm:__mseGm,vendorScope:__mseVendorScope,
manifest:__mseData.manifest,locales:__mseData.locales,resources:__mseData.resources,pages:__mseData.pages,
config:Object.assign({extId:"mse-stay",keyPrefix:"mse:",popupHash:"#mse"},__mseConfig)
});
try{__mseRuntime.boot();}catch(e){}
try{__mseW.__mseRuntime=__mseRuntime;}catch(e){}
${bridgeClean}
${authClean}
${debugClean}
${shellClean}
try{ var __mseReady=(__ssW.__mseSources||{}); __mseReady.shell=1; __mseReady.debug=1; __mseReady.auth=1; __mseReady.bridge=1; __ssW.__mseSources=__mseReady; }catch(e){}
})();
`;



const clean = sanitize(body);
verifySanitized(body, clean);

clean.code = clean.code.split('window__msePageWindow').join('__msePageWindow');
if (/window__msePageWindow/.test(clean.code)) throw new Error('scope variable was not restored');

const GRANTS = ['GM_getValue', 'GM_setValue', 'GM_deleteValue', 'GM_listValues', 'GM.getValue', 'GM.setValue',
  'GM.deleteValue', 'GM.listValues', 'GM_xmlhttpRequest', 'GM.xmlHttpRequest', 'GM_registerMenuCommand',
  'GM_unregisterMenuCommand', 'GM_openInTab'];


const MATCHES = [
  '*://*/mod/quiz/attempt.php*',
  '*://*/mod/quiz/review.php*',
  '*://*/mod/quiz/summary.php*',
  '*://*/mod/quiz/view.php*',
  '*://*/my/',
  '*://*/my/*',
  '*://*/my/index.php*',
  '*://*/course/view.php*',
  '*://*/course/index.php*',
];

const header = [
  '// ==UserScript==',
  `// @name         ${BRAND}`,
  '// @namespace    https://github.com/mse',
  `// @version      ${VERSION}`,
  '// @description  Answers and hints for Moodle quizzes, with a draggable MSE button, a built-in traffic sniffer and the id of the signed-in user.',
  '// @description Answers and hints for Moodle quizzes: the MSE button, a built-in traffic sniffer and the id of the signed-in user.',
  '// @author       MSE',
  '// @homepage     https://github.com/mse',
  ...MATCHES.map((m) => `// @match        ${m}`),
  '// @run-at       document-end',
  '// @noframes',
  ...GRANTS.map((g) => `// @grant        ${g}`),
  '// ==/UserScript==',
  '',
].join('\n');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
const text = header + clean.code;







const ourCode = [shellClean, authClean, bridgeClean, debugClean].join('\n');
const OUR_SCRIPT_CREATE = /createElement\(["']script["']\)/g;
const offenders = (ourCode.match(OUR_SCRIPT_CREATE) || []).length;
if (offenders) {
  throw new Error('one-file rule broken: the body creates ' + offenders + ' <script> element(s) at run time');
}
const headerCount = (text.match(/==UserScript==/g) || []).length;
if (headerCount !== 1) throw new Error('one-file rule broken: ' + headerCount + ' userscript headers');
if (/^\/\/\s*@(require|resource)\b/m.test(text)) throw new Error('one-file rule broken: @require/@resource present');
report.oneFile = { scripts: 1, headers: headerCount, requires: 0, bytes: text.length };
fs.writeFileSync(OUT, text);

report.userscript = { file: path.relative(ROOT, OUT), bytes: fs.statSync(OUT).size, sha256: sha(text) };
report.sanitizer = clean.stats;
report.service = SERVICE;
report.leaks = {
  brandWord: (text.match(/SyncShare/g) || []).length,
  brandWordLower: (text.match(/syncshare/gi) || []).length,
  note: 'the answer service of the original is the only place the old name may remain',
};
report.matches = MATCHES;
fs.writeFileSync(LAYOUT.REPORT, JSON.stringify(report, null, 2) + '\n');
console.log(`built ${report.userscript.file}: ${(report.userscript.bytes / 1024).toFixed(0)} KiB, sha256 ${report.userscript.sha256.slice(0, 16)}…`);
console.log('branding:', JSON.stringify(report.branding.strings), 'replaced ·', 'old name left:', report.leaks.brandWord, '/', report.leaks.brandWordLower);
