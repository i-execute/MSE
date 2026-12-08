# MSE 2.10.0 Release Notes

## Overview
MSE (Moodle Solution Engine) 2.10.0 is a major release focusing on UI cleanup and refinement, SSE agent streaming with zero router comments, multi-account device association, sniffer schema layers, strict public/admin endpoint separation, robust network retries, and unified proxy configuration.

---

## 1. UI Rework & Cleanup (A1 – A10)

- **A1: Question Header**: Restored question subtitle format to strictly `question N` (e.g., `question 1`), completely eliminating legacy test strings like `куэшон`.
- **A2: Login Field Removed**: The `login` field has been entirely eliminated from the account view, diagnostic dumps, and attempt metadata. Student identification relies strictly on Moodle ID and full name.
- **A3-A4: Cached Key Status & Settings Button**: Key check status is now cached in `localStorage` (`mse.gw.status.cache`) with timestamp and status. Reopening the popover no longer displays an unverified `key not checked` state. The button is cleanly labeled **"settings"** (or `key accepted`), opening the gateway settings panel.
- **A5: Streamlined Settings View**: The old `sniff` and `report` buttons have been removed from the settings menu to reduce clutter and maintain focus on operational settings.
- **A6: Compact DEBG Button**: The `DEBG` toggle is now rendered as a compact inline pill button inside the settings control row, integrating smoothly with the monochrome interface.
- **A7: Copyable Device Identifier**: Tapping the `device` row on the account screen copies the full, unredacted device identifier (e.g. `mse-3546499559624e12`) directly to the clipboard with visual flash confirmation.
- **A8: Strictly English UI**: All user-facing UI labels, error messages, and status strings have been sanitized to pure English (0 Cyrillic characters in UI strings; Cyrillic is only handled when parsing Russian Moodle quiz content).
- **A9: Monochrome Settings Gear**: Replaced the informational `i` icon button in the popover header with a clean, monochrome SVG settings gear icon (`stroke-width="2"`).
- **A10: Unified Single Status Row**: Status feedback is consolidated into a single unified line (e.g., `key accepted · 176 ms`), removing duplicated status messages and status lag.
- **2.10-C: Dedicated Agent Status Strip**: The agent progress indicator (`reasoning`, `looking at image`, `writing answer`) renders in a dedicated status strip (`.agent-status-strip`) separated from answer option rows, and automatically disappears once the final answer arrives.

---

## 2. Server-Sent Events (SSE) Agent Streaming (Criterion B)

- **SSE Streaming Support**: The `/mse/v1/agent` endpoint on `mse-router.js` supports `text/event-stream` with live stages:
  - `event: stage` (`reasoning`, `looking at image`, `writing answer`).
  - `event: result` carrying the final JSON completion payload.
- **Heartbeat Pings**: Sends `: ping\n\n` comments every 10 seconds during upstream model inference to keep mobile and proxy connections alive.
- **Client Disconnect Upstream Abort**: Monitors client HTTP request termination (`req.on('close')`); if the client disconnects before completion, the upstream request to the AI backend is immediately aborted with `upstreamReq.destroy()`, conserving token and compute resources.
- **Zero Comments in Router Agent Code**: Strictly conforms to the owner's architectural requirement: the SSE agent handling block and `upstreamJson` helper contain exactly 0 code comments.
- **Plain JSON Fallback**: Standard `application/json` requests continue to be served with full backward compatibility without SSE framing.

---

## 3. Multi-Account Management (Criterion 2.10-B)

