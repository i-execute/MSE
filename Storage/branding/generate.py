import argparse
import io
import os
import re
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = HERE / "reference" / "01-relay-core.svg"
NS = "http://www.w3.org/2000/svg"
EXTENSIONS = ("Android", "Desktop")
EXTENSION_SIZES = (16, 32, 48, 96, 128)
SIZES = (*EXTENSION_SIZES, 256, 512)
ET.register_namespace("", NS)


def element(name, **attributes):
    return ET.Element(f"{{{NS}}}{name}", attributes)


def geometry(source):
    paths = {}
    for part in ("upper", "lower", "lettering"):
        path = source.find(f".//{{{NS}}}path[@id='r01-{part}']")
        if path is None:
            raise ValueError(f"Missing approved {part} path")
        paths[part] = {k: v for k, v in path.attrib.items() if k != "id"}
    return paths


def change_period(css, seconds):
    result, count = re.subn(r"(animation:r01-[\w-]+) 1\.8s infinite", rf"\1 {seconds}s infinite", css)
    if count != 9:
        raise ValueError(f"Expected nine CORE motion rules, found {count}")
    return result


def busy_svg(animated):
    css = change_period(animated.decode("utf-8"), "1.25")
    pulses = {
        "glare-pulse": "0%,18%,52%,100%{opacity:.20;stroke-width:8.5}25%{opacity:1;stroke-width:13;animation-timing-function:ease-out}32%{opacity:.78;stroke-width:11.5}42%{opacity:.34;stroke-width:9.5}",
        "contact-bloom": "0%,18%,100%{opacity:0;transform:scale(.6)}25%{opacity:1;transform:scale(1.28);animation-timing-function:ease-out}32%{opacity:.70;transform:scale(1.34)}42%{opacity:.23;transform:scale(1.43)}52%{opacity:0;transform:scale(1.50)}",
        "word-pulse": "0%,18%,52%,100%{opacity:.43}25%{opacity:1;animation-timing-function:ease-out}32%{opacity:.84}42%{opacity:.58}",
        "boost-pulse": "0%,18%,52%,100%{opacity:0;stroke-width:16}25%{opacity:1;stroke-width:24;animation-timing-function:ease-out}32%{opacity:.72;stroke-width:22}42%{opacity:.26;stroke-width:19}",
        "letter-flash": "0%,18%,52%,100%{opacity:0}25%{opacity:1;animation-timing-function:ease-out}32%{opacity:.70}42%{opacity:.22}",
    }
    for name, body in pulses.items():
        pattern = rf"@keyframes r01-{name}\s*\{{(?:[^{{}}]|\{{[^{{}}]*\}})*\}}"
        css, count = re.subn(pattern, f"@keyframes r01-{name}{{{body}}}", css)
        if count != 1:
            raise ValueError(f"Expected one CORE {name}, found {count}")
    return css.encode("utf-8")


def idle_svg(animated):
    original = animated.decode("utf-8")
    section = re.search(r"<style>(.*?)</style>", original, re.S)
    if not section:
        raise ValueError("Missing CORE motion stylesheet")
    css = change_period(section[1], "5.4")

    def subdued(block):
        def dim(opacity):
            value = f"{float(opacity[1]) / 4:.4f}".rstrip("0").rstrip(".")
            return "opacity:" + value
        return re.sub(r"opacity:([0-9.]+)", dim, block[0])

    css, base_rules = re.subn(r"\.r01-(?:glare|wordglow)\s*\{opacity:[^}]*\}", subdued, css)
    keys = "glare-pulse|contact-bloom|word-pulse|boost-pulse|letter-flash"
    css, pulse_rules = re.subn(rf"@keyframes r01-(?:{keys})\s*\{{(?:[^{{}}]|\{{[^{{}}]*\}})*\}}", subdued, css)
    if (base_rules, pulse_rules) != (2, 5):
        raise ValueError(f"Unexpected CORE light-layer signature: {base_rules}, {pulse_rules}")
    return (original[:section.start(1)] + css + original[section.end(1):]).encode("utf-8")


