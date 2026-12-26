'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const mode = process.argv[2];
if (!['server', 'ui'].includes(mode)) throw new Error('Usage: node tests/run-node.cjs server|ui');
const browser = process.env.SS_BROWSER || 'chromium';
const browserDeps = /(?:playwright|native_field_workspace|ui_v7_question_session|core_visual_fixture)/;
const files = fs.readdirSync(__dirname).filter(name => name.endsWith('.test.js')).sort().filter(name => {
  const ui = browserDeps.test(fs.readFileSync(path.join(__dirname, name), 'utf8'));
  if (mode === 'server') return !ui;
  return ui && !(browser !== 'webkit' && name === 'ui_v7_ios_viewport.test.js');
});
if (files.length === 0) throw new Error('No matching tests');
const options = process.argv.slice(3);
if (options.some(arg => arg !== '--coverage')) throw new Error('Unsupported test option');
const env = {...process.env};
let data;
if (mode === 'server') {
  for (const key of Object.keys(env)) {
    if (key.startsWith('MSE_') || key === 'AI_PROXY' || key === 'DUMP_QUOTA') delete env[key];
  }
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-test-run-'));
  Object.assign(env, { MSE_DATA_DIR: data, MSE_ADMIN_TOKEN: 'fixture', MSE_UPSTREAM_PORT: '1', NO_PROXY: '*' });
}
try {
  const flags = options.includes('--coverage') ? ['--experimental-test-coverage'] : [];
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...flags, ...files.map(name => path.join(__dirname, name))], {stdio: 'inherit', env: {...env, SS_BROWSER: browser}});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (data) fs.rmSync(data, {recursive: true, force: true});
}
