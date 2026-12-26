import argparse
import asyncio
import json
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from aiohttp import ClientSession, WSMsgType
from aiohttp.test_utils import TestServer

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server"))
from bot import credentials, http_panel
from test_request_reports import KEYS, bot_selftest, observations, record


class FixtureGateway:
    def __init__(self):
        self.epoch = 0

    def admin_state(self):
        return {"ok": True, "model": "fixture-" + str(self.epoch), "requestTelemetryVersion": 1}

    def requests(self, *_):
        return observations(record(self.epoch % 500 + 1))


async def soak(args):
    gateway = FixtureGateway()
    summary = Counter()
    start = time.monotonic()
    unexpected = []
    output = Path(args.out)
    output.parent.mkdir(exist_ok=True, parents=True)

    def store(status):
        report = {"status": status, "sessionsInParallel": args.clients, "plannedSeconds": args.seconds,
                  "elapsedSeconds": round(time.monotonic() - start, 2),
                  "checkedUtc": datetime.now(timezone.utc).isoformat(), "counts": dict(sorted(summary.items())),
                  "failures": list(unexpected), "scope": "local aiohttp HTTP + WS, synthetic gateway; no external traffic"}
        tmp = output.with_name(output.name + ".tmp")
        tmp.write_text(json.dumps(report, indent=2))
        tmp.replace(output)

    async def renew(session, root):
        with patch.object(bot_selftest, "TOKEN", KEYS.token):
            payload = {"initData": bot_selftest.signed(KEYS.owner)}
        async with session.post(root + "session", json=payload) as res:
            assert res.status == 200
            token = (await res.json())["token"]
            assert token
            summary["ownerSessions"] += 1
            return token

    async def client(number, root, origin):
        token = None
        socket = None
        async with ClientSession(trust_env=False) as session:
            try:
                while time.monotonic() - start < args.seconds:
                    if token is None:
                        token = await renew(session, root)
                    if socket is None or socket.closed:
                        socket = await session.ws_connect(root + "updates", origin=origin)
                        await socket.send_str(token)
                        summary["wsConnections"] += 1
                    msg = await socket.receive(timeout=10)
                    if msg.type == WSMsgType.CLOSE and msg.data == 1008:
                        summary["wsExpired"] += 1
                        token = None
                        await socket.close()
                        continue
                    assert msg.type == WSMsgType.TEXT, (number, int(msg.type))
                    state = json.loads(msg.data)
                    assert state.get("ok") is True and state["model"].startswith("fixture-")
                    summary["wsFrames"] += 1
                    for action in ("state", "requests"):
                        async with session.post(root + "api/" + action, json={}, headers={"Authorization": "Bearer " + token, "Origin": origin}) as res:
                            if res.status == 404:
                                summary["httpExpired"] += 1
                                token = None
                                await socket.close()
                                break
                            assert res.status == 200 and res.headers["Cache-Control"] == "no-store"
                            body = await res.json()
                            if action == "requests":
                                assert len(body["records"]) == 1 and body["records"][0]["type"] == "dump"
                            else:
                                assert body.get("ok") is True
                            summary["http-" + action] += 1
            finally:
                if socket is not None:
                    await socket.close()

    async def clock():
        while time.monotonic() - start < args.seconds:
            gateway.epoch += 1
            store("running")
            await asyncio.sleep(min(2.0, args.seconds - (time.monotonic() - start)))

    server = TestServer(http_panel.create_app(KEYS, gateway))
    await server.start_server(access_log=None)
    origin = str(server.make_url("/")).rstrip("/")
    root = origin + credentials.panel_path(KEYS.admin_token)
    try:
        with patch.object(http_panel, "settings", return_value={"MSE_PUBLIC_URL": origin}):
            async with asyncio.TaskGroup() as tasks:
                tasks.create_task(clock())
                for i in range(args.clients):
                    tasks.create_task(client(i, root, origin))
    except BaseException as exc:
        unexpected.append(type(exc).__name__)
        store("failed")
        raise
    finally:
        await server.close()
    store("complete")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--seconds", type=int, default=30)
    parser.add_argument("--clients", type=int, choices=range(1, 9), default=3)
    args = parser.parse_args()
    if not 3 <= args.seconds <= 24 * 3600:
        parser.error("seconds must be between 3 and 86400")
    asyncio.run(soak(args))
