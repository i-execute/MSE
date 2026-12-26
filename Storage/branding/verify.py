import hashlib
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageChops

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
APPROVED = "0da8e4ae53853ea7c12d2b77cb4eddcfcba8ea8dff445a5907d3836dfdb1fefa"
NS = "{http://www.w3.org/2000/svg}"
EXTENSION_SIZES = (16, 32, 48, 96, 128)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def same(path, original):
    require(path.read_bytes() == original.read_bytes(), str(path.relative_to(ROOT)))


def check_idle(source, path):
    busy = ET.fromstring(ET.tostring(source))
    idle = ET.parse(path).getroot()
    source_style, idle_style = busy.find(NS + "style"), idle.find(NS + "style")
    require(source_style is not None and idle_style is not None, "Missing two-state CSS")
    fast, slow = source_style.text, idle_style.text
    require(slow.count("5.4s infinite") == fast.count("1.8s infinite") == 9, "Two-state periods")
    require("1.8s" not in slow and "@media(prefers-reduced-motion:reduce)" in slow, "Idle accessibility and pace")
    def peak(css, name):
        rule = re.search(rf"@keyframes r01-{name}\s*\{{(?:[^{{}}]|\{{[^{{}}]*\}})*\}}", css)
        require(rule is not None, "Missing light layer: " + name)
        return max(float(x) for x in re.findall(r"opacity:([0-9.]+)", rule[0]))
    for name in ("glare-pulse", "contact-bloom", "word-pulse", "boost-pulse", "letter-flash"):
        require(abs(4 * peak(slow, name) - peak(fast, name)) < .0001, "Idle glow: " + name)
    for name in ("close-upper", "close-lower", "rotate", "contour-pulse"):
        rule = rf"@keyframes r01-{name}\s*\{{(?:[^{{}}]|\{{[^{{}}]*\}})*\}}"
        require(re.findall(rule, fast) == re.findall(rule, slow), "CORE movement or contour changed: " + name)
    source_style.text = idle_style.text = ""
    require(ET.tostring(idle) == ET.tostring(busy), "Idle geometry, dimensions, definitions or markup changed")


def check_fading_light(css):
    base = {"glare-pulse": .20, "contact-bloom": 0, "word-pulse": .43, "boost-pulse": 0, "letter-flash": 0}
    for name, ambient in base.items():
        match = re.search(rf"@keyframes r01-{name}\s*\{{(?:[^{{}}]|\{{[^{{}}]*\}})*\}}", css)
        require(match is not None, "Missing active pulse: " + name)
        levels = {}
        for stops, frame in re.findall(r"([0-9%,.]+)\s*\{([^{}]*)\}", match[0]):
            value = re.search(r"opacity:([0-9.]+)", frame)
            require(value is not None, "Missing local opacity: " + name)
            levels.update({float(stop[:-1]): float(value[1]) for stop in stops.split(",")})
        require(all(levels.get(t) == ambient for t in (0, 18, 52, 100)), "Unsettled local light: " + name)
        require(levels.get(25) == 1 and 1 > levels.get(32, 1) > levels.get(42, 0) > ambient,
                "Non-fading local light: " + name)


def check_toolbar_grid(luma):
    lit = ((1, 8), (3, 7), (5, 8), (7, 5), (9, 8), (7, 9),
           (11, 6), (12, 5), (12, 7), (12, 9))
    dark = ((3, 8), (9, 6), (7, 8), (12, 6), (12, 8))
    require(min(luma.getpixel(p) for p in lit) > 155, "16px missing glyph stroke")
    require(max(luma.getpixel(p) for p in dark) < 110, "16px closed glyph counter")
    for x in (6, 10):
        require(max(luma.getpixel((x, y)) for y in range(5, 10)) < 125, "16px fused glyphs")


