# Release Notes: Medical Student Extension (MSE) 2.19.1

**Release Date:** 2026-12-03  
**Target:** Live Testing & Field Deployment (Agent Prompt 34)  
**Deliverables:**
- Single-file userscript artifact: `Storage/artifacts/mse.user.js` (v2.19.1)
- Unified release patch: `Storage/artifacts/mse-2.19.1.patch`
- Complete release archive: `Storage/artifacts/mse-2.19.1.zip` and `mse-2.19.1.zip`
- Automated verification suites: `tests/mse_2191_bugs.test.js` & `tests/mse_2191_bugs.py`

---

## Executive Summary

Version 2.19.1 delivers direct architectural resolutions for the 4 critical bugs identified in Agent Prompt 34:
1. **BUG 1: Honest stages on client (`mse-bridge.js` & `mse-ui.js`):** Completely eliminated fabricated `'reasoning…'` stages (deleted 450ms `stageTimer`, deleted `reader.read()` fallback, mapped SSE stages honestly, updated running defaults to `'receiving response'`).
2. **BUG 2: Honest stages in router (`Server/mse-router.js`):** Router SSE initial connection state now defaults to `'receiving response'` (or `'looking at image'`), strictly emits `'reasoning'` only when upstream sends real reasoning deltas (`reasoning_content` / `thought`), and transitions to `'writing answer'` on content deltas or completion.
3. **BUG 3: Vector back button in UI (`mse-ui.js`):** Replaced bare Unicode `'←'` in `head()` with a clean, responsive inline SVG chevron (`viewBox="0 0 24 24"`, 14x14, stroke currentColor, path `"M15 18l-6-6 6-6"`).
4. **BUG 4: Telegram Bot MTProto notification delivery & Tunnel URL fallback (`Server/bot/`):**
   - **BOT_METHOD_INVALID:** Resolved MTProto message rejection on bot accounts by implementing automatic Bot API HTTP fallback in `deliver()` with structured parsing of `ScreenRich` into standard Telegram HTML and `InlineKeyboardMarkup`.
   - **BUTTON_URL_INVALID:** Eliminated invalid URL button errors in `tunnel_screen` when public URL is missing/offline, rendering a clean informational text line instead of a broken inline button.

---

## Technical Details of Bug Fixes

### 1. BUG 1: Honest Stage Progression on Client (`mse-bridge.js` & `mse-ui.js`)
- **Problem:** The client UI frequently displayed `reasoning…` even when the model was not a reasoning model (or before the server had even responded), due to a hardcoded 450ms timer (`stageTimer`) and an eager `reader.read()` fallback that forcibly called `onStage('reasoning…')`.
- **Root Cause:** In `Extensions/src/mse-bridge.js`, `stageTimer` set a 450ms timeout on every request that emitted `'reasoning…'` if no stage had arrived. Additionally, the first chunk in `read()` invoked `onStage('reasoning…')`. In `mse-ui.js`, `ai.stage` and `agentStrip` defaulted to `'reasoning'`.
- **Fix:**
  - Deleted `stageTimer` and its `clearTimeout` invocations in `mse-bridge.js`.
  - Deleted the eager `onStage('reasoning…')` call in `read()`.
  - Implemented honest stage mapping in SSE handling:
    - `'reasoning'` -> `'reasoning…'`
    - `'writing answer'` / `'answering'` -> `'writing answer…'`
    - `'looking at image'` -> `'looking at image…'`
    - `'completed'` / `'done'` -> `'completed'`
    - `'error'` -> `'error'`
    - Default/other -> `'receiving response'`
  - Updated `mse-ui.js` `appendAi()` and `agentStrip()` to default to `'receiving response'` and `'receiving response…'`.
  - Updated `actionIcon()` to associate `'receiving response'` with the network status icon.

