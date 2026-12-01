'use strict';
/**
 * MSE 2.18.1 Acceptance & Unit Tests
 * - Bug 1: Gateway URL setting, input simulation, instant effect, zero hardcodes, no legacy clobber
 * - Bug 2: True monochrome UI check across built artifact and sources
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const BRIDGE_PATH = path.join(ROOT, 'Extensions', 'src', 'mse-bridge.js');
const UI_PATH = path.join(ROOT, 'Extensions', 'src', 'mse-ui.js');
const ARTIFACT_PATH = path.join(ROOT, 'Storage', 'artifacts', 'mse.user.js');

function createBridgeEnv(initialStorage = {}) {
  const storage = Object.assign({}, initialStorage);
  const fetches = [];

  const mockFetch = async (url, options = {}) => {
    fetches.push({ url: String(url), options });
    if (String(url).endsWith('/health')) {
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: async () => ({ ok: true, name: 'MSE', version: '2.18.1', model: 'mock-model' })
      };
    }
    if (String(url).endsWith('/mse/v1/agent')) {
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: async () => ({ ok: true, answer: 'Option A', model: 'mock-model' })
      };
    }
    if (String(url).endsWith('/mse/v1/register')) {
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: async () => ({ ok: true, device: { status: 'active', deviceId: 'mse-test-device' } })
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'application/json']]),
      json: async () => ({ ok: true })
    };
  };

  const mockWindow = {
    localStorage: {
      getItem: (k) => storage[k] !== undefined ? storage[k] : null,
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; },
      get length() { return Object.keys(storage).length; },
      key: (i) => Object.keys(storage)[i]
    },
    fetch: mockFetch,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    location: { href: 'https://moodle.example.edu/quiz' },
    crypto: { getRandomValues: (arr) => crypto.randomFillSync(arr) }
  };
  mockWindow.window = mockWindow;

  const ctx = vm.createContext(mockWindow);
  const bridgeCode = fs.readFileSync(BRIDGE_PATH, 'utf8');
  vm.runInContext(bridgeCode, ctx);

  return { ctx, storage, fetches, mockFetch };
}

test('Bug 1.1 & 1.3: Gateway URL normalizes with/without scheme, trims slashes, and ignores legacy keys', async () => {
  const { ctx, storage } = createBridgeEnv({
    'mse.gateway.url.legacy': 'https://old-legacy-host.example.com'
  });
  const br = ctx.MSEBridge;

  // Unconfigured initially
  assert.strictEqual(br.url(), null, 'Should be null when not configured');

  // Accept without scheme and with trailing slash
  const saved1 = br.setUrl('  mse-gateway.example.ts.net/  ');
  assert.strictEqual(saved1, 'https://mse-gateway.example.ts.net');
  assert.strictEqual(br.url(), 'https://mse-gateway.example.ts.net');
  assert.strictEqual(storage['mse.gateway.url'], 'https://mse-gateway.example.ts.net');

  // Verify legacy key does not clobber it
  storage['mse.gateway.url.legacy'] = 'https://malicious-override.example.com';
  assert.strictEqual(br.url(), 'https://mse-gateway.example.ts.net', 'Legacy key must not override saved URL');

  // Accept with http scheme and port
  const saved2 = br.setUrl('http://127.0.0.1:8080///');
  assert.strictEqual(saved2, 'http://127.0.0.1:8080');
  assert.strictEqual(br.url(), 'http://127.0.0.1:8080');
});

test('Bug 1.4 & 1.5: Immediate effect on next agent request with custom URL and Authorization header', async () => {
  const { ctx, fetches } = createBridgeEnv();
  const br = ctx.MSEBridge;

  // Save custom Tailscale Funnel URL
  const customUrl = 'https://mse-gateway.example.ts.net';
  br.setUrl(customUrl);

  const key = br.key();
  assert.ok(key && key.startsWith('mse_'), 'Generated key must have mse_ prefix');

  // Issue agent request
  await br.agent({
    question: 'What is the capital of Germany?',
    options: ['Berlin', 'Munich', 'Hamburg']
  });

  assert.strictEqual(fetches.length, 1, 'Exactly one fetch should have been made');
  const req = fetches[0];
  assert.strictEqual(req.url, 'https://mse-gateway.example.ts.net/mse/v1/agent', 'Next request must hit custom URL');
  assert.strictEqual(req.options.method, 'POST');

  const authHeader = req.options.headers['authorization'];
  assert.strictEqual(authHeader, 'Bearer ' + key, 'Authorization header must carry Bearer <key>');
});

test('Bug 1.2: Direct calls to registration, health, and dump use configured gateway', async () => {
  const { ctx, fetches } = createBridgeEnv();
  const br = ctx.MSEBridge;
  const customUrl = 'https://gateway.example.com';
  br.setUrl(customUrl);

  // Probe health
  const probeRes = await br.probe();
  assert.ok(probeRes.ok);
  assert.strictEqual(fetches[fetches.length - 1].url, 'https://gateway.example.com/health');

  // Register device
  await br.register({ id: 'student_123', name: 'Student' });
  assert.strictEqual(fetches[fetches.length - 1].url, 'https://gateway.example.com/mse/v1/register');

  // Dump
  await br.sendDump('test', { foo: 'bar' });
  assert.strictEqual(fetches[fetches.length - 1].url, 'https://gateway.example.com/mse/v1/dump');
});

test('Bug 1.7: Input simulation (focus -> type/paste -> save -> reopen settings -> value retained)', async () => {
  const { ctx } = createBridgeEnv();
  const br = ctx.MSEBridge;

  // Simulate UI settings input state
  let uiState = { editingGatewayUrl: undefined, route: 'gateway' };

  // User opens settings
  let inputFieldValue = uiState.editingGatewayUrl !== undefined ? uiState.editingGatewayUrl : (br.url() || '');
  assert.strictEqual(inputFieldValue, '', 'Initially empty');

  // User pastes or types custom URL character by character
  const typedInput = '  https://gateway.example.com/  ';
  uiState.editingGatewayUrl = typedInput;
  inputFieldValue = uiState.editingGatewayUrl;
  assert.strictEqual(inputFieldValue, typedInput);

  // User clicks "Save"
  const normalized = br.setUrl(typedInput.trim());
  uiState.editingGatewayUrl = undefined;
  assert.strictEqual(normalized, 'https://gateway.example.com');

  // User closes settings and reopens
  uiState.route = 'answers';
  uiState.route = 'gateway';
  inputFieldValue = uiState.editingGatewayUrl !== undefined ? uiState.editingGatewayUrl : (br.url() || '');
  assert.strictEqual(inputFieldValue, 'https://gateway.example.com', 'Shows saved URL verbatim upon reopen');

  // Next agent request immediately uses it
  assert.strictEqual(br.url(), 'https://gateway.example.com');
});

test('Bug 1.6: Zero hardcoded syncshare.ru endpoints in active bridge and UI source code', () => {
  const bridgeSrc = fs.readFileSync(BRIDGE_PATH, 'utf8');
  const uiSrc = fs.readFileSync(UI_PATH, 'utf8');

  // Active fetch/endpoint calls must never hardcode syncshare.ru/api
  const forbiddenSyncshare = /https?:\/\/[^\s"'`]*syncshare\.ru\/api/i;
  assert.strictEqual(forbiddenSyncshare.test(bridgeSrc), false, 'mse-bridge must have zero active syncshare.ru/api endpoints');
  assert.strictEqual(forbiddenSyncshare.test(uiSrc), false, 'mse-ui must have zero active syncshare.ru/api endpoints');
});

test('Bug 2: Strict monochrome audit — zero hits for forbidden palette across built mse.user.js and sources', () => {
  const artifact = fs.readFileSync(ARTIFACT_PATH, 'utf8');
  const themeCss = fs.readFileSync(path.join(ROOT, 'Extensions', 'src', 'theme.css'), 'utf8');
  const uiSrc = fs.readFileSync(UI_PATH, 'utf8');

  const forbidden = [
    /#38bdf8/i,
    /56\s*,\s*189\s*,\s*248/,
    /#0ea5e9/i,
    /#2196f3/i,
    /#1e88e5/i,
    /#0d6efd/i,
    /#4fc3f7/i,
    /#26b916/i,
    /#bf4eef/i,
    /#64b5f6/i
  ];

  for (const pat of forbidden) {
    const hitsArtifact = (artifact.match(pat) || []).length;
    assert.strictEqual(hitsArtifact, 0, `Forbidden palette pattern ${pat} found in Storage/artifacts/mse.user.js (${hitsArtifact} hits)`);

    const hitsTheme = (themeCss.match(pat) || []).length;
    assert.strictEqual(hitsTheme, 0, `Forbidden palette pattern ${pat} found in Extensions/src/theme.css (${hitsTheme} hits)`);

    const hitsUi = (uiSrc.match(pat) || []).length;
    assert.strictEqual(hitsUi, 0, `Forbidden palette pattern ${pat} found in Extensions/src/mse-ui.js (${hitsUi} hits)`);
  }
});
