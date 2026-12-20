#!/usr/bin/env python3
"""Routers/rotator.py - Unified Multi-Backend Key-Rotation Proxy for MSE.

Exposes a local OpenAI-compatible endpoint that unifies and rotates across:
  1. OpenAI-compatible API (standard /v1 wire format)
  2. Codex (OpenAI Codex / Codex CLI bridge & events)
  3. Claude Code / Anthropic (bidirectional OpenAI <-> Anthropic Messages API & SSE events)
  4. Antigravity / Gemini (bidirectional OpenAI <-> Google contents & thinking deltas)
  5. xAI (Grok models, reasoning content streaming)
  6. OpenCode (code execution, completions & agent turns)

Features:
  - Smooth weighted round-robin scheduling across healthy providers
  - Automated cooldown on rate limits (401/403/429) and retry on 5xx
  - Real-time unbuffered SSE streaming with reasoning_content / thinking deltas
  - Protocol conversion between all dialects (Anthropic, Gemini, Codex, xAI, OpenCode)
  - Dedicated route prefixes (/codex/*, /claude/*, /antigravity/*, /xai/*, /opencode/*)
  - Multi-model routing (/v1/chat/completions with model prefix or provider selection)
  - Strict security masking for all API keys and bearer secrets in logs
  - Zero external dependencies (pure Python 3 standard library)

Endpoints:
  POST /v1/chat/completions   - Unified chat completions with auto-routing & streaming
  GET  /v1/models             - Aggregated models supported across all healthy providers
  GET  /health                - Overall health & per-provider/mode status (always public)
  POST /codex/v1/chat/completions       - Explicit Codex route
  POST /claude/v1/chat/completions      - Explicit Claude Code / Anthropic route
  POST /antigravity/v1/chat/completions - Explicit Antigravity / Gemini route
  POST /xai/v1/chat/completions         - Explicit xAI / Grok route
  POST /opencode/v1/chat/completions    - Explicit OpenCode route
"""

from __future__ import annotations

import argparse
import datetime
import http.client
import http.server
import json
import os
import re
import secrets
import shutil
import signal
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse
from typing import Any, Callable, Generator

DEFAULT_CONFIG = os.environ.get("ROTATOR_CONFIG", "keys.json")
DEFAULT_LISTEN = "127.0.0.1:40848"
DEFAULT_COOLDOWN = 300.0
CONNECT_TIMEOUT = 15.0
READ_TIMEOUT = 240.0

_log_lock = threading.Lock()


def _log(msg: str) -> None:
    with _log_lock:
        sys.stdout.write(msg + "\n")
        sys.stdout.flush()


def _iso_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _mask_key(key: str | None) -> str:
    """Mask key so no secret is ever leaked into logs."""
    if not key:
        return "none"
    k = key.strip()
    if len(k) <= 8:
        return "***"
    return k[:4] + "..." + k[-4:]




def convert_openai_to_anthropic(payload: dict[str, Any]) -> dict[str, Any]:
    """Convert OpenAI chat completion request to Anthropic Messages API format."""
    messages = payload.get("messages", [])
    system_parts: list[str] = []
    anthropic_messages: list[dict[str, Any]] = []

    for msg in messages:
        role = msg.get("role", "user")
        content = msg.get("content", "")
        if role == "system":
            if isinstance(content, str):
                system_parts.append(content)
            elif isinstance(content, list):
                for p in content:
                    if isinstance(p, dict) and p.get("type") == "text":
                        system_parts.append(p.get("text", ""))
        elif role in ("user", "assistant"):
            if isinstance(content, str):
                anthropic_messages.append({"role": role, "content": content})
            elif isinstance(content, list):
                anthropic_messages.append({"role": role, "content": content})
        elif role == "tool":
            anthropic_messages.append({
                "role": "user",
                "content": [{
                    "type": "tool_result",
                    "tool_use_id": msg.get("tool_call_id", "call_default"),
                    "content": content if isinstance(content, str) else json.dumps(content)
                }]
            })

    coalesced: list[dict[str, Any]] = []
    for m in anthropic_messages:
        if coalesced and coalesced[-1]["role"] == m["role"]:
            prev = coalesced[-1]["content"]
            curr = m["content"]
            if isinstance(prev, str) and isinstance(curr, str):
                coalesced[-1]["content"] = prev + "\n\n" + curr
            else:
                p_list = prev if isinstance(prev, list) else [{"type": "text", "text": str(prev)}]
                c_list = curr if isinstance(curr, list) else [{"type": "text", "text": str(curr)}]
                coalesced[-1]["content"] = p_list + c_list
        else:
            coalesced.append(m)

    model = payload.get("model", "claude-3-5-sonnet-20241022")
    if model.startswith("claude/"):
        model = model[7:]

    req: dict[str, Any] = {
        "model": model,
        "messages": coalesced or [{"role": "user", "content": "Hello"}],
        "max_tokens": payload.get("max_tokens") or 4096,
        "stream": bool(payload.get("stream", False)),
    }
    if system_parts:
        req["system"] = "\n\n".join(system_parts)
    if "temperature" in payload:
        req["temperature"] = float(payload["temperature"])
    return req


