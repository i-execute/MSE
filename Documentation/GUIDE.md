# MSE System Architecture & Operations Guide (Version 2.19.1)

Welcome to the comprehensive documentation for the **MSE** (Moodle Smart Extension) ecosystem. This guide details the complete system architecture, client extensions, AI gateway, standalone modular Python routers, and Telegram management bot.

---

## 1. System Overview

MSE is an intelligent test-taking and assessment assistant for Moodle quizzes, designed with strict privacy, client-side safety, and high-performance multi-provider AI routing.

```
┌────────────────────────────────────────────────────────┐
│                   Moodle Quiz Page                     │
│    (iOS Stay / Android XPI / Desktop Chrome & Firefox) │
└───────────────────────────┬────────────────────────────┘
                            │ HTTPS / WSS
                            ▼
┌────────────────────────────────────────────────────────┐
│                  MSE AI Gateway Server                 │
│         (Port 8000 / Tailscale / Cloudflare Tunnel)    │
│  - Device authentication & Moodle ID validation        │
│  - Rate limiting & daily quota tracking                │
│  - Response caching & fast-path matching               │
└───────────────────────────┬────────────────────────────┘
                            │ Internal HTTP (Loopback)
                            ▼
┌────────────────────────────────────────────────────────┐
│               Modular AI Routers Subsystem             │
│   (Pure Python, zero-dependency, standalone services)  │
│                                                        │
│  • OpenAI.py       (Port 40841) - Multi-key rotator   │
│  • ClaudeCode.py   (Port 40842) - Thinking stream SSE │
│  • Codex.py        (Port 40843) - JSONL event stream  │
│  • XAI.py          (Port 40844) - Grok reasoning      │
│  • Antigravity.py  (Port 40845) - Gemini thought flow │
│  • OpenCode.py     (Port 40846) - Code CLI runner     │
└────────────────────────────────────────────────────────┘
```

---

## 2. Directory Structure

The repository is organized into distinct, self-contained components:

```
MSE/
├── Documentation/            # Guides, manuals, platform docs, and release logs
│   ├── GUIDE.md              # Master architecture and operations guide
│   ├── architecture/         # Deep-dive architecture notes (routers, agents)
│   ├── platforms/            # Platform-specific installation guides (iOS, Android, Desktop)
│   └── releases/             # Historical version release notes (v2.8.0 - v2.19.1)
├── Extensions/               # Browser extensions & userscript source
│   ├── iOS/                  # iOS Stay / Safari userscript (mse.user.js)
│   ├── Android/              # Firefox Android WebExtension (XPI)
│   ├── Desktop/              # Chrome / Chromium / Edge / Firefox extension
│   ├── src/                  # Unified frontend source (mse-ui.js, mse-bridge.js, theme.css)
│   └── tools/                # Repackaging and bundle sanitization tools
├── Gateway/                  # Standalone Node.js AI Gateway daemon
├── Routers/                  # 6 Standalone modular Python routers & rotator
│   ├── base.py               # Shared zero-dependency core HTTP/SSE engine
│   ├── rotator.py            # Key rotation & weighted round-robin orchestrator
│   ├── OpenAI.py             # OpenAI provider router
│   ├── ClaudeCode.py         # Anthropic Claude router with thinking streaming
│   ├── Codex.py              # Codex provider router
│   ├── XAI.py                # xAI Grok provider router
│   ├── Antigravity.py        # Google Gemini / Antigravity provider router
│   ├── OpenCode.py           # OpenCode CLI runner router
│   ├── keys.json             # Key configuration storage
│   ├── services/             # Systemd unit files for all 6 routers
│   └── tests/                # Pytest suite for router verification
├── Server/                   # Moodle Gateway server, Telegram bot, and tunnel stack
│   ├── mse-server.js         # Core gateway server
│   ├── mse-router.js         # Intelligent proxy router
│   ├── bot/                  # Telegram management bot (UI, inline keyboards, screens)
│   └── stack/                # Production installation & installer scripts
├── tests/                    # End-to-end Playwright, WebKit, Node.js, and Python test suites
├── scripts/                  # Audit and validation scripts
│   └── audit.py              # Zero-fingerprint security & leak scanner
├── package.json              # Node.js project manifest & scripts
├── pytest.ini                # Pytest configuration
└── README.md                 # Primary project overview
```

---

## 3. Client Extensions Installation

### 3.1. iOS (Safari + Stay / Userscripts)
1. Install **Stay** or **Userscripts** from the iOS App Store.
2. Enable the Safari Web Extension in **Settings → Safari → Extensions**.
3. Import `Extensions/iOS/mse.user.js` into Stay/Userscripts.
4. Navigate to any Moodle quiz attempt page. The draggable monochrome pill `MSE` will appear floating quietly at the viewport edge.

