import asyncio
import copy
import json
from pathlib import Path
from unittest.mock import AsyncMock, Mock

import pytest
from aiohttp import WSMsgType

from test_request_reports import ORIGIN, STAMP, observations, panel, record
from bot.client import GatewayError

INVENTORY = json.loads((Path(__file__).resolve().parents[1] / "Server/layer1-question-types.json").read_text())
LABELS = sorted(set(INVENTORY["moodle_core_5_3"] + INVENTORY["mse_layer1_declared"]))
COVERAGE = {"maxRecords": 500, "retentionHours": 24, "scope": "observed-since-update", "ipSource": "socket-peer"}


def test_state_summary_read_is_bounded_and_nonmutating_over_http_and_websocket():
    async def run():
        raw = {
            "version": "fixture",
            "model": "neutral/model",
            "requestTelemetryVersion": 1,
            "requestTelemetrySearchVersion": 1,
            "upstream": "fixture-upstream",
            "proxy": "fixture-proxy",
            "credential": "fixture-root-credential",
            "requestActivitySummary": {
                "records": [{"question": "fixture-summary-content", "questionType": t} for t in LABELS],
                "kindCounts": {"agent": len(LABELS), "chat": True, "dump": -1, "questionType": LABELS},
                "observedSince": STAMP,
                "truncated": False,
                "buckets": [{"start": STAMP, "count": 1, "questionType": LABELS}, {"start": None, "count": 7}],
                "coverage": {"maxRecords": 500, "retentionHours": 24, "credential": "fixture-coverage-secret"},
            },
        }
        original = copy.deepcopy(raw)
        sender = AsyncMock()
        async with panel(Mock(admin_state=Mock(return_value=raw)), sender) as (client, root, post):
            resp = await post("state")
            assert resp.status == 200
            value = await resp.json()
            assert value["requestActivitySummary"] == {
                "kindCounts": {"agent": len(LABELS), "chat": None, "dump": None},
                "observedSince": STAMP,
                "truncated": False,
                "buckets": [{"start": STAMP, "count": 1}],
                "coverage": COVERAGE,
            }
            assert raw == original
            assert not set(value) & {"upstream", "proxy", "credential"}
            token = resp.request_info.headers["Authorization"].removeprefix("Bearer ")
            async with client.ws_connect(root + "updates", origin=ORIGIN) as ws:
                await ws.send_str(token)
                assert await ws.receive_json(timeout=2) == value
            assert raw == original
            sender.assert_not_awaited()
    asyncio.run(run())


def test_each_question_label_remains_outside_observation_ledger_and_export():
    async def run():
        rows = [record(i + 1, type="agent", outcome="interrupted" if i % 2 else "finished",
                       questionType=label, question="fixture-private-question", image={"private": label},
                       status=201 if i % 2 else 200) for i, label in enumerate(LABELS)]
        rows += [record(80 + i, type=label) for i, label in enumerate(LABELS)]
        rows += [None, [], record(150, id=None), record(151, at=None), record(152, outcome={})]
        raw = observations(*rows)
        sender = AsyncMock()
        async with panel(Mock(requests=Mock(return_value=raw)), sender) as (_, _, post):
            response = await post("requests")
            assert response.status == 200
            data = await response.json()
            assert len(data["records"]) == len(LABELS) == 21
            for index, row in enumerate(data["records"]):
                assert set(row) == {"id", "at", "type", "outcome", "status", "durationMs", "sizeBytes", "peerIp", "dumpId"}
                assert row["status"] == (None if index % 2 else 200)
                assert row["dumpId"] is None
            exported = await post("sendLogs")
            assert exported.status == 200 and await exported.json() == {"ok": True, "count": len(LABELS)}
            content = sender.await_args.args[1]
            assert all(label.encode() not in content for label in LABELS)
            assert b"fixture-private-question" not in content and b"questionType" not in content
            assert b"192.0.2.10" not in content
            assert (await post("sendLogs")).status == 429
            sender.assert_awaited_once()
    asyncio.run(run())


@pytest.mark.parametrize("bad", [None, [], {"records": None}, {"records": {}}])
def test_malformed_gateway_history_is_unavailable_not_invalid_owner_parameters(bad):
    async def run():
        sender = AsyncMock()
        async with panel(Mock(requests=Mock(return_value=bad)), sender) as (_, _, post):
            resp = await post("requests")
            assert resp.status == 502
            assert "error" in await resp.json()
            assert (await post("sendLogs")).status == 502
            sender.assert_not_awaited()
    asyncio.run(run())


