'use strict';
/**
 * agy-upstream.js - Node.js OpenAI bridge for MSE that delegates calls to agy_call.py.
 * Run: node Server/agy-upstream.js
 */
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.MSE_UPSTREAM_PORT || 8799);
const RUNNER_PATH = path.join(__dirname, 'agy_call.py');
const TARGET_API_URL = process.env.TARGET_API_URL || 'https://api.openai.com/v1/chat/completions';
const TARGET_API_KEY = process.env.TARGET_API_KEY || '';
const AGY_PROXY = process.env.AGY_PROXY || '';
const AGY_TOKEN_FILE = process.env.AGY_TOKEN_FILE || '';

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/v1/models' || req.url === '/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const models = (process.env.MSE_MODELS || 'agy-model,gpt-4o-mini').split(',').map((s) => s.trim()).filter(Boolean);
    return res.end(JSON.stringify({
      object: 'list',
      data: models.map((id) => ({ id, object: 'model' }))
    }));
  }

  if (req.method === 'POST' && (req.url === '/v1/chat/completions' || req.url === '/chat/completions')) {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try { body = JSON.parse(rawBody); } catch (_) {}

      const args = [
        RUNNER_PATH,
        '--target-url', TARGET_API_URL,
      ];
      if (TARGET_API_KEY) args.push('--token', TARGET_API_KEY);
      if (AGY_TOKEN_FILE) args.push('--token-file', AGY_TOKEN_FILE);
      if (AGY_PROXY) args.push('--proxy', AGY_PROXY);
      if (body.model) args.push('--model', String(body.model));
      if (body.stream) args.push('--stream');

      const child = spawn('python3', args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
      });

      child.stdin.write(rawBody);
      child.stdin.end();

      if (body.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        });
        child.stdout.pipe(res);
      } else {
        const outChunks = [];
        child.stdout.on('data', (c) => outChunks.push(c));
        child.on('close', (code) => {
          const out = Buffer.concat(outChunks).toString('utf8');
          if (code === 0 && out) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(out);
          } else {
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(out || JSON.stringify({ error: { message: 'Runner exited with code ' + code, type: 'upstream_error' } }));
          }
        });
      }

      child.on('error', (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: err.message, type: 'spawn_error' } }));
        }
      });
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'Not found' } }));
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`AGY upstream bridge running on http://127.0.0.1:${PORT}`);
  });
}

module.exports = { server, RUNNER_PATH };
