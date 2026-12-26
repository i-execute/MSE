# MSE Relay CORE

`reference/01-relay-core.svg` is the approved first Relay master, identical to the supplied preview source
(SHA-256 `0da8e4ae53853ea7c12d2b77cb4eddcfcba8ea8dff445a5907d3836dfdb1fefa`).
The white MSE lettering stays upright. Two rails close, flash, open, and rotate 180°
clockwise. The original 1.8 s file is retained for provenance only, not packaged at runtime.
The runtime `core.svg` has the requested faster **1.25 s** period, with a brief
contact peak and a continuous 337.5 ms falloff back to its ordinary glow. Only
the timing and five local light keyframes differ; no paint is applied to the
page. Geometry, static lettering, rotation, SVG filters and viewBox are unchanged. The source disables all motion when reduced
motion is requested. Mount it as an external image, or namespace IDs when inlining
multiple copies.

| Asset | Use |
| --- | --- |
| `core-idle.svg` | Quiet, continuously moving identity for visible ordinary UI: 5.4 s per cycle and one-quarter the original master’s glow opacity. |
| `core.svg` | Brighter 1.25 s motion with a fading local pulse while a real request, load or thinking operation is pending. |
| `core-static.svg` | Transparent white mark for reduced motion, unavailable artwork, or a non-animated format. Same paths and viewBox as the master, without animation, bloom or IDs. Use a dark container. |
| `core-icon-{16,32,48,96,128,256,512}.png` | Static white mark on a rounded black plate. Works against either browser theme. |
| `favicon.ico` | Real multi-resolution icon containing the 16, 32 and 48 px PNG masters. |

Use the slow version when a visible mascot is at rest, the approved fast version
while work is pending, and return to slow after success or failure. For reduced
motion use `core-static.svg`; the two animated files also disable their own
animations under `prefers-reduced-motion`. Keep native app icons, bookmarks and
favicons static. Both motion variants have identical SVG geometry, filters,
viewport and white contour; the distinction is pace and local light, not a
page background effect. Avoid animating hidden or duplicate marks.

PNG files use the exact rail and lettering centerlines in a tighter, unchanging
viewport. Strokes have a minimum optical weight. Only at 16 px are the three
original glyph paths individually fitted to the pixel grid, so their stems and
counters do not merge. No font or external image is required.

## Verification and regeneration

All web, extension and server assets are checked in. Shipping, starting the
gateway, and opening the UI require **no image tools**.

For portable checks use Python and Pillow; verified with Python 3.13/Pillow
11.1.0 and Python 3.12/Pillow 13.0.0. No Inkscape is needed:

```sh
python3 Storage/branding/verify.py
```

To re-export after an explicitly approved master change, add Inkscape 1.4
(reference build: Debian 13, Linux x86_64, Cairo 1.18.4). The distribution's
`inkscape` and `python3-pil` are sufficient; PIP and Node aren't required.
The same 36 output files regenerate byte-for-byte both with the system
Python 3.13/Pillow 11.1.0 and Python 3.12/Pillow 13.0.0. No network or browser
is used. The renderer uses a temporary profile, 8× supersampling and Lanczos
downsampling; SVGs, PNGs, and ICO bytes contain no timestamp.

```sh
python3 Storage/branding/generate.py
python3 Storage/branding/generate.py --check
```

The check regenerates in memory and compares exact bytes without writing. Use the
same Inkscape/Cairo, Pillow and compression toolchain for byte-level checks.
`verify.py` checks packaged byte parity, icon contrast, geometry, and the approved
source hash independently of the rasterizer.

Generation updates the existing Desktop and Android manifest icon paths, plus
`icons/core.svg`, `icons/core-idle.svg` and `icons/core-static.svg` for their packaged HTML. Their
`package.sh` includes the declared icon assets in ZIP and XPI. The iOS Web
Extension's manifest points to the same static PNGs under `Extensions/iOS/icons/`;
when distributing the manifest, keep this directory with it. The standalone
Safari userscript path does not depend on these files. Server copies live in
`Server/bot/web/{core.svg,core-idle.svg,core-static.svg,favicon.ico}` and are generated from
the same sources. `bash Extensions/iOS/package.sh` builds the deterministic
`mse-ios-manifest.zip` WebExtension source payload, not a signed iOS application.

The in-page extension shell and debug UI remain self-contained. After changing
the approved artwork, update their inline source and all three platform payloads
from these canonical files:

```sh
python3 Extensions/tools/sync-core-shell.py
python3 Extensions/tools/sync-core-shell.py --check
node --test tests/core_shell_branding.test.js
```

This step preserves the approved paths and motion while isolating fragment IDs
for simultaneous on-page instances. Neither shell depends on a hosted logo.