def test_missing_summary_hides_unobserved_history_and_invalid_json_state_fails_closed():
    async def run():
        values = Mock(side_effect=[
            {"requestTelemetryVersion": 1, "requestActivitySummary": None},
            {"requestTelemetryVersion": 1, "model": float("nan")},
            {"requestTelemetryVersion": 1, "model": float("inf")},
            {"requestTelemetryVersion": 1, "model": "fixture-restored"},
        ])
        async with panel(Mock(admin_state=values), AsyncMock()) as (client, root, post):
            response = await post("state")
            assert response.status == 200
            state = await response.json()
            assert state.get("requestActivitySummary") is None
            assert (await post("state")).status == 502
            token = response.request_info.headers["Authorization"].removeprefix("Bearer ")
            async with client.ws_connect(root + "updates", origin=ORIGIN) as ws:
                await ws.send_str(token)
                frame = await ws.receive(timeout=2)
                assert (frame.type, frame.data) == (WSMsgType.CLOSE, 1011)
            async with client.ws_connect(root + "updates", origin=ORIGIN) as ws:
                await ws.send_str(token)
                assert await ws.receive_json(timeout=2) == {"requestTelemetryVersion": 1, "model": "fixture-restored"}
    asyncio.run(run())


@pytest.mark.parametrize("epoch", ["legacy", "access", "current"])
def test_known_router_state_preserves_compatibility_and_offline(epoch):
    async def run():
        raw = {
            "version": "fixture",
            "backend": "tailscale",
            "publicUrl": None,
            "upstream": "fixture-upstream",
            "providerBase": None,
            "proxy": "fixture-proxy",
            "model": "neutral/model",
            "models": ["neutral/model"],
            "modelsCount": 1,
            "modelsSource": "fixture",
            "quota": 0,
            "dumpQuota": 0,
            "allow": [{"moodleId": "42", "name": "Preview", "added": STAMP}],
            "devices": [{"deviceId": "fixture-device", "status": "active", "accounts": [], "requests": 0}],
            "log": [{"at": STAMP, "text": "Neutral update <b>Пример</b>"}],
        }
        if epoch != "legacy":
            raw.update(accessPolicyVersion=2, accessGeneration=0)
        if epoch == "current":
            raw.update(requestTelemetryVersion=1, requestTelemetrySearchVersion=1,
                       requestActivitySummary={
                           "coverage": COVERAGE, "observedSince": STAMP,
                           "buckets": [{"start": STAMP, "count": 0}], "truncated": False,
                           "kindCounts": {"agent": 0, "chat": 0, "dump": 0},
                       })
        original = copy.deepcopy(raw)
        expected = {key: value for key, value in raw.items() if key not in ("proxy", "upstream")}
        gateway = Mock(admin_state=Mock(side_effect=[raw, raw, GatewayError("offline fixture")]))
        async with panel(gateway, AsyncMock()) as (client, root, post):
            response = await post("state")
            assert response.status == 200 and await response.json() == expected
            assert response.headers["X-Content-Type-Options"] == "nosniff"
            token = response.request_info.headers["Authorization"].removeprefix("Bearer ")
            async with client.ws_connect(root + "updates", origin=ORIGIN) as ws:
                await ws.send_str(token)
                assert await ws.receive_json(timeout=2) == expected
            offline = await post("state")
            assert offline.status == 200 and await offline.json() == {"gatewayOffline": True}
        assert raw == original
    asyncio.run(run())


def test_snapshot_nested_projection_preserves_public_fields_on_both_transports():
    async def run():
        extra = {"futurePrivateField": "fixture-private-value"}
        allow = {"moodleId":"42","name":"Fixture","added":STAMP,**extra}
        account = {"moodleId":"42","site":"https://example.org","status":"active","at":STAMP,**extra}
        device = {"deviceId":"mse-0000000000000001","deviceName":"Fixture","accounts":[account],**extra}
        event = {"at":STAMP,"text":"Fixture event",**extra}
        values = {"allow":[allow],"devices":[device],"models":["fixture/model", extra],
                  "log":[event,"Older event",None], "model":"fixture/model",**extra}
        untouched = copy.deepcopy(values)
        async with panel(Mock(admin_state=Mock(return_value=values)), AsyncMock()) as (client, root, post):
            response = await post("state")
            assert response.status == 200
            projected = await response.json()
            assert projected["allow"] == [{"moodleId":"42","name":"Fixture","added":STAMP}]
            assert projected["devices"][0]["accounts"] == [{"moodleId":"42","site":"https://example.org","status":"active","at":STAMP}]
            assert projected["devices"][0]["deviceName"] == "Fixture"
            assert projected["models"] == ["fixture/model"] and projected["log"] == [{"at":STAMP,"text":"Fixture event"},"Older event"]
            assert "fixture-private-value" not in json.dumps(projected)
            token = response.request_info.headers["Authorization"].removeprefix("Bearer ")
            async with client.ws_connect(root+"updates", origin=ORIGIN) as ws:
                await ws.send_str(token)
                assert await ws.receive_json(timeout=2) == projected
            assert values == untouched
    asyncio.run(run())


def test_unobserved_permission_collections_are_not_empty_inventories():
    from bot.dashboard import project_state
    state = project_state({"devices":{}, "allow":[None],"log":{},"model":{"value":"fixture"}})
    assert state == {"devices":None,"allow":None,"log":None,"model":None}
