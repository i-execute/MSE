# MSE AI Backend Integration Guide (Agents.md)

This document provides a complete guide for integrating **any** AI backend with the MSE gateway and router stack.
MSE is decoupled from any specific model vendor: the router talks to an upstream server via the standard OpenAI HTTP/REST specification.

---

## 1. Upstream Backend Contract

The MSE router (`Server/mse-router.js`) communicates with upstream AI backends over loopback (`127.0.0.1`) using an OpenAI-compatible REST API. Any model engine—whether a custom Python microservice, a Node.js daemon, a local LLM runner (Ollama, LM Studio), or an OAuth bridge (such as AGY / Antigravity)—must fulfill this contract.

### 1.1 Endpoints

#### `GET /v1/models`
Returns the list of available models supported by the backend.
- **Request**: `GET /v1/models` (or `GET /models` if upstream URL ends with `/v1`).
- **Response**: `200 OK`, JSON object:
```json
{
  "object": "list",
  "data": [
    {
      "id": "gpt-4o",
      "object": "model"
    },
    {
      "id": "claude-3-5-sonnet",
      "object": "model"
    }
  ]
}
```

#### `POST /v1/chat/completions`
Generates completions for prompts.
- **Request**: `POST /v1/chat/completions`
- **Headers**:
  - `Content-Type: application/json`
  - `Accept: text/event-stream, application/json`
  - `Authorization: Bearer <token>` (if `MSE_UPSTREAM_KEY` is configured in `/etc/mse/mse.env`)
- **Body**:
```json
{
  "model": "model-id",
  "temperature": 0,
  "stream": true,
  "messages": [
    {
      "role": "system",
      "content": "You are solving a Moodle quiz. Answer with ONE JSON object only, no explanations: {\"answer\": \"<verbatim option text or exact answer value>\", \"confidence\": <0..1>, \"reason\": \"<up to 120 characters>\"}. If there is no correct answer or data is missing, return {\"error\": \"<short reason>\"}. Add nothing outside the JSON. MANDATORY: For choice questions, return the EXACT VERBATIM text of the chosen option as listed."
    },
    {
      "role": "user",
      "content": "Course: Anatomy · Quiz: Human Heart\nQuestion: Which vessel carries oxygenated blood from the lungs to the left atrium?\n1. Pulmonary artery\n2. Superior vena cava\n3. Pulmonary vein\n4. Aorta\n"
    }
  ]
}
```

### 1.2 Streaming SSE Contract (`stream: true`)
When `stream: true` is passed, the upstream must emit Server-Sent Events with `Content-Type: text/event-stream`:
- Chunks:
  `data: {"id":"chatcmpl-123","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"{\"answer\":"},"finish_reason":null}]}\n\n`
- Reasoning delta (optional, for reasoning models):
  `data: {"choices":[{"index":0,"delta":{"reasoning_content":"Evaluating pulmonary vessels..."}}]}\n\n`
- Completion terminator:
  `data: [DONE]\n\n`

### 1.3 Non-Streaming Contract (`stream: false`)
When `stream: false` is passed, the upstream returns a standard JSON completion:
```json
{
  "id": "chatcmpl-123",
  "object": "chat.completion",
  "model": "model-id",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "{\"answer\": \"Pulmonary vein\", \"confidence\": 0.98, \"reason\": \"Transports oxygenated blood to the left atrium\"}"
      },
      "finish_reason": "stop"
    }
  ]
}
```

