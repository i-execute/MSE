# MSE Desktop (Firefox & Chromium)

Native WebExtension build of the **Medical Student Extension (MSE)** for Firefox Desktop, Google Chrome, Brave, and Microsoft Edge.

---

## Features

- **Cross-Browser WebExtension**: Works natively in Firefox Desktop (`.xpi` / temporary add-on) and Chromium browsers (via Unpacked Extension).
- **Keyboard Shortcuts**:
  - `Alt+M`: Quick popup for checking gateway health and status.
  - `Ctrl+Shift+U` (or `Cmd+Shift+U` on macOS): Toggle floating MSE answer panel.
- **Context Menu Integration**: Right-click any selected text on Moodle and click `"Ask MSE AI"` to query the upstream model.
- **Preferences & Options Page**: Dedicated interface for configuring gateway endpoints, dark/light themes, and shortcut behaviors.
- **Floating HUD & Pill**: Non-intrusive floating pill that docks cleanly to any screen corner.

---

## Installation

### Firefox Desktop

1. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `Extensions/Desktop/manifest.json` (or install `mse-desktop.xpi`).
4. The MSE icon will appear in your browser toolbar.

### Google Chrome / Brave / Edge

1. Navigate to `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked**.
4. Select the `Extensions/Desktop` folder.

---

## Configuration

1. Click the **MSE Desktop** icon in your toolbar or open the extension **Options**.
2. Enter your **Gateway Host** (`https://<node>.<tailnet>.ts.net` or `http://127.0.0.1:34851`).
3. Click **Check** to verify connectivity.
4. Navigate to any Moodle quiz page; the floating MSE pill will appear in the bottom-right corner.

---

## Packaging

```bash
chmod +x package.sh
./package.sh
```
Produces:
- `mse-desktop.xpi`
- `mse-desktop.zip`
