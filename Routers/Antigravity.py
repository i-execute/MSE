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

DEFAULT_PORT = 40845
DEFAULT_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "gemini-3-flash-preview",
    "gemini-1.5-pro",
    "gemini-1.5-flash",
]


class AntigravityRouterHandler(BaseRouterHandler):
    server_version = "MSE-AntigravityRouter/2.19.1"

    def do_POST(self) -> None:
        valid_paths = (
            "/v1/chat/completions",
            "/antigravity/v1/chat/completions",
            "/v1beta/",
        )
        self._handle_request_dispatch(valid_paths=valid_paths, default_mode="antigravity")


def create_antigravity_rotator(
    keys: list[str] | None = None,
    models: list[str] | None = None,
    base_url: str = "https://" + "generativelanguage.googleapis.com",
    cooldown: float = 300.0,
    proxy_key: str | None = None,
    config: dict[str, Any] | None = None,
) -> KeyRotator:
    providers: list[Provider] = []
    if config:
        for p in config.get("providers", []):
            m = p.get("mode", "").lower()
            if m in ("antigravity", "gemini"):
                providers.append(
                    Provider(
                        name=p.get("name", f"antigravity-{len(providers)+1}"),
                        base_url=p.get("base_url", base_url),
                        api_key=p.get("api_key", ""),
                        models=p.get("models") or models or DEFAULT_MODELS,
                        weight=p.get("weight", 1),
                        mode="antigravity",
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
                    name=f"antigravity-key-{idx+1}",
                    base_url=base_url,
                    api_key=k.strip(),
                    models=models or DEFAULT_MODELS,
                    weight=1,
                    mode="antigravity",
                )
            )

    if not providers:
        env_key = os.environ.get("GEMINI_API_KEY", os.environ.get("ANTIGRAVITY_API_KEY", ""))
        providers.append(
            Provider(
                name="antigravity-default",
                base_url=base_url,
                api_key=env_key,
                models=models or DEFAULT_MODELS,
                weight=1,
                mode="antigravity",
            )
        )

    return KeyRotator(providers=providers, cooldown=cooldown, proxy_key=proxy_key)


def create_server(
    host_or_config: Any = "127.0.0.1",
    port_or_rotator: Any = DEFAULT_PORT,
    rotator: KeyRotator | None = None,
) -> ThreadedHTTPServer | tuple[ThreadedHTTPServer, KeyRotator]:
    if isinstance(host_or_config, dict):
        rot = create_antigravity_rotator(config=host_or_config)
        host, port = parse_listen_address(host_or_config.get("listen"), DEFAULT_PORT)
        srv = ThreadedHTTPServer((host, port), AntigravityRouterHandler, rot)
        return srv, rot
    elif isinstance(rotator, KeyRotator):
        return ThreadedHTTPServer((str(host_or_config), int(port_or_rotator)), AntigravityRouterHandler, rotator)
    elif isinstance(port_or_rotator, KeyRotator):
        return ThreadedHTTPServer((str(host_or_config), DEFAULT_PORT), AntigravityRouterHandler, port_or_rotator)
    else:
        rot = create_antigravity_rotator()
        return ThreadedHTTPServer((str(host_or_config), int(port_or_rotator)), AntigravityRouterHandler, rot)


def main() -> int:
    parser = build_arg_parser("MSE Dedicated Antigravity Router (Gemini) with Thought Streaming & HTTP 400 Fallback", default_port=DEFAULT_PORT)
    parser.add_argument("--cooldown", type=float, default=300.0, help="Cooldown in seconds on error")
    parser.add_argument("--base-url", default="https://" + "generativelanguage.googleapis.com", help="Upstream base URL")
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

    rot = create_antigravity_rotator(
        keys=keys_list,
        models=models_list,
        base_url=args.base_url,
        cooldown=args.cooldown,
        proxy_key=args.proxy_key,
        config=config_data,
    )

    listen_val = args.listen or config_data.get("listen")
    host, port = parse_listen_address(listen_val, DEFAULT_PORT)

    srv = ThreadedHTTPServer((host, port), AntigravityRouterHandler, rot)

    _log("=" * 65)
    _log(f"  MSE Antigravity Router listening on http://{host}:{port}")
    _log(f"  Configured Providers: {len(rot.providers)} (Mode: antigravity)")
    for p in rot.providers:
        _log(f"    - {p.name}: {_mask_key(p.api_key)} (endpoint: {p.base_url})")
    _log(f"  Proxy Key: {'Enabled' if rot.proxy_key else 'Public (no auth required)'}")
    _log("=" * 65)

    def handle_shutdown(signum: int, frame: Any) -> None:
        _log(f"\n{_iso_now()} | [INFO] Shutting down Antigravity router...")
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
