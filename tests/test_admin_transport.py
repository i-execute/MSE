import asyncio
import io
import json
import sys
import urllib.error
import urllib.request
from http.client import IncompleteRead
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from aiohttp import web

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Server"))
from bot import client as transport
from bot import http_panel
from test_request_reports import observations, panel


@pytest.mark.parametrize(("raw", "limit", "key"), [
    (b'{"status":"ok"}', 15, "status"), (b'{}', 2, None),
    ('{"text":"Привет"}'.encode(), 64, "text"), (b'{"ms":0.5}', 10, "ms"),
])
def test_bounded_admin_response(raw, limit, key):
    value = transport._read_object(io.BytesIO(raw), limit)
    assert value == json.loads(raw)
    if key:
        assert key in value


@pytest.mark.parametrize(("raw", "limit"), [
    (b'{} ', 2), (b'junk', 10), (b'[]', 10), (b'', 2),
    (b'{"x":NaN}', 20), (b'{"x":1e9999}', 20), (b'{"x":"\xff"}', 20),
    (b'null', 4), (b'{} {}', 10), (b'{"unfinished":', 64),
])
def test_unusable_admin_reply_is_not_mislabeled_as_an_offline_service(raw, limit):
    with pytest.raises(transport.GatewayError) as problem:
        transport._read_object(io.BytesIO(raw), limit)
    assert problem.value.status == 502


@pytest.mark.parametrize("operation", ["health", "admin_state"])
def test_scoped_admin_client_configuration(monkeypatch, operation):
    gw = transport.Gateway("http://127.0.0.1:1", "fixture-key")
    assert not any(isinstance(h, urllib.request.ProxyHandler) and h.proxies for h in gw._opener.handlers)
    no_redirect, = [h for h in gw._opener.handlers if isinstance(h, urllib.request.HTTPRedirectHandler)]
    assert type(no_redirect) is transport._NoRedirect
    opener = Mock(return_value=io.BytesIO(b'{"ok":true}'))
    monkeypatch.setattr(gw._opener, "open", opener)
    assert getattr(gw, operation)() == {"ok": True}
    req = opener.call_args.args[0]
    assert req.headers.get("X-admin-token") is None
    assert req.unredirected_hdrs.get("X-admin-token") == "fixture-key"
    assert req.host == "127.0.0.1:1"


@pytest.mark.parametrize("status", [400, 404, 409, 502])
def test_status_is_actionable_without_private_error_content(monkeypatch, status):
    gw = transport.Gateway("http://127.0.0.1:1", "fixture")
    fp = io.BytesIO(b'{"error":{"message":"private fixture"}}')
    err = urllib.error.HTTPError(gw.base, status, "private fixture", {}, fp)
    monkeypatch.setattr(gw._opener, "open", Mock(side_effect=err))
    with pytest.raises(transport.GatewayError) as problem:
        gw.admin_state()
    assert problem.value.status == status
    assert str(status) in str(problem.value) and "private" not in str(problem.value)
    assert fp.closed


def test_transport_interruption_remains_offline(monkeypatch):
    gw = transport.Gateway("http://127.0.0.1:1", "fixture")
    monkeypatch.setattr(gw._opener, "open", Mock(side_effect=IncompleteRead(b"fixture", 5)))
    with pytest.raises(transport.GatewayError) as problem:
        gw.admin_state()
    assert problem.value.status == 0 and "fixture" not in str(problem.value)


@pytest.mark.parametrize("action", ["requests", "sendLogs", "state"])
def test_expiry_while_reading_owner_body_skips_all_work(monkeypatch, action):
    async def run():
        clock = SimpleNamespace(now=30.0)
        monkeypatch.setattr(http_panel, "time", SimpleNamespace(monotonic=lambda: clock.now))
        gateway, sender = Mock(requests=Mock(return_value=observations())), AsyncMock()
        async with panel(gateway, sender) as (_, _, post):
            original = web.Request.json

            async def read_then_expire(request, *args, **kwargs):
                data = await original(request, *args, **kwargs)
                clock.now += http_panel.SESSION_SECONDS + 1
                return data

            monkeypatch.setattr(web.Request, "json", read_then_expire)
            assert (await post(action)).status == 404
        gateway.requests.assert_not_called()
        gateway.admin_state.assert_not_called()
        sender.assert_not_awaited()

    asyncio.run(run())


