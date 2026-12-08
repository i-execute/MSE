# MSE Modular AI Routers Subsystem

## Overview
The MSE Modular AI Router subsystem (`Routers/`) is a production-ready, zero-dependency suite of microservices built using only the Python standard library. It provides high-performance dispatch, bidirectional protocol translation, smooth weighted round-robin load balancing, and unbuffered real-time SSE streaming across six distinct AI backends.

The architecture consists of:
1. Shared core engine: `Routers/base.py` (protocol converters, key rotator, connection pooling, SSE streaming engine).
2. Six dedicated standalone router microservices:
   - `Routers/OpenAI.py` (Port 40841): Multi-key rotation, weighted round-robin, `/v1/chat/completions` and `/v1/completions`.
   - `Routers/ClaudeCode.py` (Port 40842): Native Anthropic `/v1/messages` and thinking stream deltas.
   - `Routers/Codex.py` (Port 40843): Code completions, JSONL event streaming, and CLI runner.
   - `Routers/XAI.py` (Port 40844): Grok models and reasoning content deltas.
   - `Routers/Antigravity.py` (Port 40845): Google Gemini API, thought streaming, and HTTP 400 invalid-key failover.
   - `Routers/OpenCode.py` (Port 40846): OpenCode coding models and CLI runner.
3. Unified proxy gateway: `Routers/rotator.py` (Port 40848): Aggregates all backends with automatic routing.
4. Production systemd service units in `Routers/services/` for each router.

---

## Standalone Microservices & Services

| Microservice | Default Port | Systemd Service File | Primary Protocols & Features |
|---|---|---|---|
| **OpenAI.py** | `40841` | `Routers/services/mse-router-openai.service` | Multi-key rotation across multiple OpenAI keys, weighted round-robin, `/v1/chat/completions`, legacy `/v1/completions` |
| **ClaudeCode.py** | `40842` | `Routers/services/mse-router-claudecode.service` | Anthropic Messages API (`/v1/messages`), thinking deltas translation (`thinking_delta` -> `reasoning_content`), native Anthropic pass-through |
| **Codex.py** | `40843` | `Routers/services/mse-router-codex.service` | Codex completions, JSONL event streams (`turn.started`, `agent_message`, `turn.completed`), CLI `codex exec` |
| **XAI.py** | `40844` | `Routers/services/mse-router-xai.service` | Grok-2 and Grok-beta support, reasoning deltas passthrough, automatic model routing |
| **Antigravity.py** | `40845` | `Routers/services/mse-router-antigravity.service` | Google Gemini Generative Language API, thought streaming (`thought: true` -> `reasoning_content`), HTTP 400 key rotation |
| **OpenCode.py** | `40846` | `Routers/services/mse-router-opencode.service` | OpenCode and code generation models, turn execution, CLI `opencode run` |
| **rotator.py** | `40848` | `Routers/rotator.service` | Unified multi-backend router aggregating all providers on single port |

---

## Command Line Usage

Each router can be launched standalone from the command line with dedicated arguments or configured via `keys.json`:

```bash
# OpenAI with multiple keys and round-robin rotation
python3 Routers/OpenAI.py --listen 127.0.0.1:40841 --keys "key1,key2,key3" --models "gpt-4o,gpt-4o-mini"

# ClaudeCode with thinking stream
python3 Routers/ClaudeCode.py --listen 127.0.0.1:40842 --keys "ant-key-1"

# Codex with JSONL event streaming
python3 Routers/Codex.py --listen 127.0.0.1:40843 --keys "codex-key-1"

# XAI (Grok) router
python3 Routers/XAI.py --listen 127.0.0.1:40844 --keys "xai-key-1"

# Antigravity (Gemini) router with HTTP 400 failover
python3 Routers/Antigravity.py --listen 127.0.0.1:40845 --keys "gem-key-1,gem-key-2"

# OpenCode router
python3 Routers/OpenCode.py --listen 127.0.0.1:40846 --keys "opencode-key-1"
```

---

## Architectural Highlights

1. **Clean Separation of Concerns**:
   - `Server/` contains exclusively the Gateway and Moodle device management.
   - All AI router upstream logic is located in `Routers/`.
   - Extensions are located in `Extensions/iOS/`, `Extensions/Android/`, and `Extensions/Desktop/`.

2. **Smooth Weighted Round-Robin & Failover**:
   - Nginx-style smooth weighted round-robin scheduling among healthy keys.
   - Automatic cooldown on HTTP 401, 403, 429, and Gemini 400 auth errors (default: 300s).
   - Server errors (500-599) and network timeouts trigger automatic retry and temporary cooldown (60s).

3. **Zero-Latency Real-Time SSE Streaming**:
   - Real-time token-by-token streaming with immediate socket flush (`self.wfile.flush()`).
   - Live translation of reasoning/thinking tokens into standard OpenAI `reasoning_content`.
   - Graceful EOF injection (`data: [DONE]\n\n`) if upstream cuts stream abruptly.
   - Robust `BrokenPipeError` handling when client aborts request mid-stream.

4. **Zero Secret Leakage**:
   - All API keys, bearer tokens, and secrets are strictly masked in logs (`sk-1234...5678`).
   - 100% compliant with zero-fingerprint security audit (`scripts/audit.py --strict`).
   - Zero comments (`#`) in router implementation files.

---

## Test Coverage
The subsystem includes 28 automated tests covering:
- Unit conversion of all payload dialects (Claude, Gemini, Codex, xAI, OpenCode).
- Multi-key rotation and smooth weighted round-robin.
- SSE real-time streaming, thinking deltas, client abort handling, upstream EOF handling, high concurrency.
- HTTP 400/401/429 error failover and provider cooldown recovery.
- Full compatibility with the MSE Gateway and field bug test suite.
