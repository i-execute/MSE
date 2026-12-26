'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { moodle_core_5_3: core } = require('../Server/layer1-question-types.json');
const root = path.resolve(__dirname, '..');
const server = path.join(root, 'Server');
const installer = path.join(server, 'stack', 'install.sh');
const manifest = require('../Server/instructions/manifest.json');
const fileOf = type => manifest.types.find(entry => entry.type === type).file;
const files = ['instruction-registry.js', 'instruction-request.js', 'instructions/manifest.json', ...manifest.types.map(entry => `instructions/${entry.file}`), `instructions/${manifest.fallback.file}`];

function temporary(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-packaging-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function run(command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 90000, ...options });
  assert.ifError(result.error);
  return result;
}

function installFixture(t) {
  const folder = temporary(t);
  const bins = path.join(folder, 'bin');
  fs.mkdirSync(bins);
  const serviceLog = path.join(folder, 'services.log');
  const stubs = {
    systemctl: '#!/bin/sh\nprintf "%s\\n" "$*" >> "$MSE_TEST_LOG"\n[ "$1" != is-active ] || echo active\n',
    curl: '#!/bin/sh\necho "{}"\n',
    git: '#!/bin/sh\nexit 95\n'
  };
  for (const [name, content] of Object.entries(stubs)) {
    fs.writeFileSync(path.join(bins, name), content, { mode: 0o755 });
  }
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('MSE_') && key !== 'NODE_OPTIONS' && key !== 'AI_PROXY'));
  const env = {
    ...clean, HOME: folder, PATH: bins + path.delimiter + process.env.PATH,
    MSE_PREFIX: path.join(folder, 'opt'), MSE_ENV_DIR: path.join(folder, 'etc'),
    MSE_STATE_DIR: path.join(folder, 'state'), MSE_UNIT_DIR: path.join(folder, 'units'),
    MSE_BIN_DIR: path.join(folder, 'installed-bin'), MSE_ALLOW_NONROOT: '1',
    MSE_TEST_LOG: serviceLog
  };
  return {
    folder, env, serviceLog,
    install(source, ...args) {
      return run('bash', [installer, '--yes', '--no-venv', '--no-bot', '--no-tunnel', ...args], {
        cwd: folder, env: { ...env, MSE_SRC_DIR: source }
      });
    }
  };
}

function assertCopied(source, installed) {
  assert.equal(fs.existsSync(path.join(installed, 'instructions', 'base.md')), false);
  assert.deepEqual(fs.readdirSync(path.join(installed, 'instructions')).filter(name => name.endsWith('.md')).sort(), Array.from({length:18}, (_, i) => `type-${String(i+1).padStart(2,'0')}.md`));
  for (const file of files) {
    assert.deepEqual(fs.readFileSync(path.join(installed, file)), fs.readFileSync(path.join(source, file)), file);
  }
  const loaded = run(process.execPath, ['-e', 'console.log(JSON.stringify(require(process.argv[1]).loadInstructionRegistry().types))', path.join(installed, 'instruction-registry.js')], { cwd: os.tmpdir() });
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.deepEqual(JSON.parse(loaded.stdout), core);
  const request = run(process.execPath, ['-e', 'require(process.argv[1]);', path.join(installed, 'instruction-request.js')], { cwd: os.tmpdir() });
  assert.equal(request.status, 0, request.stderr);
}

function copySource(folder, name) {
  const destination = path.join(folder, name);
  fs.cpSync(server, destination, {
    recursive: true,
    filter(file) { return !['__pycache__', 'node_modules', 'data', 'venv'].includes(path.basename(file)); }
  });
  return destination;
}

test('installer copies every instruction and loads it from installed prefix; update replaces stale content and keeps settings/state', t => {
  const fx = installFixture(t);
  const first = fx.install(root);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assertCopied(server, fx.env.MSE_PREFIX);
  const envFile = path.join(fx.env.MSE_ENV_DIR, 'mse.env');
  const settings = fs.readFileSync(envFile);
  const stateFile = path.join(fx.env.MSE_STATE_DIR, 'fixture.txt');
  fs.writeFileSync(stateFile, 'local fixture state');
  const staleFile = path.join(fx.env.MSE_PREFIX, 'instructions', 'stale.md');
  fs.writeFileSync(staleFile, 'stale instruction');
  fs.writeFileSync(path.join(fx.env.MSE_PREFIX, 'instructions', 'base.md'), 'legacy shared instruction');
  const source = copySource(fx.folder, 'updated-source');
  fs.appendFileSync(path.join(source, 'instructions', fileOf('ddwtos')), '\nLocal QA revision marker.\n');
  const second = fx.install(source, '--update');
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assertCopied(source, fx.env.MSE_PREFIX);
  assert.ok(!fs.existsSync(staleFile));
  assert.deepEqual(fs.readFileSync(envFile), settings);
  assert.equal(fs.readFileSync(stateFile, 'utf8'), 'local fixture state');
  assert.match(fs.readFileSync(fx.serviceLog, 'utf8'), /restart mse-router\.service/);
});

