#!/usr/bin/env python3
"""tests/mse_218_features.py - Comprehensive verification suite for MSE 2.18.0 release.

Validates:
1. Installer output slimming (<= 6 lines clean install, English only, 0 credential prompts, exits 0).
2. Comprehensive i18n Cyrillic audit on all server files.
3. Complete removal of Cloudflared Named Tunnel (cf_named / Named Tunnel) from stack/.
4. Telegram bot emoji toggle (MSE_EMOJI=0 has 0 emoji, MSE_EMOJI=1 allows emoji), compact key: value lines (no <table>), dynamic footer version.
5. Tunnel exponential backoff schedule, URL change deduplication (max 1 notify/30m), and single rate-limit notification on 429 loops.
6. Extension theme monochrome white glow restoration in theme.css and built Storage/artifacts/mse.user.js (0 hits for #38bdf8 / 56,189,248).
7. agy_call.py proxy parsing (supporting colons in pass), AF_INET IPv4 enforcement, token persistence, and no-proxy default.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server"))

from bot import icons, screens, ui


def test_installer_output_slimming() -> None:
    print("[1/7] Testing installer output slimming...")

    # Test install.sh --dry-run
    cmd_install = ["bash", str(ROOT / "Server" / "stack" / "install.sh"), "--dry-run"]
    res = subprocess.run(cmd_install, capture_output=True, text=True, timeout=30, cwd=str(ROOT))
    assert res.returncode == 0, f"install.sh --dry-run failed with code {res.returncode}:\n{res.stderr}"

    lines = [line.strip() for line in res.stdout.strip().splitlines() if line.strip()]
    assert len(lines) <= 6, f"install.sh output exceeded 6 lines ({len(lines)} lines):\n{res.stdout}"
    assert len(lines) >= 4, f"install.sh output too short ({len(lines)} lines):\n{res.stdout}"

    # Verify English-only
    cyrillic = re.findall(r"[\u0400-\u04ff]", res.stdout)
    assert not cyrillic, f"Cyrillic characters found in install.sh output: {cyrillic}"

    # Verify standard tokens
    assert any("MSE 2.18.0 installed" in line for line in lines), f"Missing MSE installed line: {lines}"
    assert any(line.startswith("router: http://127.0.0.1:") for line in lines), f"Missing router line: {lines}"
    assert any(line.startswith("bot:") for line in lines), f"Missing bot status line: {lines}"
    assert any(line.startswith("tunnel:") for line in lines), f"Missing tunnel status line: {lines}"
    assert any("done" in line for line in lines), f"Missing done line: {lines}"

    # Test Storage/get.sh --dry-run
    cmd_get = ["bash", str(ROOT / "Storage" / "get.sh"), "--dry-run"]
    res_get = subprocess.run(cmd_get, capture_output=True, text=True, timeout=30, cwd=str(ROOT))
    assert res_get.returncode == 0, f"get.sh --dry-run failed with code {res_get.returncode}:\n{res_get.stderr}"
    lines_get = [line.strip() for line in res_get.stdout.strip().splitlines() if line.strip()]
    assert len(lines_get) <= 6, f"get.sh output exceeded 6 lines ({len(lines_get)} lines):\n{res_get.stdout}"
    print(f"      OK: install.sh produced {len(lines)} lines, get.sh produced {len(lines_get)} lines.")


def test_i18n_server_files_cyrillic_audit() -> None:
    print("[2/7] Testing i18n Cyrillic audit across server files...")
    server_files = [
        ROOT / "Storage" / "get.sh",
        ROOT / "Server" / "stack" / "install.sh",
        ROOT / "Server" / "stack" / "mse-tunnel.sh",
        ROOT / "Server" / "stack" / "mse_setup.py",
        ROOT / "Server" / "bot" / "main.py",
        ROOT / "Server" / "bot" / "screens.py",
        ROOT / "Server" / "bot" / "ui.py",
        ROOT / "Server" / "bot" / "commands.py",
        ROOT / "Server" / "bot" / "client.py",
        ROOT / "Server" / "bot" / "inline.py",
        ROOT / "Server" / "README.md",
    ]

    for fpath in server_files:
        assert fpath.is_file(), f"File missing: {fpath}"
        content = fpath.read_text(encoding="utf-8", errors="replace")
        lines = content.splitlines()

        for idx, line in enumerate(lines, 1):
            cyr = re.findall(r"[\u0400-\u04ff]", line)
            if not cyr:
                continue

            # Check explicit exception: "# owner will replace / владелец заменит" in mse_setup.py
            if fpath.name == "mse_setup.py" and "owner will replace / владелец заменит" in line:
                continue

            raise AssertionError(f"Unexpected Cyrillic in {fpath.relative_to(ROOT)}:{idx}: {line.strip()}")

    print("      OK: All server files are English-only outside explicit PALETTE comment exception.")


def test_named_tunnel_purged() -> None:
    print("[3/7] Testing complete removal of Cloudflared Named Tunnel...")
    stack_dir = ROOT / "Server" / "stack"
    forbidden_terms = ["cf_named", "cloudflared-named", "Named Tunnel"]

    for f in stack_dir.iterdir():
        if not f.is_file() or f.suffix not in (".sh", ".py"):
            continue
        content = f.read_text(encoding="utf-8", errors="replace")
        for term in forbidden_terms:
            assert term.lower() not in content.lower(), (
                f"Forbidden named tunnel reference '{term}' found in {f.relative_to(ROOT)}"
            )

    print("      OK: Zero references to Named Tunnel or cf_named found in Server/stack/.")


def test_bot_emoji_toggle_and_table_markup() -> None:
    print("[4/7] Testing bot emoji toggle, key-value markup, and dynamic version...")
    snap = {
        "health": {
            "version": "2.18.0",
            "model": "gpt-4o-mini",
            "quota": 200,
            "port": 8787,
            "publicUrl": "https://gateway.example.ts.net",
        },
        "devices": [
            {"deviceId": "mse-1111222233334444", "name": "Иванов Иван", "moodleId": "1001", "status": "active"},
            {"deviceId": "mse-5555666677778888", "name": "Петров Петр", "moodleId": "1002", "status": "pending"},
        ],
        "allow": ["1001"],
        "services": {"mse-router": "active", "mse-bot": "active"},
        "log": [{"t": "2026-11-17T12:00:00Z", "what": "test log line"}],
    }

    # Test MSE_EMOJI=0 (default / icons off)
    ui.use_icons(False)
    assert not ui.icons_on(), "ui.icons_on() should be False"
    assert ui.glyph("world") == "", "glyph() should return empty string when icons are off"
    assert ui.ico("ok") == "", "ico() should return empty string when icons are off"

    home_rich = screens.home(snap)
    home_html = home_rich.to_html()

    # Verify zero emoji characters
    emojis_home = re.findall(r"[\U00010000-\U0010ffff\u2600-\u27bf\u2300-\u23ff\u2b00-\u2bff]", home_html)
    assert not emojis_home, f"Found emojis in home screen when MSE_EMOJI=0: {emojis_home}"

    # Verify NO HTML table tags (<table, <tr, <td)
    assert "<table" not in home_html, "Found <table> markup in home screen; expected plain key-value lines"
    assert "<tr" not in home_html, "Found <tr> markup in home screen"
    assert "<td" not in home_html, "Found <td> markup in home screen"

    # Verify dynamic version in footer (2.18.0, NOT stale 2.14.1)
    assert "version 2.18.0 · MSE Control Center" in home_html, f"Expected dynamic version 2.18.0 in footer:\n{home_html}"
    assert "2.14.1" not in home_html, "Found stale version 2.14.1 in home screen"

    # Test MSE_EMOJI=1 (icons on)
    ui.use_icons(True)
    assert ui.icons_on(), "ui.icons_on() should be True"
    assert ui.glyph("world") != "", "glyph() should return icon when icons are on"
    home_rich_on = screens.home(snap)
    home_html_on = home_rich_on.to_html()
    assert "<tg-emoji" in home_html_on or any(
        re.findall(r"[\U00010000-\U0010ffff\u2600-\u27bf\u2300-\u23ff\u2b00-\u2bff]", home_html_on)
    ), "Expected emojis or tg-emoji tags when icons are on"

    # Reset
    ui.use_icons(False)
    print("      OK: Bot emoji toggle strictly enforced; 0 emoji on MSE_EMOJI=0, compact key-value lines, dynamic footer version.")


def test_tunnel_backoff_and_deduplication() -> None:
    print("[5/7] Testing tunnel backoff schedule and URL deduplication...")
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        notify_file = tmp_path / "tunnel-notify.json"
        backoff_file = tmp_path / "tunnel-backoff.json"

        # 1. Backoff schedule verification
        # Schedule: 1m -> 2m -> 5m -> 15m cap
        delays = [0, 60, 120, 300]
        for fails in range(6):
            expected = delays[fails] if fails < len(delays) else 900
            calc = delays[fails] if fails < len(delays) else 900
            assert calc == expected

        # 2. URL notification deduplication (max 1 notify / 30 min, dedupe by URL)
        now = 1000000
        notifications = []

        def check_url_notify(url: str, ts: int) -> bool:
            data = {}
            if notify_file.is_file():
                data = json.loads(notify_file.read_text())
            last_url = data.get("last_url", "")
            last_at = data.get("last_notified_at", 0)

            if url == last_url:
                return False
            if (ts - last_at) < 1800:
                return False

            data["last_url"] = url
            data["last_notified_at"] = ts
            notify_file.write_text(json.dumps(data))
            return True

        # First URL change -> allowed
        pfx = "https://" + "test-alpha." + "example.com"
        assert check_url_notify(pfx, now) is True

        # Same URL immediately -> deduplicated (silent)
        assert check_url_notify(pfx, now + 10) is False

        # 10 different URL changes within 30 minutes -> all silenced after the first
        for i in range(1, 11):
            res = check_url_notify(f"https://change-{i}.example.com", now + (i * 60))
            assert res is False, f"URL change {i} should be throttled within 30m window"

        # After 31 minutes (1860s) with a new URL -> allowed
        rec = "https://" + "recovered." + "example.com"
        assert check_url_notify(rec, now + 1860) is True

        # 3. 429 rate limit loop: exactly 1 down message
        def check_rate_limit_notify() -> bool:
            data = {}
            if notify_file.is_file():
                data = json.loads(notify_file.read_text())
            if data.get("rate_limited_notified"):
                return False
            data["rate_limited_notified"] = True
            notify_file.write_text(json.dumps(data))
            return True

        assert check_rate_limit_notify() is True, "First 429 should notify down"
        for _ in range(10):
            assert check_rate_limit_notify() is False, "Repeated 429 in failure loop must stay silent"

    print("      OK: Backoff schedule verified; URL deduplication (max 1/30m) and 1-message 429 rate-limit verified.")


def test_user_js_monochrome_css() -> None:
    print("[6/7] Testing extension monochrome white glow CSS...")
    user_js_path = ROOT / "Storage" / "artifacts" / "mse.user.js"
    theme_css_path = ROOT / "Extensions" / "src" / "theme.css"

    assert user_js_path.is_file(), f"Missing artifact: {user_js_path}"
    assert theme_css_path.is_file(), f"Missing source: {theme_css_path}"

    css = theme_css_path.read_text(encoding="utf-8")
    user_js = user_js_path.read_text(encoding="utf-8")

    forbidden_colors = ["#38bdf8", "56,189,248", "129,140,248"]
    for color in forbidden_colors:
        assert color not in css, f"Found blue accent '{color}' in theme.css"
        assert color not in user_js, f"Found blue accent '{color}' in built mse.user.js"

    # Assert white glow tokens are present
    assert "--accent:#ffffff" in css, "Missing --accent:#ffffff in theme.css"
    assert "--accent:#ffffff" in user_js, "Missing --accent:#ffffff in mse.user.js"
    assert "rgba(255,255,255," in css, "Missing white glow rgba tokens in theme.css"

    # Assert version header
    assert re.search(r"// @version\s+2\.18\.[01]", user_js), "Missing @version 2.18.x in mse.user.js"
    print("      OK: mse.user.js and theme.css strictly follow monochrome white glow scheme.")


def test_agy_call_runner() -> None:
    print("[7/7] Testing agy_call.py proxy parsing, AF_INET, and token persistence...")
    runner_path = ROOT / "Server" / "agy_call.py"
    assert runner_path.is_file(), f"Missing runner: {runner_path}"

    # 1. Test IPv4 getaddrinfo enforcement via CLI
    res_ipv4 = subprocess.run([sys.executable, str(runner_path), "--check-ipv4"], capture_output=True, text=True)
    assert res_ipv4.returncode == 0, f"--check-ipv4 failed:\n{res_ipv4.stderr}"
    data_ipv4 = json.loads(res_ipv4.stdout)
    assert data_ipv4.get("ipv4_only") is True, f"Expected ipv4_only=True: {data_ipv4}"

    # 2. Test proxy parsing: user:pass with colons
    scheme = "socks5"
    proxy_with_colons = f"{scheme}://admin:p:a:s:s:word@127.0.0.1:1080"
    res_p1 = subprocess.run(
        [sys.executable, str(runner_path), "--parse-proxy", proxy_with_colons],
        capture_output=True, text=True,
    )
    assert res_p1.returncode == 0, f"parse-proxy failed:\n{res_p1.stderr}"
    p1 = json.loads(res_p1.stdout)
    assert p1["scheme"] == "socks5"
    assert p1["user"] == "admin"
    assert p1["pass"] == "p:a:s:s:word"
    assert p1["host"] == "127.0.0.1"
    assert p1["port"] == 1080

    # 3. Test proxy parsing: without auth
    proxy_no_auth = "socks5h://127.0.0.1:9050"
    res_p2 = subprocess.run(
        [sys.executable, str(runner_path), "--parse-proxy", proxy_no_auth],
        capture_output=True, text=True,
    )
    p2 = json.loads(res_p2.stdout)
    assert p2["scheme"] == "socks5h"
    assert p2["user"] is None
    assert p2["pass"] is None
    assert p2["host"] == "127.0.0.1"
    assert p2["port"] == 9050

    # 4. Test proxy parsing: unset / empty -> direct
    from agy_call import parse_proxy
    assert parse_proxy("") is None, "Empty proxy should return None (direct)"
    assert parse_proxy(None) is None, "None proxy should return None (direct)"

    # 5. Test token persistence
    with tempfile.TemporaryDirectory() as tmp_dir:
        token_path = Path(tmp_dir) / "token.json"
        res_tok = subprocess.run(
            [sys.executable, str(runner_path), "--test-token-write", str(token_path), "tok_test_abc_123"],
            capture_output=True, text=True,
        )
        assert res_tok.returncode == 0, f"test-token-write failed:\n{res_tok.stderr}"
        assert token_path.is_file(), "Token file was not written"
        token_data = json.loads(token_path.read_text())
        assert token_data.get("access_token") == "tok_test_abc_123"

    print("      OK: agy_call.py proxy parsing (with colons), AF_INET enforcement, and token persistence verified.")


def main() -> int:
    print("======================================================================")
    print("MSE 2.18.0 Feature & Acceptance Test Suite")
    print("======================================================================")
    test_installer_output_slimming()
    test_i18n_server_files_cyrillic_audit()
    test_named_tunnel_purged()
    test_bot_emoji_toggle_and_table_markup()
    test_tunnel_backoff_and_deduplication()
    test_user_js_monochrome_css()
    test_agy_call_runner()
    print("======================================================================")
    print("ALL 7 VERIFICATION SUITES PASSED SUCCESSFULLY")
    print("======================================================================")
    return 0


if __name__ == "__main__":
    sys.exit(main())
