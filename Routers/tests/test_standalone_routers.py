from __future__ import annotations

import http.server
import json
import socket
import threading
import time
import urllib.request
import pytest

from Routers.OpenAI import create_openai_rotator, OpenAIRouterHandler
from Routers.ClaudeCode import create_claude_rotator, ClaudeCodeRouterHandler
from Routers.Codex import create_codex_rotator, CodexRouterHandler
from Routers.XAI import create_xai_rotator, XAIRouterHandler
from Routers.Antigravity import create_antigravity_rotator, AntigravityRouterHandler
from Routers.OpenCode import create_opencode_rotator, OpenCodeRouterHandler
from Routers.base import ThreadedHTTPServer, Provider


def get_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class MockUpstreamHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        pass

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)
        payload = json.loads(body.decode("utf-8")) if body else {}

        key = self.headers.get("Authorization", "") or self.headers.get("x-api-key", "") or self.headers.get("x-goog-api-key", "")
        self.server.received_keys.append(key)

        if getattr(self.server, "fail_first", False) and len(self.server.received_keys) == 1:
            self.send_response(getattr(self.server, "fail_status", 401))
            self.end_headers()
            self.wfile.write(b'{"error": "fail"}')
            return

        is_stream = bool(payload.get("stream", False)) or "alt=sse" in self.path
        if is_stream:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            if "messages" in self.path:
                self.wfile.write(b'event: content_block_delta\ndata: {"delta": {"type": "thinking_delta", "thinking": "Let me think"}}\n\n')
                self.wfile.write(b'event: content_block_delta\ndata: {"delta": {"type": "text_delta", "text": "Hello world"}}\n\n')
                self.wfile.write(b'event: message_stop\ndata: {}\n\n')
            elif "streamGenerateContent" in self.path:
                chunk = {"candidates": [{"content": {"parts": [{"thought": True, "text": "Analyzing..."}, {"text": "Gemini response"}]}, "finishReason": "STOP"}]}
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode("utf-8"))
            else:
                chunk = {"choices": [{"delta": {"content": "Chunk response"}, "index": 0}]}
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode("utf-8"))
                self.wfile.write(b"data: [DONE]\n\n")
        else:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            if "messages" in self.path:
                resp = {"id": "msg_1", "content": [{"type": "text", "text": "Anthropic response"}], "usage": {"input_tokens": 5, "output_tokens": 5}}
            elif "generateContent" in self.path:
                resp = {"candidates": [{"content": {"parts": [{"text": "Gemini non-stream response"}]}}]}
            else:
                resp = {"choices": [{"message": {"role": "assistant", "content": "Standalone response"}}]}
            self.wfile.write(json.dumps(resp).encode("utf-8"))


class MockUpstreamServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, port: int):
        super().__init__(("127.0.0.1", port), MockUpstreamHandler)
        self.received_keys: list[str] = []
        self.fail_first = False
        self.fail_status = 401


def test_openai_standalone_rotation():
    u_port = get_free_port()
    upstream = MockUpstreamServer(u_port)
    u_thread = threading.Thread(target=upstream.serve_forever, daemon=True)
    u_thread.start()

    r_port = get_free_port()
    rot = create_openai_rotator(
        keys=["sk-key1", "sk-key2"],
        base_url=f"http://127.0.0.1:{u_port}/v1",
        cooldown=10.0,
    )
    server = ThreadedHTTPServer(("127.0.0.1", r_port), OpenAIRouterHandler, rot)
    s_thread = threading.Thread(target=server.serve_forever, daemon=True)
    s_thread.start()

    try:
        req1 = urllib.request.Request(
            f"http://127.0.0.1:{r_port}/v1/chat/completions",
            data=json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "Hi 1"}]}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req1, timeout=5) as res1:
            data1 = json.loads(res1.read().decode("utf-8"))
            assert data1["choices"][0]["message"]["content"] == "Standalone response"

        req2 = urllib.request.Request(
            f"http://127.0.0.1:{r_port}/v1/chat/completions",
            data=json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "Hi 2"}]}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req2, timeout=5) as res2:
            data2 = json.loads(res2.read().decode("utf-8"))
            assert data2["choices"][0]["message"]["content"] == "Standalone response"

        assert len(upstream.received_keys) == 2
        assert "Bearer sk-key1" in upstream.received_keys
        assert "Bearer sk-key2" in upstream.received_keys
    finally:
        server.shutdown()
        server.server_close()
        upstream.shutdown()
        upstream.server_close()


