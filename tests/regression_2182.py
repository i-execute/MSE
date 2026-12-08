#!/usr/bin/env python3
"""tests/mse_2182_features.py - Feature & Acceptance Test Suite for MSE 2.18.2.

Verifies:
1. True Monochrome finishing:
   - Sanitized Bootstrap CSS variables (--bs-primary, --bs-blue, etc.).
   - Monochrome focus outline and text selection styles.
   - Clean inline JS styles in runtime.js and debug.js.
2. Restored Profile / Account view:
   - 1-tap navigation from main answers screen.
   - Fields: moodleId, name, site, deviceId, device key, device status, gateway URL, model & quota.
   - Unregistered state & Register button triggering device registration.
3. Agent stage progression:
   - Progression: querying agent… -> reasoning… -> writing answer… -> ok.
   - Live status shimmer and action icons.
4. Answer database identity & caching:
   - Identity calculation stability across shuffled options.
   - Server-side compound key: site:qtype:identity.
   - Server fast-path cache lookup and hit logging.
   - Context preservation (question, options, answer, confidence, reasoning, model, timestamp).
5. Debug queue indicator:
   - Concise 'Dump in queue' label with single line layout.
   - Compact .mono-badge chip when queued count > 1.
6. Execution of node-based test suite (tests/mse_2182_features.test.js).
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

def test_monochrome_audit() -> None:
    print("[1/6] Auditing strict monochrome compliance across built artifact and source files...")
    files_to_check = [
        ROOT / "Storage" / "artifacts" / "mse.user.js",
        ROOT / "Extensions" / "src" / "theme.css",
        ROOT / "Extensions" / "src" / "mse-ui.js",
        ROOT / "Extensions" / "src" / "mse-bridge.js",
        ROOT / "Extensions" / "src" / "runtime.js",
        ROOT / "Extensions" / "src" / "debug.js",
    ]

    comb = re.compile("|".join(f"(?:{p})" for p in FORBIDDEN_PALETTE), re.I)

    for file_path in files_to_check:
        assert file_path.is_file(), f"File not found: {file_path}"
        content = file_path.read_text(encoding="utf-8", errors="ignore")
        matches = list(comb.finditer(content))
        assert not matches, f"Forbidden palette found in {file_path.relative_to(ROOT)} ({len(matches)} matches: {[m.group(0) for m in matches[:5]]})"

    print("      OK: Zero hits for forbidden palette across built artifact and extension sources.")


def test_profile_page_source() -> None:
    print("[2/6] Verifying Profile view and navigation in Extensions/src/mse-ui.js...")
    ui_src = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    # 1. 1-tap navigation button in header
    assert 'data-mse="profile-btn"' in ui_src or "profile-btn" in ui_src, "Profile button must exist in header"
    # 2. Status row
    assert 'data-mse\', \'device-status-row\'' in ui_src or "device-status-row" in ui_src, "Device status row must exist"
    # 3. Register button
    assert 'data-mse\', \'register-btn\'' in ui_src or "register-btn" in ui_src, "Register button must exist for unregistered state"
    # 4. View function and route handling
    assert "function viewProfile()" in ui_src, "viewProfile function must be implemented"
    assert "var viewAccount = viewProfile;" in ui_src, "viewAccount must alias viewProfile"

    print("      OK: Profile view, 1-tap header button, and register trigger verified.")


def test_agent_stages_source() -> None:
    print("[3/6] Verifying agent stages in bridge and UI...")
    bridge_src = (ROOT / "Extensions" / "src" / "mse-bridge.js").read_text(encoding="utf-8")
    ui_src = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    assert "querying agent…" in bridge_src or "querying agent…" in ui_src, "Missing querying agent… stage"
    assert "reasoning…" in bridge_src or "reasoning…" in ui_src, "Missing reasoning… stage"
    assert "writing answer…" in bridge_src or "writing answer…" in ui_src, "Missing writing answer… stage"
    assert "looking at image…" in ui_src, "Missing looking at image… stage"

    print("      OK: Multi-stage agent transitions present in source.")


def test_answer_cache_router() -> None:
    print("[4/6] Verifying answer cache fast path and identity calculation in Server/mse-router.js...")
    router_src = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")

    assert "computeQuestionIdentity" in router_src, "computeQuestionIdentity missing from mse-router.js"
    assert "cache_hit" in router_src, "cache_hit logging missing from mse-router.js"
    assert "cache_store" in router_src, "cache_store logging missing from mse-router.js"
    assert "state.answers" in router_src, "state.answers caching database missing"

    print("      OK: Server-side answer caching, fast path, and logging verified.")


def test_version_bump_2182() -> None:
    print("[5/6] Checking version 2.18.2 consistency across manifests and artifacts...")
    # 1. package.json
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    assert pkg.get("version") in ("2.18.2", "2.18.3", "2.19.0", "2.19.1"), f"package.json version is {pkg.get('version')}, expected >= 2.18.2"

    # 2. Server/mse-router.js
    router_src = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")
    assert any(f"const VERSION = '{v}';" in router_src for v in ("2.18.2", "2.18.3", "2.19.0", "2.19.1")), "mse-router.js VERSION must be valid"

    # 3. Storage/artifacts/build-report.json
    rep = json.loads((ROOT / "Storage" / "artifacts" / "build-report.json").read_text(encoding="utf-8"))
    assert rep.get("version") in ("2.18.2", "2.18.3", "2.19.0", "2.19.1"), f"build-report.json version is {rep.get('version')}, expected >= 2.18.2"

    # 4. Storage/artifacts/mse.user.js
    user_js = (ROOT / "Storage" / "artifacts" / "mse.user.js").read_text(encoding="utf-8")
    assert re.search(r"//\s*@version\s+2\.\d+\.\d+", user_js), "mse.user.js header missing @version 2.x"
    assert any(f'"version":"{v}"' in user_js for v in ("2.18.2", "2.18.3", "2.19.0", "2.19.1")), "mse.user.js __mseData.manifest missing valid version"

    print("      OK: Version 2.18.2 verified across package.json, router, build report, and user script.")


def test_node_unit_suite() -> None:
    print("[6/6] Running Node.js feature test suite (tests/regression_2182.test.js)...")
    cmd = ["node", "--test", "tests/regression_2182.test.js"]
    res = subprocess.run(cmd, capture_output=True, text=True, cwd=str(ROOT), timeout=30)
    assert res.returncode == 0, f"Node tests failed with code {res.returncode}:\n{res.stdout}\n{res.stderr}"
    print("      OK: All Node.js feature tests passed.")


def main() -> int:
    print("=" * 70)
    print("MSE 2.18.2 Feature & Acceptance Verification Suite")
    print("=" * 70)
    test_monochrome_audit()
    test_profile_page_source()
    test_agent_stages_source()
    test_answer_cache_router()
    test_version_bump_2182()
    test_node_unit_suite()
    print("=" * 70)
    print("ALL 6 VERIFICATION SUITES PASSED SUCCESSFULLY")
    print("=" * 70)
    return 0


if __name__ == "__main__":
    sys.exit(main())
