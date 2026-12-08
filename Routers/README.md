# MSE Key-Rotation Proxy (`Routers/rotator.py`)

A high-performance, zero-dependency Python proxy for OpenAI-compatible backends that rotates requests across a pool of API keys and endpoints with smooth weighted round-robin scheduling, automated rate-limit cooldown, and unbuffered SSE streaming passthrough.

---

## 1. Motivation

Single hardcoded upstream AI accounts can fail due to subscription expiry (e.g. `403 SUBSCRIPTION_REQUIRED`), rate limits (`429 Too Many Requests`), or authentication revivals (`401 Unauthorized`).

The MSE Key-Rotation Proxy sits transparently between `Server/mse-router.js` and any number of OpenAI-compatible endpoints (OpenAI, DeepSeek, OpenRouter, Groq, Ollama, vLLM, custom gateways). When a key fails, the proxy immediately fails over to the next healthy provider and places the failing provider into a temporary cooldown.

---

## 2. Configuration (`keys.json`)

Configure your provider pool in `keys.json`:

```json
{
  "providers": [
    {
      "name": "openai-primary",
      "base_url": "https://api.openai.com/v1",
      "api_key": "sk-REPLACE-primary-key",
      "models": ["gpt-4o", "gpt-4o-mini"],
      "weight": 2
    },
    {
      "name": "backup-gateway",
      "base_url": "https://backup.example.com/v1",
      "api_key": "sk-REPLACE-backup-key",
      "models": null,
      "weight": 1
    }
  ],
  "listen": "127.0.0.1:40848",
  "cooldown": 300,
  "proxy_key": null
}
```

### Field Definitions:
- `providers`: Array of upstream endpoints.
  - `name`: Identifier for logs and health monitoring.
  - `base_url`: Upstream base URL (e.g. `https://api.openai.com/v1` or `http://127.0.0.1:8000/v1`).
  - `api_key`: API key sent in `Authorization: Bearer <key>`. **Never committed to git.**
  - `models`: Array of allowed model names (e.g. `["gpt-4o", "gpt-4o-mini"]`). Set to `null` to indicate a wildcard provider that serves any requested model.
  - `weight`: Relative traffic share among healthy providers (e.g. `weight: 2` gets twice the traffic of `weight: 1`).
- `listen`: Bind address and port (default: `127.0.0.1:40848`).
- `cooldown`: Cooldown duration in seconds when a provider returns `401`, `403`, or `429` (default: `300`).
- `proxy_key`: Optional secret token. If set, clients must pass `Authorization: Bearer <proxy_key>`. If `null`, requests are accepted without auth (safe for localhost binding).

---

## 3. Running the Proxy

### Standalone (Direct Run)
```bash
python3 Routers/rotator.py --config Routers/keys.json
```

Optional CLI flags:
- `--config`, `-c`: Path to JSON configuration file (default: `keys.json`).
- `--listen`, `-l`: Override listen address (e.g. `127.0.0.1:40848` or `40848`).
- `--cooldown`: Override cooldown seconds (e.g. `600`).

### Systemd Service Setup
1. Copy `Routers/rotator.service` to `/etc/systemd/system/rotator.service`.
2. Ensure `/opt/mse/Routers/keys.json` is configured with your keys (`chmod 600 /opt/mse/Routers/keys.json`).
3. Enable and start:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now rotator.service
   sudo systemctl status rotator.service
   ```

---

## 4. Pointing the MSE Router at the Proxy

To route MSE AI requests through the key rotator, update `/etc/mse/mse.env`:

```ini
# Point MSE router upstream to the local rotator proxy
MSE_UPSTREAM_HOST=127.0.0.1
MSE_UPSTREAM_PORT=40848
MSE_UPSTREAM_TLS=0

# If proxy_key is configured in keys.json:
# MSE_UPSTREAM_KEY=your_proxy_key_here
```

Restart the MSE router:
```bash
sudo systemctl restart mse-router
```

Verify connection:
```bash
curl -s http://127.0.0.1:40848/health | jq .
curl -s http://127.0.0.1:8787/health | jq .
```

---

## 5. Behavior & Architecture

### Endpoints
- `POST /v1/chat/completions`: Full passthrough of payload to the selected provider.
  - **Streaming:** Chunks (`data: ...`) are forwarded verbatim in real time with immediate flush and zero buffering. Compatible with MSE router's stage detection.
  - **Non-streaming:** Returns standard OpenAI completion JSON.
- `GET /v1/models`: Union of models provided by healthy endpoints.
- `GET /health`: Overall health and per-provider status (`ok`, `cooldown_remaining`, `models`, `weight`). Always public.

### Failover & Rotation Matrix
- **401 Unauthorized / 403 Forbidden / 429 Too Many Requests:** Upstream provider is immediately marked dead for `cooldown` seconds. The request is transparently retried on the next healthy provider (up to the total number of providers).
- **5xx Server Errors (500, 502, 503, 504):** Exactly one immediate retry is attempted on the same provider. If it fails again, traffic rotates to the next provider.
- **Timeouts:** 15s connect timeout; 240s read timeout (to accommodate slow reasoning models).
- **Exhaustion:** If all providers are in cooldown or fail, returns `503 Service Unavailable` with a structured JSON error body.

### Logging & Security
- **Single-line request logging:** Every request outputs one structured line:
  `2026-12-03T07:30:15Z | model=gpt-4o-mini | provider=openai-primary | status=200 | latency=0.234s`
- **Zero credential leaks:** API keys and `Authorization` headers are never printed to logs or standard streams.
- **Dead-provider notifications:** Cooldown entry and recovery transitions are logged once on state change, not on every request.

---

## 6. Running Tests

Run the test suite with pytest:

```bash
python3 -m pytest Routers/tests -v
```

The test suite validates:
1. Failover on 401 with automated cooldown transition.
2. Unbuffered real-time SSE streaming passthrough and `[DONE]` forwarding.
3. 503 response on all-dead provider pool.
4. Smooth weighted round-robin distribution over 100 requests.
5. Strict audit ensuring zero API keys appear in log output.