def test_ping_keeps_transport_response_and_claimed_health_separate(monkeypatch):
    gw = transport.Gateway("http://127.0.0.1:1", "fixture")
    def check(response, expected):
        opener = Mock(side_effect=response) if isinstance(response, Exception) else Mock(return_value=io.BytesIO(response))
        monkeypatch.setattr(gw._opener, "open", opener)
        result = gw.gateway_ping()
        assert (result["ok"], result["reachable"], result["status"]) == expected
        assert "private-fixture" not in repr(result)
    check(b'{"broken":"private-fixture"', (None, True, "invalid_response"))
    check(urllib.error.HTTPError(gw.base, 503, "private-fixture", {}, io.BytesIO()), (False, True, "http_error"))
    check(urllib.error.URLError("private-fixture"), (False, False, "unreachable"))


def test_router_health_omits_free_form_provider_errors_and_private_addresses(monkeypatch):
    gw = transport.Gateway("http://127.0.0.1:1", "fixture")
    host = "http://127.0.0.1:1"
    health = {"ok": True,"providers":[{"name":"Local fixture","mode":"plain","healthy":True,
              "base_url":"https://example.net/v1?key=private-fixture","last_reason":"private-fixture"}],
              "supported_modes":["plain",{"detail":"private-fixture"}]}
    models = {"data":[{"id":"local/one"},{"id":{"detail":"private-fixture"}},{"id":"local/one"}]}
    opener = Mock(side_effect=[io.BytesIO(json.dumps(data).encode()) for data in (health, models)])
    monkeypatch.setattr(gw._opener, "open", opener)
    result = gw.router_health(host)
    assert result["ok"] is True and result["models"] == ["local/one"] and result["supported_modes"] == ["plain"]
    assert result["active_providers"] == result["total_providers"] == 1
    assert "private-fixture" not in repr(result)
    assert all(not call.args[0].has_header("X-admin-token") for call in opener.call_args_list)


@pytest.mark.parametrize("endpoint", ["https://example.net/v1?key=private-fixture","https://u:private-fixture@example.net",
                                    "file:///private-fixture","https://example.net#private-fixture",{}])
def test_unusable_diagnostic_destinations_are_not_reflected_or_requested(monkeypatch, endpoint):
    gw = transport.Gateway("http://127.0.0.1:1","fixture")
    gw.admin_state = Mock(return_value={"upstream":"https://example.net/?key=private-fixture"})
    opener=Mock();monkeypatch.setattr(gw._opener,"open",opener)
    result=gw.router_health(endpoint)
    assert (result["ok"],result["reachable"],result["status"],result["url"]) == (None,None,"invalid_configuration","")
    assert result["active_providers"] is None and "private-fixture" not in repr(result)
    opener.assert_not_called()


def test_broken_diagnostic_body_never_becomes_a_healthy_zero(monkeypatch):
    gw=transport.Gateway("http://127.0.0.1:1","fixture")
    samples=[(b'{}', "reachable"),(b'{"n":NaN}',"invalid_response"),(b'{"error":"private-fixture"', "invalid_response")]
    for data,status in samples:
        opener=Mock(side_effect=[io.BytesIO(data),io.BytesIO(b'{}')])
        monkeypatch.setattr(gw._opener,"open",opener)
        result=gw.router_health("http://127.0.0.1:1")
        assert (result["ok"],result["reachable"],result["status"],result["active_providers"])==(None,True,status,None)
        assert "private-fixture" not in repr(result)