def convert_anthropic_to_openai(res: dict[str, Any], model_name: str = "claude") -> dict[str, Any]:
    """Convert Anthropic Messages API response to OpenAI ChatCompletion."""
    if "choices" in res:
        return res

    content_text = ""
    reasoning_text = ""
    for block in res.get("content", []):
        if block.get("type") == "text":
            content_text += block.get("text", "")
        elif block.get("type") == "thinking":
            reasoning_text += block.get("thinking", "")

    usage = res.get("usage", {})
    msg: dict[str, Any] = {"role": "assistant", "content": content_text}
    if reasoning_text:
        msg["reasoning_content"] = reasoning_text

    return {
        "id": res.get("id", f"chatcmpl-{secrets.token_hex(12)}"),
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model_name,
        "choices": [{
            "index": 0,
            "message": msg,
            "finish_reason": "stop"
        }],
        "usage": {
            "prompt_tokens": usage.get("input_tokens", 0),
            "completion_tokens": usage.get("output_tokens", 0),
            "total_tokens": usage.get("input_tokens", 0) + usage.get("output_tokens", 0)
        }
    }


def convert_anthropic_sse_event(event_type: str, data: dict[str, Any], model_name: str = "claude") -> list[str]:
    """Convert Anthropic SSE event into OpenAI SSE formatted chunks."""
    chunks: list[str] = []
    chunk_id = f"chatcmpl-{secrets.token_hex(8)}"

    if event_type == "content_block_delta":
        delta = data.get("delta", {})
        delta_type = delta.get("type")
        if delta_type == "text_delta":
            text = delta.get("text", "")
            chunk = {
                "id": chunk_id,
                "object": "chat.completion.chunk",
                "created": int(time.time()),
                "model": model_name,
                "choices": [{"index": 0, "delta": {"content": text}, "finish_reason": None}]
            }
            chunks.append(f"data: {json.dumps(chunk)}\n\n")
        elif delta_type == "thinking_delta":
            thinking = delta.get("thinking", "")
            chunk = {
                "id": chunk_id,
                "object": "chat.completion.chunk",
                "created": int(time.time()),
                "model": model_name,
                "choices": [{"index": 0, "delta": {"reasoning_content": thinking}, "finish_reason": None}]
            }
            chunks.append(f"data: {json.dumps(chunk)}\n\n")
    elif event_type == "message_stop":
        chunk = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": model_name,
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]
        }
        chunks.append(f"data: {json.dumps(chunk)}\n\n")
        chunks.append("data: [DONE]\n\n")
    return chunks


def convert_anthropic_to_openai_request(payload: dict[str, Any]) -> dict[str, Any]:
    """Convert Anthropic Messages API request to OpenAI ChatCompletion format."""
    messages: list[dict[str, Any]] = []
    if "system" in payload:
        sys_val = payload["system"]
        if isinstance(sys_val, str):
            messages.append({"role": "system", "content": sys_val})
        elif isinstance(sys_val, list):
            sys_text = "\n".join(p.get("text", "") for p in sys_val if isinstance(p, dict))
            messages.append({"role": "system", "content": sys_text})

    for m in payload.get("messages", []):
        role = m.get("role", "user")
        content = m.get("content", "")
        if isinstance(content, str):
            messages.append({"role": role, "content": content})
        elif isinstance(content, list):
            text_parts = []
            for block in content:
                if isinstance(block, dict):
                    if block.get("type") == "text":
                        text_parts.append(block.get("text", ""))
                    elif block.get("type") == "tool_result":
                        text_parts.append(str(block.get("content", "")))
            messages.append({"role": role, "content": "\n".join(text_parts)})

    out: dict[str, Any] = {
        "model": payload.get("model", "gpt-4o"),
        "messages": messages or [{"role": "user", "content": "Hello"}],
        "stream": bool(payload.get("stream", False)),
    }
    if "max_tokens" in payload:
        out["max_tokens"] = payload["max_tokens"]
    if "temperature" in payload:
        out["temperature"] = payload["temperature"]
    return out


def convert_openai_to_anthropic_response(res: dict[str, Any], model_name: str = "claude") -> dict[str, Any]:
    """Convert OpenAI ChatCompletion response to Anthropic Messages response."""
    if "content" in res and isinstance(res["content"], list):
        return res
    content_text = ""
    choices = res.get("choices", [])
    if choices:
        msg = choices[0].get("message", {})
        content_text = msg.get("content", "") or ""

    usage = res.get("usage", {})
    return {
        "id": res.get("id", f"msg_{secrets.token_hex(12)}"),
        "type": "message",
        "role": "assistant",
        "model": model_name,
        "content": [{"type": "text", "text": content_text}],
        "stop_reason": "end_turn",
        "usage": {
            "input_tokens": usage.get("prompt_tokens", 0),
            "output_tokens": usage.get("completion_tokens", 0),
        }
    }


def convert_openai_to_gemini(payload: dict[str, Any]) -> dict[str, Any]:
    """Convert OpenAI request to Google Gemini / Antigravity format."""
    messages = payload.get("messages", [])
    contents: list[dict[str, Any]] = []
    system_parts: list[dict[str, Any]] = []

    for msg in messages:
        role = msg.get("role", "user")
        content = msg.get("content", "")
        if role == "system":
            system_parts.append({"text": str(content)})
        elif role in ("user", "assistant"):
            gemini_role = "user" if role == "user" else "model"
            parts: list[dict[str, Any]] = []
            if isinstance(content, str):
                parts.append({"text": content})
            elif isinstance(content, list):
                for p in content:
                    if isinstance(p, dict) and p.get("type") == "text":
                        parts.append({"text": p.get("text", "")})
                    elif isinstance(p, dict) and p.get("type") == "image_url":
                        url = (p.get("image_url") or {}).get("url", "")
                        if url.startswith("data:"):
                            head, _, b64 = url.partition(",")
                            mime = head[5:].split(";")[0] or "image/jpeg"
                            parts.append({"inlineData": {"mimeType": mime, "data": b64}})
            contents.append({"role": gemini_role, "parts": parts or [{"text": ""}]})

    body: dict[str, Any] = {"contents": contents or [{"role": "user", "parts": [{"text": "Hello"}]}]}
    if system_parts:
        body["systemInstruction"] = {"parts": system_parts}

    gen_cfg: dict[str, Any] = {}
    if "temperature" in payload:
        gen_cfg["temperature"] = float(payload["temperature"])
    if "max_tokens" in payload:
        gen_cfg["maxOutputTokens"] = int(payload["max_tokens"])
    if gen_cfg:
        body["generationConfig"] = gen_cfg
    return body


