# MSE for Firefox Android

Native WebExtension build of the **Medical Student Extension (MSE)** optimized for Firefox for Android.

---

## Features

- **Native WebExtension**: Runs directly in Firefox for Android without third-party userscript managers.
- **Touch-Friendly Controls**: Large hit areas, floating draggable pill, swipe-dismissible answer sheets.
- **Zero Fingerprints**: No telemetry, no third-party tracking, strict client privacy.
- **Direct Gateway Integration**: Communicates directly with your private MSE Gateway or Router via Tailscale Funnel.

---

## Installation Guide

### Method A: Direct Sideloading in Firefox Nightly / Developer Edition

1. Open **Firefox Nightly** on Android.
2. Tap `⋮` (menu) -> **Settings** -> **About Firefox Nightly**.
3. Tap the Firefox logo 5 times to enable **Developer Options**.
4. Return to Settings -> **Custom Add-on collection** (or use `about:debugging` from USB).
5. Alternatively, open `about:config` and install via local `.xpi` file (`mse-android.xpi`).

### Method B: Via Add-on Debugging (Local Development)

1. Connect your Android device via USB with ADB debugging enabled.
2. On your desktop, open Firefox and navigate to `about:debugging#/setup`.
3. Select your Android device, find Firefox, and click **Load Temporary Add-on**.
4. Select `Extensions/Android/manifest.json`.

---

## Quick Configuration

1. Open Moodle in Firefox Android (e.g. your university portal or quiz attempt).
2. Tap the **MSE pill** in the bottom-right corner (or open the MSE extension popup from the browser menu).
3. Tap **Info (`i`)** -> **Gateway** tab.
4. Enter your gateway URL: `https://<node>.<tailnet>.ts.net` (or local development address).
5. Tap **Check** -> **Bind to my ID**.
6. Once approved by the gateway owner, quiz answers and AI hints will load automatically.

---

## Building

To build the distributable `.xpi` and `.zip` archives:
```bash
chmod +x package.sh
./package.sh
```
Outputs:
- `mse-android.xpi`
- `mse-android.zip`
