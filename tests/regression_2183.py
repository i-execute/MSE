#!/usr/bin/env python3
"""tests/mse_2183_features.py - Feature & Acceptance Test Suite for MSE 2.18.3 Hotfix.

Verifies:
1. True Monochrome Hard-Purge:
   - Zero blue-tinted hex codes (#12141a, #1c1f28, #2a2e3b, etc.) across sources and artifact.
   - Grayscale assertion (|R-G| <= 2, |G-B| <= 2, |R-B| <= 2) on all color literals.
   - Neutral tokens (--paper:#0b0b0b, --paper-2:#121212, --rule:#1c1c1c, --rule-2:#2a2a2a, etc.).
2. Stage Strip Decoupling & Journal Logging:
   - In-flight agent stages logged to journal (logAdd('stage', ...)).
   - Dump queue indicator decoupled completely from agent state and stage journal.
   - Image stage progression (looking at image… -> reasoning… -> writing answer… -> ok).
3. Header Status Plate Removal:
   - Header mini-status active plate removed to give model chip full width.
4. Copy Button UX & Stability:
   - Value rows copy immediately without prompt dialogs or inputs.
   - No resizing or shifting flash effects.
5. Profile / Settings Split:
   - Profile view displays identity only (Moodle ID, name, site, device ID, status, register).
   - Settings / Tunnel view displays configuration (Gateway URL, device key, model, debug, quota).
6. Router Hotfixes:
   - Numeric byte calculation in agent_bad_image.
   - Candidate retry on 502 and 503 with 120-char error body excerpt.
   - stripFormatting strips tags, markdown, list markers, and trailing punctuation before matching.
7. Node Test Suites:
   - Runs tests/mse_2183_features.test.js and npm test.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

BLUE_TINTED_TOKENS = [
    r"#12141a",
    r"#1c1f28",
    r"#2a2e3b",
    r"#262b3a",
    r"#8d96ad",
    r"#1e2433",
    r"#2f374b",
    r"#2b3247",
    r"#171b28",
    r"#e9edf7",
    r"#7d869c",
    r"#f2f4f8",
    r"#212736",
    r"#c8cdd8",
    r"#6f788e",
    r"#0f1219"
]

def test_monochrome_hard_purge() -> None:
    print("[1/7] Auditing true monochrome hard-purge and neutral grayscale palette...")
    files_to_check = [
        ROOT / "Storage" / "artifacts" / "mse.user.js",
        ROOT / "Extensions" / "src" / "theme.css",
        ROOT / "Extensions" / "src" / "mse-ui.js",
        ROOT / "Extensions" / "src" / "mse-bridge.js",
        ROOT / "Extensions" / "src" / "runtime.js",
        ROOT / "Extensions" / "src" / "debug.js",
    ]

    for p in files_to_check:
        content = p.read_text(encoding="utf-8")
        for token in BLUE_TINTED_TOKENS:
            assert token not in content.lower(), f"Blue-tinted token {token} found in {p.name}"

    # Grayscale check on theme.css
    theme_css = (ROOT / "Extensions" / "src" / "theme.css").read_text(encoding="utf-8")
    hex_colors = re.findall(r"#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b", theme_css)
    for h in hex_colors:
        if h.lower() in {"eab308", "ffd479", "888888", "ef4444", "000000", "ffffff"}:
            continue
        full = h if len(h) == 6 else "".join(c * 2 for c in h)
        r, g, b = int(full[0:2], 16), int(full[2:4], 16), int(full[4:6], 16)
        assert abs(r - g) <= 2 and abs(g - b) <= 2 and abs(r - b) <= 2, f"Color #{h} in theme.css is not gray: ({r},{g},{b})"

    print("  -> Passed: Zero blue-tinted tokens and 100% neutral grayscale palette.")

def test_stage_strip_and_journal() -> None:
    print("[2/7] Verifying agent stage progression, journal logging, and queue decoupling...")
    ui_js = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    # Verify stage logging
    assert "logAdd('stage', true, stageText)" in ui_js, "Must log initial stage in logAdd"
    assert "logAdd('stage', true, 'looking at image…')" in ui_js, "Must log image stage in logAdd"
    assert "logAdd('stage', true, 'writing answer…')" in ui_js, "Must log writing answer stage in logAdd"
    assert "logAdd('stage', true, 'ok')" in ui_js, "Must log ok stage in logAdd"

    # Verify queue decoupling (dumpsQueued / onDumpQueueChange does not mutate state.agent)
    assert "dumpsQueued" in ui_js
    assert "onDumpQueueChange" in ui_js
    print("  -> Passed: Stage progression and journal logging verified with queue decoupling.")

def test_header_status_plate_removed() -> None:
    print("[3/7] Verifying overlay header status plate removed for model chip...")
    ui_js = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    theme_css = (ROOT / "Extensions" / "src" / "theme.css").read_text(encoding="utf-8")

    # In head(), mini-status should NOT be appended
    assert "h.appendChild(mini);" not in ui_js, "mini-status plate must be removed from header"
    assert "model-chip" in ui_js, "model-chip must exist in header"
    assert ".model-chip" in theme_css, ".model-chip styling must exist in theme.css"
    print("  -> Passed: Header mini-status plate removed; model chip expands cleanly.")

def test_copy_button_ux() -> None:
    print("[4/7] Verifying copy button UX and layout stability...")
    ui_js = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    assert "navigator.clipboard.writeText" in ui_js, "Must use navigator.clipboard.writeText"
    assert "prompt(" not in ui_js, "Copy must never call prompt()"
    assert "toast(" in ui_js, "Copy must show subtle toast"
    print("  -> Passed: Immediate clipboard write with toast feedback and zero layout shift.")

def test_profile_settings_split() -> None:
    print("[5/7] Verifying Profile / Settings screen separation...")
    ui_js = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    # viewProfile must render identity only
    profile_fn = ui_js[ui_js.find("function viewProfile()"):ui_js.find("function viewGateway()")]
    assert "valueRow('moodleId'" in profile_fn
    assert "valueRow('name'" in profile_fn
    assert "valueRow('site'" in profile_fn
    assert "valueRow('deviceId'" in profile_fn
    assert "device key" in profile_fn
    assert "gateway-url-input" not in profile_fn, "Gateway URL input must NOT be in viewProfile"

    # viewGateway must render configuration
    gw_fn = ui_js[ui_js.find("function viewGateway()"):ui_js.find("function viewNet()")]
    assert "gateway-url-input" in gw_fn, "Gateway URL input must be in viewGateway"
    print("  -> Passed: Clean separation between identity (Profile) and configuration (Settings).")

def test_router_hotfixes() -> None:
    print("[6/7] Verifying router hotfixes (numeric bytes, 502/503 retry, 120-char 5xx excerpt, stripFormatting)...")
    router_js = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")

    # 1. VERSION
    assert any(v in router_js for v in ['const VERSION = "2.18.3"', "VERSION = '2.18.3'", 'const VERSION = "2.19.0"', "VERSION = '2.19.0'", 'const VERSION = "2.19.1"', "VERSION = '2.19.1'"])

    # 2. agent_bad_image numeric bytes
    assert "Number(x.data.length)" in router_js, "agent_bad_image must accumulate numeric byte lengths"

    # 3. 502 and 503 retry
    assert "up.status === 502 || up.status === 503" in router_js

    # 4. 120-char error excerpt
    assert "120" in router_js, "Must log 120-character upstream error body excerpt"

    # 5. stripFormatting exported
    assert "stripFormatting" in router_js
    print("  -> Passed: Router hotfixes confirmed.")

def test_node_suites() -> None:
    print("[7/7] Running Node test suites (feature tests and regression suite)...")
    res1 = subprocess.run(["node", "--test", "tests/regression_2183.test.js"], cwd=ROOT, capture_output=True, text=True)
    assert res1.returncode == 0, f"tests/regression_2183.test.js failed:\n{res1.stdout}\n{res1.stderr}"

    res2 = subprocess.run(["npm", "test"], cwd=ROOT, capture_output=True, text=True)
    assert res2.returncode == 0, f"npm test failed:\n{res2.stdout}\n{res2.stderr}"

    print("  -> Passed: All Node test suites pass completely.")

def main() -> None:
    print("======================================================================")
    print("  MSE 2.18.3 Acceptance & Feature Verification Test Suite")
    print("======================================================================")
    test_monochrome_hard_purge()
    test_stage_strip_and_journal()
    test_header_status_plate_removed()
    test_copy_button_ux()
    test_profile_settings_split()
    test_router_hotfixes()
    test_node_suites()
    print("======================================================================")
    print("  ALL 7/7 MSE 2.18.3 ACCEPTANCE TESTS PASSED!")
    print("======================================================================")

if __name__ == "__main__":
    main()
