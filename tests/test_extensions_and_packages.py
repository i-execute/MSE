import json
import shutil
import subprocess
from pathlib import Path
from zipfile import ZipFile

import pytest
from test_core_extension_pages import build_packages, check_packages

ROOT = Path(__file__).resolve().parents[1]
EXT_DIR = ROOT / "Extensions"


@pytest.fixture(scope="module")
def packaged(tmp_path_factory):
    return build_packages(tmp_path_factory.mktemp("mse-packages"))


@pytest.mark.parametrize("platform", ["Desktop", "Android", "iOS"])
def test_platform_manifest_and_payload(packaged, platform):
    with ZipFile(packaged[platform]) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        tracked = json.loads((EXT_DIR / platform / "manifest.json").read_text())
        assert manifest == tracked
        assert manifest["version"] == json.loads((ROOT / "package.json").read_text())["version"]
        scripts = {name for entry in manifest["content_scripts"] for name in entry.get("js", [])}
        assert scripts
        for name in scripts:
            assert archive.read(name) == (EXT_DIR / platform / name).read_bytes()
        if platform == "iOS":
            assert "mse.user.js" in scripts and "popup.html" not in archive.namelist()
        else:
            assert {"background.js", "content.js", "popup.html"} <= set(archive.namelist())
            assert "theme.css" not in archive.namelist()
            assert all(not entry.get("css") for entry in manifest["content_scripts"])


def test_packaging_contract(packaged):
    check_packages(packaged)


def test_theme_css_monochrome_consistency():
    src_theme = (EXT_DIR / "src" / "theme.css").read_text(encoding="utf-8")
    desk_theme = (EXT_DIR / "Desktop" / "theme.css").read_text(encoding="utf-8")
    andr_theme = (EXT_DIR / "Android" / "theme.css").read_text(encoding="utf-8")
    assert src_theme == desk_theme == andr_theme
    assert "#38bdf8" not in src_theme


@pytest.mark.parametrize("platform", ["Desktop", "Android", "iOS"])
def test_rejects_missing_manifest_entrypoint_without_replacing_archive(tmp_path, platform):
    folder = tmp_path / platform
    shutil.copytree(EXT_DIR / platform, folder, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
    subprocess.run(["bash", "package.sh"], cwd=folder, check=True, capture_output=True)
    outputs = {path.name: path.read_bytes() for path in folder.glob("mse-*") if path.suffix in (".zip", ".xpi")}
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["content_scripts"][0]["js"] = ["missing-fixture.js"]
    manifest_path.write_text(json.dumps(manifest))
    result = subprocess.run(["bash", "package.sh"], cwd=folder, capture_output=True, text=True)
    assert result.returncode != 0
    assert "Manifest content scripts" in result.stderr
    assert {name: (folder / name).read_bytes() for name in outputs} == outputs


@pytest.mark.parametrize("platform", ["Desktop", "Android"])
@pytest.mark.parametrize("invalid", ['<script src="missing-fixture.js"></script>', '<script>void 0</script>', '<img src="icons/missing-fixture.svg">'])
def test_rejects_unpackaged_page_dependencies(tmp_path, platform, invalid):
    folder = tmp_path / platform
    shutil.copytree(EXT_DIR / platform, folder, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
    page = folder / "popup.html"
    page.write_text(page.read_text().replace("</body>", invalid + "</body>"))
    result = subprocess.run(["bash", "package.sh"], cwd=folder, capture_output=True, text=True)
    assert result.returncode != 0
    assert not list(folder.glob("mse-*.zip"))
    assert not list(folder.glob("mse-*.xpi"))


def test_desktop_manifest_launch_permissions_and_order(packaged):
    with ZipFile(packaged["Desktop"]) as z:
        manifest = json.loads(z.read("manifest.json"))
        assert manifest["content_scripts"][0]["js"] == ["content.js", "launcher.js"]
        assert z.read("launcher.js") == (EXT_DIR / "Desktop" / "launcher.js").read_bytes()
        assert set(manifest["permissions"]) == {"storage", "activeTab", "contextMenus", "*://*/*mod/quiz/*", "*://*/*my/*", "*://*/*course/*"}
        assert "host_permissions" not in manifest
        assert "externally_connectable" not in manifest


@pytest.mark.parametrize("platform", ["Desktop", "Android"])
def test_rejects_global_theme_injection(tmp_path, platform):
    folder = tmp_path / platform
    shutil.copytree(EXT_DIR / platform, folder, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["content_scripts"][0]["css"] = ["theme.css"]
    manifest_path.write_text(json.dumps(manifest))
    result = subprocess.run(["bash", "package.sh"], cwd=folder, capture_output=True, text=True)
    assert result.returncode != 0
    assert "Manifest content scripts" in result.stderr


@pytest.mark.parametrize("platform, field, invalid", [
    ("Desktop", "background", {"scripts": ["missing-fixture.js"]}),
    ("Android", "browser_action", {"default_popup": "missing-fixture.html"}),
    ("Desktop", "options_ui", {"page": "missing-fixture.html"}),
    ("iOS", "background", {"scripts": ["missing-fixture.js"]}),
])
def test_rejects_invalid_manifest_page_or_background(tmp_path, platform, field, invalid):
    folder = tmp_path / platform
    shutil.copytree(EXT_DIR / platform, folder, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest[field] = invalid
    manifest_path.write_text(json.dumps(manifest))
    result = subprocess.run(["bash", "package.sh"], cwd=folder, capture_output=True, text=True)
    assert result.returncode != 0
    assert not list(folder.glob("mse-*.zip"))


@pytest.mark.parametrize("platform", ["Desktop", "Android", "iOS"])
def test_rejects_symlink_manifest_before_packaging(tmp_path, platform):
    folder = tmp_path / platform
    shutil.copytree(EXT_DIR / platform, folder, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
    manifest_path = folder / "manifest.json"
    fixture = tmp_path / "manifest-fixture.json"
    manifest_path.rename(fixture)
    manifest_path.symlink_to(fixture)
    result = subprocess.run(["bash", "package.sh"], cwd=folder, capture_output=True, text=True)
    assert result.returncode != 0
    assert "nonregular MSE manifest" in result.stderr
    assert not list(folder.glob("mse-*.zip"))
