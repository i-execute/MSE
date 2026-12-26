import argparse
import difflib
import hashlib
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOCK = "Extensions/tools/sync-lock.json"
MODULE_MARKER = ";(function(){\nvar __ssW=window,__msePageWindow=window;\n"
MODULE_END = "\n})();\n\n})();"
PLATFORMS = ("Extensions/Desktop/content.js", "Extensions/Android/content.js", "Extensions/iOS/mse.user.js")
CSS = "Extensions/src/theme.css"
SOURCE = "Extensions/src/mse-ui.js"
DEBUG = "Extensions/src/debug.js"
UI_TOKEN = "var shellCoreArt ="
DEBUG_TOKEN = "var debugCoreArt ="


def baseline(revision, name):
    return subprocess.check_output(["git", "show", f"{revision}:{name}"], cwd=ROOT).decode()


ACORN_SETUP = r"""
const fs = require('fs'), Module = require('module');
if (!process.env.NODE_PATH) Module._initPaths();
try { require.resolve('acorn'); }
catch (e) {
  if (e.code !== 'MODULE_NOT_FOUND') throw e;
  const nativeSource = process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'];
  if (!nativeSource) throw new Error('Install the project devDependencies to obtain Acorn');
  const nativeAcorn = new Module('native-acorn');
  nativeAcorn._compile(nativeSource, 'native-acorn.js');
  const originalLoad = Module._load;
  Module._load = function (id, ...args) {
    return id === 'acorn' ? nativeAcorn.exports : originalLoad.call(this, id, ...args);
  };
}
"""

def source_code(source, css):
    driver = ACORN_SETUP + r"""
const { sanitize, verifySanitized } = require('./Extensions/tools/sanitize');
const { embedTheme } = require('./Extensions/tools/embed-theme');
const input = JSON.parse(fs.readFileSync(0,'utf8'));
const original = input.css === null ? input.source : embedTheme(input.source, input.css);
const result = sanitize(original);
verifySanitized(original, result);
process.stdout.write(result.code);
"""
    return subprocess.run(
        ["node", "-e", driver], cwd=ROOT, check=True,
        input=json.dumps({"source": source, "css": css}), text=True,
        stdout=subprocess.PIPE,
    ).stdout


def split_module(text, marker=UI_TOKEN):
    token = text.index(marker)
    if text.count(marker) != 1:
        raise ValueError(f"ambiguous shell module: {marker}")
    start = text.rfind(MODULE_MARKER, 0, token)
    if start < 0:
        raise ValueError("missing shell wrapper")
    start += len(MODULE_MARKER)
    end = text.index(MODULE_END, token) + len("\n})();")
    return text[:start], text[start:end], text[end:]


def significant(text):
    raw = text.splitlines(keepends=True)
    records = [(index, line.strip()) for index, line in enumerate(raw) if line.strip()]
    return raw, records


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"platform projection expected exactly one: {old[:120]}")
    return text.replace(old, new, 1)


def region(text, start, end):
    i = text.index(start)
    j = text.index(end, i + len(start))
    return text[i:j]


