# MSE 2.11.0 Release Notes

**Release Date:** 2026-11-18  
**Codename:** Unified Design & Schema Layer 1  
**Target:** Moodle Quiz Assistant (Stay Userscript + Router / Bot Gateway)

---

## 1. Executive Summary

MSE 2.11.0 delivers a cohesive visual and structural overhaul focused on unified design language, robust schema layers, and streamlined operator workflows. This release eliminates residual UI discrepancies, introduces a standardized Button UI Kit, integrates all gateway integration and status checks into a single dynamic control, enhances telemetry with full question constructor reproduction, and equips the Telegram management bot with immediate inline action cards for incoming device approvals.

---

## 2. Key Features & Changes

### A. UI: Unified Style & Buttons
* **A1. Instant DEBUG Toggle Light:** The DEBG indicator button now updates instantly on touch/click with zero delay or dependency on external redraw cycles. Enabling debug mode immediately emits a forced telemetry event.
* **A2. Unified Dynamic Check Button:** Replaced the separate "Integrate request" button with a single, multifunctional `check` control. It automatically requests integration when needed and dynamically reflects all gateway states (`check`, `checking…`, `active`, `waiting`, `denied`).
* **A3. Network Log Copy Action:** Styled the network log copy button using the unified solid button kit. Added visual press flash and toast feedback upon copying.
* **A4. Standardized Button UI Kit:** Applied uniform styling across all screens (`.btn`: standard 28px height, 8px border-radius, `letter-spacing: 0.02em`, custom font properties, and consistent hover/active glowing borders).
* **A5. Monochrome Icons in Account View:** Replaced plain circular dot indicators with a clean monochrome SVG list/lines icon for "network log" and an SVG gear icon for "gateway settings".
* **A6. Agent Row Confidence Cleanup:** Removed percentage and count markers from agent answer rows in the UI, keeping the interface clean and distraction-free while preserving detailed confidence metrics in telemetry and dumps.
* **A7. Clean Question Subtitle:** Removed the misleading "question 1" index bug. The popover header now displays the true question identity (`question #<qid>`) or a clean generic subtitle (`question`).
* **A8. Active Model Chip & Caching:** The AI model chip is now persistently shown in the popover header for verified active keys with configured gateways. The model name is cached into `localStorage` (`mse.gateway.lastModel`) from agent completions and gateway probes, completely eliminating client calls to `/v1/models`.
* **A9. Gateway Settings Menu:** Renamed the account row "key accepted" to "gateway settings", paired with a matching monochrome gear icon.
* **A10. Immediate Telegram Registration Alerts:** The bot immediately alerts the administrator when a new application is submitted, featuring inline «добавить» (approve) and «отклонить» (decline) buttons directly within the notification message. The bot remains silent during routine health checks and dumps.
* **A11. Explicit API Status Verdicts:** Gateway `/mse/v1/register` and `/mse/v1/me` return clear, definitive statuses (`status`, `state`, `message`) in both headers (`x-mse-status`) and JSON bodies (`accepted`, `pending`, `revoked`).

### B. Live Stand Reliability & Contract Conformance
* **B1. Unified Gateway Probe Identification:** Client probe now accepts both `name === 'MSE'` and `name === 'MSE gateway'`, ensuring full compatibility across standalone gateways and router deployments.
* **B2. Long-Thinking SSE Timeout:** Client agent timeout is expanded to 120,000 ms (`CONFIG.agentTimeoutMs: 120000`) with heartbeat pings to support extended reasoning models without connection termination.

### D. Schema-Layers (Constructor Protocol)
* **D1. Layer 1 Question Types Registry:** Established a synchronized Layer 1 schema registry across extension and backend covering: `multichoice`, `truefalse`, `shortanswer`, `numerical`, `essay`, `matching`, `match`, `multianswer`, `ddwtos`, `ddmarker`, `ddimageortext`, `dragdrop`, `calculated`, `calculatedmulti`, `calculatedsimple`, `multichoiceset`, `gapselect`, and `gapfill`.
* **D2. Strict Layer Filtering & Noise Suppression:** Each dump includes boolean `is_known_layer`. Pages without questions (e.g. quiz summary or review index) suppress automated debug dumps to prevent log spam.
* **D3. Question Constructor Protocol:** Telemetry and sniffer dumps include a comprehensive `protocol.constructor` structure (`qtype`, `stem`, `options`, `single`, `selects`, `text_inputs`, `images`, `drags`), enabling complete reconstruction of questions and choices without raw HTML.
* **D4. Server-Side Layer Logging:** Router dump receiver logs both `qtype` and `is_known_layer` on incoming dumps for structured telemetry analysis.

---

## 3. Verification & Acceptance Testing

| Test Suite | Scope | Result |
| :--- | :--- | :--- |
| `tests/gateway.test.js` & `tests/router.test.js` | Full router & gateway specs (health, auth, quotas, SSE, admin) | **23 / 23 PASS** |
| `tests/mse.test.js` (WebKit) | Browser end-to-end acceptance (pill, answers, gateway, tiers) | **13 / 13 PASS** |
| `tests/ui_211.test.js` (WebKit) | MSE 2.11 UI Acceptance (Kit, instant DEBG, icons, constructor) | **1 / 1 PASS** |
| `tests/ui_210.test.js` (WebKit) | MSE 2.10 regression verification | **1 / 1 PASS** |
| `tests/b2_b3_theme.test.js` (WebKit) | Monochrome theme, typography, padding & air | **2 / 2 PASS** |
| `tests/b6_buttons.test.js` (WebKit) | Single button per action across all views | **2 / 2 PASS** |
| `tests/onefile.test.js` | One-file artifact reproducibility and header verification | **6 / 6 PASS** |
| `tests/health_minimal.test.js` | Public minimal `/health` vs admin diagnostics | **2 / 2 PASS** |
| `tests/models_server.test.js` | Model endpoint admin restrictions & client isolation | **4 / 4 PASS** |
| `tests/sniffer_schema.test.js` | Layer 1 schema and protocol validation | **1 / 1 PASS** |
| `tests/network_retry.test.js` | Network failure retry loop (up to 2 attempts) | **1 / 1 PASS** |
| `tests/sse_agent.test.js` | SSE agent streaming, stages, and client abort | **4 / 4 PASS** |
| `tests/bot_selftest.py` | GoyGram bot callbacks & screens | **14 screens, 30 callbacks PASS** |
| `tests/bot_211.py` | Immediate inline registration notifications | **3 / 3 PASS** |
| `scripts/audit.py --strict` | Zero secrets, clean repository check | **121 files, 0 hits CLEAN** |

---

## 4. Release Artifacts

* `Storage/artifacts/mse.user.js`: Unified one-file Stay userscript bundle (SHA-256: `fb83f89a274d3d1bfd120b233a84a7e98b3efdf45d9b6ed16425a436389d3ac2`)
* `Storage/artifacts/build-report.json`: Build metadata and sanitizer verification report
* `Storage/artifacts/mse-2.11.0.patch`: Git diff patch encompassing all 2.11.0 modifications
* `Storage/artifacts/mse-2.11.0-delivery.zip`: Full delivery archive (bundle, patch, release notes, test suite)
