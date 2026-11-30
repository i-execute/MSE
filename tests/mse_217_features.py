"""Acceptance tests for MSE 2.17.0 new features:
1. Server router homoglyph-aware and fuzzy matching (Levenshtein <= 2, substring), returning matched: 'fuzzy' or bestMatch on error.
2. Bridge debug defaults (strictly OFF), dumpsQueued tracking, <=150KB client cap, lazy response body reading, skipping on weak network.
3. UI dump rate-limiting (<= 1 per question identity), debug: dump queued (N) indicator, connecting bestMatch from agent_error.
4. CSS cold blue/periwinkle/neon gamer theme variables, error rows and log entries word-break/wrapping.
5. TUI palette centralization (PALETTE dict with owner will replace comment, grep check).
"""
import os
import re
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def test_1_router_fuzzy_and_homoglyphs():
    print("Testing Requirement 1: Router homoglyph-aware matching and fuzzy matching...")
    node_test = """
    const router = require('./Server/mse-router.js');
    const { matchOption, findBestMatch, normOpt, levenshteinDist } = router;

    // 1. Homoglyphs normalization
    // Cyrillic 'а' (\u0430) vs Latin 'a'
    const cyrA = 'BR\u0421A1'; // Cyrillic C
    const hitCyr = matchOption(cyrA, ['BRCA1', 'TP53']);
    if (!hitCyr || hitCyr.option !== 'BRCA1') {
      throw new Error('Homoglyph match failed: expected BRCA1, got ' + (hitCyr && hitCyr.option));
    }
    if (hitCyr.matched !== 'exact') {
      throw new Error('Normalized homoglyph match should be exact, got ' + hitCyr.matched);
    }

    // 2. Fuzzy match: Levenshtein distance <= 2
    // 'Pari' -> 'Paris' (distance 1)
    const hitLev = matchOption('Pari', ['Paris', 'Lyon', 'Marseille']);
    if (!hitLev || hitLev.option !== 'Paris') {
      throw new Error('Levenshtein match failed: expected Paris, got ' + (hitLev && hitLev.option));
    }
    if (hitLev.matched !== 'fuzzy') {
      throw new Error('Levenshtein match must have matched: "fuzzy", got ' + hitLev.matched);
    }

    // 3. Substring match
    const hitSub = matchOption('Deoxyribo', ['Deoxyribonucleic acid', 'Ribonucleic acid']);
    if (!hitSub || hitSub.option !== 'Deoxyribonucleic acid') {
      throw new Error('Substring match failed: expected Deoxyribonucleic acid, got ' + (hitSub && hitSub.option));
    }
    if (hitSub.matched !== 'fuzzy') {
      throw new Error('Substring match must have matched: "fuzzy", got ' + hitSub.matched);
    }

    // 4. Unmatched option: returns null from matchOption, and findBestMatch computes closest option + score
    const noMatch = matchOption('Strasbourg', ['Paris', 'Lyon', 'Marseille']);
    if (noMatch !== null) {
      throw new Error('Expected no match for Strasbourg, got ' + noMatch);
    }
    const best = findBestMatch('Strasbourg', ['Paris', 'Lyon', 'Marseille']);
    if (!best || !best.option || typeof best.score !== 'number') {
      throw new Error('findBestMatch must return option and numeric score, got ' + JSON.stringify(best));
    }

    console.log('Requirement 1 unit checks passed.');
    """
    res = subprocess.run(["node", "-e", node_test], cwd=str(ROOT), capture_output=True, text=True)
    assert res.returncode == 0, f"Router matching test failed: {res.stderr}\n{res.stdout}"
    print("  -> Passed: Homoglyph and fuzzy matching verified.")


def test_2_bridge_debug_and_dumps():
    print("Testing Requirement 2: Bridge debug default OFF, dumpsQueued, 150KB cap, lazy text reading, weak network...")
    bridge_code = (ROOT / "Extensions/src/mse-bridge.js").read_text(encoding="utf-8")

    # 1. Debug strictly OFF by default
    assert "debugEnabled: function ()" in bridge_code
    assert "lsGet('mse.debug.enabled') === '1'" in bridge_code

    # 2. dumpsQueued tracking
    assert "dumpsQueued" in bridge_code
    assert "getDumpsQueued" in bridge_code

    # 3. Client dump cap <= 150 KB
    assert "150 * 1024" in bridge_code or "153600" in bridge_code or "150000" in bridge_code

    # 4. Lazy response text reading in onDebugTraffic (only reads body when route is 'net')
    assert "isNetRoute" in bridge_code
    assert "net" in bridge_code
    assert "cloneP.text()" in bridge_code or "response.clone().text()" in bridge_code

    # 5. Skip dumps on weak network connections
    assert "saveData" in bridge_code
    assert "effectiveType" in bridge_code
    assert "2g" in bridge_code and "3g" in bridge_code

    print("  -> Passed: Bridge debug defaults, queue tracking, cap, and lazy reading verified.")


