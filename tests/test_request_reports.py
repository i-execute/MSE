import asyncio
import ipaddress
import json
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import pytest
from aiohttp import ClientSession
from aiohttp.test_utils import TestClient, TestServer

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT / "Server"))
from bot import credentials, http_panel, log_export
from bot.client import Gateway, GatewayError
import bot_selftest

ORIGIN = "https://example.net"
KEYS = SimpleNamespace(owner=42,admin_token="adm_test_report",token="12345:"+ "f"*34)
STAMP = "2026-01-03T12:05:00.000Z"


def record(index=1, **rest):
    return {"id":format(index,"024x"), "dumpId":"e"*32, "type":"dump", "at":STAMP, "outcome":"finished",
            "durationMs":7, "status":201, "sizeBytes":325, "peerIp":"192.0.2.10", **rest}


def observations(*rows):
    return {"records":list(rows), "summary":{"observedSince":STAMP, "buckets":[{"start":STAMP,"count":len(rows)}]}}


def test_file_is_bounded_and_masks_networks_without_identifiers_or_content():
    rows=[record(1,body="hidden-fixture",moodleId="privatefixture",origin=ORIGIN,credentials="never-in-report"),
          record(2,peerIp="2001:db8:7300:abcd::1"), record(3,peerIp="not-an-ip"),
          record(4,peerIp="::ffff:192.0.2.10"),record(5,type="unknown"),
          record(6,status=True,durationMs=-1,sizeBytes={},outcome="interrupted")]
    raw=observations(*rows);raw.update({"untrusted":"never-in-report","canSendLogs":True})
    projected=log_export.project(raw)
    assert len(projected["records"])==5 and projected["records"][0]["peerIp"]=="192.0.2.10"
    assert projected["records"][-1]["sizeBytes"] is None and projected["records"][-1]["status"] is None
    content,n=log_export.document(raw);report=json.loads(content)
    assert n==5 and [r["peerNetwork"] for r in report["records"]]==[str(ipaddress.ip_network(("192.0.2.10",24),strict=False)),"2001:db8:7300::/48",None,str(ipaddress.ip_network(("192.0.2.10",24),strict=False)),str(ipaddress.ip_network(("192.0.2.10",24),strict=False))]
    for forbidden in ("192.0.2.10","abcd",ORIGIN,"hidden-fixture","never-in-report","privatefixture","moodleId","dumpId","e"*32,format(1,"024x")):
        assert forbidden.encode() not in content
    file100,count=log_export.document(observations(*[record(i) for i in range(500)]))
    assert count==100 and len(file100)<=96*1024
    assert log_export.document(raw)==log_export.document(raw)


def test_router_client_reads_only_fixed_bounded_params():
    gw=Gateway("http://127.0.0.1:1","adm_test_report")
    with patch.object(gw,"_call") as call:
        gw.requests();gw.requests("100","e"*24)
        assert call.call_args.args==("GET","/admin/requests?limit=100&cursor="+"e"*24)
        for args in [("0",""),("101",""),("1","other"),(False,""),("1","e"*24+"0")]:
            with pytest.raises(ValueError):gw.requests(*args)
        gw.requests("25","","2001:db8::7")
        assert call.call_args.args==("POST","/admin/requests",{"limit":"25","cursor":"","q":"2001:db8::7"})
        for q in ["x"*65, "a\nb", False]:
            with pytest.raises(ValueError):gw.requests("25","",q)
        assert call.call_count==3


@asynccontextmanager
async def panel(gateway,sender,keys=KEYS):
    with patch.object(http_panel,"settings",return_value={"MSE_PUBLIC_URL":ORIGIN}):
        async with TestClient(TestServer(http_panel.create_app(keys,gateway,report_sender=sender))) as client:
            root=credentials.panel_path(keys.admin_token)
            with patch.object(bot_selftest,"TOKEN",keys.token):
                login=await client.post(root+"session",json={"initData":bot_selftest.signed(keys.owner)})
                assert login.status==200
                token=(await login.json())["token"]
            async def post(action,args=None,origin=ORIGIN,bearer=token):
                headers={"Authorization":"Bearer "+bearer} if bearer else {}
                if origin is not None:headers["Origin"]=origin
                return await client.post(root+"api/"+action,json={} if args is None else args,headers=headers)
            yield client,root,post