def convert_gemini_to_openai(res: dict[str, Any], model_name: str = "antigravity") -> dict[str, Any]:
    """Convert Gemini API response to OpenAI ChatCompletion."""
    if "choices" in res:
        return res

    candidates = res.get("candidates", [])
    text = ""
    thought = ""
    if candidates:
        content = candidates[0].get("content", {})
        for part in content.get("parts", []):
            if part.get("thought"):
                thought += part.get("text", "")
            else:
                text += part.get("text", "")

    msg: dict[str, Any] = {"role": "assistant", "content": text}
    if thought:
        msg["reasoning_content"] = thought

    return {
        "id": f"chatcmpl-{secrets.token_hex(12)}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model_name,
        "choices": [{
            "index": 0,
            "message": msg,
            "finish_reason": "stop"
        }],
        "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    }


def convert_gemini_chunk_to_openai_chunk(chunk_dict: dict[str, Any], model_name: str = "antigravity") -> list[str]:
    """Convert Gemini SSE chunk to OpenAI chunk."""
    chunks: list[str] = []
    chunk_id = f"chatcmpl-{secrets.token_hex(8)}"
    candidates = chunk_dict.get("candidates", [])
    if candidates:
        content = candidates[0].get("content", {})
        finish = candidates[0].get("finishReason")
        for part in content.get("parts", []):
            if part.get("thought"):
                c = {
                    "id": chunk_id,
                    "object": "chat.completion.chunk",
                    "created": int(time.time()),
                    "model": model_name,
                    "choices": [{"index": 0, "delta": {"reasoning_content": part.get("text", "")}, "finish_reason": None}]
                }
                chunks.append(f"data: {json.dumps(c)}\n\n")
            elif "text" in part:
                c = {
                    "id": chunk_id,
                    "object": "chat.completion.chunk",
                    "created": int(time.time()),
                    "model": model_name,
                    "choices": [{"index": 0, "delta": {"content": part.get("text", "")}, "finish_reason": None}]
                }
                chunks.append(f"data: {json.dumps(c)}\n\n")

        if finish in ("STOP", "MAX_TOKENS"):
            done_chunk = {
                "id": chunk_id,
                "object": "chat.completion.chunk",
                "created": int(time.time()),
                "model": model_name,
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]
            }
            chunks.append(f"data: {json.dumps(done_chunk)}\n\n")
            chunks.append("data: [DONE]\n\n")
    return chunks


def convert_openai_to_xai(payload: dict[str, Any]) -> dict[str, Any]:
    """Map xAI request format and strip internal prefixes."""
    p = dict(payload)
    model = str(p.get("model", "grok-beta"))
    if model.startswith("xai/"):
        model = model[4:]
    p["model"] = model
    return p


def convert_openai_to_codex(payload: dict[str, Any]) -> dict[str, Any]:
    """Map Codex request format."""
    p = dict(payload)
    model = str(p.get("model", "codex"))
    if model.startswith("codex/"):
        model = model[6:]
    p["model"] = model
    return p


def convert_codex_event_to_openai_chunks(event: dict[str, Any], model_name: str = "codex") -> list[str]:
    """Translate Codex event stream into standard OpenAI SSE chunks."""
    chunks: list[str] = []
    chunk_id = f"chatcmpl-{secrets.token_hex(8)}"
    kind = event.get("type", "")
    item = event.get("item") if isinstance(event.get("item"), dict) else {}
    item_type = item.get("type", "")

    if kind in ("thread.started", "turn.started") or item_type == "reasoning":
        c = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": model_name,
            "choices": [{"index": 0, "delta": {"reasoning_content": "Thinking... "}, "finish_reason": None}]
        }
        chunks.append(f"data: {json.dumps(c)}\n\n")
    elif item_type == "agent_message" and (kind == "item.completed" or "text" in item):
        text = str(item.get("text") or "")
        c = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": model_name,
            "choices": [{"index": 0, "delta": {"content": text}, "finish_reason": None}]
        }
        chunks.append(f"data: {json.dumps(c)}\n\n")
    elif kind == "turn.completed":
        c = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": model_name,
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]
        }
        chunks.append(f"data: {json.dumps(c)}\n\n")
        chunks.append("data: [DONE]\n\n")
    return chunks


def convert_openai_to_opencode(payload: dict[str, Any]) -> dict[str, Any]:
    """Map OpenCode request format."""
    p = dict(payload)
    model = str(p.get("model", "opencode"))
    if model.startswith("opencode/"):
        model = model[9:]
    p["model"] = model
    return p