test('incomplete or invalid incoming registry fails before replacing installed instructions or restarting services', async t => {
  const fx = installFixture(t);
  const first = fx.install(server);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const serviceLog = fs.readFileSync(fx.serviceLog);
  const envFile = path.join(fx.env.MSE_ENV_DIR, 'mse.env');
  const settings = fs.readFileSync(envFile);
  for (const [name, mutate] of [
    ['missing-loader', dir => fs.unlinkSync(path.join(dir, 'instruction-registry.js'))],
    ['missing-request-helper', dir => fs.unlinkSync(path.join(dir, 'instruction-request.js'))],
    ['missing-type', dir => fs.unlinkSync(path.join(dir, 'instructions', fileOf('description')))],
    ['missing-fallback', dir => fs.unlinkSync(path.join(dir, 'instructions', manifest.fallback.file))],
    ['bad-manifest', dir => fs.writeFileSync(path.join(dir, 'instructions', 'manifest.json'), '{}')],
    ['empty-type', dir => fs.writeFileSync(path.join(dir, 'instructions', fileOf('ddwtos')), '')]
  ]) {
    await t.test(name, () => {
      const source = copySource(fx.folder, name);
      mutate(source);
      const result = fx.install(source, '--update');
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /incomplete or invalid instruction registry/);
      assertCopied(server, fx.env.MSE_PREFIX);
      assert.deepEqual(fs.readFileSync(fx.serviceLog), serviceLog);
      assert.deepEqual(fs.readFileSync(envFile), settings);
    });
  }
});

test('dry run rejects an incomplete source and leaves fresh prefix absent', t => {
  const fx = installFixture(t);
  const source = copySource(fx.folder, 'bad-source');
  fs.unlinkSync(path.join(source, 'instructions', 'manifest.json'));
  const failed = fx.install(source, '--dry-run');
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /incomplete or invalid instruction registry/);
  assert.ok(!fs.existsSync(fx.env.MSE_PREFIX));
  const good = fx.install(server, '--dry-run');
  assert.equal(good.status, 0, good.stderr + good.stdout);
  assert.ok(!fs.existsSync(fx.env.MSE_PREFIX));
});

test('overlapping or symlinked source and destination fail before destructive update', t => {
  const fx = installFixture(t);
  const first = fx.install(server);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const preview = run('bash', [path.join(fx.env.MSE_PREFIX, 'stack', 'install.sh'), '--dry-run', '--update', '--no-venv', '--no-bot', '--no-tunnel'], { cwd: fx.folder, env: fx.env });
  assert.equal(preview.status, 0, preview.stderr + preview.stdout);
  const nested = copySource(fx.env.MSE_PREFIX, 'inner-source');
  const alias = path.join(fx.folder, 'source-alias');
  fs.symlinkSync(fx.env.MSE_PREFIX, alias, 'dir');
  const serviceLog = fs.readFileSync(fx.serviceLog);
  for (const source of [fx.env.MSE_PREFIX, nested, alias]) {
    const result = fx.install(source, '--update');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /source and installation prefix overlap/);
    assertCopied(server, fx.env.MSE_PREFIX);
    assert.ok(fs.existsSync(path.join(nested, 'instructions', 'manifest.json')));
    assert.deepEqual(fs.readFileSync(fx.serviceLog), serviceLog);
  }
  const incoming = copySource(fx.folder, 'incoming-source');
  fx.env.MSE_PREFIX = path.join(incoming, 'nested-target');
  const inside = fx.install(incoming);
  assert.notEqual(inside.status, 0);
  assert.match(inside.stderr, /source and installation prefix overlap/);
  assert.ok(!fs.existsSync(fx.env.MSE_PREFIX));
  assertCopied(server, incoming);
});

test('root and Server npm package archives contain and load all registry files without fetching dependencies', async t => {
  const folder = temporary(t);
  for (const [directory, prefix] of [[root, 'Server/'], [server, '']]) {
    await t.test(prefix || 'Server package', () => {
      const result = run('npm', ['pack', '--json', '--offline', '--ignore-scripts', '--cache', path.join(folder, 'npm-cache'), '--pack-destination', folder], {
        cwd: directory, env: { ...process.env, HOME: folder, npm_config_update_notifier: 'false' }
      });
      assert.equal(result.status, 0, result.stderr + result.stdout);
      const report = JSON.parse(result.stdout)[0];
      const members = new Set(report.files.map(file => file.path));
      for (const file of files) assert.ok(members.has(prefix + file), prefix + file);
      assert.ok(!members.has(prefix + 'instructions/base.md'));
      const extracted = fs.mkdtempSync(path.join(folder, 'archive-'));
      const unpack = run('tar', ['-xzf', path.join(folder, report.filename), '-C', extracted]);
      assert.equal(unpack.status, 0, unpack.stderr);
      assertCopied(server, path.join(extracted, 'package', prefix));
    });
  }
});
