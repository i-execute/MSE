import asyncio
import hashlib
import hmac
import json
import os
import re
import subprocess
import time
from pathlib import Path
from urllib.parse import parse_qsl

from aiohttp import web

from .client import GatewayError, tunnel_do, tunnel_status
from .deploy import origin

ENV_FILE = Path(os.getenv("MSE_ENV_FILE", "/etc/mse/mse.env"))
UNITS = ("mse-router", "mse-bot")
TUNNEL = os.getenv("MSE_TUNNEL_SCRIPT", "/usr/local/bin/mse-tunnel.sh")
FIELDS = {
    "MSE_REQUEST_NOTIFY_EVERY": r"[0-9]{1,8}",
    "MSE_TAILSCALE_KEY": r"tskey-[a-zA-Z0-9_-]+",
    "MSE_API_ID": r"[1-9][0-9]{0,9}",
    "MSE_API_HASH": r"[0-9a-fA-F]{32}",
    "MSE_BOT_TOKEN": r"[0-9]+:[a-zA-Z0-9_-]{20,}",
}


def authorized(raw, token, owner):
    if not token or owner <= 0 or not isinstance(raw, str):
        return False
    try:
        pairs = parse_qsl(raw, strict_parsing=True, max_num_fields=32)
        fields = dict(pairs)
        if len(pairs) != len(fields):
            return False
        digest = fields.pop("hash")
        check = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
        secret = hmac.digest(b"WebAppData", token.encode(), "sha256")
        expected = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
        return (
            hmac.compare_digest(expected, digest)
            and -30 <= time.time() - int(fields["auth_date"]) <= 900
            and json.loads(fields["user"])["id"] == owner
        )
    except (ValueError, KeyError, TypeError, RecursionError):
        return False


def settings():
    return dict(
        line.split("=", 1)
        for line in ENV_FILE.read_text().splitlines()
        if "=" in line and not line.startswith("#")
    )


def save(key, value):
    lines = [line for line in ENV_FILE.read_text().splitlines() if not line.startswith(key + "=")]
    tmp = ENV_FILE.with_suffix(".dashboard.tmp")
    with os.fdopen(os.open(tmp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_NOFOLLOW, 0o600), "w") as f:
        f.write("\n".join([*lines, f"{key}={value}", ""]))
    tmp.replace(ENV_FILE)


def execute(gw, action, args):
    device = args.get("device", "")
    mid = args.get("id", "")
    value = args.get("value", "")
    if action == "state":
        state = gw.admin_state()
        state.pop("proxy", None)
        state.pop("upstream", None)
        return state
    if action in ("approve", "revoke", "disassociate") and device:
        return getattr(gw, action)(device, mid)
    if action == "allow":
        return gw.allow(mid, args.get("name", ""))
    if action == "disallow":
        return gw.disallow(mid)
    if action == "models":
        return gw.models(True)
    if action == "model" and re.fullmatch(r"[a-zA-Z0-9_.:/@+-]{1,180}", value):
        result = gw.set_model(value)
        save("MSE_MODEL", value)
        return result
    if action in ("quota", "dumpQuota") and re.fullmatch(r"[0-9]{1,8}", value):
        if action == "quota":
            result = gw.set_quota(int(value))
            save("MSE_DAILY_QUOTA", value)
        else:
            result = gw.set_dump_quota(int(value))
            save("DUMP_QUOTA", value)
        return result
    if action == "dumps":
        return gw.dumps()
    if action == "dump":
        return gw.dump(mid)
    if action == "log":
        return gw.server_log()
    if action == "diagnostics":
        return gw.diagnose_all()
    if action == "ping":
        return gw.gateway_ping()
    if action == "test":
        return gw.test_completion()
    if action == "system":
        config = settings()
        return {
            "services": {
                u: subprocess.run(
                    ["systemctl", "is-active", u], capture_output=True, text=True, timeout=5
                ).stdout.strip()
                for u in UNITS
            },
            "config": {k: bool(config.get(k)) for k in FIELDS},
            "interval": config.get("MSE_REQUEST_NOTIFY_EVERY", "20"),
            "owner": config.get("MSE_OWNER_ID"),
        }
    if action == "config" and mid in FIELDS and re.fullmatch(FIELDS[mid], value):
        save(mid, value)
        return {"saved": True}
    if action == "service" and mid in UNITS and value in ("start", "stop", "restart"):
        subprocess.run(["systemctl", "--no-block", value, mid], capture_output=True, check=True, timeout=10)
        return {"queued": True}
    if action == "update":
        script = os.getenv("MSE_INSTALL_SCRIPT", "/opt/mse/stack/install.sh")
        subprocess.run(
            ["systemd-run", "--collect", "--unit=mse-update", "bash", script, "--update", "--yes"],
            check=True,
            capture_output=True,
            timeout=10,
        )
        return {"queued": True}
    if action == "tunnel":
        if not value:
            return tunnel_status(TUNNEL)
        if value in (
            "up",
            "funnel",
            "serve",
            "off",
            "doctor",
            "funnel-reset",
            "cloudflared",
            "cloudflared-off",
        ):
            ok, text = tunnel_do(value, TUNNEL, int(os.environ["MSE_PORT"]))
            if ok and value in ("funnel", "serve") and re.fullmatch(r"https://[a-zA-Z0-9.-]+", text):
                save("MSE_PUBLIC_URL", text)
            return {"ok": ok, "result": text}
    raise ValueError("Invalid command")


def application(gw, token, owner, cloud):
    allowed = origin(cloud)
    lock = asyncio.Lock()

    async def api(request):
        if request.headers.get("Origin") != allowed:
            raise web.HTTPForbidden()
        headers = {
            "Access-Control-Allow-Origin": allowed,
            "Cache-Control": "no-store",
            "Access-Control-Allow-Headers": "content-type",
            "Access-Control-Allow-Methods": "POST",
        }
        if request.method == "OPTIONS":
            return web.Response(status=204, headers=headers)
        try:
            data = await request.json()
            if not isinstance(data, dict) or not authorized(data.get("auth"), token, owner):
                return web.json_response(
                    {"error": "Откройте панель заново из Telegram"}, status=403, headers=headers
                )
            args = data.get("args", {})
            if not isinstance(args, dict) or any(not isinstance(v, str) for v in args.values()):
                raise ValueError
            async with lock:
                result = await asyncio.to_thread(execute, gw, data.get("action"), args)
            return web.json_response(result, headers=headers)
        except GatewayError as exc:
            return web.json_response({"error": exc.message[:250]}, status=502, headers=headers)
        except (ValueError, TypeError, RecursionError):
            return web.json_response({"error": "Проверьте параметры"}, status=400, headers=headers)
        except (OSError, subprocess.SubprocessError):
            return web.json_response(
                {"error": "Системная операция не выполнена"}, status=503, headers=headers
            )

    app = web.Application(client_max_size=16384)
    app.router.add_post("/miniapp", api)
    app.router.add_options("/miniapp", api)
    return app
