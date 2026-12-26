import json
import hashlib
import mimetypes
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlparse
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PAGES = (("Desktop", "popup"), ("Desktop", "options"), ("Android", "popup"))


def build_packages(base):
    archives = {}
    for platform in ("Desktop", "Android", "iOS"):
        folder = base / platform
        shutil.copytree(ROOT / "Extensions" / platform, folder, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
        suffix = "ios-manifest" if platform == "iOS" else platform.lower()
        payload = folder / f"mse-{suffix}.zip"
        subprocess.run(["bash", "package.sh"], cwd=folder, check=True, capture_output=True)
        first = payload.read_bytes()
        (folder / "icons" / ".DS_Store").write_text("untracked fixture", encoding="utf-8")
        (folder / "icons" / "unused.png").write_bytes(b"fixture")
        for path in folder.rglob("*"):
            if path.is_file():
                os.utime(path, (1720000000, 1720000000))
        subprocess.run(["bash", "package.sh"], cwd=folder, check=True, capture_output=True)
        assert payload.read_bytes() == first
        if platform != "iOS":
            assert payload.with_suffix(".xpi").read_bytes() == first
        archives[platform] = payload
    return archives


def check_packages(packages):
    canonical = ROOT / "Storage" / "branding"
    assert (ROOT / "Extensions" / "Desktop" / "core-ui.js").read_bytes() == (ROOT / "Extensions" / "Android" / "core-ui.js").read_bytes()
    for platform, archive in packages.items():
        with ZipFile(archive) as z:
            assert z.testzip() is None
            manifest = json.loads(z.read("manifest.json"))
            if platform == "iOS":
                members = {"manifest.json", *manifest["icons"].values()}
                for entry in manifest["content_scripts"]:
                    members.update(entry.get("js", []))
                    members.update(entry.get("css", []))
                assert set(z.namelist()) == members
                assert len(z.namelist()) == len(members)
                for name in members:
                    assert z.read(name) == (ROOT / "Extensions" / "iOS" / name).read_bytes()
                continue
            expected = {"manifest.json", "background.js", "content.js", "core-ui.js", "popup.html", "popup.js", "popup.css",
                        "icons/core.svg", "icons/core-idle.svg", "icons/core-static.svg", *manifest["icons"].values()}
            if platform == "Desktop":
                expected.update({"options.html", "options.js", "options.css", "launcher.js"})
            assert set(z.namelist()) == expected
            assert len(z.namelist()) == len(expected)
            for name in expected:
                assert z.read(name) == (ROOT / "Extensions" / platform / name).read_bytes()
            shell_styles = ["popup.css"] + (["options.css"] if platform == "Desktop" else [])
            for css in shell_styles:
                sheet = z.read(css).decode()
                for effect in ("box-shadow:", "text-shadow:", "drop-shadow(", "@keyframes"):
                    assert effect not in sheet
            assert manifest["browser_action"]["default_icon"] == manifest["icons"]
            for size, name in manifest["icons"].items():
                assert z.read(name) == (canonical / f"core-icon-{size}.png").read_bytes()
            for svg in ("core.svg", "core-idle.svg", "core-static.svg"):
                assert z.read(f"icons/{svg}") == (canonical / svg).read_bytes()
            assert manifest["browser_action"]["default_popup"] in z.namelist()
            if platform == "Desktop":
                assert manifest["options_ui"]["page"] in z.namelist()


FIXTURE = """
window.chrome = window.chrome || {};
window.chrome.runtime = window.chrome.runtime || {};
window.chrome.runtime.openOptionsPage = () => { window.optionsOpened = true; };
window.chrome.storage = {local: {
  get: (keys, done) => done({mse_gateway_url: 'https://gateway.example.com', mse_device_id: 'sample-device'}),
  set: (value, done) => { window.savedValue = value; window.setCount = (window.setCount || 0) + 1; done(); }
}};
window.fetch = (url) => new Promise(resolve => {
  window.requestCount = (window.requestCount || 0) + 1;
  window.requestedUrl = String(url);
  window.finishRequest = (ok, data = {name: 'MSE', model: 'Preview'}) => resolve({ ok, status: ok ? 200 : 503, json: async () => data });
});
"""


def check_page(browser, packages, platform, surface, motion, evidence=False):
    size = {"width": 320, "height": 640} if surface == "popup" else {"width": 768, "height": 800}
    context = browser.new_context(viewport=size, reduced_motion=motion)
    context.add_init_script(FIXTURE)
    page = context.new_page()
    errors = []
    unexpected = []
    svg_requests = []
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    with ZipFile(packages[platform]) as z:
        def serve(route):
            parsed = urlparse(route.request.url)
            name = parsed.path.lstrip("/")
            if parsed.hostname != "extension.example.com" or name not in z.namelist():
                unexpected.append(route.request.url)
                route.abort()
                return
            if name.endswith(".svg"):
                svg_requests.append(name)
            headers = {}
            if name.endswith(".html"):
                headers["Content-Security-Policy"] = "script-src 'self'; object-src 'self'" if evidence else "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self'; connect-src 'none'; base-uri 'none'; object-src 'none'"
            route.fulfill(headers=headers, body=z.read(name), content_type=mimetypes.guess_type(name)[0] or "application/octet-stream")

        context.route("**/*", serve)
        try:
            page.goto(f"https://extension.example.com/{surface}.html")
            mark = page.locator(".core-brand img")
            assert mark.count() == 1
            assert mark.evaluate("e => e.closest('.header, .card-header').querySelector('.brand').firstElementChild === e.parentElement")
            selector = "#btnTest" if surface == "options" else "#btnCheck"
            button = page.locator(selector)
            def loaded(asset):
                page.wait_for_function(
                    """name => {const e=document.querySelector('.core-brand img');
                    return e.currentSrc.endsWith('/'+name) && e.complete && e.naturalWidth > 0;}""",
                    arg=asset,
                )
            resting = "core-idle.svg" if motion == "no-preference" else "core-static.svg"
            loaded(resting)
            if surface == "popup":
                link = page.get_by_role("link", name="Docs" if platform == "Desktop" else "Help")
                assert link.get_attribute("href") == "https://github.com/i-execute/MSE#readme"
                assert link.get_attribute("target") == "_blank"
                assert {"noopener", "noreferrer"} <= set(link.get_attribute("rel").split())
                assert page.get_by_label("Gateway URL").get_attribute("inputmode") == "url"
                assert not page.locator("#deviceIdRow").is_visible()
                assert "quiz" in page.locator("#checkScope").inner_text()
            assert page.get_by_role("status").count() == 1
            assert not page.get_by_role("status").inner_text()
            assert mark.get_attribute("alt") == "MSE"
            for width in ([320, 375, 768] if surface == "options" else [320, 360, 390]):
                page.set_viewport_size({"width":width,"height":size["height"]})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                if platform == "Android":
                    assert page.locator("main").evaluate("e => {const r=e.getBoundingClientRect();return Math.abs(r.left - (innerWidth - r.right)) <= 1;}")
            page.set_viewport_size({"width": 320, "height": 568})
            for zoom in ("1", "2"):
                page.evaluate("z => document.documentElement.style.zoom = z", zoom)
                assert page.evaluate("""() => [...document.querySelectorAll('main *')].every(e => {
                    const r=e.getBoundingClientRect();return r.left >= -1 && r.right <= innerWidth+1;
                })""")
            page.evaluate("document.documentElement.style.zoom = '1'")
            page.set_viewport_size(size)
            if surface == "options":
                expected_order = ["optGatewayUrl", "optDeviceKey", "optTheme", "optAutoSolve", "btnSave", "btnTest"]
            else:
                expected_order = ["gatewayUrl", "btnCheck"] + (["openOptions"] if platform == "Desktop" else []) + ["Docs" if platform == "Desktop" else "Help"]
            for name in expected_order:
                page.keyboard.press("Tab")
                focus = page.evaluate("() => [document.activeElement.id || document.activeElement.textContent.trim(), document.activeElement.matches(':focus-visible')]")
                assert focus == [name, True], (name, focus)
            if surface == "popup" and platform == "Desktop":
                page.locator("#openOptions").focus()
                page.keyboard.press("Enter")
                assert page.evaluate("window.optionsOpened") is True
            if surface == "options":
                page.locator("#btnSave").click()
                page.get_by_role("status").filter(has_text="Settings saved successfully.").wait_for()
                assert page.evaluate("window.savedValue.mse_gateway_url") == "https://gateway.example.com"
                if motion == "no-preference":
                    page.set_viewport_size({"width": 320, "height": 400})
                    page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
                    loaded("core-static.svg")
                    button.click()
                    loaded("core-static.svg")
                    assert not button.is_enabled()
                    page.evaluate("scrollTo(0, 0)")
                    loaded("core.svg")
                    page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
                    loaded("core-static.svg")
                    page.evaluate("window.finishRequest(false)")
                    page.evaluate("scrollTo(0, 0)")
                    loaded("core-idle.svg")
                    page.set_viewport_size(size)
            for round_number, success in enumerate((True, False, True)):
                sample = round_number == 0
                button.click()
                assert not button.is_enabled()
                assert "connection" in page.get_by_role("status").inner_text()
                if surface == "popup":
                    assert page.locator("#statusText").inner_text() == "Checking connection…"
                    assert page.locator("#modelText").inner_text() == "N/A"
                assert page.evaluate("window.requestedUrl") == "https://gateway.example.com/health"
                page.locator(".core-brand").scroll_into_view_if_needed()
                loaded("core.svg" if motion == "no-preference" else "core-static.svg")
                if sample and evidence and os.environ.get("MSE_CORE_SAMPLE_FRAMES"):
                    frames = set()
                    for _ in range(5):
                        page.wait_for_timeout(175)
                        frames.add(hashlib.sha256(page.screenshot(clip=mark.bounding_box(), caret="initial")).digest())
                    assert (len(frames) >= 2) if motion == "no-preference" else len(frames) == 1
                if sample and motion == "no-preference":
                    page.emulate_media(reduced_motion="reduce")
                    loaded("core-static.svg")
                    page.emulate_media(reduced_motion="no-preference")
                    loaded("core.svg")
                if sample and evidence and motion == "no-preference" and os.environ.get("MSE_CORE_SHOTS"):
                    dst = Path(os.environ["MSE_CORE_SHOTS"])
                    dst.mkdir(parents=True, exist_ok=True)
                    page.screenshot(caret="initial", path=str(dst / f"{platform}-{surface}-checking.png"))
                page.evaluate("ok => window.finishRequest(ok)", success)
                expected = ("Connected!" if success else "Connection failed:") if surface == "options" else ("Connected" if success else "Offline")
                page.get_by_role("status").filter(has_text=expected).wait_for()
                loaded(resting)
                assert button.is_enabled()
                assert page.get_by_role("status").count() == 1
                if surface == "popup" and success:
                    assert page.locator("#modelText").inner_text() == "Preview"
                if sample and evidence and motion == "no-preference" and os.environ.get("MSE_CORE_SHOTS"):
                    page.screenshot(caret="initial", path=str(dst / f"{platform}-{surface}-ready.png"))
            url_field = page.locator("#optGatewayUrl" if surface == "options" else "#gatewayUrl")
            write_base = page.evaluate("window.setCount || 0")
            count_base = page.evaluate("window.requestCount")
            for invalid in ("gateway.example.com", "https://gateway.example.com?", "https://gateway.example.com#", "https://user:pass@gateway.example.com"):
                url_field.fill(invalid)
                button.click()
                page.get_by_role("status").filter(has_text="without credentials, a query or a fragment").wait_for()
                if surface == "options":
                    page.locator("#btnSave").click()
                    page.get_by_role("status").filter(has_text="without credentials, a query or a fragment").wait_for()
                assert page.evaluate("window.requestCount") == count_base
                assert page.evaluate("window.setCount || 0") == write_base
            url_field.fill("https://gateway.example.com")
            for invalid in ([], {}, {"name":["MSE"]}, {"name":"MSE","ok":False}, {"name":"Unrelated service","model":"fake"}):
                button.click()
                page.evaluate("payload => window.finishRequest(true, payload)", invalid)
                page.get_by_role("status").filter(has_text="Gateway identity was not confirmed").wait_for()
                assert page.evaluate("window.setCount || 0") == write_base
                loaded(resting)
            request_base = page.evaluate("window.requestCount")
            payloads = [({"name":"MSE","version":"1.0.0","layer":1}, "Unknown"),
                        ({"models":["available-but-not-active"]}, "Unknown"),
                        ({"model":"  "}, "Unknown"), ({"model":{"id":"not-a-string"}}, "Unknown"),
                        ({"model":"cached"}, "Unknown"), ({"model":"Auto"}, "Unknown"),
                        ({"model":"a" * 181}, "Unknown"), ({"model":"broken\nlabel"}, "Unknown"),
                        ({"model":"  verified-model  ","models":["different"]}, "verified-model"),
                        ({"model":"A" * 150}, "A" * 150)]
            for index, (payload, label) in enumerate(payloads, 1):
                button.click()
                page.evaluate("payload => window.finishRequest(true, payload)", {"name":"MSE",**payload})
                page.get_by_role("status").filter(has_text="Connected").wait_for()
                if surface == "popup":
                    assert page.locator("#modelLabel").inner_text() == "Gateway-reported model"
                    assert page.locator("#modelText").inner_text() == label
                else:
                    status = page.get_by_role("status").inner_text()
                    assert status == "Connected! " + ("Gateway: MSE 1.0.0. " if "version" in payload else "Gateway: MSE. ") + "Gateway-reported model: " + label
                assert page.evaluate("window.requestCount") == request_base + index
                loaded(resting)
            page.set_viewport_size({"width":320,"height":568})
            for zoom in ("1", "2"):
                page.evaluate("z => document.documentElement.style.zoom = z", zoom)
                value = page.locator("#noticeBox" if surface == "options" else "#modelText")
                assert value.evaluate("""e => {const node=e.firstChild;const range=document.createRange();
                    range.setStart(node,node.length-1);range.setEnd(node,node.length);
                    const last=range.getBoundingClientRect(), box=e.getBoundingClientRect();
                    return last.left>=box.left-1 && last.right<=box.right+1 && last.right<=innerWidth+1;}""")
            page.evaluate("document.documentElement.style.zoom='1'")
            page.set_viewport_size(size)
            if browser.browser_type.name == "chromium":
                page.emulate_media(forced_colors="active")
                loaded(resting)
                assert page.evaluate("matchMedia('(forced-colors: active)').matches")
                assert page.locator(".core-brand").evaluate("e => getComputedStyle(e).backgroundColor") == "rgb(8, 8, 8)"
                assert expected in page.get_by_role("status").inner_text()
                if surface == "popup":
                    assert page.locator("#statusDot.online").evaluate("e => getComputedStyle(e).backgroundColor !== getComputedStyle(document.body).backgroundColor")
            if motion == "reduce":
                assert set(svg_requests) == {"icons/core-static.svg"}, svg_requests
            assert not errors, errors
            assert not unexpected
        finally:
            context.close()

class CoreExtensionShell(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.packages = build_packages(Path(cls.temp.name))

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_packages(self):
        check_packages(self.packages)

    def test_pages(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("Install Playwright to run packaged-surface tests")
        with sync_playwright() as pw:
            engine = os.environ.get("MSE_CORE_BROWSER", "chromium")
            browser = getattr(pw, engine).launch(executable_path=os.environ.get("MSE_CORE_BROWSER_BIN"))
            try:
                for platform, surface in PAGES:
                    for motion in ("no-preference", "reduce"):
                        with self.subTest(platform=platform, surface=surface, motion=motion):
                            check_page(browser, self.packages, platform, surface, motion)
                            if os.environ.get("MSE_CORE_SAMPLE_FRAMES") or os.environ.get("MSE_CORE_SHOTS"):
                                check_page(browser, self.packages, platform, surface, motion, evidence=True)
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