def static_svg(source, paths, icon_size=None):
    image = element("svg", width="240", height="240", viewBox=source.attrib["viewBox"],
                    role="img", **{"aria-label": source.attrib["aria-label"]})
    ET.SubElement(image, f"{{{NS}}}title").text = source.attrib["aria-label"]
    outline = 4.2
    letters = float(paths["lettering"]["stroke-width"])
    if icon_size is not None:
        image.set("viewBox", "0 0 240 240")
        image.append(element("rect", width="240", height="240", rx="42", fill="#000"))
        outline = max(outline, 240 * 0.95 / icon_size)
        letters = max(letters, 240 * 0.98 / icon_size)
    contour = element("g", fill="none", stroke="#fff", **{"stroke-linecap": "round",
                       "stroke-width": f"{outline:g}", "opacity": ".92"})
    for part in ("upper", "lower"):
        contour.append(element("path", **paths[part]))
    image.append(contour)
    word = paths["lettering"]
    if icon_size == 16:
        parts = re.split(r" (?=M)", word["d"], maxsplit=2)
        placements = ((41.5, 83.5, 1.5, 5.5), (96.5, 137.5, 7.15, 9.95), (151, 198.5, 11.5, 14.5))
        for path, (left, right, start, end) in zip(parts, placements, strict=True):
            sx = 15 * (end - start) / (right - left)
            matrix = f"translate({15 * start:g} 82.5) scale({sx:g} {60 / 43:g}) translate({-left:g} -98.5)"
            image.append(element("path", **{**word, "d": path, "opacity": ".98",
                                 "stroke-width": f"{12 / sx:g}", "transform": matrix}))
    else:
        image.append(element("path", **{**word, "stroke-width": f"{letters:g}", "opacity": ".98"}))
    ET.indent(image, "  ")
    return ET.tostring(image, encoding="utf-8") + b"\n"


def png(svg, size, profile):
    result = subprocess.run(
        ["inkscape", "--pipe", "--export-type=png", "--export-filename=-",
         f"--export-width={size * 8}", f"--export-height={size * 8}"],
        input=svg, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env={**os.environ, "INKSCAPE_PROFILE_DIR": profile, "XDG_CACHE_HOME": profile}
    )
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace").strip())
    with Image.open(io.BytesIO(result.stdout)) as source:
        small = source.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
    output = io.BytesIO()
    small.save(output, "PNG", optimize=False, compress_level=9)
    return output.getvalue()


def ico(images):
    entries = []
    data = []
    offset = 6 + 16 * len(images)
    for size, image in images.items():
        entries.append(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(image), offset))
        data.append(image)
        offset += len(image)
    return struct.pack("<HHH", 0, 1, len(entries)) + b"".join(entries + data)


def outputs():
    original = SOURCE.read_bytes()
    animated = busy_svg(original)
    source = ET.fromstring(original)
    paths = geometry(source)
    static = static_svg(source, paths)
    idle = idle_svg(original)
    icons = {}
    with tempfile.TemporaryDirectory() as profile:
        for size in SIZES:
            icons[size] = png(static_svg(source, paths, size), size, profile)
    files = {HERE / "core.svg": animated, HERE / "core-static.svg": static, HERE / "core-idle.svg": idle, HERE / "favicon.ico": ico({i: icons[i] for i in (16, 32, 48)})}
    files.update({HERE / f"core-icon-{i}.png": image for i, image in icons.items()})
    for platform in EXTENSIONS:
        dest = ROOT / "Extensions" / platform / "icons"
        files.update({dest / "core.svg": animated, dest / "core-idle.svg": idle, dest / "core-static.svg": static})
        files.update({dest / f"icon-{i}.png": icons[i] for i in EXTENSION_SIZES})
    ios = ROOT / "Extensions" / "iOS" / "icons"
    files.update({ios / f"icon-{i}.png": icons[i] for i in EXTENSION_SIZES})
    panel = ROOT / "Server" / "bot" / "web"
    files.update({panel / "core.svg": animated, panel / "core-idle.svg": idle, panel / "core-static.svg": static,
                  panel / "favicon.ico": files[HERE / "favicon.ico"]})
    return files


def main():
    parser = argparse.ArgumentParser(description="Build MSE Relay CORE identity assets.")
    parser.add_argument("--check", action="store_true", help="Compare generated bytes without writing files.")
    args = parser.parse_args()
    files = outputs()
    stale = []
    for path, data in files.items():
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                stale.append(str(path.relative_to(ROOT)))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
    if stale:
        print("Stale brand assets:\n" + "\n".join(stale), file=sys.stderr)
        return 1
    print(f"{'Verified' if args.check else 'Generated'} {len(files)} CORE assets.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
