#!/usr/bin/env python3
"""Tunnel/tunnel.py - Programmatic wrapper and CLI for MSE tunnel operations.

Provides a unified interface to Tailscale funnel, watchdog, doctor, and status checks.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

DEFAULT_SCRIPT = Path(__file__).resolve().parent / "mse-tunnel.sh"
TUNNEL_SCRIPT = os.environ.get("MSE_TUNNEL_SCRIPT", str(DEFAULT_SCRIPT))


def run_tunnel(action: str, *args: str, timeout: float = 60.0) -> subprocess.CompletedProcess[str]:
    """Execute mse-tunnel.sh with the given action and arguments."""
    script = TUNNEL_SCRIPT if Path(TUNNEL_SCRIPT).is_file() else str(DEFAULT_SCRIPT)
    cmd = [script, action, *args]
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False
    )


def get_status() -> dict[str, Any]:
    """Retrieve structured JSON status from the tunnel manager."""
    res = run_tunnel("status", "--json", timeout=15.0)
    if res.returncode != 0:
        return {
            "installed": False,
            "running": False,
            "mode": "off",
            "url": "",
            "error": res.stderr.strip() or res.stdout.strip()
        }
    try:
        return json.loads(res.stdout.strip())
    except Exception as e:
        return {
            "installed": False,
            "running": False,
            "mode": "off",
            "url": "",
            "error": f"Invalid JSON output: {e}"
        }


def get_url() -> str:
    """Return the active public tunnel URL, or an empty string."""
    res = run_tunnel("url", timeout=10.0)
    if res.returncode == 0:
        return res.stdout.strip().splitlines()[-1] if res.stdout.strip() else ""
    return ""


def run_doctor(as_json: bool = False) -> str | dict[str, Any]:
    """Execute tunnel diagnostics."""
    args = ["--json"] if as_json else []
    res = run_tunnel("doctor", *args, timeout=30.0)
    output = res.stdout.strip()
    if as_json:
        try:
            return json.loads(output)
        except Exception:
            return {"error": output or res.stderr.strip()}
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description="MSE Tunnel Management CLI")
    subparsers = parser.add_subparsers(dest="command", required=True)

    subparsers.add_parser("status", help="Get tunnel status as JSON")
    subparsers.add_parser("url", help="Get current public tunnel URL")
    doc_parser = subparsers.add_parser("doctor", help="Run tunnel diagnostics")
    doc_parser.add_argument("--json", action="store_true", help="Output doctor report as JSON")
    subparsers.add_parser("watchdog", help="Run tunnel watchdog recovery check")

    args = parser.parse_args()

    if args.command == "status":
        print(json.dumps(get_status(), indent=2))
        return 0
    elif args.command == "url":
        url = get_url()
        if url:
            print(url)
            return 0
        print("No active tunnel URL", file=sys.stderr)
        return 1
    elif args.command == "doctor":
        report = run_doctor(as_json=args.json)
        if isinstance(report, dict):
            print(json.dumps(report, indent=2))
        else:
            print(report)
        return 0
    elif args.command == "watchdog":
        res = run_tunnel("watchdog", "--once", timeout=60.0)
        print(res.stdout.strip())
        return res.returncode

    return 0


if __name__ == "__main__":
    sys.exit(main())
