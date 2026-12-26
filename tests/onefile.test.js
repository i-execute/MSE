'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.join(__dirname, '..');
const file = path.join(root, 'Extensions/iOS/mse.user.js');
const src = fs.readFileSync(file, 'utf8');
const version = require('../package.json').version;

test('all shipped manifests and gateway declare the same release version', () => {
    assert.equal(version, '1.0.0');
    assert.equal(require('../Server/package.json').version, version);
    for (const platform of ['Desktop', 'Android', 'iOS']) {
        const manifest = require('../Extensions/' + platform + '/manifest.json');
        assert.equal(manifest.version, version);
    }
});

test('iOS distribution is a complete, parseable single-file script', () => {
    const manifest = require('../Extensions/iOS/manifest.json');
    assert.deepEqual(manifest.content_scripts.flatMap(entry => entry.js), ['mse.user.js']);
    const parsed = spawnSync(process.execPath, ['--check', file], {encoding: 'utf8'});
    assert.equal(parsed.status, 0, parsed.stderr);
    for (const marker of ['MSEBridge', 'MSEAuth', 'createMSERuntime', '__msePageWindow']) {
        assert.ok(src.includes(marker), marker + ' absent from shipped script');
    }
    assert.equal(/^\s*\/\/\s*@(?:require|resource)\b/gm.test(src), false);
    assert.ok(!/__mseShellSrc|__mseDebugSrc|__mseAuthSrc|__mseBridgeSrc/.test(src));
    assert.equal((src.match(/==UserScript==/g) || []).length, 1);
    assert.equal((src.match(/==\/UserScript==/g) || []).length, 1);
    assert.equal(src.match(/^\/\/ @version\s+(\S+)$/m)[1], version);
    assert.match(src, /^\/\/ @match \*:\/\/\*\/mod\/quiz\/attempt\.php\*$/m);
    assert.match(src, /^\/\/ @run-at document-end$/m);
    assert.match(src, /^\/\/ @grant GM_getValue$/m);
    assert.match(src, /^\/\/ @grant GM_xmlhttpRequest$/m);
});

test('Android distribution explicitly declares Firefox Android compatibility', () => {
    const manifest = require('../Extensions/Android/manifest.json');
    assert.equal(manifest.browser_specific_settings.gecko_android.strict_min_version, '115.0');
});
