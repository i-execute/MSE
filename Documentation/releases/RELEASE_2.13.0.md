# MSE 2.13.0 Release Notes

MSE 2.13.0 introduces 9 major architectural milestones across the extension UI, server router, TUI management center, and Telegram administration bot.

---

## What's New in MSE 2.13.0

### 1. Multi-Answer AI UI Selection
- **Seamless multi-choice workflows:** All AI-recommended options are rendered and highlighted simultaneously.
- **Persistent popover:** Popover remains open while user clicks options, allowing smooth selection of all answers.
- **Direct form integration:** Tapping an option immediately updates the underlying Moodle form controls (checkboxes/radios) and triggers change events.
- **Enhanced visual feedback:** Clicked items light up with brighter illumination (`.lit` / `.applied`) confirming the action.

### 2. Agent Status Bar Overhaul & Hotaru Glow System
- **Subtle flowing light aura:** Removed harsh outlines; status bar features a delicate ambient glow (`agent-aura`) without layout shifts or element collisions.
- **Specialized action icons:** Replaced blinking indicator with 3 distinct state icons:
  - **Brain:** Model reasoning and inference phase;
  - **Eye:** Vision and image examination phase;
  - **Pencil:** Response generation and answer composition phase.
- **Shimmering text:** Smooth flowing shimmer gradient (`agent-shimmer`) applied across all 3 action labels.
- **Hotaru physics:** Integrated multi-layered glow tokens and press physics (`press-light`, `press-ink`).

### 3. Daily Quota API Endpoint & 00:00 UTC Reset
- **Dedicated endpoint:** Added `GET /mse/v1/quota` returning `quotaLimit`, `quotaUsed`, `quotaRemaining`, and `resetsAt` (next 00:00 UTC).
- **Settings UI display:** Card renders remaining quota and formatted countdown: `quota: X/Y` and `resets after Xh Ym`.

### 4. Comprehensive Documentation Suite
Added complete cross-platform guides in `Storage/Documentation/`:
- `ios_ru.md` & `ios_en.md`: Apple Safari + Stay installation;
- `android_ru.md` & `android_en.md`: Firefox + Violentmonkey / Kiwi setup;
- `desktop_ru.md` & `desktop_en.md`: Chrome/Edge/Firefox + Tampermonkey;
- `README_RU.md`: Comprehensive Russian overview;
- `layer.md`: Detailed architecture and data-flow map of extension layers.

### 5. AI Proxy Audit & Clean Up
- Excised unnecessary `AI_PROXY` clutter from MSE server setup and settings.
- MSE Gateway connects directly to the local upstream OpenAI-compatible backend (`127.0.0.1:$MSE_UPSTREAM_PORT`), keeping the stack focused and reliable.

### 6. TUI Streamlining & Audit
- Resolved duplicate function definitions in `Server/stack/mse_setup.py`.
- Consolidated main menu into 6 clean, non-redundant options: Health, Gateway Domain, Install, Services, Settings, and Uninstall.

### 7. Gateway Domain TUI Menu (Cloudflared & Tailscale)
- Dedicated TUI item for selecting public tunnel provider.
- **Cloudflared:** Automatically downloads latest release from GitHub with pinned fallback, brings up quick tunnel, and alerts Telegram bot owner on URL change.
- **Tailscale:** Configures Tailscale Funnel, prompting for auth key on demand without forcing it during initial installation.

### 8. Telegram Bot Notifications & Configurable Alerts
- **Interactive applicant cards:** Device connection requests include inline `[Принять]` (Approve) and `[Отклонить]` (Decline) buttons.
- **Configurable milestone notifications:** Notifies owner every N requests (default 20), editable inline directly in bot configuration.

### 9. Resilient Error Handling (429 & 5xx)
- Status 429 and server errors are logged into the extension journal.
- UI renders warning with automatic 5-second countdown autoreconnect under the agent button.

---

## Verification
- WebKit Playwright acceptance suites: 100% passed.
- Server router and gateway suites: 100% passed.
- Telegram bot selftests and notification tests: 100% passed.
- Strict zero-fingerprint audit (`python3 scripts/audit.py --strict`): 0 hits across all files.
