#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
python3 - android <<'PYTHON'
from pathlib import Path
from html.parser import HTMLParser
from shutil import copyfile
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json
import sys

platform = sys.argv[1]
members = ["manifest.json", "background.js", "content.js", "core-ui.js", "popup.html", "popup.js", "popup.css"]
if platform == "desktop":
    members.extend(["options.html", "options.js", "options.css", "launcher.js"])
members.extend(["icons/core.svg", "icons/core-idle.svg", "icons/core-static.svg"])
manifest_path = Path("manifest.json")
if manifest_path.is_symlink() or not manifest_path.is_file():
    raise SystemExit("Missing or nonregular MSE manifest")
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
icons = manifest["icons"]
if not icons or any(not size.isdecimal() or path != f"icons/icon-{size}.png" for size, path in icons.items()):
    raise SystemExit("Expected local MSE icon paths in manifest.json")
members.extend(icons[size] for size in sorted(icons, key=int))
if Path("icons").is_symlink() or any(Path(name).is_symlink() or not Path(name).is_file() for name in members):
    raise SystemExit("Missing or nonregular MSE package input")

if manifest.get("manifest_version") != 2:
    raise SystemExit("Expected a Manifest V2 payload")
scripts = manifest.get("content_scripts", [])
js = {name for script in scripts for name in script.get("js", [])}
css = {name for script in scripts for name in script.get("css", [])}
expected_js = ["content.js", "launcher.js"] if platform == "desktop" else ["content.js"]
if len(scripts) != 1 or scripts[0].get("js") != expected_js or css or scripts[0].get("run_at") != "document_end" or not scripts[0].get("matches"):
    raise SystemExit("Manifest content scripts do not match the platform entry points")
background = manifest.get("background", {}).get("scripts", [])
action = manifest.get("browser_action", {})
if background != ["background.js"] or action.get("default_popup") != "popup.html" or action.get("default_icon") != icons:
    raise SystemExit("Manifest background, popup or icon reference is invalid")
options = manifest.get("options_ui", {}).get("page")
if options != ("options.html" if platform == "desktop" else None):
    raise SystemExit("Manifest settings page reference is invalid")
references = js | css | set(background) | set(icons.values()) | {action["default_popup"]}
if options:
    references.add(options)

class Resources(HTMLParser):
    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if any(name.startswith("on") for name in attrs) or any(str(value).strip().lower().startswith("javascript:") for value in attrs.values()):
            raise SystemExit("Extension HTML contains an inline handler")
        if tag == "script":
            if not attrs.get("src"):
                raise SystemExit("Extension HTML contains an inline script")
            references.add(attrs["src"])
        elif tag == "link" and set(attrs.get("rel", "").split()) & {"stylesheet", "icon"}:
            references.add(attrs.get("href"))
        elif tag == "img":
            references.add(attrs.get("src"))
        if "srcset" in attrs:
            references.update(candidate.strip().split()[0] for candidate in attrs["srcset"].split(",") if candidate.strip())

for page in ("popup.html", "options.html") if platform == "desktop" else ("popup.html",):
    Resources().feed(Path(page).read_text(encoding="utf-8"))
if not references <= set(members):
    raise SystemExit("Manifest or HTML references an unpackaged resource")

archive = Path(f"mse-{platform}.zip")
xpi = archive.with_suffix(".xpi")
with TemporaryDirectory(dir=".") as temp:
    staged = Path(temp) / archive.name
    with ZipFile(staged, "w") as bundle:
        for name in members:
            item = ZipInfo(name)
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            bundle.writestr(item, Path(name).read_bytes(), compress_type=ZIP_DEFLATED)
    copyfile(staged, Path(temp) / xpi.name)
    staged.replace(archive)
    (Path(temp) / xpi.name).replace(xpi)
print(f"Created {archive} and {xpi}")
PYTHON
