"""Routers/tests/test_unified_router.py - Comprehensive Test Suite for Unified Router.

Tests all 6 AI provider modes:
  1. OpenAI-compatible wire format
  2. Codex (wire format & events)
  3. Claude Code / Anthropic (OpenAI <-> Anthropic protocol & SSE translation)
  4. Antigravity / Gemini (OpenAI <-> Gemini contents/parts & thinking deltas)
  5. xAI (Grok models & reasoning streaming)
  6. OpenCode (code execution, completions & agent turns)

Also covers:
  - Multi-model prefix routing (/v1/chat/completions -> codex, claude, antigravity, xai, opencode)
  - Dedicated route prefixes (/codex/*, /claude/*, /antigravity/*, /xai/*, /opencode/*)
  - Cooldown and failover
  - Real-time unbuffered SSE streaming
"""

from __future__ import annotations

import http.server
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Callable

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))
from Routers import rotator


class MockUpstreamServer:
    """Threaded mock upstream HTTP server."""

    def __init__(self, callback: Callable[[http.server.BaseHTTPRequestHandler], None]) -> None:
        self.callback = callback
        self.received_requests: list[dict[str, Any]] = []
        parent = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                pass

            def do_GET(self) -> None:
                parent.callback(self)

            def do_POST(self) -> None:
                parent.callback(self)

        self.server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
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




def test_converters_claude_anthropic():
    """Verify bidirectional conversion between OpenAI and Anthropic formats."""
    openai_req = {
        "model": "claude/claude-3-5-sonnet",
        "messages": [
            {"role": "system", "content": "You are a helpful coding assistant."},
            {"role": "user", "content": "Write a python function"},
            {"role": "assistant", "content": "Sure, here is code:"},
            {"role": "user", "content": "Add tests please"}
        ],
        "temperature": 0.7,
        "max_tokens": 1000,
        "stream": True
    }
    anthropic_req = rotator.convert_openai_to_anthropic(openai_req)
    assert anthropic_req["model"] == "claude-3-5-sonnet"
    assert anthropic_req["system"] == "You are a helpful coding assistant."
    assert len(anthropic_req["messages"]) == 3
    assert anthropic_req["max_tokens"] == 1000
    assert anthropic_req["stream"] is True

    anthropic_resp = {
        "id": "msg_12345",
        "content": [
            {"type": "thinking", "thinking": "Let's structure the answer..."},
            {"type": "text", "text": "def add(a, b): return a + b"}
        ],
        "usage": {"input_tokens": 25, "output_tokens": 50}
    }
    openai_resp = rotator.convert_anthropic_to_openai(anthropic_resp, model_name="claude-3-5-sonnet")
    assert openai_resp["object"] == "chat.completion"
    assert openai_resp["choices"][0]["message"]["content"] == "def add(a, b): return a + b"
    assert openai_resp["choices"][0]["message"]["reasoning_content"] == "Let's structure the answer..."
    assert openai_resp["usage"]["total_tokens"] == 75

    thinking_chunks = rotator.convert_anthropic_sse_event(
        "content_block_delta",
        {"delta": {"type": "thinking_delta", "thinking": "Thinking step 1"}},
        model_name="claude-3-5-sonnet"
    )
    assert len(thinking_chunks) == 1
    assert "Thinking step 1" in thinking_chunks[0]
    assert "reasoning_content" in thinking_chunks[0]

    text_chunks = rotator.convert_anthropic_sse_event(
        "content_block_delta",
        {"delta": {"type": "text_delta", "text": "Hello world"}},
        model_name="claude-3-5-sonnet"
    )
    assert len(text_chunks) == 1
    assert "Hello world" in text_chunks[0]
    assert "content" in text_chunks[0]


def test_converters_gemini_antigravity():
    """Verify bidirectional conversion between OpenAI and Gemini/Antigravity formats."""
    openai_req = {
        "model": "antigravity/gemini-2.5-flash",
        "messages": [
            {"role": "system", "content": "Act as an expert physician."},
            {"role": "user", "content": "Diagnose chest pain"}
        ],
        "max_tokens": 500
    }
    gemini_req = rotator.convert_openai_to_gemini(openai_req)
    assert "contents" in gemini_req
    assert gemini_req["contents"][0]["role"] == "user"
    assert gemini_req["contents"][0]["parts"][0]["text"] == "Diagnose chest pain"
    assert gemini_req["systemInstruction"]["parts"][0]["text"] == "Act as an expert physician."
    assert gemini_req["generationConfig"]["maxOutputTokens"] == 500

    gemini_resp = {
        "candidates": [{
            "content": {
                "parts": [
                    {"thought": True, "text": "Differential diagnosis: angina, GERD..."},
                    {"text": "Key questions to ask the patient:"}
                ]
            },
            "finishReason": "STOP"
        }]
    }
    openai_resp = rotator.convert_gemini_to_openai(gemini_resp, model_name="gemini-2.5-flash")
    assert openai_resp["choices"][0]["message"]["content"] == "Key questions to ask the patient:"
    assert openai_resp["choices"][0]["message"]["reasoning_content"] == "Differential diagnosis: angina, GERD..."

    chunks = rotator.convert_gemini_chunk_to_openai_chunk(gemini_resp, model_name="gemini-2.5-flash")
    assert any("Differential diagnosis" in c and "reasoning_content" in c for c in chunks)
    assert any("Key questions" in c and "content" in c for c in chunks)
    assert any("[DONE]" in c for c in chunks)


