# MSE for iOS / iPadOS / macOS

Userscript and extension instructions for Apple Safari and Orion Browser on iOS, iPadOS, and macOS.

---

## Requirements

- **Safari** with either [Stay for Safari](https://github.com/shenrui333/stay-for-safari) or the open-source [Userscripts](https://github.com/quoid/userscripts) extension (available in the App Store).
- Or **Orion Browser** (built-in userscript and WebExtension support).
- Gateway URL provided by your administrator (e.g. `https://<node>.<tailnet>.ts.net`).

---

## Installation via Stay for Safari

1. Install **Stay** from the iOS App Store.
2. Enable Stay in **Settings -> Safari -> Extensions**.
3. Open Stay -> tap **+** -> **Import from file / URL** -> select `mse.user.js` (from `Extensions/iOS/mse.user.js` or `Storage/artifacts/mse.user.js`).
4. Ensure domain access is granted for your university Moodle domain (or set to `*`).
5. Open Moodle in Safari; the floating **MSE pill** will appear in the bottom-right corner.

---

## Installation via Userscripts App (Safari)

1. Install **Userscripts** from the iOS App Store.
2. Enable Userscripts in Safari extensions settings and assign a working folder in the Files app.
3. Place `mse.user.js` into that designated folder.
4. Open your Moodle portal in Safari and verify that the MSE script is active.

---

## Installation in Orion Browser (iOS)

1. Open **Orion Browser** on iOS.
2. Tap the menu `···` -> **Settings** -> **Userscripts**.
3. Tap **+ Add Userscript** and paste the contents of `mse.user.js` or upload the file.
4. Save and reload your Moodle quiz page.

---

## Initial Setup & Device Binding

1. Tap the floating **MSE pill** to open the panel.
2. Tap the **Info (`i`)** icon -> **Gateway** tab.
3. Enter your Gateway URL and tap **Check Connection**.
4. Tap **Bind to my ID**; your Moodle ID and full name are read directly from the page.
5. Once your administrator approves your ID, AI hints and solver features become active.

---

## Troubleshooting

| Issue | Resolution |
|---|---|
| No user ID detected | Navigate to `/my` once; MSE will store your ID locally |
| Connection failed (`HTTP 502/503`) | Verify Tailscale Funnel status on the server (`mse-tunnel.sh doctor`) |
| Key revoked / not accepted | Ask server administrator to approve your Moodle ID in the management bot |
