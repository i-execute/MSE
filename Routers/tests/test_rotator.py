"""Routers/tests/test_rotator.py - Pytest test suite for MSE Key-Rotation Proxy.

Validates:
1. Two mock servers: one healthy, one returning 401 -> failover picks healthy, 401 goes to cooldown.
2. Unbuffered real-time SSE streaming passthrough (inter-chunk delay & [DONE] forwarding).
3. All-dead provider pool returns 503 Service Unavailable with JSON error.
4. Weighted round-robin distribution over 100 requests matches relative provider weights.
5. Strict audit ensuring no API key or Authorization secret ever appears in log lines.
6. Public /health and /v1/models endpoints.
7. Optional proxy_key authentication enforcement.
"""

from __future__ import annotations

import http.server
import io
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import os
import sys
from typing import Callable

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))
from Routers import rotator


class MockServer:
    """Lightweight threaded HTTP server for mocking OpenAI-compatible providers."""

    def __init__(self, handler_callback: Callable[[http.server.BaseHTTPRequestHandler], None]) -> None:
        self.callback = handler_callback
        parent = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                parent.callback(self)

            def do_POST(self):
                parent.callback(self)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}/v1"

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def run_rotator():
    """Factory fixture to start rotator server and tear it down cleanly."""
    active_servers = []

    def _start(config: dict):
        server, rot = rotator.create_server(config, host="127.0.0.1", port=0)
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        port = server.server_address[1]
        base_url = f"http://127.0.0.1:{port}"
        active_servers.append(server)
        return base_url, rot, server

    yield _start

    for s in active_servers:
        s.shutdown()
        s.server_close()


def test_401_rotation_and_cooldown(run_rotator):
    """One healthy server, one always 401 -> rotator picks healthy, 401 enters cooldown."""
    prov1_calls = []
    prov2_calls = []

    def handler_401(req: http.server.BaseHTTPRequestHandler):
        prov1_calls.append(req.path)
        req.send_response(401)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(b'{"error": {"message": "Invalid API key", "type": "invalid_api_key"}}')

    def handler_200(req: http.server.BaseHTTPRequestHandler):
        prov2_calls.append(req.path)
        req.send_response(200)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        resp = {"choices": [{"message": {"content": "healthy answer from prov2"}}]}
        req.wfile.write(json.dumps(resp).encode("utf-8"))

    s1 = MockServer(handler_401)
    s2 = MockServer(handler_200)

    try:
        config = {
            "providers": [
                {"name": "prov1_failing", "base_url": s1.base_url, "api_key": "sk-REPLACE-fail", "weight": 10},
                {"name": "prov2_healthy", "base_url": s2.base_url, "api_key": "sk-REPLACE-ok", "weight": 1},
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60,
        }
        base_url, rot_pool, _ = run_rotator(config)

        payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]}).encode("utf-8")
        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert resp.status == 200
            data = json.loads(resp.read().decode("utf-8"))
            assert data["choices"][0]["message"]["content"] == "healthy answer from prov2"

        p1 = next(p for p in rot_pool.providers if p.name == "prov1_failing")
        p2 = next(p for p in rot_pool.providers if p.name == "prov2_healthy")
        assert p1.is_dead is True
        assert p1.cooldown_until > time.monotonic()
        assert p2.is_dead is False

        call_count_p1_before = len(prov1_calls)
        with urllib.request.urlopen(req, timeout=10) as resp2:
            assert resp2.status == 200
            data2 = json.loads(resp2.read().decode("utf-8"))
            assert data2["choices"][0]["message"]["content"] == "healthy answer from prov2"

        assert len(prov1_calls) == call_count_p1_before, "Provider in cooldown must not be contacted"
        assert len(prov2_calls) == 2

    finally:
        s1.close()
        s2.close()


