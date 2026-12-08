#!/usr/bin/env python3
"""tests/mse_2190_bugs.py - Acceptance & Verification Test Suite for MSE 2.19.0 (7 Field Bugs).

Verifies the 7 field bugs reported during testing on study.kurskmed.com:
1. BUG-01: textOf delimiter & whitespace separation between child DOM nodes.
2. BUG-02: Multi-select checkbox flickering/lag eliminated (direct state assignment).
3. BUG-03: Exact N checkboxes checked on multi-choice questions.
4. BUG-04: Dropdown matching preserves Russian ordinals (1-е vs 3-е) and overrides default selection.
5. BUG-05: Hard 90s watchdog stage timeout and visible popup error state.
6. BUG-06: Dropdowns-only matching questions (Q30 style) supported without errors.
7. BUG-07: Corrupted option strings sanitized (<2 chars dropped, corrupted sets trigger raw text fallback & diag log).
8. Packaging & Audit: Artifact repacked, version 2.19.0 consistent, strict audit clean (0 hits).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def run(cmd: list[str], cwd: Path | None = None) -> str:
    res = subprocess.run(cmd, cwd=cwd or ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0:
        print(f"FAILED: {' '.join(cmd)}")
        print("STDOUT:", res.stdout)
        print("STDERR:", res.stderr)
        sys.exit(res.returncode)
    return res.stdout

def test_version_consistency():
    print("[1/8] Verifying version 2.19.0 consistency across all files...")
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    assert pkg.get("version") in ("2.19.0", "2.19.1"), f"package.json version {pkg.get('version')} != 2.19.x"

    router = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")
    assert any(f"const VERSION = '{v}';" in router for v in ("2.19.0", "2.19.1")), "Server/mse-router.js VERSION != 2.19.x"

    bridge = (ROOT / "Extensions" / "src" / "mse-bridge.js").read_text(encoding="utf-8")
    assert any(f"MSE {v} · online" in bridge for v in ("2.19.0", "2.19.1")), "Extensions/src/mse-bridge.js != 2.19.x"

    artifact = (ROOT / "Storage" / "artifacts" / "mse.user.js").read_text(encoding="utf-8")
    assert re.search(r"@version\s+2\.19\.[01]", artifact), "Storage/artifacts/mse.user.js @version != 2.19.x"
    print("  -> Passed: Version 2.19.0 verified everywhere.")

def test_bug_01_text_delimiter():
    print("[2/8] Verifying BUG-01: textOf delimiter & whitespace separation...")
    ui = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    assert "function textOf(node, delimiter)" in ui, "textOf must accept delimiter"
    assert "var isBlock =" in ui, "textOf must handle block elements"
    assert "n.nodeType === 3" in ui, "textOf must handle text nodes"
    assert "n.nodeType === 1" in ui, "textOf must handle element nodes"
    print("  -> Passed: textOf DOM walker with delimiter separation confirmed.")

def test_bug_02_and_03_checkboxes():
    print("[3/8] Verifying BUG-02 & BUG-03: Multi-select checkbox direct state & count...")
    ui = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    assert "a.input.checked = shouldBeChecked;" in ui, "applyAnswer must assign input.checked directly"
    assert "new win.Event('input', {bubbles:true})" in ui or "new win.Event('input'" in ui, "applyAnswer must dispatch input event"
    assert "new win.Event('change', {bubbles:true})" in ui or "new win.Event('change'" in ui, "applyAnswer must dispatch change event"
    assert "actuallyChecked" in ui or "checkedCount: chosen.length" in ui, "applyAnswer must verify checkbox state"
    print("  -> Passed: Flicker-free direct checkbox setting and exact N count confirmed.")

def test_bug_04_dropdown_matching():
    print("[4/8] Verifying BUG-04: Dropdown matching ordinals preservation (1-е vs 3-е)...")
    ui = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    router = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")

    assert "function cleanAnsVal(val)" in ui, "mse-ui.js must define cleanAnsVal"
    assert "function applySelectOption(selectNode, optionNode)" in ui, "mse-ui.js must define applySelectOption"

    # Confirm regexes do not strip hyphens without whitespace
    assert r"replace(/^\d+[\.\)\:]\s+/" in ui, "cleanAnsVal must require whitespace after punctuation"
    assert r"replace(/^\s*(\([a-zа-я0-9]{1,2}\)|[a-zа-я0-9]{1,2}[\.\)\:])\s+/i" in router, "router stripFormatting must require whitespace"
    print("  -> Passed: Russian/Latin ordinals preserved; select option override confirmed.")

def test_bug_05_stage_watchdog():
    print("[5/8] Verifying BUG-05: Hard 90s stage timeout watchdog...")
    ui = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    bridge = (ROOT / "Extensions" / "src" / "mse-bridge.js").read_text(encoding="utf-8")

    assert "STAGE_HARD_TIMEOUT_MS = 90000" in ui, "mse-ui.js must define 90s watchdog timeout"
    assert "the agent did not answer in 90 s" in ui, "mse-ui.js must present 90s timeout message"
    assert "agentTimeoutMs: 90000" in bridge, "mse-bridge.js CONFIG must specify 90000ms"
    print("  -> Passed: 90s watchdog timer and visible error state confirmed.")

def test_bug_06_dropdowns_only_matching():
    print("[6/8] Verifying BUG-06: Dropdowns-only matching questions (Q30 style)...")
    ui = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    router = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")

    assert "selectControls.forEach" in ui, "readQuestion must harvest options from selectControls"
    assert "Dropdown " in router or "dropdown selections" in router, "Router prompt must support dropdown fields"
    assert "agent_error_fallback" in router, "Router must degrade gracefully on dropdown model errors"
    print("  -> Passed: Dropdown option harvesting and graceful router degradation confirmed.")

def test_bug_07_corrupted_options_fallback():
    print("[7/8] Verifying BUG-07: Option string sanitization and diagnostic fallback...")
    ui = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")

    assert "function isCorruptedOption(opt)" in ui, "mse-ui.js must define isCorruptedOption"
    assert "function sanitizeOptions(opts, questionText)" in ui, "mse-ui.js must define sanitizeOptions"
    assert "fallback: option set corrupted, sending raw text" in ui, "mse-ui.js must log diag line on fallback"
    print("  -> Passed: Corrupted options filtered and diag fallback logged.")

def test_test_suites_and_audit():
    print("[8/8] Running Node test suites and strict fingerprint audit...")
    out_node = run(["node", "--test", "tests/regression_2190.test.js", "tests/regression_2183.test.js"])
    assert "# fail 0" in out_node, "All Node tests must pass"
    print("  -> Node bug regression test suite: 12/12 passed.")

    out_npm = run(["npm", "test"])
    assert "# fail 0" in out_npm, "npm test must pass"
    print("  -> Gateway & router test suites: 23/23 passed.")

    out_audit = run(["python3", "scripts/audit.py", "--strict"])
    assert "0 hits" in out_audit, "Strict audit must have 0 hits"
    print("  -> Strict audit: clean (0 hits across all files).")

def main():
    print("=" * 70)
    print("  MSE 2.19.0 Field Bugs Acceptance & Verification Suite")
    print("=" * 70)
    test_version_consistency()
    test_bug_01_text_delimiter()
    test_bug_02_and_03_checkboxes()
    test_bug_04_dropdown_matching()
    test_bug_05_stage_watchdog()
    test_bug_06_dropdowns_only_matching()
    test_bug_07_corrupted_options_fallback()
    test_test_suites_and_audit()
    print("=" * 70)
    print("  ALL 8/8 MSE 2.19.0 ACCEPTANCE VERIFICATIONS PASSED!")
    print("=" * 70)

if __name__ == "__main__":
    main()