def test_claudecode_standalone_messages_and_thinking():
    u_port = get_free_port()
    upstream = MockUpstreamServer(u_port)
    u_thread = threading.Thread(target=upstream.serve_forever, daemon=True)
    u_thread.start()

    r_port = get_free_port()
    rot = create_claude_rotator(
        keys=["sk-ant-key1"],
        base_url=f"http://127.0.0.1:{u_port}",
    )
    server = ThreadedHTTPServer(("127.0.0.1", r_port), ClaudeCodeRouterHandler, rot)
    s_thread = threading.Thread(target=server.serve_forever, daemon=True)
    s_thread.start()

    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{r_port}/v1/chat/completions",
            data=json.dumps({"model": "claude-3-5-sonnet", "messages": [{"role": "user", "content": "Think"}], "stream": True}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as res:
            body = res.read().decode("utf-8")
            assert "reasoning_content" in body
            assert "Let me think" in body
            assert "Hello world" in body
    finally:
        server.shutdown()
        server.server_close()
        upstream.shutdown()
        upstream.server_close()


def test_antigravity_standalone_400_failover():
    u_port = get_free_port()
    upstream = MockUpstreamServer(u_port)
    upstream.fail_first = True
    upstream.fail_status = 400
    u_thread = threading.Thread(target=upstream.serve_forever, daemon=True)
    u_thread.start()

    r_port = get_free_port()
    p1 = Provider(name="gem-bad", base_url=f"http://127.0.0.1:{u_port}", api_key="bad-key", mode="antigravity", models=["gemini-2.5-flash"])
    p2 = Provider(name="gem-good", base_url=f"http://127.0.0.1:{u_port}", api_key="good-key", mode="antigravity", models=["gemini-2.5-flash"])
    rot = create_antigravity_rotator(config={"providers": [
        {"name": "gem-bad", "base_url": f"http://127.0.0.1:{u_port}", "api_key": "bad-key", "mode": "antigravity", "models": ["gemini-2.5-flash"]},
        {"name": "gem-good", "base_url": f"http://127.0.0.1:{u_port}", "api_key": "good-key", "mode": "antigravity", "models": ["gemini-2.5-flash"]},
    ]})
    server = ThreadedHTTPServer(("127.0.0.1", r_port), AntigravityRouterHandler, rot)
    s_thread = threading.Thread(target=server.serve_forever, daemon=True)
    s_thread.start()

    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{r_port}/v1/chat/completions",
            data=json.dumps({"model": "gemini-2.5-flash", "messages": [{"role": "user", "content": "Hello"}]}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as res:
            data = json.loads(res.read().decode("utf-8"))
            assert data["choices"][0]["message"]["content"] == "Gemini non-stream response"

        assert len(upstream.received_keys) == 2
        assert "bad-key" in upstream.received_keys[0]
        assert "good-key" in upstream.received_keys[1]
    finally:
        server.shutdown()
        server.server_close()
        upstream.shutdown()
        upstream.server_close()


def test_codex_xai_opencode_standalone():
    u_port = get_free_port()
    upstream = MockUpstreamServer(u_port)
    u_thread = threading.Thread(target=upstream.serve_forever, daemon=True)
    u_thread.start()

    r1_port = get_free_port()
    rot1 = create_codex_rotator(keys=["cx-key"], base_url=f"http://127.0.0.1:{u_port}/v1")
    s1 = ThreadedHTTPServer(("127.0.0.1", r1_port), CodexRouterHandler, rot1)
    threading.Thread(target=s1.serve_forever, daemon=True).start()

    r2_port = get_free_port()
    rot2 = create_xai_rotator(keys=["xai-key"], base_url=f"http://127.0.0.1:{u_port}/v1")
    s2 = ThreadedHTTPServer(("127.0.0.1", r2_port), XAIRouterHandler, rot2)
    threading.Thread(target=s2.serve_forever, daemon=True).start()

    r3_port = get_free_port()
    rot3 = create_opencode_rotator(keys=["oc-key"], base_url=f"http://127.0.0.1:{u_port}/v1")
    s3 = ThreadedHTTPServer(("127.0.0.1", r3_port), OpenCodeRouterHandler, rot3)
    threading.Thread(target=s3.serve_forever, daemon=True).start()

    try:
        req_codex = urllib.request.Request(
            f"http://127.0.0.1:{r1_port}/v1/completions",
            data=json.dumps({"model": "codex", "prompt": "def hello():"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req_codex, timeout=5) as res:
            assert res.status == 200

        req_xai = urllib.request.Request(
            f"http://127.0.0.1:{r2_port}/v1/chat/completions",
            data=json.dumps({"model": "grok-2", "messages": [{"role": "user", "content": "Hi"}]}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req_xai, timeout=5) as res:
            assert res.status == 200

        req_oc = urllib.request.Request(
            f"http://127.0.0.1:{r3_port}/v1/chat/completions",
            data=json.dumps({"model": "opencode", "messages": [{"role": "user", "content": "Hi"}]}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req_oc, timeout=5) as res:
            assert res.status == 200
    finally:
        s1.shutdown()
        s1.server_close()
        s2.shutdown()
        s2.server_close()
        s3.shutdown()
        s3.server_close()
        upstream.shutdown()
        upstream.server_close()