def test_history_and_explicit_export_have_session_origin_and_fixed_recipient_guards():
    async def run():
        gw=Mock(requests=Mock(return_value=observations(record())))
        sender=AsyncMock()
        async with panel(gw,sender) as (_,__,post):
            for name in ("requests","sendLogs"):
                assert (await post(name,bearer="")).status==404
                assert (await post(name,origin="https://example.org")).status==404
            assert (await post("requests",{"path":"fixture"})).status==400
            assert (await post("sendLogs",{"recipient":"anyone"})).status==400
            assert (await post("sendLogs",origin=None)).status==404
            assert (await post("sendLogs",{"limit":99})).status==400
            assert sender.await_count==0 and gw.requests.call_count==0
            resp=await post("requests");assert resp.status==200
            obj=await resp.json();assert obj["canSendLogs"] is True and obj["records"][0]["peerIp"]=="192.0.2.10"
            resp=await post("sendLogs");assert resp.status==200 and await resp.json()=={"ok":True,"count":1}
            assert sender.await_count==1 and sender.await_args.args[0] is KEYS
            assert b"192.0.2.10" not in sender.await_args.args[1] and b"peerNetwork" in sender.await_args.args[1]
            assert (await post("sendLogs")).status==429 and sender.await_count==1
    asyncio.run(run())


def test_inflight_transfer_does_not_block_status_and_rejects_duplicate():
    async def run():
        started,release=asyncio.Event(),asyncio.Event()
        async def hold(*_):
            started.set();await release.wait()
        sender=AsyncMock(side_effect=hold)
        gw=Mock(requests=Mock(return_value=observations(record())),admin_state=Mock(return_value={"ok":True,"requestTelemetryVersion":1}))
        async with panel(gw,sender) as (_,__,post):
            upload=asyncio.create_task(post("sendLogs"))
            try:
                await asyncio.wait_for(started.wait(),1)
                assert (await post("sendLogs")).status==429
                state=await asyncio.wait_for(post("state"),1);assert await state.json()=={"ok":True,"requestTelemetryVersion":1}
                assert (await asyncio.wait_for(post("requests"),1)).status==200
            finally:
                release.set()
            assert (await upload).status==200 and sender.await_count==1
    asyncio.run(run())


def test_expiry_after_capture_prevents_external_delivery_and_snapshot_leaks(monkeypatch):
    async def run():
        clock=SimpleNamespace(now=30.0)
        monkeypatch.setattr(http_panel,"time",SimpleNamespace(monotonic=lambda:clock.now))
        def expire(*_):
            clock.now+=http_panel.SESSION_SECONDS+1
            return observations(record())
        for action in ("requests","sendLogs"):
            sender=AsyncMock()
            async with panel(Mock(requests=Mock(side_effect=expire)),sender) as (_,__,post):
                resp=await post(action)
                assert resp.status==404 and "192.0.2.10" not in await resp.text()
                sender.assert_not_awaited()
    asyncio.run(run())


@pytest.mark.parametrize(("problem","code","delivery"),[(log_export.DeliveryError(False),502,"rejected"),
                (log_export.DeliveryError(True),504,"unknown"),(asyncio.TimeoutError(),504,"unknown")])
def test_failure_never_claims_success_and_is_not_retried(problem,code,delivery):
    async def run():
        sender=AsyncMock(side_effect=problem)
        async with panel(Mock(requests=Mock(return_value=observations(record()))),sender) as (_,__,post):
            resp=await post("sendLogs");data=await resp.json()
            assert resp.status==code and data["delivery"]==delivery and not data.get("ok")
            assert (await post("sendLogs")).status==429 and sender.await_count==1
    asyncio.run(run())


def test_absent_bot_config_and_unavailable_gateway_never_send():
    async def run():
        sender=AsyncMock()
        async with panel(Mock(requests=Mock(return_value=observations())),sender,SimpleNamespace(owner=42,token="fixture",admin_token="adm_test_report")) as (_,__,post):
            assert (await(await post("requests")).json())["canSendLogs"] is False
            assert (await post("sendLogs")).status==503
        async with panel(Mock(requests=Mock(side_effect=GatewayError("fixture"))),sender) as (_,__,post):
            assert (await post("requests")).status==502
            assert (await post("sendLogs")).status==502
        sender.assert_not_awaited()
    asyncio.run(run())


class Response:
    def __init__(self,status,body):
        self.status=status
        self.body=body if isinstance(body,bytes) else json.dumps(body).encode()
        self.content=self
    async def __aenter__(self):
        return self
    async def __aexit__(self,*_):
        return False
    async def iter_chunked(self,n):
        for i in range(0,len(self.body),n):yield self.body[i:i+n]


def telegram_ack(owner=42,chat_type="private"):
    return {"ok":True,"result":{"message_id":19,"chat":{"type":chat_type,"id":owner},"document":{"file_name":"mse-request-activity.json","file_id":"fixture-document-id"}}}


@pytest.mark.parametrize(("code","body","uncertain"),[(200,telegram_ack(),None),(400,{"ok":False},False),
        (200,{"ok":False},False),(200,telegram_ack(41),True),(200,telegram_ack(chat_type="group"),True),
        (200,{"ok":True,"result":{"message_id":19,"chat":{"type":"private","id":42},"document":{}}},True),
        (200,{"ok":True,"result":{"message_id":19,"chat":{"type":"private","id":42},"document":{"file_id":"fixture","file_name":"different.json"}}},True),
        (500,{},True),(200,b"not JSON",True),(200,b"x"*40000,True),(302,{},True)])