def check():
    master = HERE / "core.svg"
    static = HERE / "core-static.svg"
    original = (HERE / "reference/01-relay-core.svg").read_bytes()
    require(hashlib.sha256(original).hexdigest() == APPROVED, "Approved original CORE changed")
    fast = master.read_bytes()
    require(fast.count(b" 1.25s infinite") == 9, "Busy CORE period")
    before, after = ET.fromstring(original), ET.fromstring(fast)
    old_style, new_style = before.find(NS + "style"), after.find(NS + "style")
    require(old_style is not None and new_style is not None, "Missing CORE styles")
    lights = "glare-pulse|contact-bloom|word-pulse|boost-pulse|letter-flash"
    pulse = rf"@keyframes r01-(?:{lights})\s*\{{(?:[^{{}}]|\{{[^{{}}]*\}})*\}}"
    approved_style = re.sub(pulse, "", old_style.text).replace("1.8s infinite", "1.25s infinite")
    require(re.sub(pulse, "", new_style.text) == approved_style, "Unexpected change outside local light keyframes")
    check_fading_light(new_style.text)
    old_style.text = new_style.text = ""
    require(ET.tostring(before) == ET.tostring(after), "Busy CORE changed more than local light and speed")
    source = ET.parse(master).getroot()
    still = ET.parse(static).getroot()
    idle = HERE / "core-idle.svg"
    check_idle(ET.fromstring(original), idle)
    ids = [e.get("id") for e in source.iter() if e.get("id")]
    require(len(ids) == len(set(ids)), "Duplicated master id")
    for e in source.iter():
        for key, value in e.attrib.items():
            if key == "href":
                require(value.startswith("#") and value[1:] in ids, "Invalid use reference: " + value)
            for name in re.findall(r"url\(#([^)]*)\)", value):
                require(name in ids, "Invalid paint reference: " + name)
    expected = [e.get("d") for e in source.iter(NS + "path")]
    require([e.get("d") for e in still.iter(NS + "path")] == expected, "Static mark geometry")
    require(still.get("viewBox") == source.get("viewBox"), "Static mark viewport")
    require({e.tag[len(NS):] for e in still.iter()} == {"svg", "title", "g", "path"}, "Unexpected static element")

    for size in (*EXTENSION_SIZES, 256, 512):
        path = HERE / f"core-icon-{size}.png"
        with Image.open(path) as im:
            require(im.format == "PNG" and im.mode == "RGBA" and im.size == (size, size), f"{size}px format")
            r, g, b, a = im.split()
            if size == 16:
                check_toolbar_grid(r)
            require(not ImageChops.difference(r, g).getbbox() and not ImageChops.difference(r, b).getbbox(),
                    f"{size}px not monochrome")
            require(a.getpixel((0, 0)) < 64 and a.getpixel((size // 2, size // 2)) == 255, f"{size}px backdrop")
            for color in ("black", "white"):
                canvas = Image.new("RGB", im.size, color)
                canvas.paste(im, (0, 0), a)
                for low, high in ((.1, .34), (.36, .65), (.67, .9)):
                    area = canvas.crop((size // 8, int(size * low), size - size // 8, int(size * high) + 1))
                    darkest, lightest = area.convert("L").getextrema()
                    require(darkest < 40 and lightest > 160, f"{size}px contrast on {color}")
    with Image.open(HERE / "favicon.ico") as icon:
        require(icon.ico.sizes() == {(16, 16), (32, 32), (48, 48)}, "Favicon sizes")
        for size in (16, 32, 48):
            with Image.open(HERE / f"core-icon-{size}.png") as png:
                require(icon.ico.getimage((size, size)).tobytes() == png.tobytes(), f"Favicon {size}px")

    for platform in ("Desktop", "Android", "iOS"):
        folder = ROOT / "Extensions" / platform
        manifest = json.loads((folder / "manifest.json").read_text())
        for size in EXTENSION_SIZES:
            same(folder / manifest["icons"][str(size)], HERE / f"core-icon-{size}.png")
        if platform != "iOS":
            same(folder / "icons/core.svg", master)
            same(folder / "icons/core-idle.svg", idle)
            same(folder / "icons/core-static.svg", static)
    for name in ("core.svg", "core-idle.svg", "core-static.svg", "favicon.ico"):
        same(ROOT / "Server" / "bot" / "web" / name, HERE / name)
    print("CORE busy/idle geometry, 1.25s / 5.4s pace, local fading light, contrast, ICO frames and packaged copies OK.")


if __name__ == "__main__":
    try:
        check()
    except (ValueError, KeyError, OSError) as exc:
        sys.exit(f"CORE verification failed: {exc}")
