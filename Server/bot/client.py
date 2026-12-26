from __future__ import annotations

import http.client
import json
import math
import re
import subprocess
import urllib.error
import urllib.request
import unicodedata
from typing import Any
from urllib.parse import urlsplit

from .i18n import text as tr


class GatewayError(Exception):
    def __init__(self, message: str, status: int = 0, *, response_kind=None):
        super().__init__(message)
        self.message = message
        self.status = int(status or 0)
        self.response_kind = response_kind


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _finite(value):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError
    return number


def _read_object(response, limit):
    raw = response.read(limit + 1)
    if len(raw) > limit:
        raise GatewayError(tr("too_large"), 502, response_kind="payload")
    try:
        value = json.loads(raw.decode("utf-8"), parse_constant=_finite, parse_float=_finite)
        if not isinstance(value, dict):
            raise ValueError
        return value
    except (ValueError, RecursionError):
        raise GatewayError(tr("unexpected"), 502, response_kind="payload") from None



def _endpoint(value):
    if (not isinstance(value, str) or not 1 <= len(value) <= 2048
            or any(ord(c) < 33 or ord(c) == 127 for c in value) or "\\" in value):
        return ""
    try:
        parts = urlsplit(value)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.port == 0:
            return ""
        if parts.username is not None or parts.password is not None or parts.query or parts.fragment:
            return ""
    except ValueError:
        return ""
    return value.rstrip("/")


def _name(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_./ @:+-]{0,179}", value):
        return ""
    if re.search(r"(?:\bBearer |\b(?:sk-|tskey-|mse_|adm_)[A-Za-z0-9_-]{16,}|\b[0-9]{5,}:[A-Za-z0-9_-]{25,})", value, re.I):
        return ""
    return value


