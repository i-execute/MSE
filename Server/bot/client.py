from __future__ import annotations

import json
import re
import subprocess
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlsplit

from .i18n import text as tr


class GatewayError(Exception):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.message = message
        self.status = int(status or 0)


class Gateway:
    def __init__(self, base_url: str, admin_token: str, timeout: float = 12.0):
        self.base = str(base_url or "").rstrip("/")
        self.token = str(admin_token or "")
        self.timeout = timeout

    def applications(self, take: bool = False) -> dict[str, Any]:
        return self._call("GET", "/admin/applications?take=" + ("1" if take else "0"))

    def acknowledge_application(self, application_id: str) -> dict[str, Any]:
        if not isinstance(application_id, str) or not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", application_id):
            raise ValueError(tr("parameters"))
        return self._call("POST", "/admin/applications/ack", {"id": application_id})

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
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.base + path, method=method, data=data, headers={
            "x-admin-token": self.token,
            "content-type": "application/json",
            "accept": "application/json",
        })
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read(32 * 1024 * 1024)
        except urllib.error.HTTPError as exc:
            raw = exc.read(65536) if hasattr(exc, "read") else b""
            try:
                payload = json.loads(raw.decode("utf-8", "replace") or "{}")
                message = ((payload.get("error") or {}).get("message")) or str(exc)
            except Exception:
                message = str(exc)
            raise GatewayError(str(message), exc.code)
        except (urllib.error.URLError, OSError) as exc:
            raise GatewayError(tr("unreachable") + str(getattr(exc, "reason", exc)), 0)
        try:
            return json.loads(raw.decode("utf-8", "replace") or "{}")
        except Exception:
            raise GatewayError(tr("unexpected"), 0)

    def health(self) -> dict[str, Any]:
        headers = {"accept": "application/json"}
        if self.token:
            headers["x-admin-token"] = self.token
        req = urllib.request.Request(self.base + "/health", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read(1 << 20).decode("utf-8", "replace") or "{}")
        except urllib.error.HTTPError as exc:
            raise GatewayError(tr("gateway_reply") + str(exc.code), exc.code)
        except (urllib.error.URLError, OSError) as exc:
            raise GatewayError(tr("unreachable") + str(getattr(exc, "reason", exc)), 0)

    def gateway_ping(self) -> dict[str, Any]:
        """Measure roundtrip ping to gateway and return basic connectivity metrics."""
        import time
        start = time.monotonic()
        try:
            h = self.health()
            ms = round((time.monotonic() - start) * 1000.0, 1)
            return {
                "ok": True,
                "latency_ms": ms,
                "port": h.get("port") or 8787,
                "version": h.get("version") or "2.19.1",
                "public_url": h.get("publicUrl") or "",
                "model": h.get("model") or "",
                "devices": h.get("devices") or 0,
                "quota": h.get("quota") or 0,
            }
        except Exception as exc:
            ms = round((time.monotonic() - start) * 1000.0, 1)
            return {"ok": False, "latency_ms": ms, "error": str(exc)}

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

        url = url.rstrip("/")
        start = time.monotonic()
        req = urllib.request.Request(url + "/health", headers={"accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=3.0) as resp:
                raw = resp.read(1 << 20)
                latency_ms = round((time.monotonic() - start) * 1000.0, 1)
                data = json.loads(raw.decode("utf-8", "replace") or "{}")
                is_repo = bool(data.get("version") == "2.19.1" or "providers" in data or "supported_modes" in data)

                models_list: list[str] = []
                try:
                    m_req = urllib.request.Request(url + "/v1/models", headers={"accept": "application/json"})
                    with urllib.request.urlopen(m_req, timeout=2.0) as m_resp:
                        m_data = json.loads(m_resp.read(1 << 20).decode("utf-8", "replace") or "{}")
                        for item in m_data.get("data", []):
                            if isinstance(item, dict) and item.get("id"):
                                models_list.append(str(item["id"]))
                except Exception:
                    pass

                providers = data.get("providers") or []
                clean_providers: list[dict[str, Any]] = []
                for p in providers:
                    clean_providers.append({
                        "name": str(p.get("name") or tr("unnamed")),
                        "mode": str(p.get("mode") or "openai"),
                        "healthy": bool(p.get("healthy", False)),
                        "weight": int(p.get("weight") or 1),
                        "base_url": str(p.get("base_url") or ""),
                        "cooldown_remaining": float(p.get("cooldown_remaining") or 0.0),
                        "last_reason": str(p.get("last_reason") or ""),
                    })

                return {
                    "ok": True,
                    "status": "healthy" if data.get("ok", True) else "degraded",
                    "url": url,
                    "latency_ms": latency_ms,
                    "version": data.get("version") or "2.19.1",
                    "is_repo_router": is_repo,
                    "active_providers": data.get("active_providers", len([p for p in clean_providers if p["healthy"]])),
                    "total_providers": data.get("total_providers", len(clean_providers)),
                    "supported_modes": data.get("supported_modes", sorted(list({p["mode"] for p in clean_providers}))),
                    "providers": clean_providers,
                    "models": models_list or [data.get("model")] if data.get("model") else models_list,
                    "error": None,
                }
        except urllib.error.HTTPError as exc:
            latency_ms = round((time.monotonic() - start) * 1000.0, 1)
            return {
                "ok": False,
                "status": "http_error",
                "url": url,
                "latency_ms": latency_ms,
                "version": "unknown",
                "is_repo_router": False,
                "active_providers": 0,
                "total_providers": 0,
                "supported_modes": [],
                "providers": [],
                "models": [],
                "error": f"HTTP {exc.code}: {exc.reason}",
            }
        except Exception as exc:
            latency_ms = round((time.monotonic() - start) * 1000.0, 1)
            return {
                "ok": False,
                "status": "unreachable",
                "url": url,
                "latency_ms": latency_ms,
                "version": "unknown",
                "is_repo_router": False,
                "active_providers": 0,
                "total_providers": 0,
                "supported_modes": [],
                "providers": [],
                "models": [],
                "error": tr("failed_connection", error=exc),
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

        devices = st.get("devices") or []
        active_devs = len([d for d in devices if d.get("status") in ("active", "approved")])
        pending_devs = len([d for d in devices if d.get("status") in ("pending", "waiting")])
        revoked_devs = len([d for d in devices if d.get("status") in ("revoked", "banned")])

        if st.get("providerBase"):
            import time
            start = time.monotonic()
            live = self.models(True)
            r_health = {"ok": live["ok"], "url": st["providerBase"], "models": live["models"],
                        "latency_ms": round((time.monotonic() - start) * 1000), "is_repo_router": True,
                        "active_providers": int(live["ok"]), "total_providers": 1}
        else:
            r_health = self.router_health(st.get("upstream"))

        checks: list[dict[str, Any]] = [
            {
                "name": tr("gateway"),
                "ok": gw_ping.get("ok", False),
                "detail": tr("port", number=gw_ping.get("port", 8787), ms=gw_ping.get("latency_ms", 0)) if gw_ping.get("ok") else gw_ping.get("error", tr("offline")),
            },
            {
                "name": tr("devices"),
                "ok": True,
                "detail": tr("counts", active=active_devs, pending=pending_devs, total=len(devices)),
            },
            {
                "name": tr("router"),
                "ok": r_health.get("ok", False),
                "detail": f"{r_health.get('url')} ({r_health.get('latency_ms', 0)} ms)" if r_health.get("ok") else r_health.get("error", tr("offline")),
            },
            {
                "name": tr("providers"),
                "ok": bool(r_health.get("active_providers", 0) > 0 or not r_health.get("is_repo_router")),
                "detail": tr("pool", active=r_health.get("active_providers", 0), total=r_health.get("total_providers", 0)) if r_health.get("is_repo_router") else (tr("connected") if r_health.get("ok") else tr("down")),
            },
            {
                "name": tr("model"),
                "ok": bool(st.get("model") or r_health.get("models")),
                "detail": str(st.get("model") or (r_health.get("models", [tr("none")])[0] if r_health.get("models") else tr("none"))),
            },
        ]

        if not gw_ping.get("ok") or not r_health.get("ok"):
            verdict = "CRITICAL"
        elif any(not c["ok"] for c in checks) or (r_health.get("is_repo_router") and r_health.get("active_providers", 0) < r_health.get("total_providers", 0)):
            verdict = "DEGRADED"
        else:
            verdict = "HEALTHY"

        return {
            "timestamp": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "verdict": verdict,
            "gateway": {
                "ok": gw_ping.get("ok", False),
                "latency_ms": gw_ping.get("latency_ms", 0),
                "port": gw_ping.get("port", 8787),
                "version": gw_ping.get("version", "2.19.1"),
                "public_url": st.get("publicUrl") or gw_ping.get("public_url") or "",
                "devices_total": len(devices),
                "devices_active": active_devs,
                "devices_pending": pending_devs,
                "devices_revoked": revoked_devs,
                "quota": st.get("quota") or gw_ping.get("quota") or 0,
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
