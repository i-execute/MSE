import http.server
import json
import socket
import sys
import threading
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from Server.bot.client import Gateway
def get_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class MockGatewayAndRouterHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass

    def do_GET(self) -> None:
        if self.path == "/health":
            resp = {
                "ok": True,
                "name": "MSE gateway",
                "version": "2.19.1",
                "role": "router",
                "port": 8787,
                "model": "gpt-4o",
                "quota": 30,
                "devices": 5,
                "allow": 4,
                "upstream": {"host": "127.0.0.1", "port": getattr(self.server, "router_port", 40848)},
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(resp).encode("utf-8"))
        elif self.path == "/admin/state":
            resp = {
                "version": "2.19.1",
                "model": "gpt-4o",
                "quota": 30,
                "upstream": f"http://127.0.0.1:{getattr(self.server, 'router_port', 40848)}",
                "devices": [
                    {"deviceId": "dev1", "moodleId": "12345", "status": "active"},
                    {"deviceId": "dev2", "moodleId": "12346", "status": "pending"},
                ],
                "allow": [{"moodleId": "12345"}],
                "log": [],
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(resp).encode("utf-8"))
        else:
            self.send_response(404)
            self.end_headers()

    def do_POST(self) -> None:
        if self.path == "/admin/test-model":
            resp = {
                "id": "chatcmpl-test",
                "object": "chat.completion",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "Pong!"}}],
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(resp).encode("utf-8"))
        else:
            self.send_response(404)
            self.end_headers()


class MockRouterHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass

    def do_GET(self) -> None:
        if self.path == "/health":
            resp = {
                "ok": True,
                "status": "healthy",
                "version": "2.19.1",
                "active_providers": 3,
                "total_providers": 3,
                "supported_modes": ["openai", "claude", "antigravity"],
                "providers": [
                    {"name": "openai-1", "mode": "openai", "healthy": True, "weight": 1, "base_url": "https://api.openai.com/v1", "cooldown_remaining": 0.0, "last_reason": ""},
                    {"name": "claude-1", "mode": "claude", "healthy": True, "weight": 1, "base_url": "https://" + "api.anthropic.com", "cooldown_remaining": 0.0, "last_reason": ""},
                    {"name": "gemini-1", "mode": "antigravity", "healthy": True, "weight": 1, "base_url": "https://" + "generativelanguage.googleapis.com", "cooldown_remaining": 0.0, "last_reason": ""},
                ],
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(resp).encode("utf-8"))
        elif self.path in ("/v1/models", "/models"):
            resp = {
                "object": "list",
                "data": [{"id": "gpt-4o"}, {"id": "claude-3-5-sonnet"}, {"id": "gemini-2.5-flash"}],
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(resp).encode("utf-8"))
        else:
            self.send_response(404)
            self.end_headers()


def test_gateway_and_router_diagnostics():
    gw_port = get_free_port()
    r_port = get_free_port()

    gw_srv = http.server.HTTPServer(("127.0.0.1", gw_port), MockGatewayAndRouterHandler)
    gw_srv.router_port = r_port
    gw_thread = threading.Thread(target=gw_srv.serve_forever, daemon=True)
    gw_thread.start()

    r_srv = http.server.HTTPServer(("127.0.0.1", r_port), MockRouterHandler)
    r_thread = threading.Thread(target=r_srv.serve_forever, daemon=True)
    r_thread.start()

    gw = Gateway(f"http://127.0.0.1:{gw_port}", "test-token")

    try:
        gw_ping = gw.gateway_ping()
        assert gw_ping["ok"] is True
        assert gw_ping["latency_ms"] >= 0
        assert gw_ping["port"] == 8787

        r_health = gw.router_health(f"http://127.0.0.1:{r_port}")
        assert r_health["ok"] is True
        assert r_health["is_repo_router"] is True
        assert r_health["active_providers"] == 3
        assert len(r_health["models"]) == 3

        diag = gw.diagnose_all()
        assert diag["verdict"] == "HEALTHY"
        assert diag["gateway"]["ok"] is True
        assert diag["router"]["ok"] is True
        assert len(diag["checks"]) == 5

        comp = gw.test_completion()
        assert comp["ok"] is True
        assert comp["reply"] == "Pong!"

    finally:
        gw_srv.shutdown()
        gw_srv.server_close()
        r_srv.shutdown()
        r_srv.server_close()


