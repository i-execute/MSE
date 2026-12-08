# MSE Gateway

The **MSE Gateway** serves as the central control plane and security boundary between client extensions (Firefox Desktop, Firefox Android, Safari iOS) and upstream AI model backends.

## Key Features

- **Strict Identity Enforcement**: Caller identity and quota allocations are verified strictly against the server's state database created during device registration and admin approval. A client cannot claim another student's quota.
- **Zero External Dependencies**: Implemented using pure Node.js standard library (`http`, `https`, `tls`, `crypto`, `fs`, `path`).
- **OpenAI-Compatible Streaming**: Transparent SSE (Server-Sent Events) streaming and buffering pipeline.
- **Intelligent Question Agent**: Dedicated `/mse/v1/agent` endpoint for robust multi-choice and text matching against Moodle quiz options.
- **Per-Device Quota Management**: Daily request quota tracking and automated rate limiting with standard `Retry-After` headers.
- **Admin Control Plane**: Protected admin endpoints for managing allowlists, revocations, and inspecting device logs.

---

## Architecture

```
Client Extensions (Desktop / Android / iOS)
       │
       ▼ (Bearer mse_...)
  MSE Gateway (127.0.0.1:34851)
  ├── Auth verification & quota check
  ├── Moodle question parser & prompt builder
  └── Stream forwarding
       │
       ▼ (Bearer upstream_key)
  Upstream AI Backend / Routers (127.0.0.1:34852)
```

---

## Configuration Reference

Configure via environment variables or `/etc/mse/mse.env`:

| Variable | Default | Description |
|---|---|---|
| `MSE_PORT` | `34851` | Port on which the Gateway listens |
| `MSE_HOST` | `127.0.0.1` | Host address to bind |
| `MSE_UPSTREAM_URL` | `https://api.openai.com/v1` | Target upstream OpenAI-compatible endpoint |
| `MSE_UPSTREAM_KEY` | `""` | Upstream API key |
| `MSE_MODEL` | `""` | Primary model name to advertise and use |
| `MSE_MODELS` | `""` | Comma-separated list of supported models |
| `MSE_DAILY_QUOTA` | `200` | Default requests allowed per device per calendar day |
| `MSE_ADMIN_TOKEN` | Generated | Bearer token for administrative API endpoints |
| `MSE_DATA_DIR` | `~/.local/share/mse` | Directory storing `state.json` and `admin-token.txt` |
| `MSE_ALLOW_ORIGINS`| `*` | Allowed CORS origins for browser extensions |

---

## API Endpoints

### Public & Device Endpoints

- `GET /health`: Returns gateway identity, version, uptime, and advertised models.
- `POST /mse/v1/register`: Registers a new client device and places it in pending state.
- `POST /v1/chat/completions`: Standard OpenAI chat completion endpoint (supports SSE streaming).
- `POST /mse/v1/agent`: Structured Moodle quiz agent query.

### Administrative Endpoints (`Authorization: Bearer <MSE_ADMIN_TOKEN>`)

- `GET /admin/state`: Dumps registered devices, allowlist status, and audit logs.
- `POST /admin/allow`: Approves a student Moodle ID.
- `POST /admin/revoke`: Revokes a device or student Moodle ID.
- `POST /admin/quota`: Updates the daily quota threshold.

---

## Running the Gateway

### Standalone
```bash
MSE_PORT=34851 \
MSE_UPSTREAM_URL=http://127.0.0.1:34852/v1 \
MSE_UPSTREAM_KEY=secret-upstream-token \
node Gateway/gateway.js
```

### Systemd Service
```bash
sudo cp Gateway/gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gateway
```
