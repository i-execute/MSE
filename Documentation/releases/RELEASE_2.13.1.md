# MSE 2.13.1 Hotfix Release Notes

MSE 2.13.1 is a critical hotfix addressing gateway fetch multiplexing on iOS Safari (WebKit / Stay userscript runner).

## Problem & Root Cause

On iOS Safari (WebKit / Stay) operating over HTTP/2, parallel fetch requests directed to the gateway (specifically when `probe` `GET /health` and `check` `GET /mse/v1/me` were dispatched concurrently upon opening the popover) caused Safari's HTTP/2 multiplexing stream handler to abort the second concurrent request with `TypeError: Load failed`.
In the UI, this resulted in conflicting rows appearing simultaneously in the network journal ("AI gateway is up" alongside "FAIL" or "unreachable"), causing visual jitter and false error notifications.

## Fixes & Architectural Improvements

1. **Strict Gateway Fetch Serialization (Elimination of Parallelism)**
   - All outgoing requests to the gateway are channeled through a dedicated sequential queue (`gatewayQueue` in `Extensions/src/mse-bridge.js`).
   - The number of active in-flight requests to the gateway is strictly capped at `maxInFlight <= 1` at any given millisecond.
   - Parallel dispatch across `probe`, `check`, `register`, `quota`, `agent`, `dump`, and `chat` is completely eliminated.

2. **Automatic 500ms Retry on `TypeError` / "Load failed"**
   - If a request fails with `TypeError` ("Load failed" / "Failed to fetch" / "Network request failed"), the client pauses for 500ms and performs exactly one sequential retry.
   - The queue remains locked during the 500ms backoff, preventing request collisions.
   - If the retry fails, the error is cleanly surfaced (no infinite loops, no silent suppression).

3. **Composite `GET /mse/v1/me` Endpoint**
   - The server router (`Server/mse-router.js`) enhances `GET /mse/v1/me` into a comprehensive composite response containing:
     - Device state (`status`, `state`, `device`, `moodleId`)
     - Model metadata (`model`, `models`, `modelsCount`)
     - Daily quota details (`quota`, `quotaUsed`, `quotaLimit`, `resets_after`, `quotaResetsAfter`, `resets_at`, `quotaDetails`)
     - Protocol and version info (`version: "2.13.1"`, `schema_layer: 1`, `layer: 1`)
   - In the normal cycle, the client makes **EXACTLY ONE** request to the gateway per cycle (`GET /mse/v1/me`). Redundant `/health` probe calls during regular usage are eliminated (probe is reserved solely for manual URL entry).

4. **Single Status Row in UI & Journal**
   - Eliminated simultaneous OK and FAIL entries in the network log and UI settings.
   - The outcome of the check cycle is reported as a single concise line: `key accepted · N ms` (`{status} · {ping}`).
   - Settings view renders exactly one status dot and text line.

5. **Instant Cache Display with Quiet Background Sync**
   - `cachedCheck()` retrieves stored check results (including model and quota) from `mse.cache.gw_check`.
   - On popover open (`openPop()`), the cached state is rendered instantly without waiting for network roundtrips.
   - The background check executes quietly in the background without UI flashing.

## Verification & Acceptance

- **Automated WebKit / Stay Emulator Tests** (`tests/gateway_fetches_ios.test.js`):
  1. Concurrency test: Intercepts all gateway fetches and verifies `maxInFlight === 1`.
  2. Retry test: Simulates first-attempt `TypeError: Load failed`, verifies 500ms delay, and asserts retry success.
  3. Single-request cycle test: Verifies composite `/mse/v1/me` response structure and asserts that the client makes exactly 1 gateway request per cycle.
  4. UI test: Verifies single status row format (`key accepted · N ms`) and instant cached model/quota rendering.
- **Full Test Suite**: All existing test suites pass (`npm test`, `tests/onefile.test.js`, `tests/quota_endpoint.test.js`, `tests/model_chip.test.js`, `tests/b1_address.test.js`, bot tests).
- **Audit**: `python3 scripts/audit.py --strict` returns 0 hits (clean across all files, verified x3).
- **Artifacts**: One-file user script `Storage/artifacts/mse.user.js` built and repacked for version 2.13.1.
- **Storage/get.sh**: Verified present and intact in both repository and delivery archive.
