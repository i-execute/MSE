"""Routers/tests/test_live_streaming.py - Realistic Live & Long Streaming Verification Suite.

Tests unbuffered real-time SSE streaming under realistic network conditions:
  - Real-time token-by-token arrival with verified time intervals (zero buffering)
  - Live reasoning-to-content transition (Claude thinking deltas & Gemini thoughts)
  - Abrupt client disconnect / Broken Pipe / cancellation mid-stream
  - High concurrency live streams running simultaneously
  - Graceful EOF handling when upstream omits [DONE]
  - Seamless stream failover on dead or failing providers
"""

from __future__ import annotations

import http.server
import json
import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Callable

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))
from Routers import rotator


class MockStreamingServer:
    """Threaded mock upstream HTTP server supporting custom streaming generators."""

    def __init__(self, handler_callback: Callable[[http.server.BaseHTTPRequestHandler], None]) -> None:
        self.callback = handler_callback
        parent = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                pass

            def do_GET(self) -> None:
                parent.callback(self)

            def do_POST(self) -> None:
                parent.callback(self)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def run_proxy():
    servers = []

    def _start(config: dict[str, Any]):
        srv, rot = rotator.create_server(config, host="127.0.0.1", port=0)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        port = srv.server_address[1]
        base_url = f"http://127.0.0.1:{port}"
        servers.append(srv)
        return base_url, rot, srv

    yield _start

    for s in servers:
        s.shutdown()
        s.server_close()