class Provider:
    """Represents an upstream provider (OpenAI, Codex, Claude, Antigravity, xAI, OpenCode)."""

    def __init__(
        self,
        name: str,
        base_url: str,
        api_key: str,
        models: list[str] | None = None,
        weight: int = 1,
        mode: str = "openai",
    ) -> None:
        self.name = name
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.models = models
        self.weight = max(1, int(weight or 1))
        self.mode = mode.lower()
        self.current_weight = 0
        self.cooldown_until = 0.0
        self.is_dead = False
        self.last_dead_reason = ""

    def is_healthy(self, now: float | None = None) -> bool:
        if now is None:
            now = time.monotonic()
        if self.cooldown_until > now:
            return False
        if self.is_dead:
            self.is_dead = False
            _log(f"{_iso_now()} | [INFO] Provider '{self.name}' ({self.mode}) cooldown expired, returned to service")
        return True

    def is_alive(self, now: float | None = None) -> bool:
        return self.is_healthy(now)

    def is_available(self, now: float | None = None) -> bool:
        return self.is_healthy(now)

    def mark_dead(self, reason: str, cooldown_secs: float, now: float | None = None) -> None:
        if now is None:
            now = time.monotonic()
        if not self.is_dead:
            self.is_dead = True
            _log(f"{_iso_now()} | [WARN] Provider '{self.name}' ({self.mode}) entered cooldown for {int(cooldown_secs)}s (reason: {reason})")
        self.cooldown_until = now + cooldown_secs
        self.last_dead_reason = reason

    def supports_model(self, model: str) -> bool:
        if not model:
            return True
        clean = model.lower()
        if "/" in clean:
            prefix, _, sub_model = clean.partition("/")
            if prefix == self.mode or (self.mode == "claude" and prefix in ("claude", "anthropic")):
                if not self.models or sub_model in [m.lower() for m in self.models]:
                    return True
        if self.mode == "claude" and ("claude" in clean or "sonnet" in clean or "opus" in clean or "haiku" in clean):
            return True
        if self.mode in ("antigravity", "gemini") and ("gemini" in clean or "antigravity" in clean or "agy" in clean):
            return True
        if self.mode == "xai" and ("grok" in clean or "xai" in clean):
            return True
        if self.mode == "codex" and "codex" in clean:
            return True
        if self.mode == "opencode" and "opencode" in clean:
            return True

        if not self.models:
            return True
        return model in self.models or clean in [m.lower() for m in self.models]


class KeyRotator:
    """Thread-safe provider pool with weighted round-robin and protocol routing."""

    def __init__(
        self,
        providers: list[Provider],
        cooldown: float = DEFAULT_COOLDOWN,
        proxy_key: str | None = None,
    ) -> None:
        self.providers = providers
        self.cooldown = cooldown
        self.proxy_key = proxy_key.strip() if proxy_key else None
        self.lock = threading.Lock()

    def get_eligible_providers(
        self,
        model: str,
        mode_hint: str | None = None,
        exclude_names: set[str] | None = None,
    ) -> list[Provider]:
        now = time.monotonic()
        excludes = exclude_names or set()
        eligible: list[Provider] = []
        for p in self.providers:
            if p.name in excludes:
                continue
            if not p.is_healthy(now):
                continue
            if mode_hint and p.mode != mode_hint and mode_hint not in ("openai", "all"):
                continue
            if p.supports_model(model):
                eligible.append(p)
        return eligible

    def has_any_provider_for_model(self, model: str, mode_hint: str | None = None) -> bool:
        for p in self.providers:
            if mode_hint and p.mode != mode_hint and mode_hint not in ("openai", "all"):
                continue
            if p.supports_model(model):
                return True
        return False

    def pick_next(self, eligible: list[Provider]) -> Provider | None:
        """Smooth Weighted Round-Robin (Nginx algorithm)."""
        if not eligible:
            return None
        with self.lock:
            total_weight = sum(p.weight for p in eligible)
            best_provider: Provider | None = None
            best_weight = -1000000000

            for p in eligible:
                p.current_weight += p.weight
                if p.current_weight > best_weight:
                    best_weight = p.current_weight
                    best_provider = p

            if best_provider:
                best_provider.current_weight -= total_weight
            return best_provider

    def all_models(self) -> list[str]:
        models: set[str] = set()
        now = time.monotonic()
        for p in self.providers:
            if p.is_healthy(now) and p.models:
                models.update(p.models)
        modes = {p.mode for p in self.providers if p.is_healthy(now)}
        if "claude" in modes:
            models.update(["claude-3-5-sonnet", "claude-3-opus", "claude-3-5-haiku"])
        if "antigravity" in modes or "gemini" in modes:
            models.update(["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3-flash-preview"])
        if "xai" in modes:
            models.update(["grok-2", "grok-2-mini", "grok-beta"])
        if "codex" in modes:
            models.update(["codex", "gpt-5-codex"])
        if "opencode" in modes:
            models.update(["opencode", "qwen-2.5-coder"])
        if not models:
            models.add("gpt-4o-mini")
        return sorted(models)

    def health_report(self) -> dict[str, Any]:
        now = time.monotonic()
        report: list[dict[str, Any]] = []
        for p in self.providers:
            report.append({
                "name": p.name,
                "mode": p.mode,
                "healthy": p.is_healthy(now),
                "weight": p.weight,
                "base_url": p.base_url,
                "cooldown_remaining": max(0.0, round(p.cooldown_until - now, 1)) if p.cooldown_until > now else 0.0,
                "last_reason": p.last_dead_reason,
            })
        return {
            "ok": any(p.is_healthy(now) for p in self.providers),
            "status": "healthy" if any(p.is_healthy(now) for p in self.providers) else "all_dead",
            "version": "2.19.1",
            "active_providers": sum(1 for p in self.providers if p.is_healthy(now)),
            "total_providers": len(self.providers),
            "supported_modes": sorted(list({p.mode for p in self.providers})),
            "providers": report,
        }


def _combine_target_path(base_url: str, req_path: str) -> str:
    parsed = urllib.parse.urlparse(base_url)
    base_path = parsed.path.rstrip("/")
    if base_path and not req_path.startswith(base_path):
        return f"{base_path}/{req_path.lstrip('/')}"
    return req_path


