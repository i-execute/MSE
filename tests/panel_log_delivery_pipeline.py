import argparse
import asyncio
import json
import ipaddress
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import aiohttp
from aiohttp import web
from aiohttp.test_utils import TestServer
from playwright.async_api import async_playwright,expect

import bot_selftest
from bot import credentials,http_panel,log_export
from bot.client import Gateway
from bot_browser import SDK
from panel_restart_browser import spawn,stop
from test_panel_request_contract import LABELS
from test_request_reports import KEYS


async def seed(pub,http):
    key="mse_"+"7"*48
    async with http.post(pub+"/mse/v1/register",json={"key":key,"moodleId":"42","site":"https://example.net"}) as response:
        assert response.status==202
    for label in LABELS:
        packet={"schema":"mse-diagnostic-2","schema_layer":1,"is_known_layer":True,"qtype":label,
                "counts":{"questions":1,"options":0,"controls":1,"images":0},"activity":{"state":"idle","last_event":"none",
                "http_status":None,"response_bytes":None,"elapsed_ms":None}}
        async with http.post(pub+"/mse/v1/dump",json={"type":"report","dump":packet},headers={"authorization":"Bearer "+key}) as response:
            assert response.status==201


async def verify(engine,browser,gateway,mode,out):
    pause=asyncio.Event(); received=asyncio.Event(); records=[]
    async def accept(request):
        assert request.content_type=="multipart/form-data"
        form=await request.post()
        assert set(form)=={"chat_id","protect_content","document"} and form["chat_id"]==str(KEYS.owner) and form["protect_content"]=="true"
        part=form["document"]
        assert part.filename=="mse-request-activity.json" and part.content_type=="application/json"
        raw=part.file.read()
        content=json.loads(raw)
        assert content["count"]==len(LABELS) and len(content["records"])==len(LABELS)
        for row in content["records"]:
            assert set(row)=={"at","type","outcome","status","durationMs","sizeBytes","peerNetwork"}
            assert row["type"]=="dump" and row["status"]==201 and row["outcome"]=="finished"
            assert row["peerNetwork"]==str(ipaddress.ip_network(("127.0.0.1",24),strict=False)) and row["sizeBytes"]>0
        assert b"127.0.0.1" not in raw and b"moodleId" not in raw and b"dumpId" not in raw
        records.append({"rows":content["count"],"fileBytes":len(raw),"protected":True})
        received.set()
        await asyncio.wait_for(pause.wait(),10)
        if mode=="rejected": return web.json_response({"ok":False},status=403)
        if mode=="unconfirmed": return web.json_response({"ok":True,"result":{}})
        return web.json_response({"ok":True,"result":{"message_id":1,"chat":{"type":"private","id":KEYS.owner},
                    "document":{"file_name":part.filename,"file_id":"local-fixture-file"}}})
    sink_app=web.Application();sink_app.router.add_post("/sendDocument",accept)
    sink=TestServer(sink_app);await sink.start_server(access_log=None)
    class LocalTelegramSession:
        def __init__(self,**kwargs): self.session=aiohttp.ClientSession(**kwargs)
        async def __aenter__(self): await self.session.__aenter__();return self
        async def __aexit__(self,*args): return await self.session.__aexit__(*args)
        def post(self,url,**kwargs):
            assert url=="https://api.telegram.org/bot"+KEYS.token+"/sendDocument"
            assert kwargs.get("allow_redirects") is False
            return self.session.post(sink.make_url("/sendDocument"),**kwargs)
    transport=SimpleNamespace(ClientSession=LocalTelegramSession,FormData=aiohttp.FormData,ClientError=aiohttp.ClientError,ClientTimeout=aiohttp.ClientTimeout)
    panel=TestServer(http_panel.create_app(KEYS,gateway));await panel.start_server(access_log=None)
    origin=str(panel.make_url("/")).rstrip("/");root=origin+credentials.panel_path(KEYS.admin_token)
    width,height=(430,932) if engine=="webkit" else (360,800)
    sdk=SDK.replace("'fixture-init'",json.dumps(bot_selftest.signed(KEYS.owner)))
    ctx=await browser.new_context(viewport={"width":width,"height":height},screen={"width":width,"height":height},
                has_touch=True,is_mobile=True,device_scale_factor=3,reduced_motion="no-preference" if mode=="accepted" else "reduce")
    page=await ctx.new_page(); blocked=[]; errors=[];confirmations=[]
    async def route(req):
        if req.request.url=="https://telegram.org/js/telegram-web-app.js": return await req.fulfill(content_type="text/javascript",body=sdk)
        if req.request.url.startswith(root):return await req.continue_()
        blocked.append(req.request.resource_type);return await req.abort()
    await page.route("**/*",route)
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("dialog",lambda d:confirmations.append(d.type))
    try:
        with patch.object(http_panel,"settings",return_value={"MSE_PUBLIC_URL":origin}),patch.object(log_export,"aiohttp",transport):
            await page.goto(root)
            await expect(page.locator("main h1")).to_have_text("Overview",timeout=20000)
            await page.get_by_role("button",name="View request metadata").click()
            await expect(page.locator(".request-row")).to_have_count(len(LABELS))
            entry=page.get_by_role("button",name="Send logs to bot")
            await entry.click()
            await page.get_by_text("Send request metadata to your bot?",exact=True).wait_for()
            assert not records and not confirmations
            await entry.click()
            await asyncio.wait_for(received.wait(),12)
            pending=page.locator('.requests-view button[aria-busy="true"]')
            await expect(pending).to_be_disabled()
            await expect(pending).to_have_accessible_name("Sending logs…")
            await expect(pending).to_have_attribute("aria-busy","true")
            await expect(page.locator(".delivery-result")).to_be_hidden()
            await expect(pending).to_have_attribute("data-core-wait","control",timeout=3500)
            icon=pending.locator("picture.wait-art img")
            await expect(icon).to_be_visible()
            asset="core.svg" if mode=="accepted" else "core-static.svg"
            await page.wait_for_function("asset=>{const i=document.querySelector('[data-core-wait=control] .wait-mark');return i?.complete&&i.naturalWidth>0&&i.currentSrc.endsWith('/'+asset)}",arg=asset)
            if mode=="accepted":
                await page.screenshot(path=str(out/(engine+"-bot-file-sending.png")),animations="allow")
            pause.set()
            result=page.locator(".delivery-result")
            await expect(result).to_be_visible(timeout=12000)
            msg=await result.inner_text()
            if mode=="accepted":
                assert f"{len(LABELS)} records sent" in msg
                await expect(result).to_have_attribute("data-confirmed","true")
            elif mode=="rejected": assert "reject" in msg.lower() and "not sent" in msg.lower()
            else: assert "not confirmed" in msg.lower() or "unconfirmed" in msg.lower()
            await expect(entry).to_be_enabled()
            assert len(records)==1 and not blocked and not errors and not confirmations
            await result.scroll_into_view_if_needed()
            await page.screenshot(path=str(out/(engine+"-bot-file-"+mode+".png")),animations="disabled")
            return {"mode":mode,"result":msg,"multipartRequests":len(records),"pendingGraphic":asset,**records[0],"jsErrors":errors,"unexpectedRequests":blocked,"dialogs":confirmations}
    finally: pause.set();await ctx.close();await panel.close();await sink.close()