def test_streaming_sse_passthrough_no_buffering(run_rotator):
    """Mock SSE stream: chunks arrive in order, [DONE] is relayed, inter-chunk latency preserved."""
    def sse_handler(req: http.server.BaseHTTPRequestHandler):
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Cache-Control", "no-cache")
        req.send_header("Connection", "close")
        req.end_headers()

        chunks = [
            'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"Thinking"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":" done"}}]}\n\n',
            'data: [DONE]\n\n',
        ]
        for c in chunks:
            req.wfile.write(c.encode("utf-8"))
            req.wfile.flush()
            time.sleep(0.05)
        req.close_connection = True

    s = MockServer(sse_handler)
    try:
        config = {
            "providers": [
                {"name": "stream_prov", "base_url": s.base_url, "api_key": "sk-REPLACE-stream", "weight": 1}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60,
        }
        base_url, _, _ = run_rotator(config)

        payload = json.dumps({"model": "gpt-4o", "stream": True, "messages": [{"role": "user", "content": "stream"}]}).encode("utf-8")
        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json", "Accept": "text/event-stream"})

        received_lines = []
        timestamps = []
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert resp.status == 200
            assert "text/event-stream" in resp.headers.get("Content-Type", "")

            while True:
                line = resp.readline()
                if not line:
                    break
                decoded = line.decode("utf-8")
                if decoded.strip():
                    received_lines.append(decoded.strip())
                    timestamps.append(time.monotonic())

        assert len(received_lines) == 4
        assert received_lines[0].startswith("data:")
        assert received_lines[-1] == "data: [DONE]"

        inter_chunk_delays = [timestamps[i] - timestamps[i - 1] for i in range(1, len(timestamps))]
        assert len(inter_chunk_delays) == 3
        for delay in inter_chunk_delays:
            assert delay >= 0.03, f"Expected streaming delay ~0.05s, got {delay:.4f}s (buffering detected!)"

    finally:
        s.close()


def test_all_dead_returns_503(run_rotator):
    """When all providers fail or are in cooldown, proxy returns 503 with clear JSON error."""
    def fail_429(req: http.server.BaseHTTPRequestHandler):
        req.send_response(429)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(b'{"error": "rate limit"}')

    def fail_403(req: http.server.BaseHTTPRequestHandler):
        req.send_response(403)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(b'{"error": "subscription required"}')

    s1 = MockServer(fail_429)
    s2 = MockServer(fail_403)

    try:
        config = {
            "providers": [
                {"name": "p429", "base_url": s1.base_url, "api_key": "sk-REPLACE-429", "weight": 1},
                {"name": "p403", "base_url": s2.base_url, "api_key": "sk-REPLACE-403", "weight": 1},
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60,
        }
        base_url, rot_pool, _ = run_rotator(config)

        payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]}).encode("utf-8")
        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})

        with pytest.raises(urllib.error.HTTPError) as exc_info:
            urllib.request.urlopen(req, timeout=10)

        err = exc_info.value
        assert err.code == 503
        data = json.loads(err.read().decode("utf-8"))
        assert "error" in data
        assert "All providers" in data["error"]["message"]

        assert all(p.is_dead for p in rot_pool.providers)

    finally:
        s1.close()
        s2.close()


def test_weighted_round_robin_distribution(run_rotator):
    """100 requests to healthy providers with weights 1 and 3 -> distribution matches ~1:3 ratio."""
    counts = {"prov_w1": 0, "prov_w3": 0}

    def handler_w1(req: http.server.BaseHTTPRequestHandler):
        counts["prov_w1"] += 1
        req.send_response(200)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(b'{"choices":[{"message":{"content":"from w1"}}]}')

    def handler_w3(req: http.server.BaseHTTPRequestHandler):
        counts["prov_w3"] += 1
        req.send_response(200)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(b'{"choices":[{"message":{"content":"from w3"}}]}')

    s1 = MockServer(handler_w1)
    s2 = MockServer(handler_w3)

    try:
        config = {
            "providers": [
                {"name": "prov_w1", "base_url": s1.base_url, "api_key": "sk-REPLACE-w1", "weight": 1},
                {"name": "prov_w3", "base_url": s2.base_url, "api_key": "sk-REPLACE-w3", "weight": 3},
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60,
        }
        base_url, _, _ = run_rotator(config)

        payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]}).encode("utf-8")
        total_reqs = 100
        for _ in range(total_reqs):
            req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                assert resp.status == 200

        assert counts["prov_w1"] + counts["prov_w3"] == total_reqs
        assert 20 <= counts["prov_w1"] <= 30, f"Expected prov_w1 ~25 hits, got {counts['prov_w1']}"
        assert 70 <= counts["prov_w3"] <= 80, f"Expected prov_w3 ~75 hits, got {counts['prov_w3']}"

    finally:
        s1.close()
        s2.close()


