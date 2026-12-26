import asyncio
import sys
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest
from aiohttp import WSMsgType, WSServerHandshakeError
from aiohttp.test_utils import TestClient, TestServer

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server"))
from bot import credentials, dashboard, http_panel
from bot.client import Gateway, GatewayError
from bot_selftest import TOKEN, signed


@asynccontextmanager
async def panel(origin="https://example.net"):
    keys = SimpleNamespace(admin_token="fixture-admin", token=TOKEN, owner=42)
    with patch.object(http_panel, "settings", return_value={"MSE_PUBLIC_URL": origin}):
        server = TestServer(http_panel.create_app(keys, object()))
        await server.start_server(access_log=None)
        async with TestClient(server) as client:
            yield client, credentials.panel_path(keys.admin_token)


async def session(client, path):
    async with client.post(path + "session", json={"initData": signed()}) as response:
        assert response.status == 200
        return (await response.json())["token"]


def test_only_named_static_assets_are_served_with_security_headers(tmp_path, monkeypatch):
    for name in http_panel.WEB_ASSETS | {"unlisted.txt"}:
        (tmp_path / name).write_text("fixture")
    monkeypatch.setattr(http_panel, "WEB", tmp_path)

    async def run():
        async with panel() as (client, path):
            for name in sorted(http_panel.WEB_ASSETS):
                async with client.get(path + name) as response:
                    assert response.status == 200
                    assert await response.text() == "fixture"
                    assert response.headers["X-Content-Type-Options"] == "nosniff"
                    assert response.headers["Referrer-Policy"] == "no-referrer"
                    assert response.headers["Cache-Control"] == "no-store"
                    assert "script-src 'self' https://telegram.org" in response.headers["Content-Security-Policy"]
                    policy = response.headers["Content-Security-Policy"].split("; ")
                    if name == "index.html":
                        assert "connect-src 'self' wss://example.net" in policy
                    assert "connect-src 'self' wss:" not in policy
                    if name.endswith(".js"):
                        assert response.content_type in {"application/javascript", "text/javascript"}
                    if name.endswith(".svg"):
                        assert response.content_type == "image/svg+xml"
                    if name.endswith(".ico"):
                        assert response.content_type in {"image/vnd.microsoft.icon", "image/x-icon"}
                    if name.endswith(".css"):
                        assert response.content_type == "text/css"
            async with client.get(path + "unlisted.txt") as response:
                assert response.status == 404

    asyncio.run(run())


@pytest.mark.parametrize(("configured", "expected"), [
    ("https://example.net:8443/", "'self' wss://example.net:8443"),
    ("http://example.net", "'self'"),
    ("https://example.net/non-origin", "'self'"),
    ("", "'self'"),
])
def test_document_connect_policy_uses_only_configured_https_origin(configured, expected, tmp_path, monkeypatch):
    (tmp_path / "index.html").write_text("fixture")
    monkeypatch.setattr(http_panel, "WEB", tmp_path)

    async def run():
        async with panel(configured) as (client, path):
            async with client.get(path) as response:
                assert response.status == 200
                assert "connect-src " + expected in response.headers["Content-Security-Policy"].split("; ")

    asyncio.run(run())


def test_missing_configuration_restricts_document_connections_and_denies_supplied_origin(tmp_path, monkeypatch):
    (tmp_path / "index.html").write_text("fixture")
    monkeypatch.setattr(http_panel, "WEB", tmp_path)

    async def run():
        async with panel() as (client, path):
            with patch.object(http_panel, "settings", side_effect=FileNotFoundError):
                async with client.get(path) as response:
                    assert response.status == 200
                    assert "connect-src 'self'" in response.headers["Content-Security-Policy"].split("; ")
                async with client.get(path, headers={"Origin": "https://example.net"}) as response:
                    assert response.status == 404

    asyncio.run(run())


def test_socket_rejects_mismatched_origin_and_requires_active_owner_session(monkeypatch):
    execute = Mock(return_value={"status": "example"})
    monkeypatch.setattr(http_panel, "execute", execute)

    async def run():
        async with panel() as (client, path):
            with pytest.raises(WSServerHandshakeError) as denied:
                await client.ws_connect(path + "updates", origin="https://example.org")
            assert denied.value.status == 404
            async with client.ws_connect(path + "updates", origin="https://example.net") as ws:
                await ws.send_str("not-a-session")
                frame = await ws.receive(timeout=2)
                assert (frame.type, frame.data, frame.extra) == (WSMsgType.CLOSE, 1008, "")
            execute.assert_not_called()
            token = await session(client, path)
            async with client.ws_connect(path + "updates", origin="https://example.net") as ws:
                await ws.send_str(token)
                assert await ws.receive_json(timeout=2) == {"status": "example"}

    asyncio.run(run())


