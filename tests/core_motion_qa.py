import argparse
import io
import json
import os
from pathlib import Path

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
PHASES = {"open": 0, "locked": .25, "fade1": .32, "fade2": .42, "reopen": .47, "cleared": .52, "turn": .70, "finish": .96}
STYLE = "html,body{margin:0;background:#000;color:white}body{display:grid;place-items:center;min-height:100vh}svg{display:block;width:240px;height:240px}"
PROBE = """() => {
  const visual = s => document.querySelector(s);
  const matrix = s => {
    const value = getComputedStyle(visual(s)).transform;
    const m = value === 'none' ? new DOMMatrix() : new DOMMatrix(value);
    return [m.a,m.b,m.c,m.d,m.e,m.f];
  };
  return {
    rotation:matrix('.r01-rotor'), upper:matrix('.r01-upper'), lower:matrix('.r01-lower'),
    lettering:matrix('[href="#r01-lettering"]:last-child'), letteringOnRotor:!!visual('.r01-rotor [href="#r01-lettering"]'),
    flash:Number(getComputedStyle(visual('.r01-bloom')).opacity),
    duration:getComputedStyle(visual('.r01-rotor')).animationDuration,
    animations:Array.from(document.querySelectorAll('svg *')).map(el=>getComputedStyle(el).animationName).filter(v=>v!=='none')
  };
}"""


def require(condition, label):
    if not condition:
        raise AssertionError(label)


def image(raw):
    with Image.open(io.BytesIO(raw)) as im:
        return im.convert("RGB")


def inspect(browser, engine, root, evidence, variant):
    duration = 1250 if variant == "busy" else 5400
    peak = 1 if variant == "busy" else .25
    filename = "core.svg" if variant == "busy" else "core-idle.svg"
    approved = (root / "Storage/branding" / filename).read_text()
    p = browser.new_page(viewport={"width": 320, "height": 568}, device_scale_factor=1, reduced_motion="no-preference")
    try:
        p.route("**/*", lambda route: route.abort())
        p.set_content("<style>" + STYLE + "</style>" + approved)
        samples = {}
        frames = {}
        for label, phase in PHASES.items():
            p.evaluate("""([phase,duration]) => {
              for (const animation of document.getAnimations()) {
                animation.pause();
                animation.currentTime = phase * duration;
              }
            }""", [phase,duration])
            p.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
            samples[label] = p.evaluate(PROBE)
            png = p.locator("svg").screenshot()
            frames[label] = image(png)
            if evidence:
                (evidence / f"{engine}-{variant}-{label}.png").write_bytes(png)
        require(samples["open"]["duration"] == f"{duration/1000:g}s", f"{engine}: duration")
        require(abs(samples["open"]["upper"][5]) < .02, f"{engine}: starts open")
        for part, direction in (("upper", 1), ("lower", -1)):
            require(abs(samples["locked"][part][5] - direction * 34) < .02, f"{engine}: closes symmetrically")
        require(abs(samples["locked"]["flash"] - peak) < .02 and samples["open"]["flash"] < .01, f"{engine}: contact flash")
        if variant == "busy":
            decay = [samples[k]["flash"] for k in ("locked","fade1","fade2","cleared")]
            require(decay[0]>decay[1]>decay[2]>decay[3] and decay[3]<.02, f"{engine}: pulse decays")
        else:
            require(samples["reopen"]["flash"] < .01, f"{engine}: idle flash clears")
        require(samples["turn"]["rotation"][1] > .01, f"{engine}: clockwise")
        require(abs(samples["finish"]["rotation"][0] + 1) < .001, f"{engine}: ends at half turn")
        require(abs(samples["finish"]["rotation"][1]) < .001, f"{engine}: half turn axis")
        require(all(s["lettering"] == [1, 0, 0, 1, 0, 0] and not s["letteringOnRotor"] for s in samples.values()), f"{engine}: fixed lettering")
        for label, frame in frames.items():
            r, g, b = frame.split()
            require(not ImageChops.difference(r, g).getbbox() and not ImageChops.difference(g, b).getbbox(), f"{engine}/{label}: monochrome pixels")
        for label in ("locked", "turn"):
            require(ImageChops.difference(frames["open"], frames[label]).getbbox(), f"{engine}/{label}: visual actually changes")
        p.emulate_media(reduced_motion="reduce")
        reduce = p.evaluate(PROBE)
        require(not reduce["animations"] and reduce["flash"] == 0, f"{engine}: reduced motion freezes every layer")
        require(reduce["upper"] == [1, 0, 0, 1, 0, 0] and reduce["rotation"] == [1, 0, 0, 1, 0, 0], f"{engine}: stable open state")
        png = p.locator("svg").screenshot()
        p.wait_for_timeout(240)
        require(image(png).tobytes() == image(p.locator("svg").screenshot()).tobytes(), f"{engine}: reduced-motion pixels stable")
        if evidence:
            (evidence / f"{engine}-{variant}-reduced.png").write_bytes(png)
        mean = ImageStat.Stat(frames["locked"].convert("L")).mean[0]
        return {"version": browser.version, "samples": samples, "reduced": reduce, "locked_mean": mean}
    finally:
        p.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--engines", nargs="+", choices=["chromium", "webkit"], default=["chromium", "webkit"])
    args = parser.parse_args()
    if args.evidence:
        args.evidence.mkdir(exist_ok=True, parents=True)
    results = {}
    with sync_playwright() as pw:
        for engine in args.engines:
            exe = os.environ.get("CORE_" + engine.upper() + "_PATH")
            browser = getattr(pw, engine).launch(executable_path=exe)
            try:
                results[engine] = {variant:inspect(browser, engine, args.root, args.evidence, variant)
                                   for variant in ("idle","busy")}
                require(results[engine]["busy"]["locked_mean"] > results[engine]["idle"]["locked_mean"] * 1.15,
                        f"{engine}: busy glow must visibly exceed calm idle")
                print(f"{engine} {browser.version}: both modes, pulse rise/decay, motion phases, clockwise half-turn, fixed letters, monochrome, reduced motion and relative glow passed")
            finally:
                browser.close()
    if args.evidence:
        (args.evidence / "motion.json").write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
