# MSE Extensions

This directory contains client extensions and userscripts for the Medical Student Extension (MSE) platform, providing automated quiz navigation, question parsing, and AI answer suggestions for Moodle.

---

## Directory Layout

- **`Android/`**: Native Firefox for Android WebExtension (`manifest.json`, `content.js`, touch-friendly popup, icons, `.xpi` packager).
- **`Desktop/`**: Firefox Desktop & Chromium WebExtension (`manifest.json`, `options.html`, keyboard shortcuts, context menu solver, icons, `.xpi` packager).
- **`iOS/`**: Safari & Orion userscript (`mse.user.js`), manifest, and configuration guides for Stay / Userscripts.
- **`src/`**: Shared core JavaScript modules:
  - `mse-bridge.js`: SSE streaming client and AI Gateway communication.
  - `mse-ui.js`: Draggable floating pill, Hotaru monochrome panel, drawer, and HUD.
  - `mse-auth.js`: Device registration and Moodle user identity extraction.
  - `runtime.js`: Client runtime and event loop.
  - `debug.js`: Network packet sniffer and audit inspector.
  - `theme.css`: Responsive monochrome dark glass CSS design system.
- **`tools/`**: Build and repackaging scripts (`build-mse.js`, `repack-artifact.js`, `sanitize.js`).

---

## Supported Platforms

| Platform | Format | Recommended Target |
|---|---|---|
| **Android** | WebExtension (`.xpi` / `.zip`) | Firefox for Android / Firefox Nightly |
| **Desktop** | WebExtension (`.xpi` / Unpacked) | Firefox Desktop, Google Chrome, Brave, Edge |
| **iOS / iPadOS** | Userscript (`.user.js`) | Safari (via Stay or Userscripts) / Orion Mobile |
| **macOS** | Userscript / WebExtension | Safari, Firefox, Orion, Chrome |

---

## Building All Extensions

```bash
# Package Android extension
cd Extensions/Android && ./package.sh

# Package Desktop extension
cd Extensions/Desktop && ./package.sh
```
