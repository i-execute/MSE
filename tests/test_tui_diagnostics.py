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

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "https://example.com")
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/health":
            resp = {
                "ok": True,
                "name": "MSE gateway",
                "version": "1.0.0",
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
                "version": "1.0.0",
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
                "version": "1.0.0",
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
    assert gw_diag["version"] == "1.0.0"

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
    monkeypatch.setattr(mse_setup, "http_json", lambda *_args, **_kwargs: {"name": "MSE", "version": "fixture", "devices": 3, "allow": 10})
    status, summary = stack.probe_router()
    assert status == "up"
    assert "registered devices 3" in summary
    assert "saved IDs 10" in summary
    assert "active" not in summary
    monkeypatch.setattr(mse_setup, "http_json", lambda *_args, **_kwargs: {"name": "MSE", "version": "fixture"})
    monkeypatch.setattr(mse_setup.urllib.request, "urlopen", lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError()))
    assert "registered devices unknown" in stack.probe_router()[1]
    result = stack.diagnose_gateway()
    assert result["devices"] == result["allow"] == "unknown"


def test_diagnostic_unknown_is_not_a_healthy_zero():
    from unittest.mock import Mock
    cases = [
        ({}, {"ok": True, "is_repo_router": True, "active_providers": 1, "total_providers": 1}, (None, True, "DEGRADED")),
        ({"devices": [], "model": "fixture"}, {"ok": True, "is_repo_router": True, "active_providers": 1, "total_providers": 1}, (0, True, "HEALTHY")),
        ({"devices": [None]}, {"ok": True, "is_repo_router": True, "active_providers": 1, "total_providers": 1}, (None, True, "DEGRADED")),
        ({"devices": []}, {"ok": False}, (0, False, "CRITICAL")),
        ({"devices": [], "model": "fixture"}, {"ok": True, "is_repo_router": False}, (0, None, "DEGRADED")),
        ({"devices": [], "model": "fixture"}, {"ok": True, "is_repo_router": True, "active_providers": 3, "total_providers": 1}, (0, None, "DEGRADED")),
    ]
    for state, health, expected in cases:
        gateway = Gateway("http://127.0.0.1:1", "fixture")
        gateway.gateway_ping = Mock(return_value={"ok": True})
        gateway.admin_state = Mock(return_value=state)
        gateway.router_health = Mock(return_value=health)
        result = gateway.diagnose_all()
        assert (result["gateway"]["devices_total"], result["checks"][3]["ok"], result["verdict"]) == expected
        if expected[0] is None:
            assert result["checks"][1]["ok"] is None
            assert result["checks"][1]["detail"] == "Not observed"


def test_gateway_health_is_tri_state():
    from unittest.mock import Mock
    for payload, ok, verdict in [
        ({}, None, 'DEGRADED'), ({'ok':'false'}, None, 'DEGRADED'),
        ({'name':'MSE','version':'1.0.0','layer':1}, None, 'DEGRADED'),
        ({'status':'down'}, False, 'CRITICAL'), ({'ok':False,'status':'healthy'}, False, 'CRITICAL'),
        ({'ok':True,'port':-1,'quota':-9}, True, 'HEALTHY'), ({'ok':True,'port':8787,'quota':0}, True, 'HEALTHY'),
    ]:
        gw=Gateway('http://127.0.0.1:1','fixture')
        gw.health=Mock(return_value=payload)
        gw.admin_state=Mock(return_value={'devices':[],'model':'fixture','upstream':'https://example.net'})
        gw.router_health=Mock(return_value={'ok':True,'is_repo_router':True,'active_providers':1,'total_providers':1})
        report=gw.diagnose_all()
        assert report['gateway']['ok'] is ok and report['gateway']['reachable'] is True
        assert report['verdict']==verdict
        assert report['gateway']['port']==(8787 if payload.get('port')==8787 else None)
        assert report['gateway']['quota']==(0 if payload.get('quota')==0 else None)


def test_incomplete_external_model_report_is_partial():
    from unittest.mock import Mock
    from Server.bot.client import GatewayError
    for payload, ok, verdict in [
        ({'ok':True,'models':['fixture']},True,'HEALTHY'), ({'ok':False,'models':[]},False,'CRITICAL'),
        ({},None,'DEGRADED'), ({'ok':'false','models':[]},None,'DEGRADED'),
        ({'ok':True,'models':'fixture'},None,'DEGRADED'), ({'ok':True,'models':[]},None,'DEGRADED'),
        (GatewayError('fixture'),None,'DEGRADED'),
    ]:
        gw=Gateway('http://127.0.0.1:1','fixture')
        gw.gateway_ping=Mock(return_value={'ok':True})
        gw.admin_state=Mock(return_value={'devices':[],'model':'fixture','providerBase':'https://example.net'})
        gw.models=Mock(side_effect=payload) if isinstance(payload, Exception) else Mock(return_value=payload)
        report=gw.diagnose_all()
        assert report['router']['ok'] is ok and report['verdict']==verdict
        gw.models.assert_called_once_with(True)