def test_live_streaming_realtime_intervals(run_proxy):
    """Verifies that chunks arrive progressively in real time rather than buffered at the end."""
    token_delays = 0.04
    tokens = ["The", " quick", " brown", " fox", " jumps", " over", " the", " lazy", " dog."]

    def mock_stream(req: http.server.BaseHTTPRequestHandler):
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Cache-Control", "no-cache")
        req.send_header("Connection", "close")
        req.end_headers()

        for tok in tokens:
            time.sleep(token_delays)
            chunk = {
                "id": "chatcmpl-live",
                "object": "chat.completion.chunk",
                "created": int(time.time()),
                "model": "gpt-4o",
                "choices": [{"index": 0, "delta": {"content": tok}, "finish_reason": None}]
            }
            req.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode("utf-8"))
            req.wfile.flush()

        time.sleep(token_delays)
        done_chunk = {
            "id": "chatcmpl-live",
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": "gpt-4o",
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]
        }
        req.wfile.write(f"data: {json.dumps(done_chunk)}\n\n".encode("utf-8"))
        req.wfile.write(b"data: [DONE]\n\n")
        req.wfile.flush()
        req.close_connection = True

    s = MockStreamingServer(mock_stream)
    try:
        config = {
            "providers": [
                {"name": "p_live", "mode": "openai", "base_url": s.base_url, "api_key": "k_live"}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        payload = json.dumps({
            "model": "gpt-4o",
            "messages": [{"role": "user", "content": "hello"}],
            "stream": True
        }).encode("utf-8")

        start_time = time.monotonic()
        chunk_arrival_times = []
        received_tokens = []

        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            assert resp.status == 200
            for line in resp:
                text = line.decode("utf-8").strip()
                if not text or not text.startswith("data:"):
                    continue
                data_part = text[5:].strip()
                if data_part == "[DONE]":
                    break
                chunk_json = json.loads(data_part)
                delta = chunk_json["choices"][0].get("delta", {})
                if "content" in delta and delta["content"]:
                    chunk_arrival_times.append(time.monotonic() - start_time)
                    received_tokens.append(delta["content"])

        total_elapsed = time.monotonic() - start_time

        assert received_tokens == tokens
        assert len(chunk_arrival_times) == len(tokens)
        assert chunk_arrival_times[0] < 0.15
        assert total_elapsed >= (len(tokens) * token_delays) * 0.8
        for i in range(1, len(chunk_arrival_times)):
            interval = chunk_arrival_times[i] - chunk_arrival_times[i - 1]
            assert interval >= 0.02
    finally:
        s.close()


def test_live_streaming_reasoning_to_content_transition(run_proxy):
    """Verifies live real-time transition from reasoning deltas to content deltas."""
    thinking_steps = ["Analyze requirement", " Check constraints", " Formulate answer"]
    answer_steps = ["Here", " is", " the", " result."]

    def mock_claude(req: http.server.BaseHTTPRequestHandler):
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()

        for step in thinking_steps:
            time.sleep(0.03)
            event_payload = {
                "type": "content_block_delta",
                "delta": {"type": "thinking_delta", "thinking": step}
            }
            req.wfile.write(f"event: content_block_delta\ndata: {json.dumps(event_payload)}\n\n".encode("utf-8"))
            req.wfile.flush()

        for step in answer_steps:
            time.sleep(0.03)
            event_payload = {
                "type": "content_block_delta",
                "delta": {"type": "text_delta", "text": step}
            }
            req.wfile.write(f"event: content_block_delta\ndata: {json.dumps(event_payload)}\n\n".encode("utf-8"))
            req.wfile.flush()

        time.sleep(0.02)
        req.wfile.write(b"event: message_stop\ndata: {\"type\": \"message_stop\"}\n\n")
        req.wfile.flush()
        req.close_connection = True

    s = MockStreamingServer(mock_claude)
    try:
        config = {
            "providers": [
                {"name": "p_claude", "mode": "claude", "base_url": s.base_url, "api_key": "k_claude"}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        payload = json.dumps({
            "model": "claude-3-5-sonnet",
            "messages": [{"role": "user", "content": "think and answer"}],
            "stream": True
        }).encode("utf-8")

        observed_reasoning = []
        observed_content = []

        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            for line in resp:
                l = line.decode("utf-8").strip()
                if not l.startswith("data:"):
                    continue
                d = l[5:].strip()
                if d == "[DONE]":
                    break
                parsed = json.loads(d)
                delta = parsed["choices"][0]["delta"]
                if "reasoning_content" in delta and delta["reasoning_content"]:
                    observed_reasoning.append(delta["reasoning_content"])
                if "content" in delta and delta["content"]:
                    observed_content.append(delta["content"])

        assert observed_reasoning == thinking_steps
        assert observed_content == answer_steps
    finally:
        s.close()


def test_live_streaming_client_abort_handling(run_proxy):
    """Verifies that an abrupt client disconnect mid-stream is handled gracefully without crashing."""
    chunks_sent_by_server = 0
    stream_started = threading.Event()

    def slow_upstream(req: http.server.BaseHTTPRequestHandler):
        nonlocal chunks_sent_by_server
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()

        stream_started.set()
        for i in range(50):
            try:
                time.sleep(0.05)
                c = {
                    "id": "chatcmpl-abort",
                    "object": "chat.completion.chunk",
                    "created": int(time.time()),
                    "model": "gpt-4o",
                    "choices": [{"index": 0, "delta": {"content": f" chunk {i}"}, "finish_reason": None}]
                }
                req.wfile.write(f"data: {json.dumps(c)}\n\n".encode("utf-8"))
                req.wfile.flush()
                chunks_sent_by_server += 1
            except (BrokenPipeError, ConnectionResetError):
                break
        req.close_connection = True

    s = MockStreamingServer(slow_upstream)
    try:
        config = {
            "providers": [
                {"name": "p_slow", "mode": "openai", "base_url": s.base_url, "api_key": "k"}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, rot, _ = run_proxy(config)
        parsed_url = urllib.parse.urlparse(base_url)

        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.connect((parsed_url.hostname, parsed_url.port))

        body = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}], "stream": True})
        request_raw = (
            f"POST /v1/chat/completions HTTP/1.1\r\n"
            f"Host: {parsed_url.hostname}:{parsed_url.port}\r\n"
            f"Content-Type: application/json\r\n"
            f"Content-Length: {len(body)}\r\n\r\n{body}"
        )
        sock.sendall(request_raw.encode("utf-8"))

        stream_started.wait(timeout=5)
        initial_data = sock.recv(1024)
        assert b"200 OK" in initial_data or b"data:" in initial_data

        time.sleep(0.12)
        sock.close()
        time.sleep(0.2)

        assert rot.providers[0].is_healthy()

        health_req = urllib.request.Request(f"{base_url}/health")
        with urllib.request.urlopen(health_req, timeout=5) as h_resp:
            assert h_resp.status == 200
            h_data = json.loads(h_resp.read().decode("utf-8"))
            assert h_data["ok"] is True
    finally:
        s.close()


def test_live_streaming_upstream_eof_without_done(run_proxy):
    """Verifies that if upstream abruptly closes connection without [DONE], router injects [DONE]."""
    def abrupt_upstream(req: http.server.BaseHTTPRequestHandler):
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()

        c = {
            "id": "chatcmpl-abrupt",
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": "gpt-4o",
            "choices": [{"index": 0, "delta": {"content": "Final message before cut"}, "finish_reason": None}]
        }
        req.wfile.write(f"data: {json.dumps(c)}\n\n".encode("utf-8"))
        req.wfile.flush()
        req.close_connection = True

    s = MockStreamingServer(abrupt_upstream)
    try:
        config = {
            "providers": [
                {"name": "p_abrupt", "mode": "openai", "base_url": s.base_url, "api_key": "k"}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}], "stream": True}).encode("utf-8")
        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})

        lines = []
        with urllib.request.urlopen(req, timeout=10) as resp:
            for l in resp:
                line_str = l.decode("utf-8").strip()
                if line_str:
                    lines.append(line_str)

        assert any("Final message before cut" in l for l in lines)
        assert lines[-1] == "data: [DONE]"
    finally:
        s.close()