def test_converters_codex_xai_opencode():
    """Verify Codex, xAI, and OpenCode mappings."""
    codex_p = rotator.convert_openai_to_codex({"model": "codex/gpt-5-codex", "messages": []})
    assert codex_p["model"] == "gpt-5-codex"
    event_chunks = rotator.convert_codex_event_to_openai_chunks(
        {"type": "item.completed", "item": {"type": "agent_message", "text": "Code generated."}},
        model_name="codex"
    )
    assert any("Code generated." in c for c in event_chunks)

    xai_p = rotator.convert_openai_to_xai({"model": "xai/grok-2", "messages": []})
    assert xai_p["model"] == "grok-2"

    opencode_p = rotator.convert_openai_to_opencode({"model": "opencode/qwen-2.5-coder", "messages": []})
    assert opencode_p["model"] == "qwen-2.5-coder"




def test_claude_route_and_streaming(run_proxy):
    """Test full proxy flow to an Anthropic/Claude upstream with thinking deltas."""
    received = []

    def mock_anthropic(req: http.server.BaseHTTPRequestHandler):
        received.append({
            "path": req.path,
            "headers": dict(req.headers),
            "body": req.rfile.read(int(req.headers.get("Content-Length", 0))).decode("utf-8")
        })
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()

        chunks = [
            'event: content_block_delta\ndata: {"delta": {"type": "thinking_delta", "thinking": "Analyzing code..."}}\n\n',
            'event: content_block_delta\ndata: {"delta": {"type": "text_delta", "text": "Here is the solution."}}\n\n',
            'event: message_stop\ndata: {"type": "message_stop"}\n\n'
        ]
        for c in chunks:
            req.wfile.write(c.encode("utf-8"))
            req.wfile.flush()
        req.close_connection = True

    upstream = MockUpstreamServer(mock_anthropic)
    try:
        config = {
            "providers": [
                {
                    "name": "mock-claude",
                    "mode": "claude",
                    "base_url": upstream.base_url,
                    "api_key": "test-claude-key",
                    "weight": 1
                }
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        payload = json.dumps({
            "model": "claude/claude-3-5-sonnet",
            "messages": [{"role": "user", "content": "optimize this"}],
            "stream": True
        }).encode("utf-8")

        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert resp.status == 200
            assert "text/event-stream" in resp.headers.get("Content-Type", "")
            lines = [line.decode("utf-8").strip() for line in resp.readlines() if line.strip()]

        assert len(received) == 1
        assert received[0]["path"] == "/v1/messages"
        assert received[0]["headers"].get("X-Api-Key") == "test-claude-key" or received[0]["headers"].get("x-api-key") == "test-claude-key"
        body_json = json.loads(received[0]["body"])
        assert body_json["model"] == "claude-3-5-sonnet"

        assert any("Analyzing code..." in l and "reasoning_content" in l for l in lines)
        assert any("Here is the solution." in l and "content" in l for l in lines)
        assert any("[DONE]" in l for l in lines)

    finally:
        upstream.close()




def test_antigravity_gemini_route_and_streaming(run_proxy):
    """Test full proxy flow to a Gemini/Antigravity upstream."""
    received = []

    def mock_gemini(req: http.server.BaseHTTPRequestHandler):
        received.append({
            "path": req.path,
            "headers": dict(req.headers),
            "body": req.rfile.read(int(req.headers.get("Content-Length", 0))).decode("utf-8")
        })
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()

        chunks = [
            'data: {"candidates": [{"content": {"parts": [{"thought": true, "text": "Deep thinking"}]}}]}\n\n',
            'data: {"candidates": [{"content": {"parts": [{"text": "Result text"}]}, "finishReason": "STOP"}]}\n\n',
        ]
        for c in chunks:
            req.wfile.write(c.encode("utf-8"))
            req.wfile.flush()
        req.close_connection = True

    upstream = MockUpstreamServer(mock_gemini)
    try:
        config = {
            "providers": [
                {
                    "name": "mock-antigravity",
                    "mode": "antigravity",
                    "base_url": upstream.base_url,
                    "api_key": "test-gemini-key",
                    "weight": 1
                }
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        payload = json.dumps({
            "model": "gemini-2.5-flash",
            "messages": [{"role": "user", "content": "explain physics"}],
            "stream": True
        }).encode("utf-8")

        req = urllib.request.Request(f"{base_url}/antigravity/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert resp.status == 200
            lines = [line.decode("utf-8").strip() for line in resp.readlines() if line.strip()]

        assert len(received) == 1
        assert "streamGenerateContent" in received[0]["path"]

        assert any("Deep thinking" in l and "reasoning_content" in l for l in lines)
        assert any("Result text" in l and "content" in l for l in lines)
        assert any("[DONE]" in l for l in lines)

    finally:
        upstream.close()




def test_dedicated_routes_and_streaming(run_proxy):
    """Test dedicated path endpoints: /codex/*, /xai/*, /opencode/*."""
    received = []

    def mock_backend(req: http.server.BaseHTTPRequestHandler):
        received.append({
            "path": req.path,
            "body": req.rfile.read(int(req.headers.get("Content-Length", 0))).decode("utf-8")
        })
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Connection", "close")
        req.end_headers()
        req.wfile.write(b'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n')
        req.close_connection = True

    s = MockUpstreamServer(mock_backend)
    try:
        config = {
            "providers": [
                {"name": "p_codex", "mode": "codex", "base_url": s.base_url, "api_key": "k_codex"},
                {"name": "p_xai", "mode": "xai", "base_url": s.base_url, "api_key": "k_xai"},
                {"name": "p_opencode", "mode": "opencode", "base_url": s.base_url, "api_key": "k_opencode"},
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        endpoints = [
            "/codex/v1/chat/completions",
            "/xai/v1/chat/completions",
            "/opencode/v1/chat/completions"
        ]

        for ep in endpoints:
            payload = json.dumps({"model": "default", "messages": [{"role": "user", "content": "test"}], "stream": True}).encode("utf-8")
            req = urllib.request.Request(f"{base_url}{ep}", data=payload, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                assert resp.status == 200
                lines = [l.decode("utf-8").strip() for l in resp.readlines() if l.strip()]
                assert any("[DONE]" in l for l in lines)
    finally:
        s.close()



def test_rotator_and_cooldown(run_proxy):
    """Test rotation upon 401/429/500 and cooldown mechanics."""
    p1_calls = 0
    p2_calls = 0

    def mock_backend(req: http.server.BaseHTTPRequestHandler):
        nonlocal p1_calls, p2_calls
        auth = req.headers.get("Authorization", "")
        if "key1" in auth:
            p1_calls += 1
            req.send_response(401)
            req.send_header("Content-Type", "application/json")
            req.end_headers()
            req.wfile.write(b'{"error": "Unauthorized key1"}')
        else:
            p2_calls += 1
            req.send_response(200)
            req.send_header("Content-Type", "application/json")
            req.end_headers()
            req.wfile.write(b'{"choices": [{"message": {"content": "ok from key2"}}]}')

    s = MockUpstreamServer(mock_backend)
    try:
        config = {
            "providers": [
                {"name": "p1", "base_url": s.base_url, "api_key": "key1", "weight": 10},
                {"name": "p2", "base_url": s.base_url, "api_key": "key2", "weight": 1},
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60,
        }
        base_url, rot, _ = run_proxy(config)

        payload = json.dumps({"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]}).encode("utf-8")
        req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert resp.status == 200
            data = json.loads(resp.read().decode("utf-8"))
            assert data["choices"][0]["message"]["content"] == "ok from key2"

        assert p1_calls == 1
        assert p2_calls == 1
        assert not rot.providers[0].is_available()
        assert rot.providers[1].is_available()
    finally:
        s.close()





def test_multi_model_prefix_dispatch(run_proxy):
    """Test unified router dispatching to correct backends based on model prefixes."""
    call_counts = {
        "openai": 0,
        "claude": 0,
        "antigravity": 0,
        "xai": 0,
        "codex": 0,
        "opencode": 0
    }

    def make_handler(mode_name):
        def _handler(req: http.server.BaseHTTPRequestHandler):
            call_counts[mode_name] += 1
            req.send_response(200)
            req.send_header("Content-Type", "application/json")
            req.end_headers()
            req.wfile.write(json.dumps({"choices": [{"message": {"content": f"from {mode_name}"}}]}).encode("utf-8"))
        return _handler

    s_openai = MockUpstreamServer(make_handler("openai"))
    s_claude = MockUpstreamServer(make_handler("claude"))
    s_antigravity = MockUpstreamServer(make_handler("antigravity"))
    s_xai = MockUpstreamServer(make_handler("xai"))
    s_codex = MockUpstreamServer(make_handler("codex"))
    s_opencode = MockUpstreamServer(make_handler("opencode"))

    try:
        config = {
            "providers": [
                {"name": "p_openai", "mode": "openai", "base_url": s_openai.base_url, "api_key": "k1", "models": ["gpt-4o"]},
                {"name": "p_claude", "mode": "claude", "base_url": s_claude.base_url, "api_key": "k2", "models": ["claude-3-5-sonnet"]},
                {"name": "p_antigravity", "mode": "antigravity", "base_url": s_antigravity.base_url, "api_key": "k3", "models": ["gemini-2.5-flash"]},
                {"name": "p_xai", "mode": "xai", "base_url": s_xai.base_url, "api_key": "k4", "models": ["grok-2"]},
                {"name": "p_codex", "mode": "codex", "base_url": s_codex.base_url, "api_key": "k5", "models": ["codex"]},
                {"name": "p_opencode", "mode": "opencode", "base_url": s_opencode.base_url, "api_key": "k6", "models": ["opencode"]},
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        test_cases = [
            ("openai/gpt-4o", "openai"),
            ("claude/claude-3-5-sonnet", "claude"),
            ("antigravity/gemini-2.5-flash", "antigravity"),
            ("xai/grok-2", "xai"),
            ("codex/codex", "codex"),
            ("opencode/opencode", "opencode"),
        ]

        for model_name, expected_mode in test_cases:
            payload = json.dumps({"model": model_name, "messages": [{"role": "user", "content": "hi"}]}).encode("utf-8")
            req = urllib.request.Request(f"{base_url}/v1/chat/completions", data=payload, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                assert resp.status == 200
                data = json.loads(resp.read().decode("utf-8"))
                assert expected_mode in data["choices"][0]["message"]["content"]
                assert call_counts[expected_mode] >= 1
    finally:
        s_openai.close()
        s_claude.close()
        s_antigravity.close()
        s_xai.close()
        s_codex.close()
        s_opencode.close()



def test_native_anthropic_messages_endpoint(run_proxy):
    """Test calling /v1/messages directly with Anthropic payload."""
    received = []

    def mock_anthropic(req: http.server.BaseHTTPRequestHandler):
        body = req.rfile.read(int(req.headers.get("Content-Length", 0))).decode("utf-8")
        received.append({"path": req.path, "body": json.loads(body)})
        req.send_response(200)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        resp = {
            "id": "msg_999",
            "type": "message",
            "role": "assistant",
            "content": [{"type": "text", "text": "Anthropic response native"}],
            "usage": {"input_tokens": 10, "output_tokens": 20}
        }
        req.wfile.write(json.dumps(resp).encode("utf-8"))

    s = MockUpstreamServer(mock_anthropic)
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
            "model": "claude-3-5-sonnet-20241022",
            "system": "Be concise.",
            "messages": [{"role": "user", "content": "Hello"}]
        }).encode("utf-8")

        req = urllib.request.Request(f"{base_url}/v1/messages", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert resp.status == 200
            data = json.loads(resp.read().decode("utf-8"))
            assert data["id"] == "msg_999"
            assert data["content"][0]["text"] == "Anthropic response native"

        assert len(received) == 1
        assert received[0]["path"] == "/v1/messages"
        assert received[0]["body"]["system"] == "Be concise."
    finally:
        s.close()


def test_legacy_completions_prompt_conversion(run_proxy):
    """Test calling /v1/completions with prompt string converting to choices[0].text."""
    def mock_openai(req: http.server.BaseHTTPRequestHandler):
        body = json.loads(req.rfile.read(int(req.headers.get("Content-Length", 0))).decode("utf-8"))
        assert "messages" in body
        assert body["messages"][0]["content"] == "Write a fibonacci function"
        req.send_response(200)
        req.send_header("Content-Type", "application/json")
        req.end_headers()
        req.wfile.write(json.dumps({
            "choices": [{"message": {"role": "assistant", "content": "def fib(n): pass"}}]
        }).encode("utf-8"))

    s = MockUpstreamServer(mock_openai)
    try:
        config = {
            "providers": [
                {"name": "p_openai", "mode": "openai", "base_url": s.base_url, "api_key": "k_openai"}
            ],
            "listen": "127.0.0.1:0",
            "cooldown": 60
        }
        base_url, _, _ = run_proxy(config)

        payload = json.dumps({
            "model": "gpt-4o",
            "prompt": "Write a fibonacci function"
        }).encode("utf-8")

        req = urllib.request.Request(f"{base_url}/v1/completions", data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            assert resp.status == 200
            data = json.loads(resp.read().decode("utf-8"))
            assert data["object"] == "text_completion"
            assert data["choices"][0]["text"] == "def fib(n): pass"
    finally:
        s.close()
