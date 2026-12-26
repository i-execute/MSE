import argparse
import asyncio
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import AsyncMock, patch

from aiohttp import ClientSession
from aiohttp.test_utils import TestServer
from playwright.async_api import async_playwright, expect

import bot_selftest
from bot import credentials, http_panel
from bot.client import Gateway
from bot_browser import SDK
from test_panel_request_contract import LABELS
from test_request_reports import KEYS, ROOT


BOOT = """const http=require('node:http');
const listen=s=>new Promise(ok=>s.listen(0,'127.0.0.1',ok));
(async()=>{let handler;
const priv=http.createServer((a,b)=>handler(a,b)); await listen(priv);
process.env.MSE_ADMIN_PORT=String(priv.address().port);
handler=require('./Server/mse-router').handler;
const pub=http.createServer(handler);await listen(pub);
console.log(JSON.stringify({port:pub.address().port,admin:priv.address().port}));
})().catch(()=>process.exit(1));"""


async def run(args):
    with tempfile.TemporaryDirectory() as storage:
        proc = await asyncio.create_subprocess_exec("node", "-e", BOOT, cwd=ROOT, env={
            "MSE_DATA_DIR": storage, "MSE_ADMIN_TOKEN": KEYS.admin_token, "MSE_UPSTREAM_PORT": "1",
            "MSE_HOST": "127.0.0.1", "PATH": os.environ["PATH"], "HOME": storage,
        }, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        try:
            ports = json.loads(await asyncio.wait_for(proc.stdout.readline(), 4))
            pub = "http://127.0.0.1:" + str(ports["port"])
            gw = Gateway("http://127.0.0.1:" + str(ports["admin"]), KEYS.admin_token)
            sender = AsyncMock()
            panel = TestServer(http_panel.create_app(KEYS, gw, report_sender=sender))
            await panel.start_server(access_log=None)
            try:
                origin = str(panel.make_url("/")).rstrip("/")
                with patch.object(http_panel, "settings", return_value={"MSE_PUBLIC_URL": origin}):
                    async with ClientSession(trust_env=False) as http, async_playwright() as pw:
                        browser = await getattr(pw, args.engine).launch(executable_path=args.browser)
                        try:
                            result = await inspect(args, pub, origin, gw, http, browser)
                            sender.assert_not_awaited()
                        finally:
                            await browser.close()
            finally:
                await panel.close()
        finally:
            proc.terminate()
            await asyncio.wait_for(proc.wait(), 4)
    (args.out / (args.engine + "-measurements.json")).write_text(json.dumps(result, indent=2))
    print(json.dumps({k:len(v) if k == "types" else v for k,v in result.items()}))


async def inspect(args, pub, origin, gateway, http, browser):
    key = "mse_" + "b" * 48
    async with http.post(pub + "/mse/v1/register", json={"key":key, "moodleId":"42","site":"https://example.net"}) as response:
        assert response.status == 202
    with patch.object(bot_selftest, "TOKEN", KEYS.token):
        init_data = bot_selftest.signed(KEYS.owner)
    root = origin + credentials.panel_path(KEYS.admin_token)
    width, height = (430,932) if args.engine == "webkit" else (360,800)
    sdk = SDK.replace("'fixture-init'", json.dumps(init_data)).replace("platform: 'ios'", "platform: '" + ("ios" if args.engine == "webkit" else "android") + "'")
    ctx = await browser.new_context(viewport={"width":width, "height":height}, screen={"width":width, "height":height},
                                    device_scale_factor=3, has_touch=True, is_mobile=True, reduced_motion="reduce")
    args.out.mkdir(exist_ok=True, parents=True)
    data = {"engine": args.engine, "browserVersion": browser.version, "cssPixels":[width,height], "dpr":3,
            "types": [], "pageErrors": [], "unexpectedRequests": [], "ambiguousReturnFocus": 0}
    page = await ctx.new_page()
    page.set_default_timeout(6000)
    page.on("pageerror", lambda error: data["pageErrors"].append(str(error)))
    async def route_request(route):
        url = route.request.url
        if url == "https://telegram.org/js/telegram-web-app.js":
            return await route.fulfill(content_type="text/javascript", body=sdk)
        if url.startswith(root):
            return await route.continue_()
        data["unexpectedRequests"].append(url.split("?")[0])
        return await route.abort()

    await page.route("**/*",route_request)
    await page.goto(root)
    await expect(page.locator("main h1")).to_have_text("Overview")
    await page.locator("nav [data-page=activity]").click()
    ids = {}
    packets=[(label, fmt) for label in LABELS for fmt in ("v2","legacy")]
    for batch_start in range(0,len(packets),7):
        batch=packets[batch_start:batch_start+7]
        fresh=set()
        for i,(label,fmt) in enumerate(batch):
            n=batch_start+i
            images=["https://example.org/fixture.png"] if label in ("ddmarker","ddimageortext","multichoice") else []
            dump={"schema":"mse-diagnostic-2","schema_layer":1,"is_known_layer":True,"qtype":label,
                  "counts":{"questions":1,"options":4,"controls":1,"images":len(images)},
                  "activity":{"state":"ready","last_event":"agent","http_status":200,"elapsed_ms":125,"response_bytes":32}}
            if fmt=="legacy":
                dump={"identity":n,"schema":"mse-snif-1","schema_layer":1,"questions":[{}],
                      "question":{"type":label,"text":"fixture-private-value","controls":[{}]},
                      "protocol":{"qtype":label,"options":[1,2,3,4],"images":images},"metadata":{"csrfToken":"fixture-private-value"}}
            async with http.post(pub+"/mse/v1/dump",json={"type":"report","dump":dump},headers={"Authorization":"Bearer "+key}) as response:
                assert response.status==201
                rid=(await response.json())["id"];ids[rid]=(label,fmt,len(images));fresh.add(rid)
        await page.get_by_role("button",name="Dumps",exact=True).click()
        rows=page.locator(".activity-list .record-row")
        expected=(await asyncio.to_thread(gateway.dumps))["dumps"]
        await expect(rows).to_have_count(len(expected))
        for index,row in enumerate(expected):
            label,fmt,media = ids[row["id"]]
            if row["id"] not in fresh: continue
            async with page.expect_response(lambda r:r.url==root+"api/dump") as hit:
                await rows.nth(index).click()
            response=await hit.value
            assert response.status==200
            envelope=(await response.json())["dump"]
            assert envelope["id"]==row["id"] and "identity" not in envelope and envelope["dump"]["qtype"]==label
            assert envelope["dump"]["counts"]["images"]==media and "metadata" not in envelope["dump"]
            assert "deviceKeyHash" not in envelope and "fixture-private-value" not in json.dumps(envelope)
            task=page.locator("main > .task-page")
            await expect(task).to_contain_text("Saved entry")
            async def get(field):
                return await task.get_by_text(field,exact=True).locator("..").locator(".row-value").inner_text()
            assert await get("Question type")==label
            assert await get("Schema layer")=="1"
            assert await get("Image references")==str(media)
            assert await get("Socket peer")=="127.0.0.1"
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            await page.evaluate("window.scrollTo(0,0)")
            if label in ("ddimageortext","multianswer","description"):
                await page.screenshot(path=str(args.out/(args.engine+"-stored-"+fmt+"-"+label+".png")),animations="disabled")
            await task.get_by_text("View diagnostic fields",exact=True).click()
            content=json.loads(await task.locator("pre.raw-data").inner_text())
            assert content["qtype"]==label and "fixture-private-value" not in json.dumps(content)
            assert not page.url.endswith(row["id"])
            await page.keyboard.press("Escape")
            await expect(task).to_have_count(0)
            focused=await rows.nth(index).evaluate("e => e === document.activeElement")
            data["ambiguousReturnFocus"] += int(not focused)
            data["types"].append({"label":label,"format":fmt,"media":media,"httpStatus":response.status,"returnFocus":focused})
        await page.get_by_role("button",name="Events",exact=True).click()
    assert len(data["types"])==2*len(LABELS)==42 and not data["pageErrors"] and not data["unexpectedRequests"]
    await ctx.close()
    return data


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--engine",choices=["webkit","chromium"],required=True)
    parser.add_argument("--browser",required=True)
    parser.add_argument("--out",type=Path,required=True)
    asyncio.run(run(parser.parse_args()))