class RotatorHandler(http.server.BaseHTTPRequestHandler):
    """HTTP Request Handler dispatching across all provider modes."""

    server_version = "MSE-Rotator/2.19.1"
    sys_version = ""

    def log_message(self, format: str, *args: Any) -> None:
        pass

    @property
    def rotator(self) -> KeyRotator:
        return self.server.rotator

    def _check_auth(self) -> bool:
        if not self.rotator.proxy_key:
            return True
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            token = auth[7:].strip()
            return token == self.rotator.proxy_key
        return False

    def _send_json(self, status: int, data: dict[str, Any]) -> None:
        raw = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(raw)
        self.wfile.flush()

    def do_GET(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        if path == "/health":
            report = self.rotator.health_report()
            status = 200 if report["status"] == "healthy" else 503
            self._send_json(status, report)
            return

        if not self._check_auth():
            self._send_json(401, {"error": {"message": "Invalid or missing proxy_key", "type": "auth_error"}})
            return

        if path in ("/v1/models", "/models"):
            models = self.rotator.all_models()
            model_objs = [
                {"id": m, "object": "model", "created": int(time.time()), "owned_by": "rotator"}
                for m in models
            ]
            self._send_json(200, {"object": "list", "data": model_objs})
            return

        self._send_json(404, {"error": {"message": f"Path not found: {path}", "type": "invalid_request_error"}})

    def do_POST(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        valid_completions = (
            "/v1/chat/completions",
            "/v1/completions",
            "/codex/v1/chat/completions",
            "/codex/v1/completions",
            "/claude/v1/chat/completions",
            "/antigravity/v1/chat/completions",
            "/xai/v1/chat/completions",
            "/opencode/v1/chat/completions",
            "/v1/messages",
            "/v1beta/",
        )

        if not any(path.startswith(prefix) for prefix in valid_completions):
            self._send_json(404, {"error": {"message": f"Endpoint not found: {path}", "type": "invalid_request_error"}})
            return

        if not self._check_auth():
            self._send_json(401, {"error": {"message": "Invalid or missing proxy_key", "type": "auth_error"}})
            return

        length_header = self.headers.get("Content-Length")
        if not length_header:
            self._send_json(411, {"error": {"message": "Content-Length required", "type": "invalid_request_error"}})
            return

        try:
            content_length = int(length_header)
            raw_body = self.rfile.read(content_length)
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception as e:
            self._send_json(400, {"error": {"message": f"Malformed JSON: {e}", "type": "invalid_request_error"}})
            return

        mode_hint: str | None = None
        if path.startswith("/codex/"):
            mode_hint = "codex"
        elif path.startswith("/claude/") or path.startswith("/v1/messages"):
            mode_hint = "claude"
        elif path.startswith("/antigravity/") or path.startswith("/v1beta/"):
            mode_hint = "antigravity"
        elif path.startswith("/xai/"):
            mode_hint = "xai"
        elif path.startswith("/opencode/"):
            mode_hint = "opencode"

        is_completion_path = path.endswith("/completions") and not path.endswith("/chat/completions")
        if is_completion_path and "prompt" in payload and "messages" not in payload:
            prompt_val = payload["prompt"]
            if isinstance(prompt_val, list):
                prompt_val = "\n".join(str(x) for x in prompt_val)
            payload["messages"] = [{"role": "user", "content": str(prompt_val)}]

        model = str(payload.get("model") or "")
        model_lower = model.lower()
        if not mode_hint:
            if model_lower.startswith("codex/") or model_lower == "codex":
                mode_hint = "codex"
            elif model_lower.startswith("claude/") or model_lower.startswith("claude-") or "sonnet" in model_lower:
                mode_hint = "claude"
            elif model_lower.startswith("antigravity/") or model_lower.startswith("gemini/") or model_lower.startswith("gemini-"):
                mode_hint = "antigravity"
            elif model_lower.startswith("xai/") or model_lower.startswith("grok/") or model_lower.startswith("grok-"):
                mode_hint = "xai"
            elif model_lower.startswith("opencode/") or model_lower == "opencode":
                mode_hint = "opencode"

        stream = bool(payload.get("stream", False))
        start_time = time.monotonic()
        excluded: set[str] = set()

        if not self.rotator.has_any_provider_for_model(model, mode_hint=mode_hint):
            self._send_json(404, {"error": {"message": f"No provider configured for model '{model}'", "type": "invalid_request_error"}})
            return

        while True:
            eligible = self.rotator.get_eligible_providers(model, mode_hint=mode_hint, exclude_names=excluded)
            if not eligible:
                all_candidates = [p for p in self.rotator.providers if p.supports_model(model)]
                cd_rem = min((max(0.0, p.cooldown_until - time.monotonic()) for p in all_candidates), default=self.rotator.cooldown)
                _log(f"{_iso_now()} | [WARN] 503 Service Unavailable: All providers for '{model}' are dead/cooling down")
                self.send_response(503)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Retry-After", str(max(1, int(cd_rem))))
                self.send_header("Connection", "close")
                self.end_headers()
                err_body = json.dumps({"error": {"message": f"All providers for model '{model}' are dead or in cooldown", "type": "service_unavailable"}}).encode("utf-8")
                self.wfile.write(err_body)
                self.wfile.flush()
                return

            provider = self.rotator.pick_next(eligible)
            if not provider:
                break

            success = self._forward_request(provider, path, payload, stream, model, start_time)
            if success:
                return
            excluded.add(provider.name)

    def _forward_request(
        self,
        provider: Provider,
        req_path: str,
        payload: dict[str, Any],
        stream: bool,
        model: str,
        start_time: float,
    ) -> bool:
        """Attempt request to provider with protocol translation and error handling."""
        if provider.base_url.startswith("cli:") or provider.base_url == "cli":
            return self._forward_cli(provider, payload, stream, model, start_time)

        target_path = _combine_target_path(provider.base_url, "/v1/chat/completions")
        parsed = urllib.parse.urlparse(provider.base_url)
        is_ssl = parsed.scheme.lower() == "https"
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or (443 if is_ssl else 80)

        is_native_anthropic = req_path.startswith("/v1/messages")
        is_completion_path = req_path.endswith("/completions") and not req_path.endswith("/chat/completions")

        out_payload: dict[str, Any] = payload
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "User-Agent": "MSE-Rotator/2.19.1",
            "Accept": "text/event-stream" if stream else "application/json",
        }

        if provider.mode == "claude":
            if is_native_anthropic:
                out_payload = payload
            else:
                out_payload = convert_openai_to_anthropic(payload)
            target_path = _combine_target_path(provider.base_url, "/v1/messages")
            headers["x-api-key"] = provider.api_key
            headers["X-Api-Key"] = provider.api_key
            headers["anthropic-version"] = "2023-06-01"
        elif provider.mode in ("antigravity", "gemini"):
            out_payload = convert_openai_to_gemini(payload)
            action = "streamGenerateContent?alt=sse" if stream else "generateContent"
            gem_model = payload.get("model", "gemini-2.5-flash")
            if "/" in gem_model:
                gem_model = gem_model.split("/", 1)[1]
            target_path = _combine_target_path(provider.base_url, f"/v1beta/models/{gem_model}:{action}")
            headers["x-goog-api-key"] = provider.api_key
            headers["Authorization"] = f"Bearer {provider.api_key}"
        elif provider.mode == "xai":
            out_payload = convert_openai_to_xai(payload)
            headers["Authorization"] = f"Bearer {provider.api_key}"
        elif provider.mode == "codex":
            out_payload = convert_openai_to_codex(payload)
            headers["Authorization"] = f"Bearer {provider.api_key}"
        elif provider.mode == "opencode":
            out_payload = convert_openai_to_opencode(payload)
            headers["Authorization"] = f"Bearer {provider.api_key}"
        else:
            if is_native_anthropic:
                out_payload = convert_anthropic_to_openai_request(payload)
            headers["Authorization"] = f"Bearer {provider.api_key}"

        if "model" in out_payload and isinstance(out_payload["model"], str) and "/" in out_payload["model"]:
            prefix, _, clean_mod = out_payload["model"].partition("/")
            if prefix.lower() in ("openai", "claude", "antigravity", "gemini", "xai", "codex", "opencode"):
                out_payload = dict(out_payload)
                out_payload["model"] = clean_mod

        raw_out = json.dumps(out_payload).encode("utf-8")
        headers["Content-Length"] = str(len(raw_out))

        attempts = 2
        for attempt in range(attempts):
            conn: http.client.HTTPConnection | http.client.HTTPSConnection | None = None
            try:
                if is_ssl:
                    ctx = ssl.create_default_context()
                    conn = http.client.HTTPSConnection(host, port, timeout=CONNECT_TIMEOUT, context=ctx)
                else:
                    conn = http.client.HTTPConnection(host, port, timeout=CONNECT_TIMEOUT)

                conn.connect()
                if conn.sock:
                    conn.sock.settimeout(READ_TIMEOUT)

                conn.request("POST", target_path, body=raw_out, headers=headers)
                resp = conn.getresponse()
                status = resp.status

                if status in (401, 403, 429):
                    reason = f"HTTP {status}"
                    provider.mark_dead(reason, self.rotator.cooldown)
                    conn.close()
                    return False

                if 500 <= status <= 599:
                    if attempt == 0:
                        conn.close()
                        time.sleep(0.1)
                        continue
                    provider.mark_dead(f"HTTP {status} server error", min(self.rotator.cooldown, 60.0))
                    conn.close()
                    return False

                is_sse = stream or "text/event-stream" in resp.getheader("Content-Type", "").lower()
                if is_sse:
                    self.send_response(status)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Connection", "close")
                    self.send_header("X-Accel-Buffering", "no")
                    self.end_headers()

                    self._stream_and_translate(resp, provider.mode, model, is_native_anthropic=is_native_anthropic)
                    duration = round(time.monotonic() - start_time, 2)
                    _log(f"{_iso_now()} | [STREAM] status=200 provider={provider.name} model={model} mode={provider.mode} latency={duration}s")
                    conn.close()
                    self.close_connection = True
                    return True
                else:
                    resp_body = resp.read()
                    conn.close()

                    final_data = resp_body
                    if status == 200:
                        try:
                            parsed_json = json.loads(resp_body.decode("utf-8"))
                            if is_native_anthropic:
                                if provider.mode != "claude":
                                    final_data = json.dumps(convert_openai_to_anthropic_response(parsed_json, model)).encode("utf-8")
                            elif provider.mode == "claude":
                                final_data = json.dumps(convert_anthropic_to_openai(parsed_json, model)).encode("utf-8")
                            elif provider.mode in ("antigravity", "gemini"):
                                final_data = json.dumps(convert_gemini_to_openai(parsed_json, model)).encode("utf-8")
                            elif is_completion_path and "choices" in parsed_json and parsed_json["choices"]:
                                content = parsed_json["choices"][0].get("message", {}).get("content", "")
                                cmpl_data = {
                                    "id": parsed_json.get("id", f"cmpl-{secrets.token_hex(8)}"),
                                    "object": "text_completion",
                                    "created": parsed_json.get("created", int(time.time())),
                                    "model": model,
                                    "choices": [{"text": content, "index": 0, "logprobs": None, "finish_reason": "stop"}],
                                    "usage": parsed_json.get("usage", {})
                                }
                                final_data = json.dumps(cmpl_data).encode("utf-8")
                        except Exception:
                            final_data = resp_body

                    duration = round(time.monotonic() - start_time, 2)
                    _log(f"{_iso_now()} | [POST] status={status} provider={provider.name} model={model} mode={provider.mode} latency={duration}s")
                    self.send_response(status)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(final_data)))
                    self.send_header("Connection", "close")
                    self.end_headers()
                    self.wfile.write(final_data)
                    self.wfile.flush()
                    self.close_connection = True
                    return True

            except Exception as e:
                if conn:
                    try:
                        conn.close()
                    except Exception:
                        pass
                if attempt == 0:
                    time.sleep(0.1)
                    continue
                _log(f"{_iso_now()} | [ERROR] Failed request to '{provider.name}': {type(e).__name__} ({e})")
                provider.mark_dead(f"Network error: {type(e).__name__}", min(self.rotator.cooldown, 60.0))
                return False

        return False

    def _stream_and_translate(
        self,
        resp: http.client.HTTPResponse,
        mode: str,
        model_name: str,
        is_native_anthropic: bool = False,
    ) -> None:
        """Stream chunks from upstream and translate dialect events to OpenAI SSE."""
        curr_event = "message"
        done_sent = False

        try:
            while True:
                line_bytes = resp.readline()
                if not line_bytes:
                    break

                line = line_bytes.decode("utf-8", errors="replace").rstrip("\r\n")
                if not line:
                    continue

                if is_native_anthropic and mode == "claude":
                    self.wfile.write(line_bytes)
                    self.wfile.flush()
                    continue

                if line.startswith("event:"):
                    curr_event = line[6:].strip()
                    continue

                if line.startswith("data:"):
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        self.wfile.write(b"data: [DONE]\n\n")
                        self.wfile.flush()
                        done_sent = True
                        continue

                    if mode == "claude":
                        try:
                            parsed = json.loads(data_str)
                            for chunk in convert_anthropic_sse_event(curr_event, parsed, model_name):
                                self.wfile.write(chunk.encode("utf-8"))
                                self.wfile.flush()
                                if "[DONE]" in chunk:
                                    done_sent = True
                        except Exception:
                            self.wfile.write(f"data: {data_str}\n\n".encode("utf-8"))
                            self.wfile.flush()

                    elif mode in ("antigravity", "gemini"):
                        try:
                            parsed = json.loads(data_str)
                            for chunk in convert_gemini_chunk_to_openai_chunk(parsed, model_name):
                                self.wfile.write(chunk.encode("utf-8"))
                                self.wfile.flush()
                                if "[DONE]" in chunk:
                                    done_sent = True
                        except Exception:
                            self.wfile.write(f"data: {data_str}\n\n".encode("utf-8"))
                            self.wfile.flush()

                    elif mode == "codex":
                        try:
                            parsed = json.loads(data_str)
                            for chunk in convert_codex_event_to_openai_chunks(parsed, model_name):
                                self.wfile.write(chunk.encode("utf-8"))
                                self.wfile.flush()
                                if "[DONE]" in chunk:
                                    done_sent = True
                        except Exception:
                            self.wfile.write(f"data: {data_str}\n\n".encode("utf-8"))
                            self.wfile.flush()

                    else:
                        self.wfile.write(f"data: {data_str}\n\n".encode("utf-8"))
                        self.wfile.flush()

            if not done_sent and not is_native_anthropic:
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()

        except (BrokenPipeError, ConnectionResetError):
            _log(f"{_iso_now()} | [INFO] Client disconnected during SSE stream")

    def _forward_cli(
        self,
        provider: Provider,
        payload: dict[str, Any],
        stream: bool,
        model: str,
        start_time: float,
    ) -> bool:
        """Handle execution via local CLI binary (codex, claude, agy, opencode)."""
        candidates = [provider.mode]
        if provider.mode in ("antigravity", "gemini"):
            candidates.extend(["agy", "gemini", "antigravity"])
        elif provider.mode == "claude":
            candidates.extend(["claude-code", "claude"])
        binary = None
        bin_name = provider.mode
        for c in candidates:
            binary = shutil.which(c)
            if binary:
                bin_name = c
                break

        if not binary:
            provider.mark_dead(f"Binary for '{provider.mode}' not found", self.rotator.cooldown)
            return False

        prompt = ""
        for m in payload.get("messages", []):
            prompt += f"{m.get('role', 'user').upper()}: {m.get('content', '')}\n\n"

        cmd = [binary]
        if bin_name == "codex":
            cmd += ["exec", "--ephemeral", "--color", "never", "--json"]
        elif bin_name in ("claude", "claude-code"):
            cmd += ["-p", "--input-format", "stream-json", "--output-format", "stream-json"]
        elif bin_name == "agy":
            cmd += ["run", "--quiet"]
        elif bin_name == "opencode":
            cmd += ["run"]

        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            stdout, stderr = proc.communicate(input=prompt, timeout=READ_TIMEOUT)
            if proc.returncode != 0:
                provider.mark_dead(f"CLI exit {proc.returncode}: {stderr[:100]}", self.rotator.cooldown)
                return False

            chunk_id = f"chatcmpl-{secrets.token_hex(8)}"
            duration = round(time.monotonic() - start_time, 2)
            if stream:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.send_header("X-Accel-Buffering", "no")
                self.end_headers()
                c = {
                    "id": chunk_id,
                    "object": "chat.completion.chunk",
                    "created": int(time.time()),
                    "model": model,
                    "choices": [{"index": 0, "delta": {"content": stdout.strip()}, "finish_reason": "stop"}]
                }
                self.wfile.write(f"data: {json.dumps(c)}\n\n".encode("utf-8"))
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
                _log(f"{_iso_now()} | [STREAM] status=200 provider={provider.name} model={model} mode={provider.mode} latency={duration}s")
                self.close_connection = True
                return True
            else:
                res_obj = {
                    "id": chunk_id,
                    "object": "chat.completion",
                    "created": int(time.time()),
                    "model": model,
                    "choices": [{
                        "index": 0,
                        "message": {"role": "assistant", "content": stdout.strip()},
                        "finish_reason": "stop"
                    }],
                    "usage": {"prompt_tokens": len(prompt) // 4, "completion_tokens": len(stdout) // 4, "total_tokens": (len(prompt) + len(stdout)) // 4}
                }
                _log(f"{_iso_now()} | [POST] status=200 provider={provider.name} model={model} mode={provider.mode} latency={duration}s")
                self._send_json(200, res_obj)
                self.close_connection = True
                return True
        except Exception as e:
            provider.mark_dead(f"CLI error: {e}", self.rotator.cooldown)
            return False




def load_config(config_path: str) -> dict[str, Any]:
    with open(config_path, "r", encoding="utf-8") as f:
        return json.load(f)


def create_rotator(config: dict[str, Any]) -> KeyRotator:
    providers: list[Provider] = []
    for p_cfg in config.get("providers", []):
        providers.append(
            Provider(
                name=p_cfg.get("name", "unnamed"),
                base_url=p_cfg.get("base_url", "https://api.openai.com/v1"),
                api_key=p_cfg.get("api_key", ""),
                models=p_cfg.get("models"),
                weight=p_cfg.get("weight", 1),
                mode=p_cfg.get("mode", "openai"),
            )
        )
    cooldown = float(config.get("cooldown", DEFAULT_COOLDOWN))
    proxy_key = config.get("proxy_key")
    return KeyRotator(providers, cooldown=cooldown, proxy_key=proxy_key)


class ThreadedHTTPServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, server_address: tuple[str, int], RequestHandlerClass: type, rotator: KeyRotator) -> None:
        super().__init__(server_address, RequestHandlerClass)
        self.rotator = rotator