### 1.4 Agent Output JSON Specification
The model must produce a single JSON object. The router strips markdown fences (e.g. ` ```json `) and extracts:
- `answer`: The verbatim string matching the correct option or exact value. For multi-select or matching questions, items are joined with ` | `.
- `confidence`: A floating-point number between `0.0` and `1.0`.
- `reason`: A brief explanation (up to 120 characters).
- `error` (optional): Short error code/description if the question is unanswerable.

### 1.5 HTTP Status & Error Handling
- `400 Bad Request`: Invalid payload or malformed request.
- `401 Unauthorized`: Invalid or missing upstream authorization token.
- `429 Too Many Requests`: Model rate limit hit; should include `Retry-After: <seconds>`.
- `502 / 503 Service Unavailable`: Upstream provider unreachable or overloaded; router reports `model_unavailable` to client.

### 1.6 Timeouts & Quotas
- MSE router enforces a default timeout of 120 seconds (`CONFIG.agentTimeoutMs = 120000`) for agent completions.
- Daily quotas are tracked per approved device key by the router.

---

## 2. Python Upstream Implementations

Python is ideal for bridging external AI APIs or hosting local transformer pipelines.

### 2.1 Variant A: FastAPI + HTTPX (Async, Streaming SSE & SOCKS5)

This server receives OpenAI chat completions from the router and forwards them upstream via `httpx` (with optional SOCKS5 proxy support).

```python
"""
FastAPI OpenAI-compatible upstream bridge for MSE.
Run:
    pip install fastapi uvicorn httpx httpx-socks
    python3 upstream_fastapi.py
"""
import os
import json
from fastapi import FastAPI, Request, Response
from fastapi.responses import StreamingResponse
import httpx

app = FastAPI()

TARGET_API_URL = os.environ.get("TARGET_API_URL", "https://api.openai.com/v1")
TARGET_API_KEY = os.environ.get("TARGET_API_KEY", "")
AI_PROXY = os.environ.get("AI_PROXY", "")  # e.g. "socks5://127.0.0.1:1080"
UPSTREAM_PORT = int(os.environ.get("MSE_UPSTREAM_PORT", "8799"))

def get_client() -> httpx.AsyncClient:
    mounts = {}
    if AI_PROXY:
        from httpx_socks import AsyncProxyTransport
        transport = AsyncProxyTransport.from_url(AI_PROXY)
        mounts["all://"] = transport
    return httpx.AsyncClient(mounts=mounts, timeout=120.0)

@app.get("/v1/models")
@app.get("/models")
async def list_models():
    return {
        "object": "list",
        "data": [
            {"id": "gpt-4o", "object": "model"},
            {"id": "claude-3-5-sonnet", "object": "model"},
            {"id": "default", "object": "model"}
        ]
    }

@app.post("/v1/chat/completions")
@app.post("/chat/completions")
async def chat_completions(request: Request):
    body = await request.json()
    is_stream = bool(body.get("stream", False))
    
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {TARGET_API_KEY}" if TARGET_API_KEY else ""
    }

    client = get_client()
    if is_stream:
        async def event_generator():
            try:
                async with client.stream(
                    "POST",
                    f"{TARGET_API_URL}/chat/completions",
                    headers=headers,
                    json=body
                ) as upstream_res:
                    async for chunk in upstream_res.aiter_raw():
                        yield chunk
            finally:
                await client.aclose()
        return StreamingResponse(event_generator(), media_type="text/event-stream")

    async with client:
        resp = await client.post(
            f"{TARGET_API_URL}/chat/completions",
            headers=headers,
            json=body
        )
        return Response(content=resp.content, status_code=resp.status_code, media_type="application/json")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=UPSTREAM_PORT)
```

### 2.2 Variant B: Standard Library `http.server` (Zero Dependencies)

A lightweight mock/stand-in implementation requiring only standard Python 3:

```python
"""
Zero-dependency Python upstream server for MSE.
Run:
    python3 upstream_stdlib.py
"""
import http.server
import json
import os
import re

PORT = int(os.environ.get("MSE_UPSTREAM_PORT", "8799"))

class UpstreamHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path in ("/v1/models", "/models"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            payload = {
                "object": "list",
                "data": [{"id": "python-stdlib-model", "object": "model"}]
            }
            self.wfile.write(json.dumps(payload).encode("utf-8"))
        else:
            self.send_error(404, "Not Found")

    def do_POST(self):
        if self.path not in ("/v1/chat/completions", "/chat/completions"):
            self.send_error(404, "Not Found")
            return

        content_length = int(self.headers.get("Content-Length", 0))
        raw_body = self.rfile.read(content_length).decode("utf-8")
        data = json.loads(raw_body) if raw_body else {}

        # Extract question & options
        messages = data.get("messages", [])
        user_msg = next((m.get("content", "") for m in messages if m.get("role") == "user"), "")
        
        # Simple heuristic solver for demonstration
        options = re.findall(r"^\s*\d+\.\s*(.+)$", user_msg, flags=re.MULTILINE)
        answer = options[0] if options else "Answer"
        reply_json = json.dumps({"answer": answer, "confidence": 0.95, "reason": "Demonstration solver"})

        if data.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()

            chunk = {
                "id": "chatcmpl-stdlib-1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {"content": reply_json}, "finish_reason": "stop"}]
            }
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode("utf-8"))
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        else:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            resp = {
                "id": "chatcmpl-stdlib-1",
                "object": "chat.completion",
                "model": data.get("model", "python-stdlib-model"),
                "choices": [{"index": 0, "message": {"role": "assistant", "content": reply_json}, "finish_reason": "stop"}]
            }
            self.wfile.write(json.dumps(resp).encode("utf-8"))

if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), UpstreamHandler)
    print(f"Python stdlib upstream listening on http://127.0.0.1:{PORT}")
    server.serve_forever()
```

---

## 3. Node.js Upstream Implementation & Python Runner (`agy-upstream.js` & `agy_call.py`)

Node.js provides high-throughput streaming proxying. In MSE 2.18, `Server/agy-upstream.js` delegates heavy external calls to a standalone Python runner `Server/agy_call.py`:

### 3.1 Python Runner Interface (`agy_call.py`)
`Server/agy_call.py` is invoked with structured CLI arguments rather than inline snippets:
```bash
python3 Server/agy_call.py \
  --target-url https://api.openai.com/v1/chat/completions \
  --proxy socks5://<user>:<pass>@127.0.0.1:1080 \
  --token-file /etc/mse/token.json \
  --model gpt-4o-mini \
  --stream < request.json
