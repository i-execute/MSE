import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXT = ROOT / "Extensions"


def compact_markup(svg):
    return re.sub(r">\s+<", "><", svg.strip())


def presentation(svg):
    svg = re.sub(r"\s*<title>[^<]*</title>", "", svg)
    return svg.replace('width="240" height="240"', 'width="40" height="40"').replace(
        'role="img" aria-label="MSE Relay CORE"', 'aria-hidden="true" focusable="false"'
    )


def artwork(assets):
    animated = presentation((assets / "core.svg").read_text())
    still = compact_markup(presentation((assets / "core-static.svg").read_text()))
    match = re.search(r"<style>(.*?)</style>", animated, re.S)
    if not match:
        raise ValueError("No motion stylesheet in CORE")
    durations = set(re.findall(r"animation:\s*[\w-]+\s+([0-9.]+)s\s+infinite", match[1]))
    if len(durations) != 1:
        raise ValueError("CORE requires one shared animation period")
    period = round(float(durations.pop()) * 1000)
    css = match[1].replace("r01-", "mse-shell-relay-")
    css = re.sub(r"\.mse-shell-relay-", ".mse-core-drawing .mse-shell-relay-", css)
    css = re.sub(r"\s+", " ", css).strip()
    svg = animated[:match.start()] + animated[match.end():]
    svg = svg.replace("r01-", "mse-shell-relay-").replace("<svg ", '<svg class="mse-core-drawing" ', 1)
    idle = presentation((assets / "core-idle.svg").read_text())
    idle_match = re.search(r"<style>(.*?)</style>", idle, re.S)
    if not idle_match or compact_markup(idle[:idle_match.start()] + idle[idle_match.end():]) != compact_markup(animated[:match.start()] + animated[match.end():]):
        raise ValueError("Idle and active CORE must share identical geometry")
    idle_css = idle_match[1].replace("r01-", "mse-shell-relay-")
    for key in re.findall(r"@keyframes ([-\w]+)", idle_css):
        idle_css = idle_css.replace(key, key.replace("mse-shell-relay-", "mse-shell-idle-"))
    idle_css = re.sub(r"\.mse-shell-relay-", ".mse-core-idle .mse-core-drawing .mse-shell-relay-", idle_css)
    idle_css = re.sub(r"\s+", " ", idle_css).strip()
    return {"shellCorePeriod": period, "debugCorePeriod": period, "shellCoreArt": compact_markup(svg), "shellCoreMotion": css,
            "shellCoreStill": still, "shellIdleMotion": idle_css, "debugCoreStill": still,
            "debugIdleMotion": idle_css.replace("mse-core-idle", "mse-debug-idle").replace("mse-shell-", "mse-debug-").replace("mse-core-drawing", "mse-debug-drawing"),
            "debugCoreArt": compact_markup(svg).replace("mse-shell-relay-", "mse-debug-relay-").replace("mse-core-drawing", "mse-debug-drawing"),
            "debugCoreMotion": css.replace("mse-shell-relay-", "mse-debug-relay-").replace("mse-core-drawing", "mse-debug-drawing")}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--assets", type=Path, default=ROOT / "Storage/branding")
    args = parser.parse_args()
    values = artwork(args.assets)
    targets = {"src/mse-ui.js": [key for key in values if key.startswith("shell")], "src/debug.js": [key for key in values if key.startswith("debug")],
               "Android/content.js": values, "Desktop/content.js": values, "iOS/mse.user.js": values}
    stale = []
    for name, keys in targets.items():
        path = EXT / name
        before = path.read_text()
        text = before
        for key in keys:
            pattern = rf'^( +var {key} = )(?:"(?:[^"\\]|\\.)*"|[0-9]+);$'
            value = json.dumps(values[key], ensure_ascii=True)
            text, count = re.subn(pattern, lambda m: m[1] + value + ";", text, flags=re.M)
            if count != 1:
                raise ValueError(f"{name}: expected one {key}, found {count}")
        if text != before:
            stale.append(name)
            if not args.check:
                path.write_text(text)
    if args.check and stale:
        parser.exit(1, "Stale CORE shell assets: " + ", ".join(stale) + "\n")


if __name__ == "__main__":
    main()
