import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXT_DIR = ROOT / "Extensions"


def test_ios_extension():
    ios_manifest = json.loads((EXT_DIR / "iOS" / "manifest.json").read_text(encoding="utf-8"))
    assert ios_manifest.get("version") == "2.19.1"
    assert (EXT_DIR / "iOS" / "mse.user.js").is_file()
    user_js = (EXT_DIR / "iOS" / "mse.user.js").read_text(encoding="utf-8")
    assert "@version      2.19.1" in user_js


def test_desktop_extension():
    manifest_path = EXT_DIR / "Desktop" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest.get("version") == "2.19.1"

    zip_path = EXT_DIR / "Desktop" / "mse-desktop.zip"
    xpi_path = EXT_DIR / "Desktop" / "mse-desktop.xpi"
    assert zip_path.is_file(), "mse-desktop.zip must exist"
    assert xpi_path.is_file(), "mse-desktop.xpi must exist"

    with zipfile.ZipFile(zip_path, "r") as z:
        names = z.namelist()
        for required in ("manifest.json", "background.js", "content.js", "theme.css", "popup.html"):
            assert required in names, f"{required} missing in desktop package"


def test_android_extension():
    manifest_path = EXT_DIR / "Android" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest.get("version") == "2.19.1"

    zip_path = EXT_DIR / "Android" / "mse-android.zip"
    xpi_path = EXT_DIR / "Android" / "mse-android.xpi"
    assert zip_path.is_file(), "mse-android.zip must exist"
    assert xpi_path.is_file(), "mse-android.xpi must exist"

    with zipfile.ZipFile(zip_path, "r") as z:
        names = z.namelist()
        for required in ("manifest.json", "background.js", "content.js", "theme.css", "popup.html"):
            assert required in names, f"{required} missing in android package"


def test_theme_css_monochrome_consistency():
    src_theme = (EXT_DIR / "src" / "theme.css").read_text(encoding="utf-8")
    desk_theme = (EXT_DIR / "Desktop" / "theme.css").read_text(encoding="utf-8")
    andr_theme = (EXT_DIR / "Android" / "theme.css").read_text(encoding="utf-8")

    assert src_theme == desk_theme, "Desktop theme.css must match src/theme.css"
    assert src_theme == andr_theme, "Android theme.css must match src/theme.css"
    assert "#38bdf8" not in src_theme, "Neon blue forbidden in monochrome theme"