```

**Key Capabilities:**
- **Robust Proxy Parsing**: Uses regex `^(?P<scheme>socks5h?|https?):\/\/(?:(?P<user>[^:]+):(?P<pass>[^@]+)@)?(?P<host>[^:]+):(?P<port>\d+)$` to support passwords containing colons (`:`) and special characters. Unset or empty `AGY_PROXY` cleanly defaults to direct connection.
- **Forced IPv4 (`AF_INET`)**: Monkeypatches `socket.getaddrinfo` to enforce IPv4-first name resolution for upstream target hosts, avoiding IPv6 timeouts and PySocks incompatibility.
- **Atomic Token Persistence**: Atomically writes refreshed `access_token` values back to `--token-file` using temporary file replacement (`replace()`) so subsequent requests reuse the refreshed token.

### 3.2 Node.js Upstream Service (`agy-upstream.js`)

`Server/agy-upstream.js` listens on `MSE_UPSTREAM_PORT` (default 8799), handles `/v1/models`, and streams completions from `agy_call.py`:

```javascript
/**
 * agy-upstream.js - Node.js OpenAI bridge for MSE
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

      const args = [RUNNER_PATH, '--target-url', TARGET_API_URL];
      if (TARGET_API_KEY) args.push('--token', TARGET_API_KEY);
      if (AGY_TOKEN_FILE) args.push('--token-file', AGY_TOKEN_FILE);
      if (AGY_PROXY) args.push('--proxy', AGY_PROXY);
      if (body.model) args.push('--model', String(body.model));
      if (body.stream) args.push('--stream');

      const child = spawn('python3', args, { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
      child.stdin.write(rawBody);
      child.stdin.end();

      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
        child.stdout.pipe(res);
      } else {
        const outChunks = [];
        child.stdout.on('data', (c) => outChunks.push(c));
        child.on('close', (code) => {
          const out = Buffer.concat(outChunks).toString('utf8');
          res.writeHead(code === 0 ? 200 : 502, { 'Content-Type': 'application/json' });
          res.end(out || JSON.stringify({ error: { message: 'Runner exited with code ' + code } }));
        });
      }
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'Not found' } }));
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => console.log(`Upstream bridge on http://127.0.0.1:${PORT}`));
}
```

---

## 4. Ready-Made Local AI Engines

If you run models locally on your machine or private server, ready-made engines work out of the box with zero custom glue code.

### 4.1 LM Studio
LM Studio provides a built-in local server that emulates the OpenAI API.
1. Download LM Studio and load any instruction-following or reasoning model.
2. Navigate to the **Local Server** tab (port `1234`).
3. Click **Start Server**.
4. Configure MSE in `/etc/mse/mse.env`:
   ```bash
   MSE_UPSTREAM_URL=http://127.0.0.1:1234/v1
   MSE_UPSTREAM_PORT=1234
   MSE_MODEL=local-model
   ```

### 4.2 Ollama
Ollama exposes an OpenAI-compatible endpoint at port `11434`.
1. Install and start Ollama:
   ```bash
   ollama run llama3.2
   ```
2. Configure MSE in `/etc/mse/mse.env`:
   ```bash
   MSE_UPSTREAM_URL=http://127.0.0.1:11434/v1
   MSE_UPSTREAM_PORT=11434
   MSE_MODEL=llama3.2
   ```
3. Restart MSE router:
   ```bash
   sudo systemctl restart mse-router
   ```

---

## 5. AGY / Antigravity OAuth + SOCKS5 Proxy Architecture

Antigravity (AGY) accounts use OAuth tokens rather than static API keys. Because cloud datacenter IPs (Hetzner, OVH, Oracle) are commonly blocked by Google with `User location is not supported`, routing through a residential or non-datacenter SOCKS5 proxy is required.

### 5.1 Architecture

```
[Moodle Client]
       │
       ▼ (Tailscale Funnel / HTTPS)
[MSE Router :18443]
       │
       ▼ (Loopback HTTP /v1/chat/completions)
[AGY Upstream Bridge :8799]
       │
       ▼ (SOCKS5 via AI_PROXY, e.g. 127.0.0.1:1080)
[Residential / Non-Datacenter Egress Node]
       │
       ▼
[Antigravity / Google OAuth API]
```

### 5.2 SOCKS5 & Geo-Block Configuration
- Parameter: `AI_PROXY` in `/etc/mse/mse.env`.
- Format: `socks5://127.0.0.1:1080` or `socks5h://127.0.0.1:1080`.
- **IPv4 Address Resolution**: The Python PySocks package requires IPv4 getaddrinfo. If running dual-stack Linux servers, ensure IPv4 is prioritized:
  ```python
  import socket
  orig_getaddrinfo = socket.getaddrinfo
  def ipv4_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
      return orig_getaddrinfo(host, port, socket.AF_INET, type, proto, flags)
  socket.getaddrinfo = ipv4_getaddrinfo
  ```

### 5.3 OAuth Token Lifecycle
- The bridge daemon manages token caching, refresh tokens, and automatic re-authentication.
- OAuth tokens must **never** be checked into version control. Tokens are stored locally under `/var/lib/mse/` with file permissions `0600`.

---

## 6. Environment Configuration Reference (`/etc/mse/mse.env`)

The router is configured via environment variables. On system installations, these reside in `/etc/mse/mse.env`:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `MSE_PORT` | `18443` | Port on which the MSE router listens. |
| `MSE_HOST` | `127.0.0.1` | Host address for router binding. |
| `MSE_UPSTREAM_URL` | `http://127.0.0.1:8799/v1` | Base URL of the OpenAI-compatible AI backend. |
| `MSE_UPSTREAM_PORT` | `8799` | Port expected for the AI upstream backend. |
| `MSE_UPSTREAM_KEY` | `""` | Optional Bearer token sent in `Authorization` header to upstream. |
| `MSE_MODEL` | `""` | Primary model identifier. If empty, queried from `/v1/models`. |
| `MSE_DAILY_QUOTA` | `200` | Daily request quota per approved client device key. |
| `DUMP_QUOTA` | `0` | Daily diagnostic dump quota per device (`0` = unlimited for active). |
| `AI_PROXY` | `""` | Optional SOCKS5 proxy URL (`socks5://127.0.0.1:1080`). |
| `MSE_ADMIN_TOKEN` | `""` | Token required for `/admin/*` management endpoints. |
| `MSE_DATA_DIR` | `/var/lib/mse` | Path for state, devices, and diagnostic dumps storage. |

---

## 7. Diagnostics, Verification & Fallbacks

### 7.1 Verify Upstream Backend Directly
Before testing through the router, verify the upstream directly:
```bash
# 1. Check models endpoint
curl -s http://127.0.0.1:8799/v1/models

# 2. Check chat completions endpoint
curl -s -X POST http://127.0.0.1:8799/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "default",
    "messages": [
      {"role": "user", "content": "Question: Capital of France?\n1. Paris\n2. London\n"}
    ]
  }'
```

### 7.2 Verify Router Health
Check that the router recognizes the upstream models:
```bash
curl -s http://127.0.0.1:18443/health
```
Expected output includes:
```json
{
  "ok": true,
  "name": "MSE gateway",
  "version": "2.17.0",
  "role": "router",
  "upstream": "http://127.0.0.1:8799/v1",
  "models": ["gpt-4o", "default"],
  "model": "gpt-4o"
}
```

### 7.3 SOCKS5 Proxy Verification
Verify the SOCKS5 proxy handles external SSL requests without geo-blocking:
```bash
curl -s --socks5-hostname 127.0.0.1:1080 https://example.com
```

### 7.4 Common Diagnostics & Fallback Behaviors
- **`model_unavailable` (HTTP 503)**:
  - Cause: Upstream backend is not listening or returned error on `/v1/models`.
  - Fix: Verify the upstream process is active (`ps aux | grep upstream`).
- **`options not captured`**:
  - Cause: DOM parser was unable to extract options from question formulation.
  - Action: UI prevents agent dispatch, conserving daily request quota.
- **`agent_error` (Not in options)**:
  - Cause: Model returned answer text that does not match available options.
  - Recovery: The client calculates Levenshtein distances to identify `closestMatch` and displays an unmatched warning row.
- **`rate_limited` (HTTP 429)**:
  - Cause: Upstream API or router daily quota reached. Client performs exponential backoff autoreconnect.

---

## 8. Answer Database, Question Identity & Caching Architecture

MSE 2.18.2 introduces full server-side answer caching (`state.answers`) with fast-path lookup to eliminate redundant upstream LLM calls, conserve daily device quotas, and provide instant (<2ms) answers for repeated quiz questions.

### 8.1 Identity Hash Specification (`computeQuestionIdentity`)
Both the client (`Extensions/src/mse-ui.js:questionIdentity`) and the router (`Server/mse-router.js:computeQuestionIdentity`) compute a deterministic, 32-bit positive integer hash across:
1. **Normalized Question Stem**: Question text converted to lowercase, with whitespace, punctuation, and arithmetic symbols (`[\s:.,!?*+\/-]`) stripped.
2. **Normalized & Sorted Options**: All answer options are normalized, stripped of punctuation, and **sorted lexicographically** before joining with `|`.
   - *Why Sorting is Essential*: Moodle quizzes frequently shuffle choice order across different attempts or between students. Sorting guarantees identical identities regardless of option permutation.
3. **Question Images**: Image sources and embedded data URIs are truncated to 200 characters and included in the hash payload.
4. **Course & Quiz Excluded**: Course and quiz IDs are deliberately omitted from the question identity so identical questions reused across modules, retakes, or semesters share answers.

```javascript
// Mathematical representation:
// payload = normText + '#' + sortedNormOptions.join('|') + '#' + normImages.join('|')
let n = 7;
for (let i = 0; i < payload.length; i++) {
  const c = payload.charCodeAt(i);
  n = (n + (c << 5) - c) | 0;
}
return Math.abs(n | 0);
```

### 8.2 Compound Cache Key (`qtype:site:identity`)
To guarantee multi-tenant security and prevent cross-course or cross-question collisions:
- The router stores answers using compound keys:
  `const cacheKey = [qtype, site, identity].join(':');`
- Example: `multichoice:moodle.university.edu:3407899`
- Even if two unrelated questions on different Moodle installations or of different types (e.g. `multichoice` vs `shortanswer`) happen to yield the same polynomial hash, their compound keys remain strictly isolated.

### 8.3 Cache Record Schema
Each cached answer is persisted in the router's JSON state (`state.answers[cacheKey]`) with full audit context:
```json
{
  "identity": 3407899,
  "cacheKey": "multichoice:moodle.university.edu:3407899",
  "qtype": "multichoice",
  "site": "moodle.university.edu",
  "question": "Which organelle is known as the powerhouse of the cell?",
  "options": ["Ribosome", "Mitochondria", "Nucleus", "Endoplasmic reticulum"],
  "answer": "Mitochondria",
  "confidence": 0.99,
  "reasoning": "Mitochondria generate most of the chemical energy needed by the cell.",
  "model": "gemini-2.5-pro",
  "course": "General Biology 101",
  "quiz": "Quiz 3 - Cellular Structures",
  "timestamp": "2026-11-17T12:00:00.000Z",
  "moodleId": "12345",
  "deviceId": "mse-dac059afd3660ae5"
}
```

### 8.4 Cache Lookup Fast-Path & Telemetry
1. When a client requests `/mse/v1/agent`, the router inspects `state.answers[cacheKey]`.
2. **Cache Hit**:
   - Emits server log: `[INFO] [cache_hit] answer resolved from cache { identity, cacheKey, model }`.
   - Returns immediately with `{ ok: true, code: 'ok', ms: 1, answer, confidence, reasoning, model, cached: true }`.
   - Upstream LLM call is bypassed; client daily quota is not decremented.
3. **Cache Miss**:
   - Forwards request to upstream backend.
   - On successful option matching, writes full record to `state.answers[cacheKey]`.
   - Persists state atomically and logs `[INFO] [cache_store] stored answer in cache`.

### 8.5 Birthday Paradox Bound & Collision Risk Analysis
- **Polynomial Accumulator**: The hash accumulator `n = (n + (c << 5) - c) | 0` effectively calculates $7 + 31 \sum_{i=0}^{L-1} c_i \pmod{2^{32}}$.
- **Effective Hash Space**: For standard question stems ($50 \le L \le 300$ chars), hash values naturally cluster in the $[10^5, 10^7]$ range.
- **Birthday Paradox Bound**: In an unpartitioned space of size $M \approx 10^7$, a 50% probability of a collision between two random questions occurs at $k \approx \sqrt{2 \ln(2) \cdot 10^7} \approx 3,700$ questions.
- **Mitigation Architecture**:
  1. Lexicographical sorting of options ensures zero intra-question permutations.
  2. Compound keys (`qtype:site:identity`) partition questions into isolated namespaces per domain and question type.
  3. Option verification in the userscript validates that the cached answer is an exact member of the active question's rendered DOM options before applying.

