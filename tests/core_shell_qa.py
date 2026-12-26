import argparse
import json
import os
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
VIEWPORTS = ((320, 568), (375, 812), (1440, 900))
FIXTURE = "https://127.0.0.1:49321/course/view.php?id=1"
HTML = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline shell</title><style>body{margin:0;background:#191919;color:white;font:16px sans-serif}main{padding:1rem}</style><main><h1>Offline fixture</h1></main>'
SAMPLE = """() => {
  const ui=window.__mse.root(), launcher=ui.querySelector('.pill'), mark=launcher.querySelector('svg');
  const box=n => {const r=n?.getBoundingClientRect();return r&&[r.x,r.y,r.width,r.height]};
  const pop=ui.querySelector('.pop');
  return {
    launcher:box(launcher), art:box(mark), name:launcher.getAttribute('aria-label'), expanded:launcher.getAttribute('aria-expanded'),
    decorative:!!mark?.closest('[aria-hidden=true]'), viewBox:mark?.getAttribute('viewBox'),
    paths:mark ? [...mark.querySelectorAll('path[d]')].map(p=>p.getAttribute('d')) : [],
    idleAnimations:mark ? [...mark.querySelectorAll('*')].map(el=>getComputedStyle(el).animationName).filter(v=>v!=='none'):[],
    mode:launcher.querySelector('.mse-core-mark')?.getAttribute('data-mse-core-mode'),
    launcherDuration:mark?.querySelector('.mse-shell-relay-rotor') ? getComputedStyle(mark.querySelector('.mse-shell-relay-rotor')).animationDuration : '0s',
    busy:[...ui.querySelectorAll('.mse-core-working .mse-shell-relay-rotor')].filter(n=>getComputedStyle(n).animationName!=='none').map(n=>getComputedStyle(n).animationDuration),
    idle:[...ui.querySelectorAll('.mse-core-idle .mse-shell-relay-rotor')].filter(n=>getComputedStyle(n).animationName!=='none').map(n=>getComputedStyle(n).animationDuration),

    active:window.__mse.state().visible, panel:box(pop), label:window.__mse.state().pill.text,
    header:!!ui.querySelector('.pop.in .ph .mse-core-mark svg'), desktopScroll:document.documentElement.scrollWidth,
    directCount:[...ui.querySelectorAll('.mse-core-mark svg')].filter(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&getComputedStyle(n).visibility!=='hidden'&&!n.closest('.pop.out')).length,
    headerDuration:ui.querySelector('.pop.in .ph .mse-shell-relay-rotor') ? getComputedStyle(ui.querySelector('.pop.in .ph .mse-shell-relay-rotor')).animationDuration : '0s',
    headerPaths:[...ui.querySelectorAll('.pop.in .ph .mse-core-mark svg path[d]')].map(n=>n.getAttribute('d')),
    imageNames:[...ui.querySelectorAll('.mse-core-mark')].map(el=>el.getAttribute('aria-hidden'))
  };
}"""


def require(value, label):
    if not value:
        raise AssertionError(label)


def build(root, work):
    specs = {}
    for platform, archive in (("Desktop", "mse-desktop.xpi"), ("Android", "mse-android.xpi"), ("iOS", "mse-ios-manifest.zip")):
        dest = work / platform
        shutil.copytree(root / "Extensions" / platform, dest, ignore=shutil.ignore_patterns("*.zip", "*.xpi"))
        subprocess.run(["bash", "package.sh"], cwd=dest, check=True, stdout=subprocess.DEVNULL)
        with zipfile.ZipFile(dest / archive) as pkg:
            manifest = json.loads(pkg.read("manifest.json"))
            for name in pkg.namelist():
                if not name.endswith("/"):
                    require(pkg.read(name) == (root / "Extensions" / platform / name).read_bytes(),
                            platform + ": archive entry differs from its checked-in source: " + name)
            scripts, styles = [], []
            for entry in manifest["content_scripts"]:
                for key, out in (("js", scripts), ("css", styles)):
                    out.extend(pkg.read(name).decode() for name in entry.get(key, []))
            specs[platform] = (scripts, styles)
    return specs


def inside(box, w, h):
    return box and box[0] >= -.51 and box[1] >= -.51 and box[0] + box[2] <= w + .51 and box[1] + box[3] <= h + .51


def run(browser, platform, client, w, h, reference, evidence, prefix, duration):
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, is_mobile=w < 600,
                              has_touch=w < 600, service_workers="block", reduced_motion="no-preference")
    try:
        page = ctx.new_page()
        blocked = []
        errors = []
        held = []
        def route(r):
            if r.request.url == FIXTURE and r.request.resource_type == "document":
                r.fulfill(content_type="text/html; charset=utf-8", body=HTML)
            elif r.request.url == "https://127.0.0.1:49321/brand/health" and r.request.method == "GET":
                held.append(r)
            elif r.request.url.startswith("https://127.0.0.1:49321/brand/"):
                r.fulfill(json={"ok": False, "status": "pending", "message": "offline fixture"})
            else:
                blocked.append(r.request.resource_type)
                r.abort()
        ctx.route("**/*", route)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(FIXTURE)
        for css in client[1]:
            page.add_style_tag(content=css)
        for js in client[0]:
            page.add_script_tag(content=js)
        page.wait_for_function("() => !!window.__mse?.root?.().querySelector('.pill svg')", timeout=6000)
        sample = page.evaluate(SAMPLE)
        require(sample["paths"] == reference, prefix + " launcher paths differ from CORE")
        coarse = page.evaluate("matchMedia('(pointer:coarse)').matches")
        if coarse:
            require(sample["idleAnimations"] == ["mse-shell-idle-rotate"], prefix + " idle touch mascot should have one rotor and no pulse")
        else:
            require(len(sample["idleAnimations"]) > 1, prefix + " desktop idle choreography was unexpectedly lost")
        require(inside(sample["launcher"], w, h) and inside(sample["art"], w, h), prefix + " launcher clipping")
        require(sample["launcher"][2:] == [44, 44] and sample["art"][2:] == [40, 40], prefix + " launcher target/art size")
        require(sample["name"] and sample["decorative"] and sample["label"] == "MSE", prefix + " accessible single launcher label")
        require(not sample["active"] and sample["mode"] == "idle" and sample["idle"] == ["5.4s"] and not sample["busy"], prefix + " launcher should be closed and calm while idle")
        page.evaluate("window.__mse.root().querySelector('.pill').focus()")
        page.keyboard.press("Enter")
        page.wait_for_function("() => window.__mse.state().visible", timeout=2500)
        page.wait_for_timeout(350)
        opened = page.evaluate(SAMPLE)
        require(opened["header"] and opened["directCount"] == 1 and opened["headerPaths"] == reference and all(n == "true" for n in opened["imageNames"]), prefix + " header art duplicated or missing")
        require(opened["headerDuration"] == "5.4s" and opened["idle"] == ["5.4s"] and not opened["busy"], prefix + " only header should gently animate in idle")
        require(inside(opened["panel"], w, h) and opened["desktopScroll"] <= w, prefix + " panel overflow")
        require(opened["expanded"] == "true", prefix + " aria-expanded not opened")
        if evidence:
            page.screenshot(path=str(evidence / f"{prefix}-open.png"))
        page.evaluate("window.__mse.route('gateway')")
        outcomes = []
        for code, reply, dismiss in ((200, {"ok": True, "name": "MSE gateway"}, False),
                                     (503, {"error": "offline fixture"}, False),
                                     (503, {"error": "offline fixture"}, True)):
            page.evaluate("""() => {
              window.brandCheckResult = null;
              window.__mse.gateway('https://127.0.0.1:49321/brand').then(r=>window.brandCheckResult=r);
            }""")
            for _ in range(100):
                if held:
                    break
                page.wait_for_timeout(25)
            require(held, prefix + " no actual local health request")
            working = page.evaluate(SAMPLE)
            require(working["busy"] == [duration] and not working["idle"] and working["headerDuration"] == duration and working["directCount"] == 1, prefix + " only header mascot should accelerate during actual wait")
            inline = page.evaluate("""() => {
              const ui = window.__mse.root();
              const row = ui.querySelector('[data-mse=live-health-status]');
              const svg = ui.querySelector('.pop.in .ph .mse-core-mark svg');
              const ids = [...ui.querySelectorAll('svg [id]')].map(n=>n.id);
              const resolved = [...ui.querySelectorAll('.mse-core-mark svg')].every(image => {
                const local = new Set([...image.querySelectorAll('[id]')].map(e=>e.id));
                return [...image.querySelectorAll('*')].every(n=>[...n.attributes].every(a=>{
                  if (a.name === 'href' && a.value.startsWith('#')) return local.has(a.value.slice(1));
                  return [...a.value.matchAll(/url\\(#([^)]*)\\)/g)].every(ref=>local.has(ref[1]));
                }));
              });
              return {paths: svg ? [...svg.querySelectorAll('path[d]')].map(p=>p.getAttribute('d')) : [],
                unique: new Set(ids).size === ids.length && resolved, label: row?.innerText || '', duplicate: !!row?.querySelector('.mse-core-mark'),
                animated: svg ? [...svg.querySelectorAll('*')].some(n=>getComputedStyle(n).animationName!=='none'):false };
            }""")
            require(inline["paths"] == reference and inline["unique"] and inline["animated"] and not inline["duplicate"] and inline["label"].strip(),
                    prefix + " header artwork, duplicate marking, ID collisions, or missing status text")
            page.emulate_media(reduced_motion="reduce")
            page.wait_for_function("() => [...window.__mse.root().querySelectorAll('.mse-shell-relay-rotor')].every(e=>getComputedStyle(e).animationName==='none')")
            reduce = page.evaluate(SAMPLE)
            require(page.evaluate("""() => [...window.__mse.root().querySelectorAll('.pop.in .ph .mse-core-mark svg *')]
                    .every(el => getComputedStyle(el).animationName === 'none')"""),
                    prefix + " header working art ignores reduced motion")
            require(not reduce["busy"] and not reduce["idle"] and not reduce["idleAnimations"], prefix + " dynamic reduced-motion during actual request")
            page.emulate_media(reduced_motion="no-preference")
            page.wait_for_function("() => { const r=window.__mse.root().querySelector('.pop.in .ph .mse-shell-relay-rotor'); return r && getComputedStyle(r).animationName!=='none' && r.closest('.mse-core-working'); }")
            require(page.evaluate(SAMPLE)["busy"] == [duration], prefix + " motion did not restore while request remained pending")
            if evidence and code == 200:
                page.evaluate("window.__mse.root().querySelector('[data-mse=live-health-status]').scrollIntoView({block:'center'})")
                page.wait_for_timeout(160)
                page.screenshot(path=str(evidence / f"{prefix}-working.png"))
            if dismiss:
                page.keyboard.press("Escape")
                page.wait_for_function("() => !window.__mse.state().visible")
                page.wait_for_timeout(350)
                closed = page.evaluate(SAMPLE)
                require(not closed["busy"] and closed["idle"] == ["5.4s"] and closed["mode"] == "idle" and closed["directCount"] == 1, prefix + " closed pill must remain calm during pending request")
            held.pop(0).fulfill(status=code, json=reply)
            page.wait_for_function("() => window.brandCheckResult !== null", timeout=6000)
            outcome = page.evaluate("window.brandCheckResult.ok")
            require(outcome == (code == 200), prefix + " local health fixture unexpected result")
            require(not page.evaluate(SAMPLE)["busy"] and page.evaluate(SAMPLE)["idle"] == ["5.4s"], prefix + " pending animation must return to calm idle after " + str(code))
            require(not page.evaluate("!!window.__mse.root().querySelector('.pop:not(.out) [data-mse=live-health-status] .mse-core-mark')"),
                    prefix + " duplicate inline mark persisted after " + str(code))
            outcomes.append(code)
        page.keyboard.press("Escape")
        page.wait_for_function("() => !window.__mse.state().visible")
        require(page.evaluate(SAMPLE)["expanded"] == "false", prefix + " close semantics")
        require(not set(blocked).intersection({"image", "font", "stylesheet", "script", "media"}),
                prefix + " artwork/code attempted a network fetch: " + str(blocked))
        require(not errors, prefix + " " + str(errors))
        return {"launcher": sample["launcher"], "art": sample["art"], "panel": opened["panel"], "blockedRequests": len(blocked),
                "requestOutcomes": outcomes, "activeAnimations": len(working["busy"]), "busyDuration": duration, "idleDuration": "5.4s", "reducedAnimations": len(reduce["busy"])}
    finally:
        ctx.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--canonical", type=Path)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--engines", nargs="+", choices=["chromium", "webkit"], default=["chromium", "webkit"])
    args = parser.parse_args()
    if args.evidence:
        args.evidence.mkdir(exist_ok=True, parents=True)
    canonical = args.canonical or args.root / "Storage/branding/core.svg"
    duration = re.search(r"r01-rotate (\d+(?:\.\d+)?s) infinite", canonical.read_text()).group(1)
    master = ET.parse(canonical)
    geometry = [p.get("d") for p in master.findall(".//{http://www.w3.org/2000/svg}path")]
    require(len(geometry) == 3, "invalid reference geometry")
    output = {}
    with tempfile.TemporaryDirectory() as work, sync_playwright() as pw:
        specs = build(args.root, Path(work))
        for engine in args.engines:
            browser = getattr(pw, engine).launch(executable_path=os.environ.get("CORE_" + engine.upper() + "_PATH"))
            try:
                for platform, spec in specs.items():
                    for w, h in VIEWPORTS:
                        prefix = f"{engine}-{platform}-{w}x{h}"
                        output[prefix] = run(browser, platform, spec, w, h, geometry, args.evidence, prefix, duration)
                        print(prefix + " PASS", flush=True)
            finally:
                browser.close()
    if args.evidence:
        (args.evidence / "shell.json").write_text(json.dumps(output, indent=2) + "\n")


if __name__ == "__main__":
    main()
