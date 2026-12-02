# Release Notes: Medical Student Extension (MSE) 2.19.0

**Release Date:** 2026-12-02  
**Target:** Live Testing on study.kurskmed.com (Agent Prompt 33 & Field Testing)  
**Deliverables:**
- Single-file userscript artifact: `Storage/artifacts/mse.user.js` (v2.19.0)
- Unified release patch: `Storage/artifacts/mse-2.19.0.patch`
- Complete release archive: `Storage/artifacts/mse-2.19.0.zip` and `mse-2.19.0.zip`
- Automated test suites: `tests/mse_2190_bugs.test.js` & `tests/mse_2190_bugs.py`

---

## Executive Summary

Version 2.19.0 delivers direct architectural fixes for the 7 field bugs reported during live testing of MSE on `study.kurskmed.com`. The release resolves text concatenation glitches, eliminates multi-select checkbox lag and flickering, ensures exact multi-choice count fidelity, fixes dropdown matching for Russian and Latin declension ordinals, implements a 90-second client-side watchdog timer, supports dropdowns-only matching questions without predefined choice lists, and sanitizes corrupt option strings with diagnostic fallback.

---

## Field Bugs Resolved

### 1. BUG-01: Word Concatenation in Answer Popup Extraction
- **Issue:** Extracted option and question texts concatenated adjacent DOM nodes without whitespace (e.g. `<span>skeleton</span><span>skeleti</span><span>membrum</span>` collapsed into `skeletonskeletimembrum`).
- **Root Cause:** `textOf(node)` previously relied on `node.innerText || node.textContent`. On detached/cloned elements in WebKit/Blink and adjacent inline tags, text runs together without delimiter whitespace.
- **Fix:** Implemented recursive DOM tree walker in `textOf(node, delimiter)` in `Extensions/src/mse-ui.js` with configurable delimiter (default `' '`). Traversal inserts delimiters between child elements, text nodes, and block-level containers (`div`, `p`, `tr`, `td`, `th`, `li`, `blockquote`, `h1`-`h6`, `table`), while filtering out hidden Moodle elements (`.accesshide`, `.visually-hidden`, `.MathJax_Preview`, `.katex-html`).

### 2. BUG-02: Multi-Select Checkbox Flickering and Lag
- **Issue:** Selecting answers in multi-choice questions caused UI stutter, flickering, and delayed responses.
- **Root Cause:** Multiple synchronous `.click()` calls triggered asynchronous Moodle event re-renders, checkbox toggles, and layout thrashing.
- **Fix:** Replaced `.click()` loops in `applyAnswer()` with direct state assignment `a.input.checked = shouldBeChecked`. Dispatched standard `input` and `change` events once per modified control, preserving popup responsiveness and eliminating DOM flicker.

### 3. BUG-03: Multi-Choice Checked Count Under-Selection
- **Issue:** The agent returned N answers (e.g. 3 or 4), but fewer checkboxes were checked in the form (e.g. 1 or 2).
- **Root Cause:** Multi-part answer parsing was previously gated on `interactive.length > 1`. Because checkboxes are not classified as `interactive` controls (only `select` and `text`), clicking an individual row only checked a single box and closed the popup.
- **Fix:** Enabled full answer parsing (`row.fullAnswer`) for multi-choice checkbox questions. Added an explicit DOM verification step comparing the count of checked inputs to the target selection, ensuring all N items are checked.

