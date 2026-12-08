<div align="center">

# MSE

**Intelligent Moodle Quiz Assistance and Private Model Gateway.**
Client WebExtensions & Userscripts + Self-Hosted Gateway with Tailscale Funnel and Key-Rotation Proxy.

`webextension` · `userscript` · `node` · `python` · `tailscale` · `systemd`

</div>

---

## Overview

MSE provides a unified ecosystem for solving and reviewing Moodle quizzes with AI-assisted guidance and local answer databases:

| Subsystem | Function | Location |
|---|---|---|
| **Extensions** | Native WebExtensions (Firefox Android, Firefox Desktop, Chrome) & Safari Userscripts: floating HUD pill, dark glass theme, automatic question parsing, and real-time SSE streaming answer display. | `Extensions/` |
| **Routers** | High-performance key-rotation proxy server (`rotator.py`): weighted round-robin distribution, automated cooldown on rate limits, unbuffered SSE passthrough. | `Routers/` |
| **Server** | Core request router (`mse-router.js`) and Telegram management bot (`Server/bot/`): device approvals, quota tracking, and service orchestration. | `Server/` |
| **Gateway** | Standalone access gatekeeper (`Gateway/gateway.js`): Moodle ID authorization, per-device quotas, and question-matching agent API (`/mse/v1/agent`). | `Gateway/` |
| **Tunnel** | Production tunnel manager (`Tunnel/mse-tunnel.sh`): Tailscale Funnel HTTPS ingress, edge watchdog, network doctor, and Cloudflare fallback. | `Tunnel/` |

The upstream model keys never leave your host: client extensions communicate only with your authenticated gateway via Tailscale Funnel.

---

## Root Directory Layout

```
.
├── Extensions/               # Client extensions & userscripts
│   ├── Android/              # Firefox for Android WebExtension (.xpi / .zip)
│   ├── Desktop/              # Firefox Desktop & Chrome WebExtension (.xpi / .zip)
│   ├── iOS/                  # Safari (Stay / Userscripts) & Orion userscript
│   ├── src/                  # Core modules (bridge, UI, auth, runtime, theme)
│   └── tools/                # Build and repackaging scripts
├── Routers/                  # OpenAI-compatible key-rotation proxy server
│   ├── rotator.py            # Proxy server implementation (zero dependencies)
│   ├── keys.json             # Key pool configuration
│   ├── rotator.service       # Systemd service unit
│   └── tests/                # Pytest suite
├── Server/                   # Backend router & management bot
│   ├── mse-router.js         # Core router and upstream proxy
│   ├── mse-server.js         # Gateway compatibility forwarder
│   ├── bot/                  # Administrative Telegram bot (GoyGram / Bot API)
│   └── stack/                # Systemd service templates and setup scripts
├── Gateway/                  # Dedicated gateway service
│   ├── gateway.js            # Standalone MSE Gateway server
│   ├── client.js             # Node.js API client
│   ├── gateway.service       # Systemd service unit
│   └── README.md             # API documentation
├── Tunnel/                   # Public ingress & network management
│   ├── mse-tunnel.sh         # Tailscale Funnel / Watchdog / Doctor script
│   ├── tunnel.py             # Python programmatic wrapper & CLI
│   ├── mse-tunnel-watchdog.service # Systemd watchdog service
│   └── README.md             # Tunnel reference manual
├── Storage/                  # Artifacts & historical archives
│   ├── artifacts/            # Built packages, userscripts (mse.user.js), patches
│   └── CHANGELOG.md          # Version history and release notes
└── scripts/
    └── audit.py              # Zero-fingerprint security audit scanner
```

---

## Client Extensions

### 1. Firefox for Android (`Extensions/Android/`)
- Native WebExtension with touch-friendly controls.
- Install via Firefox Nightly (`about:debugging` / custom add-on collection) or load unpacked.
- Pre-built packages: `Extensions/Android/mse-android.xpi`.

### 2. Firefox Desktop & Chromium (`Extensions/Desktop/`)
- Native WebExtension with keyboard shortcuts (`Alt+M` popup, `Ctrl+Shift+U` panel toggle).
- Context menu support: right-click any question text to solve with AI.
- Pre-built packages: `Extensions/Desktop/mse-desktop.xpi`.

### 3. iOS / Safari (`Extensions/iOS/`)
- Universal userscript (`mse.user.js`) for Safari via Stay or Userscripts app, plus Orion Browser.

---

## Server Deployment

### Fast One-Liner Install
```bash
curl -fsSL https://raw.githubusercontent.com/i-execute/MSE/main/Storage/get.sh | sudo bash
```

### Manual Installation
```bash
# 1. Clone repository
git clone https://github.com/i-execute/MSE.git /opt/mse
cd /opt/mse

# 2. Configure environment
sudo cp Server/stack/mse.env /etc/mse/mse.env
sudo chmod 600 /etc/mse/mse.env

# 3. Start Gateway & Router services
sudo systemctl enable --now mse-router mse-bot
```

---

## Testing & Quality Assurance

Run the comprehensive test suites across all components:

```bash
# 1. Python Pytest suite (Rotator, questions, inline formats)
pytest

# 2. Node.js unit tests (Gateway, Router, Agent, SSE Streaming)
npm test

# 3. Security Audit (Ensures zero API key or credential leakage)
python3 scripts/audit.py --strict
```

---

## License

MIT License. Designed and maintained for students and educational research.