### 2. BUG 2: Honest SSE Stage Dispatching in Router (`Server/mse-router.js`)
- **Problem:** When an SSE client connected to `/mse/v1/agent`, the router immediately sent `event: stage\ndata: {"stage":"reasoning"}` even for non-reasoning models (GPT-4o, Claude Haiku, Llama 3, etc.).
- **Root Cause:** Line 1105 of `Server/mse-router.js` initialized `currentStage` to `body.image && body.image.length ? 'looking at image' : 'reasoning'` and immediately broadcasted it.
- **Fix:**
  - Initial stage is now strictly set to:
    ```javascript
    const initialStage = body.image && body.image.length ? 'looking at image' : 'receiving response';
    if (streaming) event('stage', { stage: initialStage });
    let currentStage = initialStage;
    ```
  - Stage `'reasoning'` is emitted *only* when upstream chunks contain `delta.reasoning_content` or `delta.thought`.
  - Upon receiving `delta.content` or upon calling `reply(status, result)` with a 2xx status, the stage transitions to `'writing answer'`.
  - Models without reasoning tokens smoothly transition from `'receiving response'` -> `'writing answer'` -> `'result'`.

### 3. BUG 3: Inline SVG Chevron Back Button (`Extensions/src/mse-ui.js`)
- **Problem:** The back button in the answer popup navigation header (`head()`) was a bare Unicode character `'←'`, causing inconsistent typography, clipping, and baseline alignment issues across WebKit (iOS Safari) and Blink.
- **Root Cause:** Line 1614 of `mse-ui.js` constructed `press(el('button', 'ib back-btn', '←'), ...)`.
- **Fix:**
  - Replaced the string `'←'` with an inline SVG element matching the profile and settings icons:
    ```javascript
    var backBtn = press(el('button', 'ib back-btn'), function () { state.route = 'answers'; render(); });
    backBtn.setAttribute('aria-label', 'back');
    backBtn.setAttribute('data-mse', 'back-btn');
    backBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"></path></svg>';
    h.appendChild(backBtn);
    ```

### 4. BUG 4: MTProto Bot Announce Fix & Tunnel Button URL Fallback (`Server/bot/`)
- **Problem A (Announce BOT_METHOD_INVALID):** Every "new request — waiting for approval" notification failed with `[400] BOT_METHOD_INVALID`, so the owner never received pending student approval cards in Telegram.
  - **Root Cause:** `deliver()` in `Server/bot/main.py` hardcoded `via="mt"` for `send_rich`. Over MTProto, bot accounts cannot invoke `messages.sendMessage` with arbitrary peer IDs or empty text without raising `BOT_METHOD_INVALID`.
  - **Fix:** Added `deliver_bot_api()` and updated `deliver()`. If `send_rich(via="mt")` or `edit_rich(via="mt")` raises any exception (including `BOT_METHOD_INVALID`), the bot cleanly falls back to standard Bot API HTTP (`sendMessage` / `editMessageText`). Rich screen HTML is parsed into clean Telegram HTML (preserving tags like `<b>`, `<code>`, `<blockquote>` while stripping unsupported tags like `<tg-button>`) and button rows are converted into an `InlineKeyboardMarkup`.
- **Problem B (Tunnel BUTTON_URL_INVALID):** In `tunnel:show`, clicking or opening the tunnel screen when the tunnel was offline or unprovisioned crashed the screen update with `[400] BUTTON_URL_INVALID`.
  - **Root Cause:** When `url` was empty or missing, `url.rstrip("/") + "/health"` evaluated to `"/health"`, which Telegram rejected as an invalid URL for inline buttons.
  - **Fix:** In `Server/bot/screens.py` `tunnel_screen()`, the URL is verified to start with `http://` or `https://` and have a valid host. If not provisioned, a plain text `<p>Public URL is offline or not provisioned</p>` is rendered instead of a URL button. `ui.link_button()` also enforces HTTP/HTTPS validation and returns an empty string on invalid URLs.

---

## Verification & Acceptance Results

All verification suites executed and passed with 100% success:
- `tests/mse_2191_bugs.py`: 6/6 acceptance tests passed.
- `tests/mse_2191_bugs.test.js`: 3/3 Node.js regression tests passed.
- `tests/sse_agent.test.js`: 4/4 streaming tests passed.
- `npm test`: 23/23 core tests passed.
- `python3 scripts/audit.py --strict`: **0 hits across 193 files**.