### 4. BUG-04: Dropdown Matching Ordinals Default Override (1-е vs 3-е)
- **Issue:** Agent selected "1-е", but the dropdown remained set to the first option "3-е".
- **Root Cause:** The regular expression `^\d+[\.\)\:\-]\s*` in `cleanVal`, `norm(s)`, `stripFormatting(s)`, and `normOpt(s)` matched the hyphen in Russian declension ordinals (`1-е`, `2-е`, `3-е`), stripping `1-`, `2-`, and `3-` and reducing all options to `"е"`. Consequently, all options normalized identically, causing the matching algorithm to match whichever option came first in DOM order.
- **Fix:** Refined regular expressions across client (`Extensions/src/mse-ui.js`) and server (`Server/mse-router.js`) to `^\d+[\.\)\:]\s+` (requiring trailing whitespace and preserving hyphens). Implemented `applySelectOption` to explicitly clear existing selections, set `option.selected = true`, synchronize `select.selectedIndex` and `select.value`, and dispatch `input` + `change` events.

### 5. BUG-05: Indefinite "Reasoning…" Hang & 90s Watchdog
- **Issue:** If the gateway or upstream model stalled or aborted without an SSE terminal event, the popup remained permanently stuck on `reasoning…`.
- **Root Cause:** Absence of a client-side stage watchdog timer in `runAgent`.
- **Fix:** Introduced a hard 90-second watchdog timer (`STAGE_HARD_TIMEOUT_MS = 90000`) in `runAgent`. If the agent remains in the `running` state after 90 seconds, it transitions immediately to `{ state: 'error', text: 'the agent did not answer in 90 s', stage: null }`, clears the stage shimmer, and displays a clickable error row. Bridge timeout `agentTimeoutMs` is synchronized to 90 seconds.

### 6. BUG-06: Dropdowns-Only Matching Questions (Q30 Style)
- **Issue:** On questions like Q30 (e.g. Nominativus Pluralis adjectives with 3 gender dropdowns and no explicit choices list), the agent failed with `"Invalid matching data provided in the question"`.
- **Root Cause:** The question parser required radio/checkbox/drag answers. When none existed, `q.answers` was empty, triggering prompt instructions that told the LLM to return an error object if matching data was missing.
- **Fix:** In `readQuestion()`, options are now dynamically harvested from `<select><option>` elements into `q.answers`. In `Server/mse-router.js`, `buildAgentPrompt()` explicitly formats dropdown choices with grammatical reasoning instructions, and `handleAgent()` degrades gracefully on model errors to valid dropdown options.

### 7. BUG-07: Sanitization of Corrupted Option Strings
- **Issue:** Extraction failures led to garbled option strings (e.g. `"iesiaais"`, `"iisesiaa"`), causing cascading incorrect answers.
- **Root Cause:** Partial parsing of adjacent inline tags without validation allowed nonsense fragments to enter the agent payload.
- **Fix:** Implemented `sanitizeOptions(opts, questionText)` and `isCorruptedOption(opt)` in `Extensions/src/mse-ui.js`. Filters out strings under 2 characters (preserving single digits) and garbled nonsense strings. If the option set is corrupted, the system logs `fallback: option set corrupted, sending raw text` to the diagnostic journal and sends the raw question text to allow a free-form answer.

---

## Verification & Audit Results

1. **Bug Regression Test Suite (`tests/mse_2190_bugs.test.js`):**
   - 6/6 test subtests passed:
     - `BUG-01: textOf delimiter & word separation` -> PASSED
     - `BUG-02 & BUG-03: Multi-select checkbox direct state & count` -> PASSED
     - `BUG-04: Dropdown matching ordinals preservation (1-е vs 3-е)` -> PASSED
     - `BUG-05: 90-second watchdog stage timeout` -> PASSED
     - `BUG-06: Dropdowns-only matching questions` -> PASSED
     - `BUG-07: Option sanitization & diag fallback` -> PASSED

2. **Feature & Acceptance Suite (`tests/mse_2190_bugs.py`):**
   - 8/8 verifications passed.

3. **Core Test Suites:**
   - `npm test`: 23/23 tests passed.
   - `node --test tests/mse_2183_features.test.js`: 6/6 tests passed.

4. **Strict Audit Verification:**
   - Command: `python3 scripts/audit.py --strict`
   - Result: `audit: 191 files, 0 hits (clean: not a single fingerprint)`