- **One Device, Multiple Moodle IDs**: A single physical device key (`mse-...`) can now be associated with multiple Moodle accounts (different student IDs on the same or multiple Moodle installations).
- **Client-Side Account Integration**: Added **"Integrate request"** button to the extension's settings screen. When switching accounts, tapping "Integrate request" registers the current Moodle ID under the existing device key.
- **Router Multi-Account API**:
  - `/mse/v1/register`: Stores an array of `accounts` (`moodleId`, `name`, `status`, `seen`, `addedAt`) per device record.
  - `/mse/v1/me`: Returns account-specific status when `moodleId` query parameter or `x-moodle-id` header is passed.
  - `/admin/approve`: Accepts optional `moodleId` parameter to approve a specific account under a device.
  - `/admin/revoke`: Accepts optional `moodleId` parameter to revoke access for an individual account without affecting other accounts on that device.
  - `/admin/disassociate`: Removes a specific Moodle ID from a device.
- **Telegram Bot Controls**: The bot's `people` screen lists all sub-accounts under each device with separate inline action buttons (`dev:approve:devId:moodleId` and `dev:revoke:devId:moodleId`).

---

## 4. Sniffer Schema Layers (Criterion 2.10-A)

- **Diagnostic Schema Layering**: Diagnostic dumps from the sniffer tool include:
  - `schema: "mse-snif-1"`
  - `schema_layer: 1`
  - `is_known_layer: boolean` (`true` for standard Moodle quiz attempts; `false` for unknown or non-standard DOM layouts).
- **Direct Sniffer Dump**: Exposed `win.__mse.snifDump()` for automated auditing and programmatic diagnostic extraction.

---

## 5. Security & Endpoint Hardening (Criterion C & 2.10-E)

- **Minimalist Public `/health`**: Unauthenticated public requests to `/health` return strictly minimal JSON:
  ```json
  {"name":"MSE","version":"2.10.0","layer":1}
  ```
  Only requests with valid admin credentials receive the full operational report (backend URL, models, router uptime, etc.).
- **`/v1/models` Admin Restriction**: The `/v1/models` route is blocked for client keys and unauthenticated requests with HTTP 403 Forbidden. Only requests bearing the admin token are permitted.
- **Extension Probe Removal**: The extension source code has been completely decoupled from `/v1/models`. Model selection is centrally governed by the gateway administrator.

---

## 6. Network Resilience & Retries (Criteria D1 – D3)

- **Automatic Network Retries**: The UI agent runner implements up to 2 retry attempts with staggered delays when encountering network glitches, socket drops, or client fetch timeouts before surfacing an error state.
- **Structured Error Logging**: Malformed or unprocessable image requests trigger structured warning logs (`agent_bad_image`) documenting the exact byte count and rejection reason.

---

## 7. Telegram Bot Refinements & Unified Proxy (Criteria D4 – D5)

- **Silent Notifications & Dumps**: The bot issues a single quiet notification (`disable_notification=True`) on new registration requests. Background watcher loops and dump ingestion process completely silently without chat spam.
- **Unified `AI_PROXY`**: Standardized proxy configuration exclusively on the environment variable `AI_PROXY` across server router, Telegram bot, and deployment scripts.

---

## 8. Verification & Test Suite Summary

- `npm test`: 23/23 unit and integration tests passing.
- `npm run test:ext`: 13/13 Playwright WebKit browser tests passing.
- `npm run test:bot`: 14 screens, 30 callbacks, 0 warnings.
- `tests/health_minimal.test.js`: Minimal vs. admin `/health` response verified.
- `tests/models_server.test.js`: Restricted `/v1/models` access verified.
- `tests/sse_agent.test.js`: SSE streaming, heartbeats, abort, and zero comments verified.
- `tests/multi_account.test.js`: Multi-account registration and lifecycle verified.
- `tests/sniffer_schema.test.js`: Sniffer schema layer tags verified.
- `tests/ui_210.test.js`: Question header, gear icon, no login, copyable device, compact DEBG, English strings verified.
- `tests/network_retry.test.js`: UI retry logic on network errors verified.
- `tests/bot_210.py`: Quiet alerts, uniform `AI_PROXY`, and multi-account UI verified.
- `python3 scripts/audit.py --strict`: 117 files audited, 0 hits (clean).
