# Changelog

## 2.19.1

- **BUG 1: Honest Reasoning Stages on Client (`mse-bridge.js` & `mse-ui.js`):**
  - Removed artificial 450ms timer (`stageTimer`) that inappropriately forced `'reasoning…'` status on network latency.
  - Removed emergency fallback in `reader.read()` that emulated reasoning on first stream chunk.
  - Implemented honest stage mapping: `'reasoning…'` is activated strictly when the upstream model emits actual reasoning deltas (`reasoning_content` / `thought`); `'writing answer'` / `'answering'` map to `'writing answer…'`; `'looking at image'` maps to `'looking at image…'`; `'completed'` / `'done'` maps to `'completed'`; default status during initial wait changed to `'receiving response'`.
  - In `mse-ui.js`, default statuses for `ai.stage` and `agentStrip` bar aligned to `'receiving response'` / `'receiving response…'`.
- **BUG 2: Honest Router SSE (`Server/mse-router.js`):**
  - Eliminated fictitious `event: stage (reasoning)` event upon client connection. Initial stream stage is set accurately: `'looking at image'` when images are present, and `'receiving response'` for standard text queries.
  - Router emits `'reasoning'` stage strictly when receiving real chunks of `delta.reasoning_content` or `delta.thought`.
  - When first content deltas (`delta.content`) arrive or before stream termination, stage transitions to `'writing answer'`. Non-reasoning models (GPT-4o, Claude Haiku) never fabricate reasoning indicators.
- **BUG 3: Vector Back Button (`mse-ui.js`):**
  - Replaced literal `'←'` Unicode character in header back button with a clean inline SVG chevron (`viewBox="0 0 24 24"`, `width="14"`, `height="14"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="2"`, path `"M15 18l-6-6 6-6"`).
  - Ensures visual consistency and identical rendering across all desktop and mobile platforms (iOS Safari, Firefox, Chrome).
- **BUG 4: MTProto Bot Notification Delivery & Safe Tunnel URL Buttons (`Server/bot/`):**
  - **BOT_METHOD_INVALID:** Fixed critical error `[400] BOT_METHOD_INVALID` preventing applicant notification delivery to server owner over MTProto. `deliver()` in `Server/bot/main.py` automatically falls back to standard Bot API HTTP endpoint (`sendMessage` / `editMessageText`) with Rich HTML converted to Telegram HTML and `InlineKeyboardMarkup`.
  - **BUTTON_URL_INVALID:** Screen `tunnel:show` (`tunnel_screen` in `Server/bot/screens.py`) renders clean informational notice `Public URL is offline or not provisioned` instead of generating invalid URL link button when tunnel URL is absent or offline.

## 2.19.0

- **BUG-01: Word Separation in Question Text Extraction (`textOf`):**
  - Recursive DOM traversal in `textOf(node, delimiter)` preserving whitespace separators between adjacent text nodes, tags, and block containers (`div`, `p`, `tr`, `td`, `th`, `li`, `blockquote`, `h1`-`h6`, `table`).
  - Eliminated word gluing in anatomical and technical terms.
  - Hidden Moodle elements (`.accesshide`, `.visually-hidden`, `.MathJax_Preview`, `.katex-html`, `script`, `style`) are filtered.
- **BUG-02 & BUG-03: Elimination of Lag/Flicker and Accurate N-Checkbox Selection:**
  - Removed `.click()` simulation loop that caused focus loss and validation conflicts.
  - Direct assignment of `input.checked = selected` with standard `input` and `change` event dispatching.
  - Support for parsing multi-choice composite answers (`row.fullAnswer`), marking strictly N checkboxes selected by the agent (N > 2).
- **BUG-04: Dropdown Matching and Ordinal Number Handling:**
  - Preserved hyphens in ordinal numerals (`1-e`, `2-e`, `3-e`, `1-st`, `2-nd`).
  - Added `applySelectOption` to reset default selection, set `selected = true`, update `selectedIndex`, synchronize `select.value`, and dispatch `input` + `change`.
- **BUG-05: 90-Second Reasoning Watchdog and Visual Error Reporting:**
  - Added 90-second client-side watchdog in `runAgent` to prevent hanging on broken SSE streams.
  - Emits error `{ state: 'error', text: 'the agent did not answer in 90 s' }` and updates UI.
- **BUG-06: Matching Questions Based on Dropdowns:**
  - Dynamic extraction of options from `<select><option>` elements into question answers array (`q.answers`).
  - Adapted prompt builder in `Server/mse-router.js` to handle dropdown-only matching questions.
- **BUG-07: Option Sanitization & Data Fallback:**
  - `sanitizeOptions` filters corrupted strings while preserving valid choices.
  - Logs diagnostic fallback when option set is corrupted and passes raw question text to allow unconstrained answering.

## 2.18.3

- **Zero Hardcoded Model Lists:** Router dynamically queries upstream backend for supported models and advertises them via `/health` and `/v1/models`.
- **Monochrome Glass Interface:** Unified monochrome dark theme in `Extensions/src/theme.css`.
- **IPv4 Network Enforcement:** Tunnel and installation scripts enforce IPv4 resolution (`curl -4`) to prevent IPv6 routing stalls on misconfigured VPS hosts.

## 2.4.0

- **Integrated Agent Endpoint:** `/mse/v1/agent` implemented directly in router with prompt synthesis, option fuzzy matching, and Levenshtein distance scoring.
- **Dynamic Model Selection:** Real-time model switching via Telegram management bot.
- **Single Action Per Button UI:** Eliminated duplicate actions across UI screens.

## 2.0.0

- **Dual-Tier Access Model:** Local question hints without registration; AI agent access requires admin approval by Moodle user ID.
- **Native WebExtensions & Userscripts:** Modular architecture across `Extensions/Android/`, `Extensions/Desktop/`, and `Extensions/iOS/`.
- **Tailscale Funnel Ingress:** Replaced ephemeral quick tunnels with permanent Tailscale Funnel HTTPS endpoints.
- **Management Telegram Bot:** Full administrative control panel for device approvals, quota adjustments, and service monitoring.
- **Zero-Fingerprint Security Audit:** Automated audit scanner verifying zero credential leaks, tokens, or private paths.
