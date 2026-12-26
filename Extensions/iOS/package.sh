#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
python3 - <<'PY'
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json

manifest_path = Path("manifest.json")
if manifest_path.is_symlink() or not manifest_path.is_file():
    raise SystemExit("Missing or nonregular MSE manifest")
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
icons = manifest["icons"]
if not icons or any(not size.isdecimal() or path != f"icons/icon-{size}.png" for size, path in icons.items()):
    raise SystemExit("Expected local MSE icon paths in manifest.json")
members = ["manifest.json", "mse.user.js", *(icons[size] for size in sorted(icons, key=int))]
if Path("icons").is_symlink() or any(Path(name).is_symlink() or not Path(name).is_file() for name in members):
    raise SystemExit("Missing or nonregular MSE package input")
if manifest.get("manifest_version") != 2:
    raise SystemExit("Expected a Manifest V2 payload")
scripts = manifest.get("content_scripts", [])
js = {name for script in scripts for name in script.get("js", [])}
css = {name for script in scripts for name in script.get("css", [])}
if len(scripts) != 1 or scripts[0].get("js") != ["mse.user.js"] or css or scripts[0].get("run_at") != "document_end" or not scripts[0].get("matches"):
    raise SystemExit("Manifest content scripts do not match the iOS payload")
if any(name in manifest for name in ("background", "browser_action", "action", "options_ui")):
    raise SystemExit("The iOS payload does not contain a background script or extension pages")
if not (js | set(icons.values())) <= set(members):
    raise SystemExit("Manifest references an unpackaged resource")

out = Path("mse-ios-manifest.zip")
with TemporaryDirectory(dir=".") as temp:
    archive = Path(temp) / out.name
    with ZipFile(archive, "w") as bundle:
        for name in members:
            item = ZipInfo(name)
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            bundle.writestr(item, Path(name).read_bytes(), compress_type=ZIP_DEFLATED)
    archive.replace(out)
print(f"Created {out} (manifest payload, not a signed app)")
PY