def test_private_results_are_not_sent_after_session_expires(monkeypatch):
    clock = SimpleNamespace(now=1.0)
    monkeypatch.setattr(http_panel, "time", SimpleNamespace(monotonic=lambda: clock.now))

    def state(*_):
        clock.now += http_panel.SESSION_SECONDS + 1
        return {"status": "example"}

    monkeypatch.setattr(http_panel, "execute", state)

    async def run():
        async with panel() as (client, path):
            token = await session(client, path)
            async with client.post(path + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as response:
                assert response.status == 404
                assert "example" not in await response.text()
            token = await session(client, path)
            async with client.ws_connect(path + "updates") as ws:
                await ws.send_str(token)
                frame = await ws.receive(timeout=2)
                assert (frame.type, frame.data, frame.extra) == (WSMsgType.CLOSE, 1008, "")

    asyncio.run(run())


def test_open_socket_signals_expiry_without_another_snapshot(monkeypatch):
    clock = SimpleNamespace(now=1.0)
    execute = Mock(return_value={"status": "example"})
    monkeypatch.setattr(http_panel, "time", SimpleNamespace(monotonic=lambda: clock.now))
    monkeypatch.setattr(http_panel, "execute", execute)

    async def run():
        async with panel() as (client, path):
            token = await session(client, path)
            async with client.ws_connect(path + "updates") as ws:
                await ws.send_str(token)
                assert await ws.receive_json(timeout=2) == {"status": "example"}
                clock.now += http_panel.SESSION_SECONDS
                frame = await ws.receive(timeout=5)
                assert (frame.type, frame.data, frame.extra) == (WSMsgType.CLOSE, 1008, "")
                assert execute.call_count == 1

    asyncio.run(run())


def test_socket_resends_state_after_intermediate_http_snapshot(monkeypatch):
    source = {"model": "fixture-first"}
    monkeypatch.setattr(http_panel, "execute", lambda *_: dict(source))

    async def run():
        async with panel() as (client, path):
            token = await session(client, path)
            async with client.ws_connect(path + "updates") as ws:
                await ws.send_str(token)
                assert await ws.receive_json(timeout=2) == {"model": "fixture-first"}
                source["model"] = "fixture-second"
                async with client.post(path + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as response:
                    assert response.status == 200
                    assert await response.json() == {"model": "fixture-second"}
                source["model"] = "fixture-first"
                assert await ws.receive_json(timeout=5) == {"model": "fixture-first"}

    asyncio.run(run())


def test_socket_drops_an_inflight_sample_superseded_by_http_state(monkeypatch):
    async def run():
        loop = asyncio.get_running_loop()
        sampling = asyncio.Event()
        release = threading.Event()
        first = True

        def state(*_):
            nonlocal first
            if first:
                first = False
                loop.call_soon_threadsafe(sampling.set)
                assert release.wait(timeout=5)
                return {"model": "fixture-stale"}
            return {"model": "fixture-current"}

        monkeypatch.setattr(http_panel, "execute", state)
        async with panel() as (client, path):
            token = await session(client, path)
            async with client.ws_connect(path + "updates") as ws:
                await ws.send_str(token)
                try:
                    await asyncio.wait_for(sampling.wait(), 2)
                    async with client.post(path + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as response:
                        assert await response.json() == {"model": "fixture-current"}
                finally:
                    release.set()
                assert await ws.receive_json(timeout=5) == {"model": "fixture-current"}

    asyncio.run(run())


def test_queued_requests_check_expiry_before_dispatch(monkeypatch):
    async def run():
        clock = SimpleNamespace(now=1.0)
        loop = asyncio.get_running_loop()
        reading, queued = asyncio.Event(), asyncio.Event()
        release = threading.Event()
        calls = []

        class Gate(asyncio.Lock):
            async def acquire(self):
                if self.locked():
                    queued.set()
                return await super().acquire()

        def state(*_):
            calls.append("state")
            loop.call_soon_threadsafe(reading.set)
            assert release.wait(timeout=4)
            return {"status": "example"}

        monkeypatch.setattr(http_panel, "time", SimpleNamespace(monotonic=lambda: clock.now))
        monkeypatch.setattr(http_panel, "asyncio", SimpleNamespace(Lock=Gate, to_thread=asyncio.to_thread))
        monkeypatch.setattr(http_panel, "execute", state)
        async with panel() as (client, path):
            token = await session(client, path)
            async def read():
                async with client.post(path + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as response:
                    return response.status
            first = asyncio.create_task(read())
            try:
                await asyncio.wait_for(reading.wait(), 2)
                second = asyncio.create_task(read())
                await asyncio.wait_for(queued.wait(), 2)
                clock.now += http_panel.SESSION_SECONDS + 1
            finally:
                release.set()
            assert await asyncio.gather(first, second) == [404, 404]
            assert calls == ["state"]

    asyncio.run(run())


def test_session_rotation_is_bounded_and_each_request_checks_its_own_token(monkeypatch):
    execute = Mock(return_value={"status": "example"})
    monkeypatch.setattr(http_panel, "execute", execute)

    async def run():
        async with panel() as (client, path):
            tokens = [await session(client, path) for _ in range(35)]
            assert len(set(tokens)) == len(tokens)

            async def read(token):
                async with client.post(path + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as response:
                    assert response.headers["Cache-Control"] == "no-store"
                    assert response.headers["Referrer-Policy"] == "no-referrer"
                    return response.status

            assert await asyncio.gather(*(read(token) for token in tokens)) == [404] * 3 + [200] * 32
            assert execute.call_count == 32

    asyncio.run(run())


def test_exception_details_do_not_escape_or_reach_server_logs(monkeypatch, caplog):
    marker = "fixture-private-exception-detail"
    monkeypatch.setattr(http_panel, "execute", Mock(side_effect=RuntimeError(marker)))

    async def run():
        async with panel() as (client, path):
            token = await session(client, path)
            async with client.post(path + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as response:
                assert response.status == 502
                assert marker not in await response.text()
            async with client.ws_connect(path + "updates") as ws:
                await ws.send_str(token)
                frame = await ws.receive(timeout=2)
                assert frame.type == WSMsgType.CLOSE
                assert frame.data == 1011
                assert marker not in (frame.extra or "")
            assert "Dashboard state unavailable" in caplog.text
            assert all(value not in caplog.text for value in (marker, token, path))

    asyncio.run(run())


@pytest.mark.parametrize("failure", [ValueError, RuntimeError])
def test_stale_action_errors_do_not_disclose_a_result(monkeypatch, failure):
    clock = SimpleNamespace(now=1.0)
    monkeypatch.setattr(http_panel, "time", SimpleNamespace(monotonic=lambda: clock.now))

    def operation(*_):
        clock.now += http_panel.SESSION_SECONDS
        raise failure("fixture-private-error")

    monkeypatch.setattr(http_panel, "execute", operation)

    async def run():
        async with panel() as (client, path):
            token = await session(client, path)
            async with client.post(path + "api/state", json={}, headers={"Authorization": "Bearer " + token}) as response:
                assert response.status == 404
                assert "fixture-private-error" not in await response.text()

    asyncio.run(run())


def test_owner_access_adapter_preserves_target_and_rejects_partial_scope():
    gw = Gateway("http://127.0.0.1:1", "fixture")
    gw._call = Mock(return_value={"ok": True})
    device = "mse-0000000000000001"
    pair = {"generation": "7", "device": device, "id": "42", "site": "https://example.net"}
    wire = {"generation": 7, "deviceId": device, "moodleId": "42", "site": "https://example.net"}
    for action in ("approve", "revoke"):
        assert dashboard.execute(gw, action, {"device": device, "generation": "7"}) == {"ok": True}
        gw._call.assert_called_with("POST", "/admin/access/" + action, {"deviceId": device, "generation": 7})
    for action in ("approve", "revoke", "disassociate", "temporary"):
        assert dashboard.execute(gw, action, pair) == {"ok": True}
        gw._call.assert_called_with("POST", "/admin/access/" + action, dict(wire, hours=1) if action == "temporary" else wire)
        gw._call.reset_mock()
        for bad in ({"device": device, "id": ""}, {"device": device, "site": ""},
                    {**pair, "id": ""}, {**pair, "site": ""}, {**pair, "site": "https://example.net/?id=42"},
                    {**pair, "site": "example.net"}, {**pair, "site": "https://example.net/"}, {**pair, "site": "https://example.net:443"},
                    {**pair, "site": "https://example.net:0"}, {**pair, "site": "https://example.net:65536"},
                    {**pair, "site": "https://" + "a" * 193}, {**pair, "id": "1234567890123"}, {**pair, "device": ""}, {**pair, "scope": "device"}):
            with pytest.raises(ValueError):
                dashboard.execute(gw, action, {"generation": "7", **bad})
        gw._call.assert_not_called()
    for action in ("disassociate", "temporary"):
        with pytest.raises(ValueError):
            dashboard.execute(gw, action, {"device": device, "generation": "7"})
    for hours in ("", "0", "25", "1.5", "-1", "01"):
        with pytest.raises(ValueError):
            dashboard.execute(gw, "temporary", {**pair, "hours": hours})
    gw._call.assert_not_called()
    dashboard.execute(gw, "temporary", {**pair, "hours": "24"})
    gw._call.assert_called_once_with("POST", "/admin/access/temporary", {**wire, "hours": 24})


def test_notifications_peek_by_default_and_ack_one_queue_item():
    gw = Gateway("http://127.0.0.1:1", "fixture")
    gw._call = Mock(return_value={"ok": True})
    gw.applications()
    gw._call.assert_called_once_with("GET", "/admin/applications?take=0")
    gw._call.reset_mock()
    with pytest.raises(ValueError):
        gw.acknowledge_application("")
    gw._call.assert_not_called()
    item = "00000000-0000-4000-8000-000000000001"
    gw.acknowledge_application(item)
    gw._call.assert_called_once_with("POST", "/admin/applications/ack", {"id": item})


@pytest.mark.parametrize(("action", "target"), [
    ("approve", {"device": "mse-0000000000000001"}),
    ("revoke", {"device": "mse-0000000000000001"}),
    ("temporary", {"device": "mse-0000000000000001", "id": "42", "site": "https://example.net"}),
    ("disassociate", {"device": "mse-0000000000000001", "id": "42", "site": "https://example.net"}),
    ("allow", {"id": "42"}), ("disallow", {"id": "42"}), ("revokeAll", {}),
])
def test_owner_actions_require_exact_safe_generation(action, target):
    gw = Gateway("http://127.0.0.1:1", "fixture")
    gw._call = Mock(return_value={"ok": True})
    for extra in ({}, {"generation": "00"}, {"generation": "-1"}, {"generation": "1.0"}, {"generation": " 1"},
                  {"generation": "9007199254740992"}, {"generation": ""}, {"generation": 1},
                  {"generation": False}, {"generation": "０"}, {"generation": "0", "junk": "x"}):
        with pytest.raises(ValueError):
            dashboard.execute(gw, action, {**target, **extra})
    gw._call.assert_not_called()
    for value in (0, 3, 9007199254740991):
        dashboard.execute(gw, action, {**target, "generation": str(value)})
        path = "/admin/access/" + ("revoke-all" if action == "revokeAll" else action)
        method, endpoint, payload = gw._call.call_args.args
        assert (method, endpoint) == ("POST", path)
        assert payload["generation"] == value and type(payload["generation"]) is int


def test_new_adapter_does_not_fall_back_to_unscoped_endpoints():
    gw = Gateway("http://127.0.0.1:1", "fixture")
    gw._call = Mock(side_effect=GatewayError("unsupported route", 404))
    for action, args in (("allow", {"id": "42"}), ("disallow", {"id": "42"}),
                         ("approve", {"device": "mse-0000000000000001", "id": "42", "site": "https://example.net"}),
                         ("revoke", {"device": "mse-0000000000000001"}), ("revokeAll", {"generation": "0"})):
        with pytest.raises(GatewayError):
            dashboard.execute(gw, action, {"generation": "0", **args})
        assert gw._call.call_count == 1
        assert gw._call.call_args.args[1].startswith("/admin/access/")
        gw._call.reset_mock()


def test_owner_access_conflict_keeps_session_and_omits_gateway_detail(monkeypatch):
    marker = "fixture-hidden-routing-detail"

    def operation(gw, action, args):
        if action == "temporary":
            raise GatewayError(marker, 409)
        return {"ok": True}

    monkeypatch.setattr(http_panel, "execute", operation)

    async def run():
        async with panel() as (client, path):
            token = await session(client, path)
            headers = {"Authorization": "Bearer " + token}
            async with client.post(path + "api/temporary", json={}, headers=headers) as response:
                assert response.status == 409
                assert marker not in await response.text()
            async with client.post(path + "api/state", json={}, headers=headers) as response:
                assert await response.json() == {"ok": True}

    asyncio.run(run())