def test_live_streaming_high_concurrency(run_proxy):
    """Verifies multiple parallel streams running concurrently without cross-talk or blocking."""
    active_connections = 0
    max_concurrent_reached = 0
    lock = threading.Lock()

    def concurrent_handler(req: http.server.BaseHTTPRequestHandler):
        nonlocal active_connections, max_concurrent_reached
        with lock:
            active_connections += 1
            if active_connections > max_concurrent_reached:
                max_concurrent_reached = active_connections

        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()

        time.sleep(0.04)
        c = {
            "id": "chatcmpl-conc",
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": "gpt-4o",
            "choices": [{"index": 0, "delta": {"content": "ok"}, "finish_reason": "stop"}]
        }
        req.wfile.write(f"data: {json.dumps(c)}\n\n".encode("utf-8"))
        req.wfile.write(b"data: [DONE]\n\n")
        req.wfile.flush()

        with lock:
            active_connections -= 1
        req.close_connection = True

    s = MockStreamingServer(concurrent_handler)
    try:
        config = {
            "providers": [
                {"name": "p_conc", "mode": "openai", "base_url": s.base_url, "api_key": "k"}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        results = [False] * 8

        def worker(idx: int):
            payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": f"msg {idx}"}], "stream": True}).encode("utf-8")
            req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                text = resp.read().decode("utf-8")
                if "ok" in text and "[DONE]" in text:
                    results[idx] = True

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        assert all(results)
        assert max_concurrent_reached >= 2
    finally:
        s.close()


def test_live_gemini_thinking_and_text_parts_streaming(run_proxy):
    """Verifies live streaming conversion of Google Gemini thought parts and answer parts."""
    def mock_gemini(req: http.server.BaseHTTPRequestHandler):
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()

        time.sleep(0.03)
        chunk1 = {"candidates": [{"content": {"parts": [{"thought": True, "text": "Step 1: thinking..."}]}}]}
        req.wfile.write(f"data: {json.dumps(chunk1)}\n\n".encode("utf-8"))
        req.wfile.flush()

        time.sleep(0.03)
        chunk2 = {"candidates": [{"content": {"parts": [{"thought": True, "text": "Step 2: verifying..."}]}}]}
        req.wfile.write(f"data: {json.dumps(chunk2)}\n\n".encode("utf-8"))
        req.wfile.flush()

        time.sleep(0.03)
        chunk3 = {"candidates": [{"content": {"parts": [{"text": "Final answer here."}]}, "finishReason": "STOP"}]}
        req.wfile.write(f"data: {json.dumps(chunk3)}\n\n".encode("utf-8"))
        req.wfile.flush()
        req.close_connection = True

    s = MockStreamingServer(mock_gemini)
    try:
        config = {
            "providers": [
                {"name": "p_gemini", "mode": "antigravity", "base_url": s.base_url, "api_key": "k_gem"}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        payload = json.dumps({"model": "gemini-2.5-flash", "messages": [{"role": "user", "content": "solve"}], "stream": True}).encode("utf-8")
        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})

        reasoning = []
        content = []
        with urllib.request.urlopen(req, timeout=10) as resp:
            for l in resp:
                text = l.decode("utf-8").strip()
                if not text.startswith("data:"):
                    continue
                d = text[5:].strip()
                if d == "[DONE]":
                    break
                delta = json.loads(d)["choices"][0]["delta"]
                if "reasoning_content" in delta and delta["reasoning_content"]:
                    reasoning.append(delta["reasoning_content"])
                if "content" in delta and delta["content"]:
                    content.append(delta["content"])

        assert len(reasoning) == 2
        assert "Step 1" in reasoning[0]
        assert "Step 2" in reasoning[1]
        assert len(content) == 1
        assert "Final answer here." in content[0]
    finally:
        s.close()


def test_live_streaming_failover_when_primary_dies_at_start(run_proxy):
    """Verifies that if primary provider fails with 500, router rotates and streams from secondary."""
    def broken_upstream(req: http.server.BaseHTTPRequestHandler):
        req.send_response(500)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(b'{"error": "Internal upstream error"}')

    def healthy_upstream(req: http.server.BaseHTTPRequestHandler):
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()
        c = {
            "id": "chatcmpl-failover",
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": "gpt-4o",
            "choices": [{"index": 0, "delta": {"content": "stream from backup"}, "finish_reason": "stop"}]
        }
        req.wfile.write(f"data: {json.dumps(c)}\n\n".encode("utf-8"))
        req.wfile.write(b"data: [DONE]\n\n")
        req.wfile.flush()
        req.close_connection = True

    s_broken = MockStreamingServer(broken_upstream)
    s_healthy = MockStreamingServer(healthy_upstream)
    try:
        config = {
            "providers": [
                {"name": "p_broken", "mode": "openai", "base_url": s_broken.base_url, "api_key": "k1", "weight": 10},
                {"name": "p_healthy", "mode": "openai", "base_url": s_healthy.base_url, "api_key": "k2", "weight": 1}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, rot, _ = run_proxy(config)

        payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}], "stream": True}).encode("utf-8")
        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})

        lines = []
        with urllib.request.urlopen(req, timeout=10) as resp:
            for l in resp:
                text = l.decode("utf-8").strip()
                if text:
                    lines.append(text)

        assert any("stream from backup" in l for l in lines)
        assert any("[DONE]" in l for l in lines)
        assert not rot.providers[0].is_healthy()
        assert rot.providers[1].is_healthy()
    finally:
        s_broken.close()
        s_healthy.close()