def create_server(
    config_or_host: dict[str, Any] | str,
    host_or_port: Any = "127.0.0.1",
    port_or_rotator: Any = 40848,
    host: str = "127.0.0.1",
    port: int | None = None,
) -> tuple[ThreadedHTTPServer, KeyRotator] | ThreadedHTTPServer:
    """Create HTTP server instance. Supports both (config, host, port) and (host, port, rotator)."""
    if isinstance(config_or_host, dict):
        rot = create_rotator(config_or_host)
        actual_host = host if host != "127.0.0.1" else (str(host_or_port) if isinstance(host_or_port, str) else "127.0.0.1")
        actual_port = port if port is not None else (int(port_or_rotator) if isinstance(port_or_rotator, int) else (int(host_or_port) if isinstance(host_or_port, int) else 40848))
        srv = ThreadedHTTPServer((actual_host, actual_port), RotatorHandler, rot)
        return srv, rot
    else:
        h = str(config_or_host)
        p = int(host_or_port)
        rot = port_or_rotator if isinstance(port_or_rotator, KeyRotator) else create_rotator({})
        return ThreadedHTTPServer((h, p), RotatorHandler, rot)


def main() -> int:
    parser = argparse.ArgumentParser(description="MSE Unified Multi-Backend Key-Rotation Proxy")
    parser.add_argument("--config", "-c", default=DEFAULT_CONFIG, help="Path to keys.json config file")
    parser.add_argument("--listen", "-l", default=None, help="Host:port to bind to (e.g. 127.0.0.1:40848)")
    parser.add_argument("--proxy-key", "-k", default=None, help="Optional client authorization bearer key")
    args = parser.parse_args()

    cfg_path = os.path.abspath(args.config)
    if not os.path.exists(cfg_path):
        _log(f"{_iso_now()} | [ERROR] Config file not found: {cfg_path}")
        return 1

    try:
        config = load_config(cfg_path)
    except Exception as e:
        _log(f"{_iso_now()} | [ERROR] Failed to parse config {cfg_path}: {e}")
        return 1

    if args.proxy_key:
        config["proxy_key"] = args.proxy_key

    listen_str = args.listen or config.get("listen") or DEFAULT_LISTEN
    if ":" in listen_str:
        host, port_str = listen_str.rsplit(":", 1)
        port = int(port_str)
    else:
        host = "127.0.0.1"
        port = int(listen_str)

    rotator = create_rotator(config)
    server = create_server(host, port, rotator)

    _log("=" * 65)
    _log(f"  MSE Unified Router v2.19.1 listening on http://{host}:{port}")
    _log(f"  Config: {cfg_path} ({len(rotator.providers)} providers configured)")
    _log(f"  Supported Modes: {', '.join(sorted(list({p.mode for p in rotator.providers})))}")
    _log(f"  Proxy Key: {'Enabled' if rotator.proxy_key else 'Public (no auth required)'}")
    _log("=" * 65)

    def handle_shutdown(signum: int, frame: Any) -> None:
        _log(f"\n{_iso_now()} | [INFO] Shutting down rotator gracefully...")
        threading.Thread(target=server.shutdown).start()

    signal.signal(signal.SIGINT, handle_shutdown)
    signal.signal(signal.SIGTERM, handle_shutdown)

    try:
        server.serve_forever()
    finally:
        server.server_close()
        _log(f"{_iso_now()} | [INFO] Rotator server terminated")

    return 0


if __name__ == "__main__":
    sys.exit(main())