def test_3_ui_features():
    print("Testing Requirement 3: UI dump rate limiting, debug queued indicator, bestMatch connection...")
    ui_code = (ROOT / "Extensions/src/mse-ui.js").read_text(encoding="utf-8")

    # 1. Rate-limit dumps to at most 1 per question identity
    assert "dumpedQuestionIdentities" in ui_code

    # 2. Render "debug: dump queued (N)" indicator
    assert "debug: dump queued (" in ui_code
    assert "debugQueueIndicator" in ui_code
    assert "debug-dump-queued" in ui_code

    # 3. Connect bestMatch from agent_error
    assert "bestMatch" in ui_code
    assert "closestMatch" in ui_code
    assert "agent suggests:" in ui_code

    print("  -> Passed: UI rate-limiting, debug queue indicator, and bestMatch verified.")


def test_4_theme_css_and_overflow():
    print("Testing Requirement 4: CSS cold blue/periwinkle theme and text overflow wrapping...")
    css_code = (ROOT / "Extensions/src/theme.css").read_text(encoding="utf-8")

    # 1. Cold blue / periwinkle / neon gamer theme variables
    assert "--paper" in css_code
    assert "--accent" in css_code
    assert "#090d16" in css_code or "#0b0f19" in css_code or "#0f172a" in css_code
    assert "#38bdf8" in css_code or "#58a6ff" in css_code

    # 2. .err-row and .log word-break and wrapping
    err_match = re.search(r'\.err-row\s*\{([^}]+)\}', css_code)
    assert err_match, ".err-row must be defined in theme.css"
    assert "word-break:break-word" in css_code or "overflow-wrap:anywhere" in css_code

    log_match = re.search(r'\.log\s*\{([^}]+)\}', css_code)
    assert log_match, ".log must be defined in theme.css"

    log_ln_match = re.search(r'\.log\s+\.ln\s*\{([^}]+)\}', css_code)
    assert log_ln_match, ".log .ln must be defined in theme.css"
    assert "word-break:break-word" in log_ln_match.group(1) or "overflow-wrap:anywhere" in log_ln_match.group(1)
    assert "white-space:normal" in log_ln_match.group(1)

    print("  -> Passed: Theme CSS variables and word-break/wrapping verified.")


def test_5_tui_palette():
    print("Testing Requirement 5: TUI PALETTE centralization and owner comment...")
    setup_code = (ROOT / "Server/stack/mse_setup.py").read_text(encoding="utf-8")

    # 1. PALETTE dict defined
    assert "PALETTE = {" in setup_code, "PALETTE dict must be defined in mse_setup.py"

    # 2. Comment: owner will replace / владелец заменит
    assert "владелец заменит" in setup_code or "owner will replace" in setup_code

    # 3. class theme references PALETTE
    assert "class theme:" in setup_code
    assert 'PALETTE["frame"]' in setup_code or 'PALETTE["accent"]' in setup_code

    # 4. No stray hardcoded 38;5 / 48;5 ANSI codes outside PALETTE
    lines = setup_code.split("\n")
    palette_lines = []
    in_palette = False
    outside_color_hits = []
    for idx, line in enumerate(lines, 1):
        if line.strip().startswith("PALETTE = {"):
            in_palette = True
            continue
        if in_palette:
            if line.strip() == "}":
                in_palette = False
            continue
        # Check if line contains ANSI 38;5 or 48;5 color codes outside PALETTE
        if re.search(r'["\'](38;5;\d+|48;5;\d+)', line):
            outside_color_hits.append((idx, line))

    assert len(outside_color_hits) == 0, f"Found hardcoded colors outside PALETTE: {outside_color_hits}"
    print("  -> Passed: TUI PALETTE dict centralized with required comment and clean grep check.")


if __name__ == "__main__":
    test_1_router_fuzzy_and_homoglyphs()
    test_2_bridge_debug_and_dumps()
    test_3_ui_features()
    test_4_theme_css_and_overflow()
    test_5_tui_palette()
    print("\nALL 5 REQUIREMENTS VERIFIED SUCCESSFULLY!")
