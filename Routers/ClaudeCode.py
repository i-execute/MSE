#!/usr/bin/env python3
from __future__ import annotations

import os
import signal
import sys
from typing import Any

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    from Routers.base import (
        BaseRouterHandler,
        KeyRotator,
        Provider,
        ThreadedHTTPServer,
        _iso_now,
        _log,
        _mask_key,
        build_arg_parser,
        load_config,
        parse_listen_address,
    )
except ImportError:
    from base import (
        BaseRouterHandler,
        KeyRotator,
        Provider,
        ThreadedHTTPServer,
        _iso_now,
        _log,
        _mask_key,
        build_arg_parser,
        load_config,
        parse_listen_address,
    )

DEFAULT_PORT = 40842
DEFAULT_MODELS = [
    "claude-3-7-sonnet-20250219",
    "claude-3-5-sonnet-20241022",
    "claude-3-5-haiku-20241022",
    "claude-3-opus-20240229",
    "claude-3-sonnet",
]


class ClaudeCodeRouterHandler(BaseRouterHandler):
    server_version = "MSE-ClaudeCodeRouter/2.19.1"

    def do_POST(self) -> None:
        valid_paths = (
            "/v1/messages",
            "/v1/chat/completions",
            "/claude/v1/chat/completions",
        )
        self._handle_request_dispatch(valid_paths=valid_paths, default_mode="claude")


def create_claude_rotator(
    keys: list[str] | None = None,
    models: list[str] | None = None,
    base_url: str = "https://" + "api.anthropic.com",
    cooldown: float = 300.0,
    proxy_key: str | None = None,
    config: dict[str, Any] | None = None,
) -> KeyRotator:
    providers: list[Provider] = []
    if config:
        for p in config.get("providers", []):
            if p.get("mode", "").lower() == "claude":
                providers.append(
                    Provider(
                        name=p.get("name", f"claude-{len(providers)+1}"),
                        base_url=p.get("base_url", base_url),
                        api_key=p.get("api_key", ""),
                        models=p.get("models") or models or DEFAULT_MODELS,
                        weight=p.get("weight", 1),
                        mode="claude",
                    )
                )
        if not proxy_key:
            proxy_key = config.get("proxy_key")
        if "cooldown" in config:
            cooldown = float(config["cooldown"])

    if keys:
        for idx, k in enumerate(keys):
            providers.append(
                Provider(
                    name=f"claude-key-{idx+1}",
                    base_url=base_url,
                    api_key=k.strip(),
                    models=models or DEFAULT_MODELS,
                    weight=1,
                    mode="claude",
                )
            )

    if not providers:
        env_key = os.environ.get("ANTHROPIC_API_KEY", "")
        providers.append(
            Provider(
                name="claude-default",
                base_url=base_url,
                api_key=env_key,
                models=models or DEFAULT_MODELS,
                weight=1,
                mode="claude",
            )
        )

    return KeyRotator(providers=providers, cooldown=cooldown, proxy_key=proxy_key)


def create_server(
    host_or_config: Any = "127.0.0.1",
    port_or_rotator: Any = DEFAULT_PORT,
    rotator: KeyRotator | None = None,
) -> ThreadedHTTPServer | tuple[ThreadedHTTPServer, KeyRotator]:
    if isinstance(host_or_config, dict):
        rot = create_claude_rotator(config=host_or_config)
        host, port = parse_listen_address(host_or_config.get("listen"), DEFAULT_PORT)
        srv = ThreadedHTTPServer((host, port), ClaudeCodeRouterHandler, rot)
        return srv, rot
    elif isinstance(rotator, KeyRotator):
        return ThreadedHTTPServer((str(host_or_config), int(port_or_rotator)), ClaudeCodeRouterHandler, rotator)
    elif isinstance(port_or_rotator, KeyRotator):
        return ThreadedHTTPServer((str(host_or_config), DEFAULT_PORT), ClaudeCodeRouterHandler, port_or_rotator)
    else:
        rot = create_claude_rotator()
        return ThreadedHTTPServer((str(host_or_config), int(port_or_rotator)), ClaudeCodeRouterHandler, rot)


def main() -> int:
    parser = build_arg_parser("MSE Dedicated ClaudeCode Router with Thinking Stream & Key Rotation", default_port=DEFAULT_PORT)
    parser.add_argument("--cooldown", type=float, default=300.0, help="Cooldown in seconds on error")
    parser.add_argument("--base-url", default="https://" + "api.anthropic.com", help="Upstream base URL")
    args = parser.parse_args()

    config_data: dict[str, Any] = {}
    if args.config and os.path.exists(args.config):
        try:
            config_data = load_config(args.config)
        except Exception as e:
            _log(f"{_iso_now()} | [WARN] Could not load config {args.config}: {e}")

    keys_list: list[str] | None = None
    if args.keys:
        keys_list = [k.strip() for k in args.keys.split(",") if k.strip()]

    models_list: list[str] | None = None
    if args.models:
        models_list = [m.strip() for m in args.models.split(",") if m.strip()]

    rot = create_claude_rotator(
        keys=keys_list,
        models=models_list,
        base_url=args.base_url,
        cooldown=args.cooldown,
        proxy_key=args.proxy_key,
        config=config_data,
    )

    listen_val = args.listen or config_data.get("listen")
    host, port = parse_listen_address(listen_val, DEFAULT_PORT)

    srv = ThreadedHTTPServer((host, port), ClaudeCodeRouterHandler, rot)

    _log("=" * 65)
    _log(f"  MSE ClaudeCode Router listening on http://{host}:{port}")
    _log(f"  Configured Providers: {len(rot.providers)} (Multi-Key Rotation Enabled)")
    for p in rot.providers:
        _log(f"    - {p.name}: {_mask_key(p.api_key)} (weight: {p.weight})")
    _log(f"  Proxy Key: {'Enabled' if rot.proxy_key else 'Public (no auth required)'}")
    _log("=" * 65)

    def handle_shutdown(signum: int, frame: Any) -> None:
        _log(f"\n{_iso_now()} | [INFO] Shutting down ClaudeCode router...")
        threading.Thread(target=srv.shutdown).start()

    signal.signal(signal.SIGINT, handle_shutdown)
    signal.signal(signal.SIGTERM, handle_shutdown)

    try:
        srv.serve_forever()
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