def test_diagnostics_when_router_offline():
    gw_port = get_free_port()
    dead_r_port = get_free_port()

    gw_srv = http.server.HTTPServer(("127.0.0.1", gw_port), MockGatewayAndRouterHandler)
    gw_srv.router_port = dead_r_port
    gw_thread = threading.Thread(target=gw_srv.serve_forever, daemon=True)
    gw_thread.start()

    gw = Gateway(f"http://127.0.0.1:{gw_port}", "test-token")

    try:
        r_health = gw.router_health(f"http://127.0.0.1:{dead_r_port}")
        assert r_health["ok"] is False
        assert r_health["status"] in ("unreachable", "http_error")

        diag = gw.diagnose_all()
        assert diag["verdict"] == "CRITICAL"
        assert diag["router"]["ok"] is False

    finally:
        gw_srv.shutdown()
        gw_srv.server_close()


def test_setup_tui_diagnostics_and_cli():
    sys.path.insert(0, str(ROOT / "Server" / "stack"))
    import mse_setup

    gw_port = get_free_port()
    r_port = get_free_port()

    gw_srv = http.server.HTTPServer(("127.0.0.1", gw_port), MockGatewayAndRouterHandler)
    gw_srv.router_port = r_port
    threading.Thread(target=gw_srv.serve_forever, daemon=True).start()

    r_srv = http.server.HTTPServer(("127.0.0.1", r_port), MockRouterHandler)
    threading.Thread(target=r_srv.serve_forever, daemon=True).start()

    env = {
        "MSE_PORT": str(gw_port),
        "MSE_UPSTREAM_PORT": str(r_port),
        "MSE_UPSTREAM_HOST": "127.0.0.1",
    }
    stack = mse_setup.Stack(env)
    gw_diag = stack.diagnose_gateway()
    assert gw_diag["status"] == "up"
    assert gw_diag["port"] == str(gw_port)
    assert gw_diag["version"] == "2.19.1"

    r_diag = stack.diagnose_router()
    assert r_diag["status"] == "up"
    assert r_diag["port"] == str(r_port)
    assert len(r_diag["models"]) == 3

    setup = mse_setup.Setup(argv=[], env=env)
    assert setup.show_ping() == 0
    assert setup.show_router_diagnostics() == 0
    assert setup.show_diagnostics() == 0

    for arg in ("--help", "--diag", "miniapp", "update", "--status"):
        assert mse_setup.main([arg]) == 2

    gw_srv.shutdown()
    gw_srv.server_close()
    r_srv.shutdown()
    r_srv.server_close()



def test_tui_does_not_label_reference_count_as_active_access(monkeypatch):
    from Server.stack import mse_setup

    stack = mse_setup.Stack({})
    monkeypatch.setattr(mse_setup, "http_json", lambda *_args, **_kwargs: {"version": "fixture", "devices": 3, "allow": 10})
    status, summary = stack.probe_router()
    assert status == "up"
    assert "registered devices 3" in summary
    assert "saved IDs 10" in summary
    assert "active" not in summary
    monkeypatch.setattr(mse_setup, "http_json", lambda *_args, **_kwargs: {"version": "fixture"})
    monkeypatch.setattr(mse_setup.urllib.request, "urlopen", lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError()))
    assert "registered devices unknown" in stack.probe_router()[1]
    result = stack.diagnose_gateway()
    assert result["devices"] == result["allow"] == "unknown"
