import asyncio
import hashlib
import hmac
import json
import os
import socket
import sys
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
from urllib.parse import urlencode

from aiohttp import ClientSession, web
from telethon import types as tl
from telethon.extensions import BinaryReader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server"))
from bot import credentials, http_panel, main
from bot.client import Gateway

TOKEN = "fixture"
ORIGIN = "https://miniapp.example.com"


def signed(owner=42, offset=0):
    data = {"user": json.dumps({"id": owner}), "auth_date": str(int(time.time()) + offset)}
    secret = hmac.new(b"WebAppData", TOKEN.encode(), hashlib.sha256).digest()
    raw = "\n".join(f"{key}={data[key]}" for key in sorted(data))
    return urlencode({**data, "hash": hmac.digest(secret, raw.encode(), "sha256").hex()})


async def telegram(data):
    client = AsyncMock()
    client.get_input_entity.return_value = tl.InputPeerUser(42, 1)
    gateway = Mock()
    bot = main.Bot(client, gateway, 42, ORIGIN, data)
    event = SimpleNamespace(is_private=True, sender_id=43, get_input_sender=client.get_input_entity)
    await bot.start(event)
    client.assert_not_called()
    event.sender_id = 42
    await bot.start(event)
    assert client.await_count == 2
    rich = client.await_args_list[0].args[0].rich_message
    assert bytes(BinaryReader(bytes(rich)).tgread_object()) == bytes(rich)
    for call in client.await_args_list:
        assert ORIGIN.encode() in bytes(call.args[0])
    gateway.applications.return_value = {"applications": [
        {"id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "kind": "new_device", "moodleId": "3", "deviceId": "mse-" + "b" * 16, "site": "https://example.net"},
        {"id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "kind": "new_account", "moodleId": "4", "deviceId": "mse-" + "b" * 16, "site": "https://example.net"},
    ]}
    gateway.dump_notifications.return_value = {"notifications": [{"id": "a" * 32}]}
    gateway.admin_state.return_value = {"devices": [{"deviceId": "mse-" + "b" * 16, "requests": 22, "moodleId": "3"}]}
    await bot.notifications(20)
    assert client.await_count == 6
    assert gateway.acknowledge_application.call_count == 2
    assert "New device" in client.await_args_list[2].args[0].message
    assert "New account" in client.await_args_list[3].args[0].message
    gateway.applications.assert_called_once_with(False)
    gateway.acknowledge_dump.assert_called_once_with("a" * 32)
    assert "hidden" not in main.application_message({"kind": "new_device", "site": "https://hidden:secret" + chr(64) + "example.net/", "key": "hidden"})


async def application_retry(data):
    client = AsyncMock()
    gateway = Mock()
    bot = main.Bot(client, gateway, 42, "", data)
    bot.send = AsyncMock()
    a = {"id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "kind": "new_device", "moodleId": "12"}
    b = {"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "kind": "new_account", "moodleId": "13"}
    gateway.applications.return_value = {"applications": [a]}
    gateway.dump_notifications.return_value = {"notifications": []}
    gateway.acknowledge_application.side_effect = OSError("temporary failure")
    try:
        await bot.notifications(0)
        raise AssertionError("ack failure was not exposed")
    except OSError:
        pass
    assert bot.send.await_count == 1
    gateway.acknowledge_application.side_effect = None
    gateway.applications.return_value = {"applications": [a, b]}
    await bot.notifications(0)
    assert bot.send.await_count == 2
    assert gateway.acknowledge_application.call_args_list[-1].args == (b["id"],)
    gateway.applications.return_value = {"applications": []}
    await bot.notifications(0)
    assert not bot.delivered_applications


async def integration(data):
    credentials.ENV_FILE = data / "test.env"
    credentials.ENV_FILE.write_text("MSE_BOT_TOKEN=secret\nMSE_OWNER_ID=42\n")
    with socket.socket() as a, socket.socket() as b:
        a.bind(("127.0.0.1", 0))
        b.bind(("127.0.0.1", 0))
        public, private = a.getsockname()[1], b.getsockname()[1]

    async def upstream(request):
        assert (await request.json())["messages"][0]["content"] == "Ping"
        return web.json_response({"choices": [{"message": {"content": "Pong"}}]})

    backend = web.Application()
    backend.router.add_post("/v1/chat/completions", upstream)
    backend.router.add_get("/v1/models", lambda request: web.json_response({"data": [{"id": "sample"}]}))
    server = web.AppRunner(backend)
    await server.setup()
    await web.TCPSite(server, "127.0.0.1", 0).start()
    env = dict(
        os.environ,
        MSE_DATA_DIR=str(data),
        MSE_ADMIN_TOKEN="fixture-admin",
        MSE_PORT=str(public), MSE_ADMIN_PORT=str(private), MSE_HOST="127.0.0.1",
        MSE_UPSTREAM_PORT=str(server.addresses[0][1]),
        MSE_UPSTREAM_HOST="127.0.0.1",
        AI_PROXY="",
    )
    proc = await asyncio.create_subprocess_exec(
        "node", "Server/mse-router.js", env=env, cwd=ROOT, stdout=asyncio.subprocess.PIPE
    )
    try:
        assert await asyncio.wait_for(proc.stdout.readline(), 8)
        url = f"http://127.0.0.1:{public}"
        keys = SimpleNamespace(owner=42, token=TOKEN,
                               admin_url=f"http://127.0.0.1:{private}", admin_token="fixture-admin")
        app = http_panel.create_app(keys, Gateway(keys.admin_url, keys.admin_token))
        dashboard = web.AppRunner(app, access_log=None)
        await dashboard.setup()
        await web.TCPSite(dashboard, "127.0.0.1", 0).start()
        path = credentials.panel_path(keys.admin_token)
        base = f"http://127.0.0.1:{dashboard.addresses[0][1]}" + path
        async with ClientSession() as session:
            assert (await session.get(base)).status == 200
            assert (await session.get(base + "credentials.py")).status == 404
            assert (await session.post(base + "api/state", json={})).status == 404
            assert (await session.post(base + "session", json={"initData": signed()},
                                       headers={"Origin": ORIGIN})).status == 404
            for path in ("/MSE/index.html", "/MSE/app.js", "/miniapp", "/admin/state"):
                async with session.get(url + path, headers={"x-admin-token": "fixture-admin"}) as response:
                    assert response.status == 404
            async with session.get(url + "/health") as response:
                assert response.status == 200

            async def login(raw, status):
                async with session.post(base + "session", json={"initData": raw}) as response:
                    assert response.status == status
                    if status == 200:
                        return (await response.json())["token"]

            token = await login(signed(), 200)

            async def post(action, args=None, status=200):
                async with session.post(base + "api/" + action, json=args or {},
                                        headers={"Authorization": "Bearer " + token}) as response:
                    assert response.status == status, (action, response.status)
                    return await response.json()

            async with session.ws_connect(base + "updates") as ws:
                await ws.send_str(token)
                assert "devices" in await ws.receive_json(timeout=4)
            for raw in (
                "",
                signed(7),
                signed(offset=-1800),
                signed(offset=500),
                signed() + "&user=x",
                signed() + "x",
            ):
                await login(raw, 404)
            await post("config", {"id": "MSE_OWNER_ID", "value": "1"}, status=400)
            await post("config", {"id": "MSE_API_ID", "value": "2\nX=3"}, status=400)
            await post("service", {"id": "ssh", "value": "restart"}, status=400)
            await post("tunnel", {"value": "shell"}, status=400)
            assert (await post("test"))["reply"] == "Pong"
            await post("allow", {"id": "123", "generation": str((await post("state"))["accessGeneration"])})
            await post("quota", {"value": "12"})
            state = await post("state")
            assert state["quota"] == 12 and state["allow"][0]["moodleId"] == "123"
            assert "secret" not in json.dumps(await post("system"))
            await post("disallow", {"id": "123", "generation": str((await post("state"))["accessGeneration"])})
            assert not (await post("state"))["allow"]
            assert (await post("dumps"))["dumps"] == []
            await post("dump", {"id": "../x"}, status=502)
            with patch.object(http_panel, "SESSION_SECONDS", -1):
                token = await login(signed(), 200)
                async with session.post(base + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as expired:
                    assert expired.status == 404
            assert credentials.ENV_FILE.stat().st_mode & 0o777 == 0o600
    finally:
        await dashboard.cleanup()
        if proc.returncode is None:
            proc.terminate()
        await proc.wait()
        await server.cleanup()


async def run():
    with tempfile.TemporaryDirectory() as tmp:
        await telegram(Path(tmp))
        await application_retry(Path(tmp))
        await integration(Path(tmp))
    print("PASS Telethon, owner checks, HTTP session, WebSocket and gateway")


if __name__ == "__main__":
    asyncio.run(run())
