import argparse
import asyncio
import json
import os
import socket
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from aiohttp import ClientSession
from aiohttp.test_utils import TestServer
from playwright.async_api import async_playwright, expect

import bot_selftest
from bot import credentials, http_panel
from bot.client import Gateway
from bot_browser import SDK
from test_request_reports import KEYS, ROOT

BOOT = """const http=require('node:http');
const listen=(s,p)=>new Promise((ok,no)=>{s.once('error',no);s.listen(p,'127.0.0.1',ok)});
(async()=>{let handler;
const priv=http.createServer((a,b)=>handler(a,b));await listen(priv,+process.env.PORT_ADMIN);
process.env.MSE_ADMIN_PORT=String(priv.address().port);
handler=require('./Server/mse-router').handler;
const pub=http.createServer(handler);await listen(pub,+process.env.PORT_PUBLIC);
console.log(JSON.stringify({port:pub.address().port,admin:priv.address().port}));})().catch(()=>process.exit(1));"""


async def spawn(directory, ports):
    proc=await asyncio.create_subprocess_exec("node","-e",BOOT,cwd=ROOT,
        env={"PATH":os.environ["PATH"],"HOME":directory,"MSE_DATA_DIR":directory,
             "MSE_ADMIN_TOKEN":KEYS.admin_token,"MSE_UPSTREAM_PORT":"1","MSE_HOST":"127.0.0.1",
             "PORT_PUBLIC":str(ports["port"]),"PORT_ADMIN":str(ports["admin"])},
        stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
    try: return proc,json.loads(await asyncio.wait_for(proc.stdout.readline(),8))
    except BaseException:
        if proc.returncode is None: proc.terminate()
        await proc.wait()
        raise


async def stop(proc):
    if proc.returncode is None:proc.terminate()
    await asyncio.wait_for(proc.wait(),5)



async def spawn_service(directory, ports):
    ports=dict(ports)
    held=[]
    try:
        for name,value in ports.items():
            if value:continue
            listener=socket.socket();held.append(listener)
            listener.bind(("127.0.0.1",0));ports[name]=listener.getsockname()[1]
    finally:
        for listener in held:listener.close()
    proc=await asyncio.create_subprocess_exec("node","Server/mse-router.js",cwd=ROOT,
        env={"PATH":os.environ["PATH"],"HOME":directory,"MSE_DATA_DIR":directory,
             "MSE_ADMIN_TOKEN":KEYS.admin_token,"MSE_UPSTREAM_PORT":"1","MSE_HOST":"127.0.0.1",
             "MSE_PORT":str(ports["port"]),"MSE_ADMIN_PORT":str(ports["admin"])},
        stdout=asyncio.subprocess.DEVNULL,stderr=asyncio.subprocess.DEVNULL)
    try:
        async with ClientSession(trust_env=False) as http:
            for _ in range(150):
                if proc.returncode is not None:break
                try:
                    async with http.get("http://127.0.0.1:"+str(ports["port"])+"/health",timeout=1) as response:
                        if response.status==200:return proc,ports
                except (OSError,asyncio.TimeoutError):pass
                await asyncio.sleep(.035)
        raise RuntimeError("Local service did not become ready")
    except BaseException:
        if proc.returncode is None:proc.kill()
        await proc.wait();raise


async def stop_service(proc):
    if proc.returncode is None:proc.terminate()
    status=await asyncio.wait_for(proc.wait(),10)
    if status!=0:raise RuntimeError(f"Local service stopped with status {status}")

async def run(args):
    service=getattr(args,"service_entrypoint",False)
    start_process,stop_process=(spawn_service,stop_service) if service else (spawn,stop)
    with tempfile.TemporaryDirectory() as directory:
        proc,ports=await start_process(directory,{"port":0,"admin":0})
        pub="http://127.0.0.1:"+str(ports["port"])
        gw=Gateway("http://127.0.0.1:"+str(ports["admin"]),KEYS.admin_token)
        panel=TestServer(http_panel.create_app(KEYS,gw))
        await panel.start_server(access_log=None)
        try:
            origin=str(panel.make_url("/")).rstrip("/")
            root=origin+credentials.panel_path(KEYS.admin_token)
            with patch.object(http_panel,"settings",return_value={"MSE_PUBLIC_URL":origin}), patch.object(bot_selftest,"TOKEN",KEYS.token):
                async with ClientSession(trust_env=False) as http, async_playwright() as pw:
                    async with http.post(pub+"/mse/v1/register",json={"key":"mse_"+"c"*48,"moodleId":"42","site":"https://example.net"}) as response:
                        assert response.status==202
                    browser=await getattr(pw,args.engine).launch(executable_path=args.browser)
                    try:
                        width,height=(430,932) if args.engine=='webkit' else (360,800)
                        ctx=await browser.new_context(viewport={"width":width,"height":height},screen={"width":width,"height":height},
                           device_scale_factor=3,has_touch=True,is_mobile=True,reduced_motion="reduce")
                        page=await ctx.new_page()
                        errors=[];blocked=[];states=[];sockets=[];cycles=[]
                        args.out.mkdir(exist_ok=True,parents=True)
                        page.on("pageerror",lambda e:errors.append(str(e)))
                        sdk=SDK.replace("'fixture-init'",json.dumps(bot_selftest.signed(KEYS.owner))).replace("platform: 'ios'","platform: '"+("ios" if args.engine=="webkit" else "android")+"'")
                        async def route_request(route):
                            if route.request.url=="https://telegram.org/js/telegram-web-app.js":
                                return await route.fulfill(content_type="text/javascript",body=sdk)
                            if route.request.url.startswith(root):return await route.continue_()
                            blocked.append(route.request.resource_type);return await route.abort()
                        def web_socket(ws):
                            sockets.append(ws)
                            def on_frame(payload):
                                if isinstance(payload,str):
                                    obj=json.loads(payload)
                                    states.append("offline" if obj.get("gatewayOffline") else "connected")
                            ws.on("framereceived",on_frame)
                        await page.route("**/*",route_request);page.on("websocket",web_socket)
                        loadStarted=time.monotonic();network=[]
                        def on_response(response):
                            url=response.url
                            if url.startswith(root+"api/") or url==root+"session":
                                network.append({"action":url.split("/")[-1],"status":response.status,"seconds":round(time.monotonic()-loadStarted,3)})
                        page.on("response",on_response)
                        await page.goto(root)
                        marker=page.locator("main .overview-devices .metric").filter(has_text="Pending").locator(".metric-value")
                        offline=page.locator("main h2").filter(has_text="Gateway unavailable")
                        try:
                            await expect(marker).to_have_text("1",timeout=20000 if args.trace_slow else 5000)
                            await expect(marker).to_be_visible()
                        except Exception as exc:
                            state=await page.evaluate("()=>({visibility:document.visibilityState,online:navigator.onLine,appActive:window.Telegram?.WebApp?.isActive,main:document.querySelector('main')?.innerText?.slice(0,200)})")
                            raise RuntimeError(f"Local panel startup: {state}, requests={network}, errors={errors}") from exc
                        firstPaint=round(time.monotonic()-loadStarted,3)
                        for n in range(args.cycles):
                            then=time.monotonic()
                            await stop_process(proc); await expect(offline).to_be_visible(timeout=11000)
                            elapsedOffline=time.monotonic()-then
                            await expect(marker).to_be_hidden()
                            assert states[-1]=="offline"
                            if n==0:await page.screenshot(path=str(args.out/(args.engine+"-gateway-stopped.png")),animations='disabled')
                            then=time.monotonic()
                            proc,newports=await start_process(directory,ports)
                            assert newports==ports
                            late=None
                            try:
                                await expect(marker).to_be_visible(timeout=11000)
                            except AssertionError as exc:
                                try:
                                    direct=await asyncio.to_thread(gw.admin_state)
                                    direct={"read":True,"devices":len(direct.get("devices") or [])}
                                except Exception as error: direct={"read":False,"errorType":type(error).__name__}
                                late={"atSeconds":round(time.monotonic()-then,3),"routerExit":proc.returncode,"websocketFrames":states[-8:],
                                      "dashboardApi":network[-8:],"directAdmin":direct,"jsErrors":errors,
                                      "visibility":await page.evaluate("document.visibilityState")}
                                (args.out/(args.engine+"-late-recovery.json")).write_text(json.dumps(late,indent=2))
                                if not args.trace_slow:raise
                                await expect(marker).to_be_visible(timeout=22000)
                            await expect(marker).to_have_text("1")
                            await expect(offline).to_be_hidden()
                            elapsedOnline=time.monotonic()-then
                            assert states[-1]=="connected"
                            if n==0:await page.screenshot(path=str(args.out/(args.engine+"-gateway-restored.png")),animations='disabled')
                            cycles.append({"cycle":n+1,"secondsUntilOfflineUI":round(elapsedOffline,3),
                                           "secondsUntilRestoredUI":round(elapsedOnline,3),"restoredPendingCount":1,"exceeded11SecondBudget":late is not None})
                        assert len(sockets)==1 and not errors and not blocked
                        assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                        result={"engine":args.engine,"browserVersion":browser.version,"cssPixels":[width,height],"dpr":3,
                                "entrypoint":"Server/mse-router.js" if service else "loopback request handler",
                                "run":"same live browser tab and WebSocket; local router subprocess terminated/relaunched; Telegram SDK/initData fixture",
                                "initialPendingSeconds":firstPaint,"startupRequests":network[:8],"cycles":cycles,"wsFrames":len(states),"wsConnections":len(sockets),"pageErrors":errors,"unexpectedRequests":blocked}
                        (args.out/(args.engine+"-restart.json")).write_text(json.dumps(result,indent=2))
                        print(json.dumps(result),flush=True)
                        await ctx.close()
                    finally:await browser.close()
        finally:
            await panel.close()
            await stop_process(proc)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--engine",choices=["webkit","chromium"],required=True)
    parser.add_argument("--browser",required=True)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--service-entrypoint",action="store_true")
    parser.add_argument("--trace-slow",action="store_true")
    parser.add_argument("--cycles",type=int,choices=range(1,21),default=3)
    asyncio.run(run(parser.parse_args()))
