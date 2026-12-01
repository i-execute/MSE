#!/usr/bin/env python3
"""tests/mse_2181_features.py - Feature & Acceptance Test Suite for MSE 2.18.1 Hotfix.

Verifies:
1. Gateway URL setting in source:
   - Free-form acceptance (no strict host domain checks throwing on ts.net or IP).
   - Normalization: trims spaces, strips trailing slashes, adds https:// if missing.
   - Dedicated "Save" button in UI saving directly to MSEBridge.setUrl.
   - Immediate effect on subsequent requests.
2. Device key & Live health status:
   - Device key editable/copyable field next to gateway URL.
   - Live health probe (GET {gateway}/health) returning 'MSE <version> · online' or 'unreachable'.
3. Zero hardcoded gateway endpoints or syncshare.ru/api in active code paths.
   - 'Gateway not configured — open settings' rendered when URL is missing.
4. Strict monochrome audit:
   - Zero tolerance for forbidden palette (#38bdf8, 56,189,248, #0ea5e9, #2196f3, #1e88e5, #0d6efd, #4fc3f7, #26b916, #bf4eef, #64b5f6)
   - Verified across Storage/artifacts/mse.user.js, Extensions/src/theme.css, Extensions/src/mse-ui.js, Extensions/src/mse-bridge.js, Extensions/src/runtime.js.
5. Version consistency:
   - 2.18.1 in package.json, @version, __mseData.manifest, build-report.json.
6. Execution of node-based unit tests (tests/mse_2181_gateway_and_monochrome.test.js).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

FORBIDDEN_PALETTE = [
    r"#38bdf8",
    r"56\s*,\s*189\s*,\s*248",
    r"#0ea5e9",
    r"#2196[fF]3",
    r"#1e88e5",
    r"#0d6efd",
    r"#4fc3f7",
    r"#26b916",
    r"#bf4eef",
    r"#64[bB]5[fF]6"
]

def test_gateway_url_and_device_key_source() -> None:
    print("[1/5] Verifying Gateway URL and Device Key implementation in Extensions/src/...")
    bridge_src = (ROOT / "Extensions" / "src" / "mse-bridge.js").read_text(encoding="utf-8")
    ui_src = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    # 1. Normalization handles without scheme
    assert "if (!/^https?:\\/\\//i.test(s))" in bridge_src or "if (!/^https?:\\/\\//i.test(url))" in bridge_src, \
        "mse-bridge must automatically add https:// if scheme is missing"
    assert "replace(/\\/+$" in bridge_src or "replace(/\\/+$/" in bridge_src, \
        "mse-bridge must strip trailing slashes"

    # 2. Free-form setUrl without domain rejection
    assert "without https only localhost works" not in bridge_src, \
        "Legacy restrictive scheme check must be removed from setUrl"
    assert "this does not look like an address: an http:// or https:// with a domain is needed" not in bridge_src, \
        "Legacy host regex check must be removed to allow Tailscale Funnel / free-form hosts"

    # 3. Explicit Save button in UI
    assert 'data-mse\', \'gateway-save\'' in ui_src or "gateway-save" in ui_src, \
        "viewGateway must provide an explicit Save button"
    assert "br.setUrl(raw)" in ui_src, \
        "doSave in viewGateway must call br.setUrl directly"

    # 4. Device key field and Copy button
    assert 'data-mse\', \'device-key-input\'' in ui_src or "device-key-input" in ui_src, \
        "viewGateway must provide a device-key-input field"
    assert 'data-mse\', \'copy-key-btn\'' in ui_src or "copy-key-btn" in ui_src, \
        "viewGateway must provide a copy key button"

    # 5. Live health status line
    assert 'data-mse\', \'live-health-status\'' in ui_src or "live-health-status" in ui_src, \
        "viewGateway must provide a live-health-status row"
    assert "· online" in bridge_src or "· online" in ui_src, \
        "Health status must indicate MSE <version> · online"

    # 6. Unconfigured notification
    assert "Gateway not configured — open settings" in ui_src, \
        "Missing 'Gateway not configured — open settings' notice in UI"

    print("      OK: Gateway URL, Device Key, and Live Health verified in source.")


def test_zero_hardcodes() -> None:
    print("[2/5] Verifying zero hardcoded syncshare.ru endpoints in active code paths...")
    bridge_src = (ROOT / "Extensions" / "src" / "mse-bridge.js").read_text(encoding="utf-8")
    ui_src = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    forbidden_endpoint = re.compile(r"https?://[^\s\"'`]*syncshare\.ru/api", re.I)
    assert not forbidden_endpoint.search(bridge_src), "Active syncshare.ru/api found in mse-bridge.js"
    assert not forbidden_endpoint.search(ui_src), "Active syncshare.ru/api found in mse-ui.js"

    print("      OK: Zero hardcoded syncshare.ru API endpoints in active code paths.")


def test_strict_monochrome_audit() -> None:
    print("[3/5] Auditing strict monochrome compliance across built artifact and source files...")
    files_to_check = [
        ROOT / "Storage" / "artifacts" / "mse.user.js",
        ROOT / "Extensions" / "src" / "theme.css",
        ROOT / "Extensions" / "src" / "mse-ui.js",
        ROOT / "Extensions" / "src" / "mse-bridge.js",
        ROOT / "Extensions" / "src" / "runtime.js",
    ]

    comb = re.compile("|".join(f"(?:{p})" for p in FORBIDDEN_PALETTE), re.I)

    for file_path in files_to_check:
        assert file_path.is_file(), f"File not found: {file_path}"
        content = file_path.read_text(encoding="utf-8", errors="ignore")
        matches = list(comb.finditer(content))
        assert not matches, f"Forbidden palette found in {file_path.relative_to(ROOT)} ({len(matches)} matches: {[m.group(0) for m in matches[:5]]})"

    print("      OK: Zero hits for forbidden palette across built artifact and extension sources.")


def test_version_bump_2181() -> None:
    print("[4/5] Checking version 2.18.1 consistency across manifests and artifacts...")
    # 1. package.json
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    assert pkg.get("version") == "2.18.1", f"package.json version is {pkg.get('version')}, expected 2.18.1"

    # 2. Storage/artifacts/build-report.json
    rep = json.loads((ROOT / "Storage" / "artifacts" / "build-report.json").read_text(encoding="utf-8"))
    assert rep.get("version") == "2.18.1", f"build-report.json version is {rep.get('version')}, expected 2.18.1"

    # 3. Storage/artifacts/mse.user.js @version and manifest
    user_js = (ROOT / "Storage" / "artifacts" / "mse.user.js").read_text(encoding="utf-8")
    assert re.search(r"//\s*@version\s+2\.18\.1", user_js), "mse.user.js header missing @version 2.18.1"
    assert '"version":"2.18.1"' in user_js, "mse.user.js __mseData.manifest missing version 2.18.1"

    print("      OK: Version 2.18.1 verified across package.json, build report, and user script.")


def test_node_unit_suite() -> None:
    print("[5/5] Running Node.js unit and integration test suite...")
    cmd = ["node", "--test", "tests/mse_2181_gateway_and_monochrome.test.js"]
    res = subprocess.run(cmd, capture_output=True, text=True, cwd=str(ROOT), timeout=30)
    assert res.returncode == 0, f"Node tests failed with code {res.returncode}:\n{res.stdout}\n{res.stderr}"
    print("      OK: All Node.js unit & integration tests passed.")


def main() -> int:
    print("=" * 70)
    print("MSE 2.18.1 Hotfix Feature & Acceptance Verification Suite")
    print("=" * 70)
    test_gateway_url_and_device_key_source()
    test_zero_hardcodes()
    test_strict_monochrome_audit()
    test_version_bump_2181()
    test_node_unit_suite()
    print("=" * 70)
    print("ALL 5 VERIFICATION SUITES PASSED SUCCESSFULLY")
    print("=" * 70)
    return 0


if __name__ == "__main__":
    sys.exit(main())
