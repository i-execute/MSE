'use strict';

const fs = require('node:fs');
const path = require('node:path');

let brand;

function packagedImage(file, type) {
  try {
    const bytes = fs.readFileSync(path.join(__dirname, 'bot', 'web', file));
    return bytes.length ? 'data:' + type + ';base64,' + bytes.toString('base64') : '';
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM'].includes(error.code)) return '';
    throw error;
  }
}

function markup() {
  const icon = packagedImage('favicon.ico', 'image/x-icon');
  const still = packagedImage('core-static.svg', 'image/svg+xml');
  const idle = still && packagedImage('core-idle.svg', 'image/svg+xml');
  const source = idle ? '<source media="(prefers-reduced-motion: no-preference)" srcset="' + idle + '">' : '';
  return {
    icon: icon ? '<link rel="icon" href="' + icon + '">' : '',
    mark: still ? '<picture>' + source + '<img class="brand-mark" src="' + still + '" width="80" height="80" alt=""></picture>' : ''
  };
}

function escapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function gatewayPage(body, endpoint) {
  if (!brand) brand = markup();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark"><title>MSE Gateway</title>${brand.icon}
<style>
:root{color-scheme:dark;font:100%/1.5 system-ui,sans-serif;background:#070707;color:#f5f5f5}
*{box-sizing:border-box}
body{margin:0}
main{width:min(100%,46rem);margin:auto;padding:clamp(2rem,10vh,6rem) clamp(1rem,5vw,3rem)}
header{display:flex;align-items:center;gap:clamp(.65rem,3vw,1.3rem);margin:0 0 2rem}
.brand-mark{display:block;flex:none;width:clamp(3.75rem,12vw,5rem);height:auto;aspect-ratio:1}
.kicker,dt,footer{font-size:.75rem;letter-spacing:.055em;color:#b1b1b1}
.kicker{margin:0 0 .1rem;text-transform:uppercase}
h1{font-size:clamp(1.7rem,6vw,2.4rem);line-height:1.12;letter-spacing:-.04em;margin:0}
dl{margin:0}
dl>div{border-top:1px solid #303030;padding:1rem 0;display:grid;grid-template-columns:6.25rem 1fr;gap:.75rem;align-items:baseline}
dt,dd{margin:0}dd{min-width:0;overflow-wrap:anywhere}
code,pre{font: .85rem/1.6 ui-monospace,monospace}
details{border-block:1px solid #303030}
summary{cursor:pointer;padding:1rem 0;font-weight:600}
pre{margin:0 0 1rem;overflow:auto;background:#111;border-radius:.5rem;padding:1rem}
footer{padding-top:.35rem}a{display:inline-flex;align-items:center;min-height:44px;font-size:.875rem;color:inherit;text-underline-offset:.2em}
a:focus-visible,summary:focus-visible{outline:2px solid currentColor;outline-offset:3px}
@media(forced-colors:active){.brand-mark{forced-color-adjust:none;background:#000;border-radius:.5rem}}
@media(max-width:23rem){dl>div{grid-template-columns:1fr;gap:.2rem}}
</style></head>
<body><main><header>${brand.mark}<div><p class="kicker">Service status</p><h1>MSE Gateway</h1></div></header>
<dl><div><dt>Gateway</dt><dd>Online · v${escapeText(body.version)}</dd></div>
<div><dt>Endpoint</dt><dd><code>${escapeText(endpoint)}</code></dd></div></dl>
<details><summary>Gateway response</summary><pre>${escapeText(JSON.stringify(body, null, 2))}</pre></details>
<footer><a href="/health">View raw JSON</a></footer></main></body></html>`;
}

module.exports = { gatewayPage };