class Gateway:
    def __init__(self, base_url: str, admin_token: str, timeout: float = 12.0):
        self.base = str(base_url or "").rstrip("/")
        self.token = str(admin_token or "")
        self.timeout = timeout
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())

    def applications(self, take: bool = False) -> dict[str, Any]:
        return self._call("GET", "/admin/applications?take=" + ("1" if take else "0"))

    def acknowledge_application(self, application_id: str) -> dict[str, Any]:
        if not isinstance(application_id, str) or not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", application_id):
            raise ValueError(tr("parameters"))
        return self._call("POST", "/admin/applications/ack", {"id": application_id})

    def requests(self, limit="25", cursor="", q=""):
        if not isinstance(limit, str) or not re.fullmatch(r"(?:[1-9][0-9]?|100)",limit):
            raise ValueError(tr("parameters"))
        if not isinstance(cursor, str) or (cursor and not re.fullmatch(r"[0-9a-f]{24}", cursor)):
            raise ValueError(tr("parameters"))
        if not isinstance(q, str) or len(q) > 64 or any(unicodedata.category(c)[0] == "C" or unicodedata.category(c) in {"Zl","Zp"} for c in q):
            raise ValueError(tr("parameters"))
        if q:
            return self._call("POST", "/admin/requests", {"limit":limit, "cursor":cursor, "q":q})
        return self._call("GET","/admin/requests?limit="+limit+("&cursor="+cursor if cursor else ""))

    def dumps(self) -> dict[str, Any]:
        return self._call("GET", "/admin/dumps")

    def dump(self, dump_id: str) -> dict[str, Any]:
        if len(dump_id) != 32 or any(c not in "0123456789abcdef" for c in dump_id):
            raise GatewayError(tr("invalid_dump"))
        return self._call("GET", "/admin/dumps/" + dump_id)

    def dump_notifications(self) -> dict[str, Any]:
        return self._call("GET", "/admin/dump-notifications")

    def acknowledge_dump(self, dump_id: str) -> dict[str, Any]:
        return self._call("POST", "/admin/dump-notifications/ack", {"id": dump_id})

    def server_log(self) -> dict[str, Any]:
        return self._call("GET", "/admin/log")

    def _call(self, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        return self._admin_json(method, path, body, 32 * 1024 * 1024)

    def _admin_json(self, method, path, body, limit):
        data = json.dumps(body, allow_nan=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.base + path, method=method, data=data,
                                    headers={"content-type": "application/json", "accept": "application/json"})
        if self.token:
            req.add_unredirected_header("X-admin-token", self.token)
        try:
            with self._opener.open(req, timeout=self.timeout) as response:
                return _read_object(response, limit)
        except urllib.error.HTTPError as exc:
            with exc:
                raise GatewayError(tr("gateway_reply") + str(exc.code), exc.code, response_kind="http") from None
        except (urllib.error.URLError, OSError, http.client.HTTPException):
            raise GatewayError(tr("unreachable").rstrip(": "), 0) from None

    def health(self) -> dict[str, Any]:
        return self._admin_json("GET", "/health", None, 1 << 20)

    def gateway_ping(self) -> dict[str, Any]:
        """Measure roundtrip ping to gateway and return basic connectivity metrics."""
        import time
        start = time.monotonic()
        try:
            h = self.health()
            ms = round((time.monotonic() - start) * 1000.0, 1)
            if not isinstance(h, dict):
                raise ValueError(tr("unexpected"))
            status = h.get("status")
            status = status.strip().lower() if isinstance(status, str) else ""
            reported_ok = False if h.get("ok") is False or status in ("down", "unhealthy", "error", "offline") else True if h.get("ok") is True or (h.get("ok") is None and status in ("up", "healthy", "ok")) else None
            return {
                "ok": reported_ok,
                "reachable": True,
                "status": "healthy" if reported_ok is True else "unhealthy" if reported_ok is False else "reachable",
                "latency_ms": ms,
                "port": h.get("port") if type(h.get("port")) is int and 1 <= h["port"] <= 65535 else None,
                "version": _name(h.get("version")) or "unknown",
                "public_url": _endpoint(h.get("publicUrl")),
                "model": _name(h.get("model")),
                "devices": h.get("devices") if type(h.get("devices")) is int and h["devices"] >= 0 else None,
                "quota": h.get("quota") if type(h.get("quota")) is int and h["quota"] >= 0 else None,
                "error": tr("reported_unhealthy") if reported_ok is False else None,
            }
        except GatewayError as exc:
            ms = round((time.monotonic() - start) * 1000.0, 1)
            invalid = exc.response_kind == "payload"
            return {
                "ok": None if invalid else False, "reachable": bool(exc.status), "latency_ms": ms,
                "status": "invalid_response" if invalid else "http_error" if exc.status else "unreachable",
                "error": tr("unexpected") if invalid else tr("gateway_reply") + str(exc.status) if exc.status else tr("offline"),
            }
        except (OSError, ValueError, TypeError):
            return {"ok": None, "reachable": None, "status": "unknown", "latency_ms": round((time.monotonic() - start) * 1000, 1),
                    "error": tr("unexpected")}

    def router_health(self, router_url: str | None = None) -> dict[str, Any]:
        """Inspect and diagnose the upstream AI router (MSE repository router or external backend)."""
        import time
        url = router_url
        if not url:
            try:
                st = self.admin_state()
                url = st.get("upstream") or ""
            except Exception:
                pass
        if not url:
            try:
                h = self.health()
                up = h.get("upstream") or {}
                if isinstance(up, dict) and up.get("host") and up.get("port"):
                    proto = "https" if up.get("tls") else "http"
                    url = f"{proto}://{up['host']}:{up['port']}"
            except Exception:
                pass
        if not url:
            import os
            port = os.environ.get("MSE_UPSTREAM_PORT", "40848")
            url = f"http://127.0.0.1:{port}"

        url = _endpoint(url)
        start = time.monotonic()

        def failed(status, ok, reachable, error):
            return {
                "ok": ok, "reachable": reachable, "status": status, "url": url,
                "latency_ms": round((time.monotonic() - start) * 1000, 1),
                "version": "unknown", "is_repo_router": False, "active_providers": None,
                "total_providers": None, "supported_modes": [], "providers": [], "models": [], "error": error,
            }

        if not url:
            return failed("invalid_configuration", None, None, tr("parameters"))

        def read_endpoint(suffix, timeout):
            req = urllib.request.Request(url + suffix, headers={"accept": "application/json"})
            with self._opener.open(req, timeout=timeout) as response:
                return _read_object(response, 1 << 20)

        try:
            data = read_endpoint("/health", 3)
            latency_ms = round((time.monotonic() - start) * 1000, 1)
        except urllib.error.HTTPError as exc:
            with exc:
                return failed("http_error", False, True, "HTTP " + str(exc.code))
        except GatewayError:
            return failed("invalid_response", None, True, tr("unexpected"))
        except (OSError, http.client.HTTPException):
            return failed("unreachable", False, False, tr("offline"))
        except (TypeError, ValueError):
            return failed("invalid_configuration", None, None, tr("parameters"))

        models = []
        try:
            values = read_endpoint("/v1/models", 2).get("data")
            if isinstance(values, list):
                models = list(dict.fromkeys(n for item in values if isinstance(item, dict) and (n := _name(item.get("id")))))
        except urllib.error.HTTPError as exc:
            exc.close()
        except (GatewayError, OSError, http.client.HTTPException, ValueError):
            pass

        providers = data.get("providers")
        observed = isinstance(providers, list) and all(isinstance(p, dict) for p in providers)
        health_known = observed and all(type(p.get("healthy")) is bool for p in providers)
        projected = []
        for item in providers if observed else []:
            projected.append({
                "name": _name(item.get("name")) or tr("unnamed"), "mode": _name(item.get("mode")) or "unknown",
                "healthy": item.get("healthy") if type(item.get("healthy")) is bool else None,
                "weight": item.get("weight") if type(item.get("weight")) in (int, float) else None,
                "cooldown_remaining": item.get("cooldown_remaining") if type(item.get("cooldown_remaining")) in (int, float) else None,
            })

        def count(key, default):
            v = data.get(key, default)
            return v if type(v) is int and v >= 0 else None

        active = count("active_providers", sum(p["healthy"] for p in providers) if health_known else None)
        total = count("total_providers", len(providers) if observed else None)
        if active is not None and total is not None and active > total:
            active = total = None
        status = _name(data.get("status")).lower()
        down = data.get("ok") is False or status in ("down", "unhealthy", "error", "offline")
        ok = False if down else True if data.get("ok") is True or status in ("healthy", "ok", "up") else None
        modes = data.get("supported_modes")
        modes = [m for m in modes if _name(m)] if isinstance(modes, list) else sorted({p["mode"] for p in projected})
        model = _name(data.get("model"))
        return {
            "ok": ok, "reachable": True, "status": "degraded" if down or status == "degraded" else "healthy" if ok else "reachable",
            "url": url, "latency_ms": latency_ms, "version": _name(data.get("version")) or "unknown",
            "is_repo_router": bool(data.get("version") in ("1.0.0", "2.19.1") or any(k in data for k in ("providers", "supported_modes", "active_providers", "total_providers"))),
            "active_providers": active, "total_providers": total, "supported_modes": modes, "providers": projected,
            "models": models or ([model] if model else []), "error": tr("reported_unhealthy") if down else None,
        }

    def diagnose_all(self) -> dict[str, Any]:
        """Perform full diagnostic sweep of Gateway, Moodle device auth, and AI Router."""
        import datetime
        gw_ping = self.gateway_ping()
        st = {}
        try:
            st = self.admin_state()
        except Exception:
            pass

        st = {**st, "model": _name(st.get("model"))} if isinstance(st, dict) else {}
        devices = st.get("devices")
        known = isinstance(devices, list) and all(isinstance(d, dict) and isinstance(d.get("status"), str) for d in devices)
        total = len(devices) if known else None
        def count(*states):
            return sum(d["status"] in states for d in devices) if known else None
        active_devs = count("active", "approved")
        pending_devs = count("pending", "waiting")
        revoked_devs = count("revoked", "banned")

        if st.get("providerBase"):
            import time
            start = time.monotonic()
            try:
                live = self.models(True)
            except (GatewayError, ValueError, TypeError):
                live = None
            live = live if isinstance(live, dict) else {}
            raw_models = live.get("models")
            observed_models = isinstance(raw_models, list) and all(_name(m) for m in raw_models)
            listed = raw_models if observed_models else []
            reported = live.get("ok")
            ok = reported if type(reported) is bool else None
            if ok is True and not listed:
                ok = None
            r_health = {"ok": ok, "url": _endpoint(st["providerBase"]), "models": listed,
                        "latency_ms": round((time.monotonic() - start) * 1000), "is_repo_router": True,
                        "active_providers": int(ok) if type(ok) is bool else None, "total_providers": 1,
                        "status": "healthy" if ok is True else "unhealthy" if ok is False else "unknown",
                        "error": tr("reported_unhealthy") if ok is False else None}
        else:
            r_health = self.router_health(st.get("upstream"))

        online = r_health.get("ok") is True
        active, size = r_health.get("active_providers"), r_health.get("total_providers")
        measured = r_health.get("is_repo_router") is True and type(active) is int and type(size) is int and 0 <= active <= size
        pool_ok = False if r_health.get("ok") is False else (active > 0 if online and measured else None)
        pool_detail = tr("down") if r_health.get("ok") is False else (tr("pool", active=active, total=size) if online and measured else tr("unobserved"))
        checks: list[dict[str, Any]] = [
            {
                "name": tr("gateway"),
                "ok": gw_ping.get("ok"),
                "detail": (tr("port", number=gw_ping["port"], ms=gw_ping.get("latency_ms", 0)) if type(gw_ping.get("port")) is int else tr("roundtrip", ms=gw_ping.get("latency_ms", 0))) if gw_ping.get("ok") is True else ((gw_ping.get("error") or tr("offline")) if gw_ping.get("ok") is False else tr("health_unobserved", ms=gw_ping.get("latency_ms", 0))),
            },
            {
                "name": tr("devices"),
                "ok": True if known else None,
                "detail": tr("counts", active=active_devs, pending=pending_devs, total=total) if known else tr("unobserved"),
            },
            {
                "name": tr("router"),
                "ok": r_health.get("ok"),
                "detail": f"{r_health.get('url')} ({r_health.get('latency_ms', 0)} ms)" if r_health.get("ok") is True else ((r_health.get("error") or tr("offline")) if r_health.get("ok") is False else tr("unobserved")),
            },
            {
                "name": tr("providers"),
                "ok": pool_ok,
                "detail": pool_detail,
            },
            {
                "name": tr("model"),
                "ok": bool(st.get("model") or r_health.get("models")),
                "detail": str(st.get("model") or (r_health.get("models", [tr("none")])[0] if r_health.get("models") else tr("none"))),
            },
        ]

        if gw_ping.get("ok") is False or r_health.get("ok") is False:
            verdict = "CRITICAL"
        elif any(c["ok"] is not True for c in checks) or (measured and active < size) or r_health.get("status") in ("degraded", "reachable"):
            verdict = "DEGRADED"
        else:
            verdict = "HEALTHY"

        return {
            "timestamp": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "verdict": verdict,
            "gateway": {
                "ok": gw_ping.get("ok"),
                "reachable": gw_ping.get("reachable"),
                "status": gw_ping.get("status"),
                "latency_ms": gw_ping.get("latency_ms", 0),
                "port": gw_ping.get("port"),
                "version": gw_ping.get("version", "unknown"),
                "public_url": _endpoint(st.get("publicUrl")) or gw_ping.get("public_url") or "",
                "devices_total": total,
                "devices_active": active_devs,
                "devices_pending": pending_devs,
                "devices_revoked": revoked_devs,
                "quota": st.get("quota") if type(st.get("quota")) is int and st["quota"] >= 0 else gw_ping.get("quota"),
                "model": st.get("model") or gw_ping.get("model") or "",
                "error": gw_ping.get("error"),
            },
            "router": r_health,
            "checks": checks,
        }

    def test_completion(self) -> dict[str, Any]:
        import time
        start = time.monotonic()
        result = self._call("POST", "/admin/test-model", {})
        elapsed = round((time.monotonic() - start) * 1000, 1)
        return {"ok": True, "latency_ms": elapsed, "reply": result["choices"][0]["message"]["content"]}

    def set_dump_quota(self, value: int) -> dict[str, Any]:
        return self._call("POST", "/admin/dump-quota", {"dumpQuota": value})

    def preview_provider(self, base, key):
        return self._call("POST", "/admin/provider/preview", {"base": base, "key": key})

    def apply_provider(self, ticket, model):
        return self._call("POST", "/admin/provider/apply", {"ticket": ticket, "model": model})

    def admin_state(self) -> dict[str, Any]:
        return self._call("GET", "/admin/state")

    def snapshot(self) -> dict[str, Any]:
        """health + state in one dict: what a screen needs, and nothing else."""
        out: dict[str, Any] = {"health": {}, "devices": [], "allow": [], "log": []}
        try:
            out["health"] = self.health()
        except GatewayError as exc:
            out["error"] = exc.message
        try:
            state = self.admin_state()
        except GatewayError as exc:
            out.setdefault("error", exc.message)
            return out
        out.update({
            "devices": state.get("devices") or [],
            "allow": state.get("allow") or [],
            "log": state.get("log") or [],
        })
        health = out.get("health") or {}
        for key in ("model", "models", "quota", "version"):
            if state.get(key) is not None and health.get(key) is None:
                health[key] = state[key]
        health.setdefault("model", state.get("model"))
        health.setdefault("quota", state.get("quota"))
        health.setdefault("version", state.get("version"))
        health.setdefault("publicUrl", state.get("publicUrl"))
        out["health"] = health
        return out

    @staticmethod
    def _generation(value: str) -> int:
        if not isinstance(value, str) or not re.fullmatch(r"0|[1-9][0-9]{0,15}", value) or int(value) > (1 << 53) - 1:
            raise ValueError(tr("parameters"))
        return int(value)

    def access_change(self, action: str, args: dict[str, str]) -> dict[str, Any]:
        generation = self._generation(args.get("generation"))
        fields = set(args) - {"generation"}
        body: dict[str, Any] = {"generation": generation}
        if action in {"allow", "disallow"}:
            if fields != {"id"} and not (action == "allow" and fields == {"id", "name"}):
                raise ValueError(tr("parameters"))
            if not isinstance(args["id"], str) or not re.fullmatch(r"[0-9]{1,12}", args["id"]):
                raise ValueError(tr("parameters"))
            body["moodleId"] = args["id"]
            if action == "allow":
                body["name"] = args.get("name", "")
            return self._call("POST", "/admin/access/" + action, body)
        device = args.get("device")
        if action not in {"approve", "revoke", "disassociate", "temporary"} or not isinstance(device, str) or not re.fullmatch(r"mse-[a-f0-9]{16}", device):
            raise ValueError(tr("parameters"))
        body["deviceId"] = device
        if fields == {"device"} and action in {"approve", "revoke"}:
            return self._call("POST", "/admin/access/" + action, body)
        target = {"device", "id", "site"}
        if fields != target and not (action == "temporary" and fields == target | {"hours"}):
            raise ValueError(tr("parameters"))
        site = args["site"]
        if not isinstance(args["id"], str) or not re.fullmatch(r"[0-9]{1,12}", args["id"]) or not isinstance(site, str) or not 1 <= len(site) <= 200 or not re.fullmatch(r"https://[A-Za-z0-9.\[\]:-]+", site):
            raise ValueError(tr("parameters"))
        parsed = urlsplit(site)
        host, port = parsed.hostname, parsed.port
        if not host or port == 0:
            raise ValueError(tr("parameters"))
        origin = "https://" + ("[" + host + "]" if ":" in host else host) + (":" + str(port) if port not in {None, 443} else "")
        if site != origin:
            raise ValueError(tr("parameters"))
        body.update(moodleId=args["id"], site=site)
        if action == "temporary":
            hours = args.get("hours", "1")
            if not isinstance(hours, str) or not re.fullmatch(r"(?:[1-9]|1[0-9]|2[0-4])", hours):
                raise ValueError(tr("parameters"))
            body["hours"] = int(hours)
        return self._call("POST", "/admin/access/" + action, body)

    def revoke_all(self, generation: str) -> dict[str, Any]:
        return self._call("POST", "/admin/access/revoke-all", {"generation": self._generation(generation)})

    def models(self, refresh: bool = False) -> dict[str, Any]:
        """The models of the local backend. refresh=True asks the backend again (the router does the call)."""
        if refresh:
            return self._call("POST", "/admin/models", {"refresh": True})
        return self._call("GET", "/admin/models")

    def set_model(self, model: str) -> dict[str, Any]:
        return self._call("POST", "/admin/model", {"model": str(model)})

    def set_quota(self, quota: int) -> dict[str, Any]:
        return self._call("POST", "/admin/quota", {"quota": int(quota)})

    def device_of(self, needle: str) -> dict[str, Any] | None:
        """A device by its id or by its Moodle id — the owner thinks in the second one."""
        needle = str(needle or "").strip()
        if not needle:
            return None
        for d in self.admin_state().get("devices") or []:
            if str(d.get("deviceId")) == needle or str(d.get("moodleId")) == needle:
                return d
        return None


def tunnel_status(script: str = "/usr/local/bin/mse-tunnel.sh", timeout: float = 20.0) -> dict[str, Any]:
    """Ask the tunnel helper what it is doing. The helper is the only place that talks to tailscale."""
    try:
        out = subprocess.run([script, "status", "--json"], capture_output=True, text=True, timeout=timeout, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        return {"backend": "tailscale", "error": str(exc)}
    if out.returncode != 0:
        return {"backend": "tailscale", "error": (out.stderr or out.stdout or tr("tunnel_failed")).strip()[:200]}
    try:
        return json.loads(out.stdout or "{}")
    except Exception:
        return {"backend": "tailscale", "error": tr("tunnel_invalid")}


def tunnel_do(action: str, script: str = "/usr/local/bin/mse-tunnel.sh", port: int | None = None, timeout: float = 120.0) -> tuple[bool, str]:
    """funnel | serve | off | doctor | funnel-reset. Returns (ok, text): the address when it came up, the reason when it did not."""
    args = [script, action]
    if action in ("funnel", "serve", "funnel-reset") and port:
        args.append(str(port))
    try:
        out = subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        return False, str(exc)
    text = (out.stdout or "").strip() or (out.stderr or "").strip()
    return out.returncode == 0, text[:800]