async def run(args):
    with tempfile.TemporaryDirectory() as storage:
        proc,ports=await spawn(storage,{"port":0,"admin":0})
        pub="http://127.0.0.1:"+str(ports["port"])
        gateway=Gateway("http://127.0.0.1:"+str(ports["admin"]),KEYS.admin_token)
        args.out.mkdir(exist_ok=True,parents=True)
        try:
            async with aiohttp.ClientSession(trust_env=False) as http,async_playwright() as pw:
                await seed(pub,http)
                browser=await getattr(pw,args.engine).launch(executable_path=args.browser)
                try:
                    with patch.object(bot_selftest,"TOKEN",KEYS.token):
                        outcomes=[await verify(args.engine,browser,gateway,mode,args.out) for mode in ("accepted","rejected","unconfirmed")]
                finally: await browser.close()
        finally:await stop(proc)
    result={"scope":"Real loopback router + Mini App + multipart file transfer to a simulated Telegram endpoint. No Telegram traffic or physical device.",
            "engine":args.engine,"outcomes":outcomes}
    (args.out/(args.engine+"-bot-file.json")).write_text(json.dumps(result,indent=2))
    print(json.dumps(result),flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--engine",choices=["webkit","chromium"],required=True)
    p.add_argument("--browser",required=True)
    p.add_argument("--out",type=Path,required=True)
    asyncio.run(run(p.parse_args()))