### 3.2. Android (Firefox Nightly / Kiwi)
- **Firefox Android**: Install `Extensions/Android/mse-android.xpi` via Add-ons manager or debug extension loading.
- **Tampermonkey / Violentmonkey**: Load `Extensions/iOS/mse.user.js` directly.

### 3.3. Desktop (Chrome, Edge, Firefox)
- **Chrome / Edge**: Open `chrome://extensions`, enable **Developer Mode**, and click **Load unpacked**, selecting `Extensions/Desktop/`.
- **Firefox**: Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose `Extensions/Desktop/manifest.json`.

---

## 4. AI Gateway Configuration & Deployment

The AI Gateway coordinates requests between client userscripts and the AI routers. It ensures that only authorized student accounts can consume LLM tokens.

### 4.1. Starting the Gateway
Run the gateway server locally or inside a container:
```bash
node Server/mse-server.js
```
By default, the server binds to `0.0.0.0:8000`.

### 4.2. Device Authentication & Approval Flow
1. When a client extension first connects, it registers a unique device ID (`mse-<hash>`) and provides the student's Moodle user ID.
2. The registration starts in `pending` status.
3. The gateway owner approves the Moodle ID via the Telegram bot or the admin HTTP endpoint:
   ```bash
   curl -X POST http://127.0.0.1:8000/admin/allow \
     -H "Content-Type: application/json" \
     -H "x-admin-token: <MSE_ADMIN_TOKEN>" \
     -d '{"moodleId": "12345"}'
   ```
4. Once allowed, all devices linked to that Moodle ID become `active`.

---

## 5. Modular AI Routers (`Routers/`)

The `Routers/` subsystem replaces monolithic upstream proxies with dedicated, modular micro-services written in pure standard Python.

### 5.1. Provider Ports & Services

| Provider | Script | Port | Systemd Service | Unique Features |
| :--- | :--- | :--- | :--- | :--- |
| **OpenAI** | `Routers/OpenAI.py` | `40841` | `mse-router-openai.service` | Multi-key rotation, round-robin failover |
| **ClaudeCode** | `Routers/ClaudeCode.py` | `40842` | `mse-router-claudecode.service` | `thinking_delta` conversion to `reasoning_content` |
| **Codex** | `Routers/Codex.py` | `40843` | `mse-router-codex.service` | JSONL event streaming (`turn.started`, `agent_message`) |
| **xAI** | `Routers/XAI.py` | `40844` | `mse-router-xai.service` | Grok-2 reasoning streaming passthrough |
| **Antigravity** | `Routers/Antigravity.py` | `40845` | `mse-router-antigravity.service` | Gemini thought flow, automatic 400 key rotation |
| **OpenCode** | `Routers/OpenCode.py` | `40846` | `mse-router-opencode.service` | Code execution models, subprocess runner |

### 5.2. Running Standalone Routers
Each router can be executed independently:
```bash
python3 Routers/OpenAI.py --port 40841 --keys-file Routers/keys.json
python3 Routers/ClaudeCode.py --port 40842 --keys-file Routers/keys.json
```

### 5.3. Enabling Systemd Services
To run routers as continuous background daemons:
```bash
sudo cp Routers/services/*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mse-router-openai mse-router-claudecode mse-router-antigravity
```

---

## 6. Telegram Management Bot

The Telegram bot (`Server/bot/`) provides full administrative oversight and interactive control directly from a smartphone or desktop Telegram client.

### Key Bot Commands:
- `/start` or `/menu`: Open the primary dashboard.
- `/devices`: List all registered client devices and their approval status.
- `/approve <moodleId>`: Instantly whitelist a student's Moodle account.
- `/revoke <moodleId>`: Disable access for a user.
- `/quota`: View and adjust daily request limits per device.
- `/models`: View active LLM backends and toggle fallback priorities.
- `/logs`: Retrieve recent diagnostic and traffic logs.

---

## 7. Quality Assurance & Testing

All modules are covered by rigorous automated testing.

```bash
# 1. Run core Gateway & Router API tests
npm test

# 2. Run all Modular Python Router tests
pytest Routers/tests

# 3. Run full WebKit end-to-end userscript tests
npm run test:ext

# 4. Run Telegram Bot self-test
npm run test:bot

# 5. Run Strict Security & Fingerprint Audit
npm run audit
```
All commands must return clean with zero errors before packaging any delivery.
