import hashlib
import hmac
import json
import os
import re
import subprocess
import time
from urllib.parse import parse_qsl

from .client import GatewayError, tunnel_do, tunnel_status
from .credentials import FIELDS, save, settings
from .i18n import text as message
from . import log_export

UNITS = ("mse-router", "mse-bot")
TUNNEL = os.getenv("MSE_TUNNEL_SCRIPT", "/usr/local/bin/mse-tunnel.sh")
STATE_FIELDS = frozenset({
    "ok", "version", "backend", "publicUrl", "providerBase", "model", "models", "modelsCount", "modelsSource",
    "quota", "dumpQuota", "requestTelemetryVersion", "requestTelemetrySearchVersion", "requestActivitySummary",
    "accessPolicyVersion", "accessGeneration", "allow", "devices", "log", "gatewayOffline",
})


_DEVICE_FIELDS = {"deviceId","moodleId","name","site","deviceName","status","accessMode","created","seen",
                  "requests","quota","quotaUsed","banned","canApproveDevice","canLimitAccess"}
_ACCOUNT_FIELDS = {"moodleId","name","site","status","expiresAt","at"}
_ALLOW_FIELDS = {"moodleId","name","added"}
_EVENT_FIELDS = {"at","text","msg","message","deviceId","moodleId","type","level","status"}


def _scalar(value):
    return value if value is None or isinstance(value, (str, int, float)) else None


def _fields(row, keys):
    return {key:_scalar(row[key]) for key in keys if key in row}


def _records(value, keys, *, devices=False):
    if not isinstance(value, list) or not all(isinstance(row, dict) for row in value):
        return None
    result = []
    for row in value:
        item = _fields(row, keys)
        if devices and "accounts" in row:
            item["accounts"] = _records(row["accounts"], _ACCOUNT_FIELDS)
        result.append(item)
    return result


def project_state(raw):
    if not isinstance(raw, dict):
        raise GatewayError(message("operation_failed"))
    state = _fields(raw, STATE_FIELDS)
    if "devices" in state:
        state["devices"] = _records(raw["devices"], _DEVICE_FIELDS, devices=True)
    if "allow" in state:
        state["allow"] = _records(raw["allow"], _ALLOW_FIELDS)
    if "models" in state:
        values = raw["models"]
        state["models"] = [s for s in values if isinstance(s, str)] if isinstance(values, list) else None
    if "log" in state:
        values = raw["log"]
        state["log"] = [v if isinstance(v,str) else _fields(v,_EVENT_FIELDS) for v in values
                        if isinstance(v,(str,dict))] if isinstance(values,list) else None
    if "requestActivitySummary" in state:
        summary = raw["requestActivitySummary"]
        state["requestActivitySummary"] = (
            {**log_export.project_summary(summary), "coverage": log_export.coverage()}
            if type(state.get("requestTelemetryVersion")) is int and state["requestTelemetryVersion"] == 1
            and isinstance(summary, dict) and isinstance(summary.get("buckets"), list) else None
        )
    try:
        json.dumps(state, allow_nan=False)
    except (ValueError, TypeError, RecursionError):
        raise GatewayError(message("operation_failed")) from None
    return state


def authorized(raw, token, owner):
    if not token or owner <= 0 or not isinstance(raw, str):
        return False
    try:
        pairs = parse_qsl(raw, keep_blank_values=True, strict_parsing=True, max_num_fields=32)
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
    except (ValueError, KeyError, TypeError, RecursionError, AttributeError):
        return False


def execute(gw, action, args):
    mid = args.get("id", "")
    value = args.get("value", "")
    if action == "state":
        try:
            state = gw.admin_state()
        except GatewayError as exc:
            if exc.status:
                raise
            return {"gatewayOffline": True}
        return project_state(state)
    if action in ("approve", "revoke", "disassociate", "temporary", "allow", "disallow"):
        return gw.access_change(action, args)
    if action == "revokeAll":
        if args.keys() != {"generation"}:
            raise ValueError(message("parameters"))
        return gw.revoke_all(args["generation"])
    if action == "previewProvider":
        try:
            return gw.preview_provider(args["base"].strip(), args["key"].strip())
        except GatewayError:
            return {"error": message("provider_failed")}
    if action == "applyProvider":
        try:
            result = gw.apply_provider(args["ticket"], args["model"])
        except GatewayError:
            return {"error": message("provider_expired")}
        save("MSE_MODEL", result["model"])
        return result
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
        ):
            ok, text = tunnel_do(value, TUNNEL, int(os.environ["MSE_PORT"]))
            if ok and value in ("funnel", "serve") and re.fullmatch(r"https://[a-zA-Z0-9.-]+", text):
                save("MSE_PUBLIC_URL", text)
            return {"ok": ok, "result": text}
    raise ValueError(message("parameters"))
