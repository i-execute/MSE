import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
APPROVED = "0da8e4ae53853ea7c12d2b77cb4eddcfcba8ea8dff445a5907d3836dfdb1fefa"
BUSY = "d5afa340052cdeda17a1429d1668527539a4f099701147ad1b22ebce60f98b68"
NS = {"s": "http://www.w3.org/2000/svg"}
SIZES = (16, 32, 48, 96, 128, 256, 512)


class CoreBrandQA(unittest.TestCase):
    @property
    def brand(self):
        return ROOT / "Storage/branding"

    def test_animation_is_the_approved_original(self):
        source = (self.brand / "reference/01-relay-core.svg").read_bytes()
        busy = (self.brand / "core.svg").read_bytes()
        self.assertEqual(hashlib.sha256(source).hexdigest(), APPROVED, "Approved 01 Relay CORE preserved")
        self.assertEqual(hashlib.sha256(busy).hexdigest(), BUSY, "Latest user-approved active pulse")
        for current in (busy, (self.brand / "core-idle.svg").read_bytes()):
            self.assertEqual([p.get("d") for p in ET.fromstring(source).findall(".//s:path", NS)],
                             [p.get("d") for p in ET.fromstring(current).findall(".//s:path", NS)])

    def test_static_paths_match_original_and_have_no_active_content(self):
        original = ET.parse(self.brand / "core.svg").getroot()
        static = ET.parse(self.brand / "core-static.svg").getroot()
        self.assertEqual(static.get("viewBox"), original.get("viewBox"))
        allowed = {"svg", "g", "path", "title", "desc"}
        for node in static.iter():
            self.assertIn(node.tag.split("}")[-1], allowed)
            for attr, value in node.attrib.items():
                self.assertFalse(attr.startswith("on") or "url(" in value or "href" in attr)
        static_paths = {p.get("d"): p for p in static.findall(".//s:path", NS)}
        for part in ("upper", "lower", "lettering"):
            ref = original.find(f".//s:path[@id='r01-{part}']", NS)
            self.assertIn(ref.get("d"), static_paths)
            if part == "lettering":
                for attr in ("stroke-width", "stroke-linejoin", "stroke-linecap"):
                    self.assertEqual(static_paths[ref.get("d")].get(attr), ref.get(attr))
        self.assertEqual(len(static_paths), 3)
        self.assertTrue(static.get("aria-label") or static.findtext("s:title", namespaces=NS))

    def test_all_icon_pixels_are_monochrome_and_not_blank(self):
        for size in SIZES:
            with self.subTest(size=size), Image.open(self.brand / f"core-icon-{size}.png") as im:
                self.assertEqual(im.size, (size, size))
                self.assertEqual(im.format, "PNG")
                r, g, b, a = im.convert("RGBA").split()
                for other in (g, b):
                    self.assertIsNone(ImageChops.multiply(ImageChops.difference(r, other), a).getbbox())
                composite = ImageChops.multiply(r, a)
                contrast = composite.getextrema()
                self.assertGreater(contrast[1] - contrast[0], 95)
                bbox = composite.getbbox()
                self.assertGreaterEqual(bbox[2] - bbox[0], size * .5)
                self.assertGreaterEqual(bbox[3] - bbox[1], size * .5)

    def test_favicon_matches_canonical_rasters(self):
        with Image.open(self.brand / "favicon.ico") as im:
            self.assertTrue({(16, 16), (32, 32)}.issubset(im.ico.sizes()))
            for size in im.ico.sizes():
                img = im.ico.getimage(size).convert("RGBA")
                with Image.open(self.brand / f"core-icon-{size[0]}.png") as ref:
                    self.assertEqual(img.tobytes(), ref.convert("RGBA").tobytes())

    def test_server_and_telegram_assets_are_exact_and_local(self):
        web = ROOT / "Server/bot/web"
        for name in ("core.svg", "core-idle.svg", "core-static.svg", "favicon.ico"):
            self.assertEqual((web / name).read_bytes(), (self.brand / name).read_bytes())
        page = (web / "index.html").read_text()
        self.assertIn('src="core-static.svg"', page)
        self.assertIn('href="favicon.ico"', page)
        self.assertNotIn("Storage/branding/", page)

    def test_manifests_keep_expected_permissions_and_entrypoints(self):
        expected = {"storage", "*://*/*mod/quiz/*", "*://*/*my/*", "*://*/*course/*"}
        for platform in ("Desktop", "Android", "iOS"):
            with self.subTest(platform=platform):
                manifest = json.loads((ROOT / f"Extensions/{platform}/manifest.json").read_text())
                extras = {"activeTab"} if platform != "iOS" else set()
                if platform == "Desktop":
                    extras.add("contextMenus")
                self.assertEqual(set(manifest["permissions"]), expected | extras)
                self.assertNotIn("host_permissions", manifest)
                self.assertNotIn("externally_connectable", manifest)
                self.assertEqual(manifest["manifest_version"], 2)
                self.assertEqual(manifest["content_scripts"][0]["js"],
                                 {"Desktop": ["content.js", "launcher.js"], "Android": ["content.js"], "iOS": ["mse.user.js"]}[platform])

    def test_browser_archives_include_exact_assets_and_wired_pages(self):
        for platform in ("Desktop", "Android"):
            with self.subTest(platform=platform), tempfile.TemporaryDirectory() as work:
                source = ROOT / "Extensions" / platform
                tree = Path(work) / platform
                shutil.copytree(source, tree, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
                subprocess.run(["bash", "package.sh"], cwd=tree, check=True, stdout=subprocess.DEVNULL)
                prefix = tree / f"mse-{platform.lower()}"
                self.assertEqual(prefix.with_suffix(".zip").read_bytes(), prefix.with_suffix(".xpi").read_bytes())
                with zipfile.ZipFile(prefix.with_suffix(".zip")) as pkg:
                    self.assertIsNone(pkg.testzip())
                    manifest = json.loads(pkg.read("manifest.json"))
                    names = set(pkg.namelist())
                    for name in names:
                        if not name.endswith("/"):
                            self.assertEqual(pkg.read(name), (source / name).read_bytes(), name)
                    for size, name in manifest["icons"].items():
                        self.assertEqual(pkg.read(name), (self.brand / f"core-icon-{size}.png").read_bytes())
                    for size, name in manifest["browser_action"]["default_icon"].items():
                        self.assertEqual(pkg.read(name), (self.brand / f"core-icon-{size}.png").read_bytes())
                    for name in ("core.svg", "core-idle.svg", "core-static.svg"):
                        self.assertEqual(pkg.read("icons/" + name), (self.brand / name).read_bytes())
                    for name in (manifest["browser_action"]["default_popup"], manifest.get("options_ui", {}).get("page")):
                        if name:
                            page = pkg.read(name).decode()
                            self.assertIn("icons/core", page, name)
                    for entry in manifest["content_scripts"]:
                        for name in entry.get("js", []) + entry.get("css", []):
                            self.assertIn(name, names)

    def test_all_injected_clients_ship_fixed_core_letter_geometry(self):
        original = ET.parse(self.brand / "core.svg")
        lettering = original.find(".//s:path[@id='r01-lettering']", NS).get("d")
        for file in ("Desktop/content.js", "Android/content.js", "iOS/mse.user.js"):
            with self.subTest(file=file):
                data = (ROOT / "Extensions" / file).read_text()
                self.assertIn(lettering, data, file + " lacks CORE lettering")
                self.assertIn("prefers-reduced-motion", data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--root", type=Path, default=ROOT)
    args, rest = parser.parse_known_args()
    ROOT = args.root.resolve()
    unittest.main(argv=[sys.argv[0], *rest], verbosity=2)
