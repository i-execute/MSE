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
from bot import credentials, deploy, main
from bot.relay import Relay
from bot.client import Gateway
from stack import mse_setup

TOKEN = "fixture"
CLOUD = "app123:fixture"
ORIGIN = deploy.origin(CLOUD)


def signed(owner=42, offset=0):
    data = {"user": json.dumps({"id": owner}), "auth_date": str(int(time.time()) + offset)}
    secret = hmac.new(b"WebAppData", TOKEN.encode(), hashlib.sha256).digest()
    raw = "\n".join(f"{key}={data[key]}" for key in sorted(data))
    return urlencode({**data, "hash": hmac.digest(secret, raw.encode(), "sha256").hex()})


def deployment():
    calls = []

    def cli(cmd, cwd, env, **kwargs):
        calls.append(cmd)
        assert env["TGCLOUD_TOKEN"] == CLOUD and CLOUD not in cmd
        assert "MSE_ADMIN_TOKEN" not in env
        assert "!== 42" in (cwd / "tgcloud/endpoints/mseAccess.js").read_text()
        assert all(CLOUD not in f.read_text() for f in (cwd / "dist/MSE").iterdir())

    with patch("subprocess.run", cli):
        assert deploy.publish(CLOUD, 42) == ORIGIN + "/MSE/index.html"
    assert len(calls) == 2 and "push" in calls[-1]


def setup_cli(data):
    path = data / "cli.env"
    env = {
        "MSE_TGCLOUD_TOKEN": CLOUD,
        "MSE_BOT_TOKEN": "123456:" + "a" * 32,
        "MSE_OWNER_ID": "42",
        "MSE_API_ID": "20",
        "MSE_API_HASH": "a" * 32,
    }
    with patch.dict(os.environ, MSE_ENV_FILE=str(path)):
        app = mse_setup.Setup([], env)
    with patch.object(mse_setup.FieldEditor, "ask", return_value=True), patch.object(
        deploy, "publish", return_value=ORIGIN
    ) as publisher, patch("subprocess.run") as service:
        assert app.miniapp() == 0
        publisher.assert_called_once_with(CLOUD, "42")
        assert service.call_count == 2
    assert mse_setup.env_read(path)["MSE_TGCLOUD_TOKEN"] == CLOUD
    assert path.stat().st_mode & 0o777 == 0o600
    assert CLOUD not in mse_setup.mask_secret("TGCLOUD_TOKEN", CLOUD)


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
    gateway.applications.return_value = {"applications": [{"id": 2}]}
    gateway.dump_notifications.return_value = {"notifications": [{"id": "test"}]}
    gateway.admin_state.return_value = {"devices": [{"deviceId": "a", "requests": 22, "moodleId": "3"}]}
    await bot.notifications(20)
    assert client.await_count == 5
    gateway.acknowledge_dump.assert_called_once_with("test")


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

    replies = []

    async def limited(request):
        replies.append(await request.json())
        if len(replies) <= 3:
            return web.json_response({"parameters": {"retry_after": 7}}, status=429)
        return web.json_response({"ok": True, "result": {"result": True}})

    backend = web.Application()
    backend.router.add_post("/limited", limited)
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
        keys = SimpleNamespace(owner=42, token=TOKEN, cloud=CLOUD,
                               admin_url=f"http://127.0.0.1:{private}", admin_token="fixture-admin")
        async with ClientSession() as session:
            relay = Relay(keys, session)
            relay.url = f"http://127.0.0.1:{server.addresses[0][1]}/limited"
            with patch("bot.relay.asyncio.sleep", new_callable=AsyncMock) as sleep:
                assert await relay.exchange({"reply": {"chunk": "fixture"}})
                assert [c.args for c in sleep.await_args_list] == [(7.5,)] * 3
            assert len(replies) == 4 and all(body == replies[0] for body in replies)
            assert relay.throttled_until > time.monotonic()
            for path in ("/MSE/index.html", "/MSE/app.js", "/miniapp", "/admin/state"):
                async with session.get(url + path, headers={"x-admin-token": "fixture-admin"}) as response:
                    assert response.status == 404
            async with session.get(url + "/health") as response:
                assert response.status == 200

            async def post(action, args=None, auth=None, status=200):
                job = {"id": "a" * 32, "owner": 42, "created": int(time.time() * 1000),
                       "auth": signed() if auth is None else auth, "action": action, "args": args or {}}
                relay.exchange = AsyncMock(side_effect=[job, True])
                assert await relay.step()
                result = json.loads(relay.exchange.await_args.args[0]["reply"]["chunk"])
                assert ("error" in result) == (status != 200), (action, result)
                return result

            for raw in (
                "",
                signed(7),
                signed(offset=-1800),
                signed(offset=500),
                signed() + "&user=x",
                signed() + "x",
            ):
                await post("state", auth=raw, status=403)
            await post("config", {"id": "MSE_OWNER_ID", "value": "1"}, status=400)
            await post("config", {"id": "MSE_API_ID", "value": "2\nX=3"}, status=400)
            await post("service", {"id": "ssh", "value": "restart"}, status=400)
            await post("tunnel", {"value": "shell"}, status=400)
            assert (await post("test"))["reply"] == "Pong"
            await post("allow", {"id": "123"})
            await post("quota", {"value": "12"})
            state = await post("state")
            assert state["quota"] == 12 and state["allow"][0]["moodleId"] == "123"
            assert "secret" not in json.dumps(await post("system"))
            await post("disallow", {"id": "123"})
            assert not (await post("state"))["allow"]
            assert (await post("dumps"))["dumps"] == []
            await post("dump", {"id": "../x"}, status=502)
            assert credentials.ENV_FILE.stat().st_mode & 0o777 == 0o600
    finally:
        if proc.returncode is None:
            proc.terminate()
        await proc.wait()
        await server.cleanup()


async def run():
    deployment()
    with tempfile.TemporaryDirectory() as tmp:
        setup_cli(Path(tmp))
        await telegram(Path(tmp))
        await integration(Path(tmp))
    print("PASS Telethon, deployment, owner checks, Serverless relay and gateway")


if __name__ == "__main__":
    asyncio.run(run())
