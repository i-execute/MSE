#!/usr/bin/env python3
"""agy_call.py - Standalone Python runner for AGY / OpenAI-compatible upstream calls.

Features:
- Robust regex proxy parsing for socks5/socks5h/http/https URLs (supports colons in password).
- Direct connection fallback when AGY_PROXY is unset or empty.
- Forced AF_INET (IPv4) for target hosts matching router IPv4-first policy.
- Atomic token persistence for access_token refresh.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

PROXY_REGEX = re.compile(
    r"^(?P<scheme>socks5h?|https?):\/\/(?:(?P<user>[^:]+):(?P<pass>[^@]+)@)?(?P<host>[^:]+):(?P<port>\d+)$",
    re.IGNORECASE,
)

# ------------------------------------------------------------------ IPv4 enforcement
_orig_getaddrinfo = socket.getaddrinfo


def force_ipv4_getaddrinfo(host: Any, port: Any, family: int = 0, type: int = 0, proto: int = 0, flags: int = 0) -> Any:
    return _orig_getaddrinfo(host, port, socket.AF_INET, type, proto, flags)


def enable_ipv4_only() -> None:
    socket.getaddrinfo = force_ipv4_getaddrinfo


# ------------------------------------------------------------------ Proxy handling
def parse_proxy(proxy_str: str | None) -> dict[str, Any] | None:
    """Parse socks5/socks5h/http/https URL using regex.

    Returns None if proxy_str is empty/None (direct connection).
    Supports passwords with colons and special characters.
    """
    if not proxy_str or not str(proxy_str).strip():
        return None

    raw = str(proxy_str).strip()
    match = PROXY_REGEX.match(raw)
    if not match:
        raise ValueError(f"Invalid proxy URL format: {raw}")

    data = match.groupdict()
    return {
        "scheme": data["scheme"].lower(),
        "user": data.get("user") or None,
        "pass": data.get("pass") or None,
        "host": data["host"],
        "port": int(data["port"]),
        "raw": raw,
    }


def configure_proxy(proxy_info: dict[str, Any] | None) -> None:
    """Configure socket or urllib proxy handler for the parsed proxy info."""
    if not proxy_info:
        return

    scheme = proxy_info["scheme"]
    host = proxy_info["host"]
    port = proxy_info["port"]
    user = proxy_info.get("user")
    pw = proxy_info.get("pass")

    if scheme.startswith("socks5"):
        try:
            import socks  # type: ignore

            auth_user = user if user else None
            auth_pass = pw if pw else None
            socks.set_default_proxy(socks.SOCKS5, host, port, username=auth_user, password=auth_pass)
            socket.socket = socks.socksocket
        except ImportError:
            # PySocks not installed: fall back to urllib SOCKS handler if available
            pass
    elif scheme in ("http", "https"):
        auth_part = f"{user}:{pw}@" if (user and pw) else ""
        proxy_url = f"{scheme}://{auth_part}{host}:{port}"
        handler = urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url})
        opener = urllib.request.build_opener(handler)
        urllib.request.install_opener(opener)


# ------------------------------------------------------------------ Token persistence
def load_token(token_file: str | None) -> str | None:
    """Read access_token from a token file."""
    if not token_file:
        return None
    p = Path(token_file)
    if not p.is_file():
        return None
    try:
        content = p.read_text(encoding="utf-8").strip()
        try:
            data = json.loads(content)
            if isinstance(data, dict):
                return str(data.get("access_token") or data.get("token") or "")
        except json.JSONDecodeError:
            return content
    except OSError:
        pass
    return None


def persist_token(token_file: str | Path, access_token: str, extra: dict[str, Any] | None = None) -> None:
    """Write refreshed access_token atomically into token_file."""
    p = Path(token_file).resolve()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = p.with_suffix(f".tmp.{os.getpid()}")
    payload: dict[str, Any] = {"access_token": access_token}
    if extra and isinstance(extra, dict):
        payload.update(extra)
    tmp_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(p)


# ------------------------------------------------------------------ Main execution
def execute_call(
    payload: dict[str, Any],
    target_url: str,
    token: str | None = None,
    token_file: str | None = None,
    stream: bool = False,
) -> tuple[int, str]:
    auth_token = token or load_token(token_file) or ""
    headers = {"Content-Type": "application/json"}
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"

    req_data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(target_url, data=req_data, headers=headers, method="POST")

    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            status = resp.status
            refreshed = resp.headers.get("X-Access-Token") or resp.headers.get("x-access-token")
            if refreshed and token_file:
                persist_token(token_file, refreshed)

            if stream:
                while True:
                    chunk = resp.read(1024)
                    if not chunk:
                        break
                    sys.stdout.write(chunk.decode("utf-8", errors="replace"))
                    sys.stdout.flush()
                return status, ""
            body = resp.read().decode("utf-8", errors="replace")
            try:
                body_json = json.loads(body)
                if isinstance(body_json, dict) and "access_token" in body_json and token_file:
                    persist_token(token_file, str(body_json["access_token"]))
            except Exception:
                pass
            return status, body
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        return exc.code, err_body
    except Exception as exc:
        return 502, json.dumps({"error": {"message": str(exc), "type": "upstream_error"}})


def main() -> int:
    parser = argparse.ArgumentParser(description="AGY / OpenAI upstream call runner")
    parser.add_argument("--proxy", default=os.environ.get("AGY_PROXY", ""), help="SOCKS5/HTTP proxy URL")
    parser.add_argument("--target-url", default=os.environ.get("TARGET_API_URL", "http://127.0.0.1:8799/v1/chat/completions"), help="Target API URL")
    parser.add_argument("--token", default=os.environ.get("TARGET_API_KEY", ""), help="Bearer token")
    parser.add_argument("--token-file", default=os.environ.get("AGY_TOKEN_FILE", ""), help="Path to token persistence file")
    parser.add_argument("--model", default=os.environ.get("MSE_MODEL", "mock-model"), help="Model name")
    parser.add_argument("--prompt", help="User prompt text")
    parser.add_argument("--stream", action="store_true", help="Stream response")
    parser.add_argument("--parse-proxy", help="Test mode: parse proxy and output JSON")
    parser.add_argument("--test-token-write", nargs=2, metavar=("FILE", "TOKEN"), help="Test mode: write token to file")
    parser.add_argument("--check-ipv4", action="store_true", help="Test mode: verify AF_INET getaddrinfo override")

    args = parser.parse_args()

    # Self-test helpers
    if args.parse_proxy:
        p = parse_proxy(args.parse_proxy)
        print(json.dumps(p))
        return 0

    if args.test_token_write:
        f_path, tok_val = args.test_token_write
        persist_token(f_path, tok_val)
        print(json.dumps({"ok": True, "file": f_path, "token": tok_val}))
        return 0

    if args.check_ipv4:
        enable_ipv4_only()
        res = socket.getaddrinfo("localhost", 80)
        all_v4 = all(r[0] == socket.AF_INET for r in res)
        print(json.dumps({"ipv4_only": all_v4, "count": len(res)}))
        return 0 if all_v4 else 1

    # Force IPv4 AF_INET for target hosts
    enable_ipv4_only()

    # Proxy configuration
    try:
        p_info = parse_proxy(args.proxy)
        configure_proxy(p_info)
    except Exception as exc:
        sys.stderr.write(f"Proxy configuration error: {exc}\n")
        return 1

    # Read payload from stdin if available, or build from arguments
    payload: dict[str, Any] = {}
    if not sys.stdin.isatty():
        raw_in = sys.stdin.read().strip()
        if raw_in:
            try:
                payload = json.loads(raw_in)
            except json.JSONDecodeError:
                payload = {"messages": [{"role": "user", "content": raw_in}]}

    if not payload:
        if args.prompt:
            payload = {
                "model": args.model,
                "messages": [{"role": "user", "content": args.prompt}],
                "stream": args.stream,
            }
        else:
            payload = {
                "model": args.model,
                "messages": [{"role": "user", "content": "ping"}],
                "stream": args.stream,
            }

    if "model" not in payload and args.model:
        payload["model"] = args.model
    if args.stream:
        payload["stream"] = True

    status, out = execute_call(
        payload,
        args.target_url,
        token=args.token or None,
        token_file=args.token_file or None,
        stream=args.stream,
    )

    if not args.stream and out:
        sys.stdout.write(out + ("\n" if not out.endswith("\n") else ""))
        sys.stdout.flush()

    return 0 if (200 <= status < 300) else 1


if __name__ == "__main__":
    sys.exit(main())