def test_mocked_telegram_receipt_validates_private_owner_and_bounded_ack(code,body,uncertain):
    async def run():
        session=AsyncMock()
        session.__aenter__.return_value=session
        session.post=Mock(return_value=Response(code,body))
        with patch.object(log_export.aiohttp,"ClientSession",return_value=session) as factory:
            if uncertain is None:await log_export.send_document(KEYS,b"{}")
            else:
                with pytest.raises(log_export.DeliveryError) as err:await log_export.send_document(KEYS,b"{}")
                assert err.value.uncertain is uncertain and KEYS.token not in str(err.value)
        assert factory.call_args.kwargs["trust_env"] is False
        url,=session.post.call_args.args
        assert url=="https://api.telegram.org/bot"+KEYS.token+"/sendDocument"
        assert session.post.call_args.kwargs["allow_redirects"] is False
        form=session.post.call_args.kwargs["data"]
        fields={field[0]["name"]:field for field in form._fields}
        assert set(fields)=={"chat_id","protect_content","document"} and fields["chat_id"][2]=="42"
        assert fields["document"][0]["filename"]=="mse-request-activity.json"
    asyncio.run(run())


def test_real_router_to_owner_panel_and_masked_file_only_on_click(tmp_path):
    async def run():
        script = """
        const http = require('node:http');
        const listen = s => new Promise(ok => s.listen(0,'127.0.0.1',ok));
        (async()=>{
          let handle;
          const priv=http.createServer((req,res)=>handle(req,res));
          await listen(priv);process.env.MSE_ADMIN_PORT=String(priv.address().port);
          handle=require('./Server/mse-router').handler;
          const pub=http.createServer(handle);
          await listen(pub);
          console.log(JSON.stringify({port:pub.address().port,admin:priv.address().port}));
        })().catch(()=>process.exit(1));
        """
        proc=await asyncio.create_subprocess_exec("node","-e",script,cwd=ROOT,
            env={"MSE_DATA_DIR":str(tmp_path),"MSE_ADMIN_TOKEN":KEYS.admin_token,"MSE_UPSTREAM_PORT":"1",
                 "MSE_HOST":"127.0.0.1","PATH":os.environ["PATH"],"HOME":str(tmp_path)},
            stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
        try:
            ports=json.loads(await asyncio.wait_for(proc.stdout.readline(),4))
            pub="http://127.0.0.1:"+str(ports["port"])
            gw=Gateway("http://127.0.0.1:"+str(ports["admin"]),KEYS.admin_token)
            key="mse_"+"a"*48
            device={"Authorization":"Bearer "+key,"X-Forwarded-For":"203.0.113.1"}
            data={"type":"debug","dump":{"value":"fixture-body-never-export"}}
            async with ClientSession(trust_env=False) as local:
                assert (await local.post(pub+"/mse/v1/register",json={"key":key,"moodleId":"42","site":ORIGIN})).status==202
                res=await local.post(pub+"/mse/v1/dump",json=data,headers=device);assert res.status==201
                dump_id=(await res.json())["id"]
            sender=AsyncMock()
            async with panel(gw,sender) as (_,__,post):
                assert sender.await_count==0
                raw_state=gw.admin_state()
                state=await(await post("state")).json()
                assert set(state)==set(raw_state)-{"proxy","upstream"}
                assert {k:v for k,v in state.items() if k!="requestActivitySummary"}=={k:v for k,v in raw_state.items() if k not in ("proxy","upstream","requestActivitySummary")}
                assert state["requestTelemetryVersion"]==1 and state["requestActivitySummary"]["kindCounts"]["dump"]==1
                assert "records" not in state["requestActivitySummary"]
                page=await(await post("requests")).json()
                assert len(page["records"])==1 and page["records"][0]["dumpId"]==dump_id
                assert page["records"][0]["peerIp"]=="127.0.0.1"
                assert page["canSendLogs"] is True and sender.await_count==0
                filtered = await(await post("requests",{"q":"DUMP"})).json()
                assert filtered["matchCount"] == 1 and len(filtered["records"])==1
                empty = await(await post("requests",{"q":"fixture-body-never-export"})).json()
                assert empty["matchCount"]==0 and empty["summary"]==page["summary"]
                assert (await post("requests",{"q":"x"*65})).status==400
                reply=await post("sendLogs");assert reply.status==200 and await reply.json()=={"ok":True,"count":1}
                owner,content=sender.await_args.args
                assert owner is KEYS and sender.await_count==1 and str(ipaddress.ip_network(("127.0.0.1",24),strict=False)).encode() in content
                assert all(value.encode() not in content for value in (key,dump_id,"fixture-body-never-export","127.0.0.1","203.0.113.1"))
        finally:
            proc.terminate();await asyncio.wait_for(proc.wait(),3)
    asyncio.run(run())
