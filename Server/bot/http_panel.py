import asyncio
import logging
import os
import secrets
import time
from pathlib import Path

from aiohttp import web

from .client import Gateway
from .credentials import Credentials, panel_path, settings
from .dashboard import authorized, execute
from .i18n import text

WEB = Path(__file__).with_name("web")
SESSION_SECONDS = 900


def create_app(keys, gateway):
    sessions = {}
    lock = asyncio.Lock()
    root = panel_path(keys.admin_token)

    @web.middleware
    async def protect(request, handler):
        if request.headers.get("Origin") and request.headers["Origin"] != settings().get("MSE_PUBLIC_URL", "").rstrip("/"):
            raise web.HTTPNotFound()
        response = await handler(request)
        if not response.prepared:
            response.headers.update({
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:; base-uri 'none'; form-action 'none'",
            })
        return response

    app = web.Application(middlewares=[protect], client_max_size=16384)

    async def asset(request):
        name = request.match_info.get("name", "index.html")
        if name not in ("index.html", "app.js", "i18n.js", "style.css"):
            raise web.HTTPNotFound()
        return web.FileResponse(WEB / name)

    async def body(request):
        if request.content_type != "application/json":
            raise web.HTTPNotFound()
        try:
            obj = await request.json()
        except (ValueError, RecursionError):
            raise web.HTTPBadRequest()
        if not isinstance(obj, dict):
            raise web.HTTPBadRequest()
        return obj

    async def login(request):
        data = await body(request)
        if not authorized(data.get("initData"), keys.token, keys.owner):
            raise web.HTTPNotFound()
        now = time.monotonic()
        for token in list(sessions):
            if sessions[token] <= now:
                del sessions[token]
        if len(sessions) >= 32:
            sessions.pop(next(iter(sessions)))
        token = secrets.token_urlsafe(32)
        sessions[token] = now + SESSION_SECONDS
        return web.json_response({"token": token})

    async def api(request):
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            raise web.HTTPNotFound()
        token = header[7:]
        if sessions.get(token, 0) <= time.monotonic():
            raise web.HTTPNotFound()
        args = await body(request)
        if any(not isinstance(value, str) for value in args.values()):
            raise web.HTTPBadRequest()
        try:
            async with lock:
                result = await asyncio.to_thread(execute, gateway, request.match_info["action"], args)
            return web.json_response(result)
        except (ValueError, KeyError, TypeError):
            return web.json_response({"error": text("parameters")}, status=400)
        except Exception as exc:
            logging.warning("Dashboard %s", type(exc).__name__)
            return web.json_response({"error": text("operation_failed")}, status=502)

    async def updates(request):
        ws = web.WebSocketResponse(heartbeat=25, max_msg_size=256)
        await ws.prepare(request)
        try:
            token = await ws.receive_str(timeout=5)
            previous = None
            while not ws.closed and sessions.get(token, 0) > time.monotonic():
                state = await asyncio.to_thread(execute, gateway, "state", {})
                if state != previous:
                    await ws.send_json(state)
                    previous = state
                try:
                    await ws.receive(timeout=3)
                    break
                except TimeoutError:
                    pass
        except (TimeoutError, ConnectionError, TypeError):
            pass
        finally:
            await ws.close()
        return ws

    app.router.add_get(root, asset)
    app.router.add_get(root + "updates", updates)
    app.router.add_get(root + "{name}", asset)
    app.router.add_post(root + "session", login)
    app.router.add_post(root + "api/{action}", api)
    return app


if __name__ == "__main__":
    os.umask(0o077)
    keys = Credentials()
    socket = Path(os.environ.get("MSE_STATE_DIR", "/var/lib/mse")) / "dashboard.sock"
    web.run_app(create_app(keys, Gateway(keys.admin_url, keys.admin_token)),
                path=str(socket), access_log=None, print=None)
