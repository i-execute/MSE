import asyncio
import logging
import os
import re
import secrets
import time
from pathlib import Path

from aiohttp import web

from .client import Gateway, GatewayError
from .credentials import Credentials, panel_path, settings
from .dashboard import authorized, execute
from .i18n import text
from . import log_export

WEB = Path(__file__).with_name("web")
WEB_ASSETS = frozenset({
    "core-idle.svg", "requests.js",
    "index.html", "app.js", "i18n.js", "style.css", "api.js", "ui.js", "telegram.js",
    "overview.js", "access.js", "gateway.js", "activity.js", "system.js",
    "core.svg", "core-static.svg", "favicon.ico",
})
SESSION_SECONDS = 900


def create_app(keys, gateway, *, report_sender=None):
    sessions = {}
    state_generation = 0
    report_busy = False
    last_report = None
    lock = asyncio.Lock()
    root = panel_path(keys.admin_token)

    def active(token):
        return sessions.get(token, 0) > time.monotonic()

    @web.middleware
    async def protect(request, handler):
        origin = request.headers.get("Origin")
        public = ""
        if origin or request.path in (root, root + "index.html"):
            try:
                public = settings().get("MSE_PUBLIC_URL", "").rstrip("/")
            except (OSError, UnicodeError):
                pass
        def secure(response):
            host = re.fullmatch(r"https://([a-zA-Z0-9.-]+(?::[0-9]{1,5})?)", public)
            connect = "'self'" + (f" wss://{host[1]}" if host else "")
            response.headers.update({
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": f"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; connect-src {connect}; base-uri 'none'; form-action 'none'",
            })
        try:
            if origin and origin != public:
                raise web.HTTPNotFound()
            response = await handler(request)
        except web.HTTPException as exc:
            secure(exc)
            raise
        if not response.prepared:
            secure(response)
        return response

    app = web.Application(middlewares=[protect], client_max_size=16384)

    async def asset(request):
        name = request.match_info.get("name", "index.html")
        if name not in WEB_ASSETS:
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
        nonlocal state_generation, report_busy, last_report
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            raise web.HTTPNotFound()
        token = header[7:]
        if not active(token):
            raise web.HTTPNotFound()
        args = await body(request)
        if not active(token):
            raise web.HTTPNotFound()
        action = request.match_info["action"]
        if any(not isinstance(value, str) for value in args.values()):
            raise web.HTTPBadRequest()
        if action in ("requests", "sendLogs"):
            if action == "requests":
                if args.keys() - {"limit","cursor","q"}:
                    raise web.HTTPBadRequest()
                try:
                    raw = await asyncio.to_thread(gateway.requests,args.get("limit","25"),args.get("cursor",""),args.get("q",""))
                except (ValueError,TypeError):
                    if not active(token):
                        raise web.HTTPNotFound() from None
                    raise web.HTTPBadRequest() from None
                except GatewayError:
                    if not active(token):
                        raise web.HTTPNotFound() from None
                    return web.json_response({"error":text("operation_failed")},status=502)
                if not active(token):
                    raise web.HTTPNotFound()
                try:
                    page = log_export.project(raw)
                except (ValueError, TypeError):
                    if not active(token):
                        raise web.HTTPNotFound() from None
                    return web.json_response({"error":text("operation_failed")},status=502)
                if not active(token):
                    raise web.HTTPNotFound()
                return web.json_response({**page,"canSendLogs":log_export.configured(keys)})
            if args:
                raise web.HTTPBadRequest()
            if not request.headers.get("Origin"):
                raise web.HTTPNotFound()
            if not log_export.configured(keys):
                return web.json_response({"error":"Log delivery unavailable","delivery":"not_attempted"},status=503)
            if report_busy or (last_report is not None and time.monotonic()-last_report<60):
                return web.json_response({"error":"Log export already requested","delivery":"not_attempted"},status=429)
            report_busy=True; last_report=time.monotonic()
            try:
                try:
                    data=await asyncio.to_thread(gateway.requests,"100","")
                    content,count=log_export.document(data)
                except (GatewayError,ValueError,TypeError):
                    if not active(token):
                        raise web.HTTPNotFound() from None
                    return web.json_response({"error":"Request activity unavailable","delivery":"not_attempted"},status=502)
                if not active(token):
                    raise web.HTTPNotFound()
                try:
                    await asyncio.wait_for((report_sender or log_export.send_document)(keys,content),timeout=14)
                except log_export.DeliveryError as exc:
                    if not active(token):
                        raise web.HTTPNotFound() from None
                    return web.json_response({"error":str(exc),"delivery":"unknown" if exc.uncertain else "rejected"},status=504 if exc.uncertain else 502)
                except Exception:
                    if not active(token):
                        raise web.HTTPNotFound() from None
                    return web.json_response({"error":"Telegram delivery unconfirmed","delivery":"unknown"},status=504)
                if not active(token):
                    raise web.HTTPNotFound()
                return web.json_response({"ok":True,"count":count})
            finally:
                report_busy=False
        async with lock:
            if not active(token):
                raise web.HTTPNotFound()
            try:
                result = await asyncio.to_thread(execute, gateway, action, args)
            except (ValueError, KeyError, TypeError):
                if not active(token):
                    raise web.HTTPNotFound() from None
                return web.json_response({"error": text("parameters")}, status=400)
            except Exception as exc:
                if not active(token):
                    raise web.HTTPNotFound() from None
                if isinstance(exc, GatewayError) and action in {"approve", "revoke", "revokeAll", "disassociate", "temporary", "allow", "disallow"} and exc.status in {400, 404, 409}:
                    return web.json_response({"error": text("parameters")}, status=400 if exc.status == 400 else 409)
                logging.warning("Dashboard %s", type(exc).__name__)
                return web.json_response({"error": text("operation_failed")}, status=502)
        if not active(token):
            raise web.HTTPNotFound()
        response = web.json_response(result)
        if action == "state":
            state_generation += 1
        return response

    async def updates(request):
        ws = web.WebSocketResponse(heartbeat=25, max_msg_size=256)
        await ws.prepare(request)
        try:
            token = await ws.receive_str(timeout=5)
            previous = None
            observed = -1
            while not ws.closed:
                if not active(token):
                    await ws.close(code=1008)
                    break
                sampled = state_generation
                try:
                    state = await asyncio.to_thread(execute, gateway, "state", {})
                except Exception:
                    logging.warning("Dashboard state unavailable")
                    await ws.close(code=1011)
                    break
                if not active(token):
                    await ws.close(code=1008)
                    break
                if sampled == state_generation and (sampled != observed or state != previous):
                    await ws.send_json(state)
                    previous = state
                    observed = sampled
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