def transfer(base, current, package, name):
    br, b = significant(base)
    cr, c = significant(current)
    pr, p = significant(package)
    bk, ck, pk = ([line for _, line in seq] for seq in (b, c, p))
    mapping = {}
    for i, j, length in difflib.SequenceMatcher(None, bk, pk, autojunk=False).get_matching_blocks():
        mapping.update((i + offset, j + offset) for offset in range(length))
    edits = []
    for op, i, j, u, v in difflib.SequenceMatcher(None, bk, ck, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        if i == j:
            left = mapping.get(i-1) if i else -1
            right = mapping.get(i) if i < len(b) else len(p)
            if left is not None and right is None and i >= 3:
                next_mapped = next((mapping[k] for k in range(i+1, len(b)) if k in mapping), None)
                anchor = bk[i-3:i]
                unique = sum(bk[k:k+3] == anchor for k in range(len(bk)-2)) == 1
                unique = unique and sum(pk[k:k+3] == anchor for k in range(len(pk)-2)) == 1
                if unique and [mapping.get(k) for k in range(i-3,i)] == list(range(left-2,left+1)) and next_mapped == left+1:
                    right = next_mapped
            if left is None or right is None or right != left+1:
                raise ValueError(f"{name}: platform conflict at insertion near base line {b[i][0]+1 if i < len(b) else len(br)}")
            start = end = p[right][0] if right < len(p) else len(pr)
        else:
            indexes = [mapping.get(k) for k in range(i,j)]
            if None in indexes or indexes != list(range(indexes[0], indexes[0]+j-i)):
                raise ValueError(f"{name}: platform conflict at base lines {b[i][0]+1}–{b[j-1][0]+1}")
            start, end = p[indexes[0]][0], p[indexes[-1]][0]+1
        repl = cr[c[u][0]:c[v-1][0]+1] if u < v else []
        if repl and end < len(pr) and not repl[-1].endswith("\n"):
            repl[-1] += "\n"
        edits.append((start,end,repl))
    previous = len(pr)
    for start,end,repl in reversed(edits):
        if end > previous or start > end:
            raise ValueError(f"{name}: overlapping UI edits")
        pr[start:end] = repl
        previous = start
    return "".join(pr), len(edits)


def without_modules(text):
    for marker in (UI_TOKEN, DEBUG_TOKEN):
        pre, _, post = split_module(text, marker)
        text = pre + post
    return text


DIAGNOSTIC_CORE = {
    "Extensions/src/runtime.js": (
        ("  function makeFetch(kind, R, nativeFetch)", "  var menuItems = {};"),
    ),
    "Extensions/src/mse-bridge.js": (
        ("  var lastTransport = 'none';", "  var gatewayQueue = Promise.resolve();"),
        ("  var gatewayQueue = Promise.resolve();", "  function nextModelObservation()"),
        ("    agent: function (payload, onStage)", "    debugEnabled: function ()"),
        ("    sendDump: function (type, dump", "    chat: function (text, onChunk)"),
    ),
}


def diagnostic_core_sources(base):
    records = []
    for name, sections in DIAGNOSTIC_CORE.items():
        before, after = baseline(base, name), (ROOT / name).read_bytes().decode("utf-8")
        if before == after:
            continue
        old, new = source_code(before, None), source_code(after, None)
        if name.endswith("/mse-bridge.js"):
            old, new = old.replace("window.", "__ssW."), new.replace("window.", "__ssW.")
        erased_old, erased_new = old, new
        for start, end in sections:
            a, z = region(old, start, end), region(new, start, end)
            erased_old = replace_once(erased_old, a, "$diagnostic-section$\n")
            erased_new = replace_once(erased_new, z, "$diagnostic-section$\n")
            if a != z:
                records.append((name, start, end, a, z))
        if erased_old != erased_new:
            raise ValueError(f"{name}: change outside declared diagnostic sections")
    return records


def project_diagnostic_core(package, name, records):
    result, count = package, 0
    for source, start, end, old, new in records:
        actual = region(result, start, end)
        revised, edits = transfer(old, new, actual, name + " [" + source + " diagnostics]")
        result = replace_once(result, actual, revised)
        count += edits
    return result, count


def equal_js_layout(left, right):
    driver = ACORN_SETUP + r"""
const acorn = require('acorn'), crypto = require('node:crypto');
const [left, right] = JSON.parse(fs.readFileSync(0,'utf8'));
function fingerprint(source) {
  const tokens = [], comments = [];
  acorn.parse(source, {
    ecmaVersion:'latest',allowHashBang:true,
    onToken:t=>{if(t.type.label!=='eof') tokens.push([t.start,t.end]);},
    onComment:(block,body,start,end)=>comments.push([start,end])
  });
  const spans=tokens.concat(comments).sort((a,b)=>a[0]-b[0]), hash=crypto.createHash('sha256');
  let previous=0;
  for (const [start,end] of spans) {
    const raw=source.slice(start,end), gap=source.slice(previous,start);
    hash.update(JSON.stringify([/[\r\n\u2028\u2029]/.test(gap),raw]));
    previous=end;
  }
  return hash.digest('hex');
}
process.stdout.write(fingerprint(left)===fingerprint(right)?'yes':'no');
"""
    return subprocess.run(
        ["node", "-e", driver], cwd=ROOT, check=True,
        input=json.dumps([left, right]), text=True, stdout=subprocess.PIPE,
    ).stdout == "yes"


def sha(data):
    return hashlib.sha256(data.encode()).hexdigest()


SOURCE_FILES = (SOURCE, DEBUG, CSS, "Extensions/src/runtime.js", "Extensions/src/mse-bridge.js", "Extensions/src/mse-auth.js")
THEMES = ("Extensions/Desktop/theme.css", "Extensions/Android/theme.css")
LOCK_FILES = SOURCE_FILES + PLATFORMS + THEMES


def projection_summary(source, package):
    left = [line for _, line in significant(source)[1]]
    right = [line for _, line in significant(package)[1]]
    changes = []
    matches = 0
    for op, i, j, u, v in difflib.SequenceMatcher(None, left, right, autojunk=False).get_opcodes():
        if op == "equal":
            matches += j - i
        else:
            changes.append((op, i, j, u, v, sha(json.dumps(left[i:j], ensure_ascii=False)), sha(json.dumps(right[u:v], ensure_ascii=False))))
    return {"matching_lines": matches, "source_lines": len(left), "package_lines": len(right),
            "platform_hunks": len(changes), "projection_sha256": sha(json.dumps(changes, ensure_ascii=False))}


def make_lock(files):
    for name in THEMES:
        if files[name] != files[CSS]:
            raise ValueError(f"{name}: stylesheet differs from shared source")
    ui = source_code(files[SOURCE], files[CSS])
    debug = source_code(files[DEBUG], None)
    projections = {}
    for name in PLATFORMS:
        script = files[name]
        subprocess.run(["node", "--check"], input=script, text=True, check=True, stdout=subprocess.DEVNULL)
        projections[name] = {"ui": projection_summary(ui, split_module(script, UI_TOKEN)[1]),
                             "debug": projection_summary(debug, split_module(script, DEBUG_TOKEN)[1])}
    for name in SOURCE_FILES:
        if name.endswith(".js"):
            subprocess.run(["node", "--check"], input=files[name], text=True, check=True, stdout=subprocess.DEVNULL)
    return {"schema": 1, "files": {name: sha(files[name]) for name in LOCK_FILES}, "projections": projections}


def check_lock(expected, actual):
    if expected.get("schema") != 1:
        raise ValueError("unsupported shell lock schema")
    if expected != actual:
        stale = [name for name in LOCK_FILES if expected.get("files", {}).get(name) != actual["files"][name]]
        detail = ", ".join(stale) or "projection records"
        raise ValueError(f"shell lock is stale: {detail}; synchronize from a verified prior revision or explicitly record reviewed platform changes")


def load_current():
    return {name: (ROOT / name).read_bytes().decode("utf-8") for name in LOCK_FILES}


def write_lock(lock):
    (ROOT / LOCK).write_text(json.dumps(lock, indent=2) + "\n")


def project(base, current):
    old = {name: baseline(base, name) for name in LOCK_FILES}
    previous = json.loads(baseline(base, LOCK))
    if previous.get("schema") != 1 or previous.get("files") != {name: sha(old[name]) for name in LOCK_FILES}:
        raise ValueError("base revision does not contain a verified shell lock")
    if current["Extensions/src/mse-auth.js"] != old["Extensions/src/mse-auth.js"]:
        raise ValueError("authentication source changes require intentional platform reconciliation")
    old_ui = source_code(old[SOURCE], old[CSS])
    new_ui = source_code(current[SOURCE], current[CSS])
    old_debug = source_code(old[DEBUG], None)
    new_debug = source_code(current[DEBUG], None)
    diagnostics = diagnostic_core_sources(base)
    outputs = dict(current)
    for name in PLATFORMS:
        original = old[name]
        pre, block, post = split_module(original, UI_TOKEN)
        revised, _ = transfer(old_ui, new_ui, block, name)
        merged = pre + revised + post
        dpre, dblock, dpost = split_module(merged, DEBUG_TOKEN)
        debug_revised, _ = transfer(old_debug, new_debug, dblock, name + " [debug]")
        merged = dpre + debug_revised + dpost
        if without_modules(original) != without_modules(merged):
            raise ValueError(f"{name}: synchronization edited outside projected modules")
        merged, _ = project_diagnostic_core(merged, name, diagnostics)
        outputs[name] = merged
    for name in THEMES:
        if old[name] != old[CSS]:
            raise ValueError(f"{name}: base stylesheet differs from shared source")
        outputs[name] = current[CSS]
    return old, outputs


def main():
    parser = argparse.ArgumentParser(description="Synchronize shared extension shell changes and verify the standalone release lock")
    parser.add_argument("--base", help="verified prior revision containing the shell lock")
    parser.add_argument("--check", action="store_true", help="verify current sources and package consistency without history")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--record", action="store_true", help="record deliberately reviewed source and platform changes")
    parser.add_argument("--normalize-layout", action="store_true", help="permit formatting-only reconciliation when projecting from --base")
    args = parser.parse_args()
    if args.record and (args.base or args.check):
        parser.error("--record is separate from --base and --check")
    if args.normalize_layout and not args.base:
        parser.error("--normalize-layout requires --base")
    current = load_current()
    if args.base:
        base = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options", args.base + "^{commit}"], cwd=ROOT, text=True).strip()
        old, outputs = project(base, current)
        for name in PLATFORMS + THEMES:
            if args.check and current[name] != outputs[name]:
                raise ValueError(f"{name}: generated asset is stale")
            if not args.check and current[name] not in (old[name], outputs[name]):
                if not (args.normalize_layout and name in PLATFORMS and without_modules(current[name]) == without_modules(outputs[name]) and equal_js_layout(current[name], outputs[name])):
                    raise ValueError(f"{name}: unexpected local modifications; will not overwrite")
    else:
        outputs = current
    lock = make_lock(outputs)
    if args.check or not (args.base or args.record):
        check_lock(json.loads((ROOT / LOCK).read_text()), lock)
    elif not args.dry_run:
        if args.base:
            for name in PLATFORMS + THEMES:
                if outputs[name] != current[name]:
                    (ROOT / name).write_text(outputs[name])
        write_lock(lock)
    print(json.dumps(lock, indent=2))


if __name__ == "__main__":
    main()