def test_no_api_key_ever_appears_in_logs(run_rotator, monkeypatch):
    """Grep assertion: no api_key secret or Authorization header ever leaks into stdout/stderr."""
    secret_key = "test-secret-key-12345"
    captured_logs = io.StringIO()

    original_log = rotator._log
    def mock_log(msg: str):
        captured_logs.write(msg + "\n")
        original_log(msg)

    monkeypatch.setattr(rotator, "_log", mock_log)

    def echo_handler(req: http.server.BaseHTTPRequestHandler):
        req.send_response(200)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(b'{"choices":[{"message":{"content":"ok"}}]}')

    s = MockServer(echo_handler)
    try:
        config = {
            "providers": [
                {"name": "secret_prov", "base_url": s.base_url, "api_key": secret_key, "weight": 1}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60,
        }
        base_url, _, _ = run_rotator(config)

        for i in range(5):
            payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": f"msg {i}"}]}).encode("utf-8")
            req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                assert resp.status == 200

        log_output = captured_logs.getvalue()
        assert secret_key not in log_output, "CRITICAL LEAK: api_key was found in log output!"
        assert "Bearer" not in log_output

        lines = [line.strip() for line in log_output.splitlines() if line.strip()]
        request_lines = [l for l in lines if "model=gpt-4o" in l]
        assert len(request_lines) >= 5
        for l in request_lines:
            assert "provider=secret_prov" in l
            assert "status=200" in l
            assert "latency=" in l

    finally:
        s.close()


def test_health_and_models_endpoints(run_rotator):
    """GET /health and GET /v1/models contract."""
    config = {
        "providers": [
            {"name": "p1", "base_url": "http://127.0.0.1:9999/v1", "api_key": "sk-REPLACE-p1", "models": ["model-a", "model-b"], "weight": 1},
            {"name": "p2", "base_url": "http://127.0.0.1:9998/v1", "api_key": "sk-REPLACE-p2", "models": ["model-b", "model-c"], "weight": 1},
        ],
        "listen": "127.0.0.1:0",
        "cooldown": 120,
    }
    base_url, rot_pool, _ = run_rotator(config)

    with urllib.request.urlopen(f"{base_url}/health", timeout=5) as resp:
        assert resp.status == 200
        health = json.loads(resp.read().decode("utf-8"))
        assert health["ok"] is True
        assert len(health["providers"]) == 2
        assert health["providers"][0]["name"] == "p1"

    with urllib.request.urlopen(f"{base_url}/v1/models", timeout=5) as resp:
        assert resp.status == 200
        models_data = json.loads(resp.read().decode("utf-8"))
        assert models_data["object"] == "list"
        ids = [m["id"] for m in models_data["data"]]
        assert sorted(ids) == ["model-a", "model-b", "model-c"]


def test_proxy_key_authentication(run_rotator):
    """Optional proxy_key requires Authorization: Bearer <proxy_key> on /v1, but /health is public."""
    config = {
        "providers": [
            {"name": "p_auth", "base_url": "http://127.0.0.1:9999/v1", "api_key": "sk-REPLACE-auth", "models": ["gpt-4o"], "weight": 1}
        ],
        "listen": "127.0.0.1:0",
        "cooldown": 60,
        "proxy_key": "super-proxy-secret-123",
    }
    base_url, _, _ = run_rotator(config)

    with urllib.request.urlopen(f"{base_url}/health", timeout=5) as resp:
        assert resp.status == 200

    with pytest.raises(urllib.error.HTTPError) as exc:
        urllib.request.urlopen(f"{base_url}/v1/models", timeout=5)
    assert exc.value.code == 401

    req_wrong = urllib.request.Request(f"{base_url}/v1/models", headers={"Authorization": "Bearer wrong-token"})
    with pytest.raises(urllib.error.HTTPError) as exc:
        urllib.request.urlopen(req_wrong, timeout=5)
    assert exc.value.code == 401

    req_ok = urllib.request.Request(f"{base_url}/v1/models", headers={"Authorization": "Bearer super-proxy-secret-123"})
    with urllib.request.urlopen(req_ok, timeout=5) as resp:
        assert resp.status == 200
