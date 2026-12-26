import argparse
import asyncio
import json
import os
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from aiohttp import ClientSession, ClientTimeout, TCPConnector
from aiohttp.test_utils import TestServer

import bot_selftest
from bot import credentials, http_panel
from bot.client import Gateway
from panel_restart_browser import spawn, stop, spawn_service, stop_service
from test_panel_request_contract import LABELS
from test_request_reports import KEYS


async def run(args):
    service=getattr(args,"service_entrypoint",False)
    start_process,stop_process=(spawn_service,stop_service) if service else (spawn,stop)
    async with ClientSession(timeout=ClientTimeout(total=8),trust_env=False,connector=TCPConnector(keepalive_timeout=3)) as http:
        with tempfile.TemporaryDirectory() as directory:
            proc,ports=await start_process(directory,{"port":0,"admin":0})
            pub="http://127.0.0.1:"+str(ports["port"])
            gw=Gateway("http://127.0.0.1:"+str(ports["admin"]),KEYS.admin_token)
            panel=TestServer(http_panel.create_app(KEYS,gw))
            await panel.start_server(access_log=None)
            base=str(panel.make_url("/")).rstrip("/")
            root=base+credentials.panel_path(KEYS.admin_token)
            key="mse_"+"d"*48
            device={"Authorization":"Bearer "+key}
            owner=None
            stats={"status":"running","immediateRestartAfterReceipt":service,"clientIdlePoolSeconds":3,"entrypoint":"Server/mse-router.js" if service else "loopback request handler","secondsPlanned":args.seconds,"cycles":0,"epochs":1,"renewals":0,
                "reads":0,"dumpFilesRetained":0,"requestsRetained":0,"maxRouterOpenFiles":0,"peakRouterRssKiB":0,
                "maxRssKiBByEpoch":[],"failures":[],"scope":"real router + panel on loopback; synthetic device and Telegram launch"}
            args.out.parent.mkdir(parents=True,exist_ok=True)
            started=time.monotonic();expiry=0;last=0;seq=0;names=set()
            async def json_call(method,url,status,**kw):
                async with http.request(method,url,**kw) as r:
                    assert r.status==status,(r.status,status)
                    return await r.json()
            def store():
                stats["checkedUtc"]=datetime.now(timezone.utc).isoformat()
                stats["secondsElapsed"]=round(time.monotonic()-started,2)
                stats["labelsSeen"]=sorted(names)
                t=args.out.with_suffix(".tmp")
                t.write_text(json.dumps(stats,indent=2));t.replace(args.out)
            def process_usage():
                d=Path("/proc")/str(proc.pid)
                if d.exists():
                    fd=len(list((d/"fd").iterdir()))
                    rss=int(next(s.split()[1] for s in (d/"status").read_text().splitlines() if s.startswith("VmRSS:")))
                    stats["maxRouterOpenFiles"]=max(stats["maxRouterOpenFiles"],fd)
                    stats["peakRouterRssKiB"]=max(stats["peakRouterRssKiB"],rss)
                    i=stats["epochs"]-1
                    if i==len(stats["maxRssKiBByEpoch"]):stats["maxRssKiBByEpoch"].append(0)
                    stats["maxRssKiBByEpoch"][i]=max(stats["maxRssKiBByEpoch"][i],rss)
            try:
                with patch.object(http_panel,"settings",return_value={"MSE_PUBLIC_URL":base}), patch.object(bot_selftest,"TOKEN",KEYS.token):
                    reg=await json_call("POST",pub+"/mse/v1/register",202,json={"key":key,"moodleId":"42","site":"https://example.net"})
                    snapshot=await asyncio.to_thread(gw.admin_state)
                    await asyncio.to_thread(gw.access_change,"approve",{"device":reg["device"]["deviceId"],"id":"42","site":"https://example.net",
                                                                        "generation":str(snapshot["accessGeneration"])})
                    while time.monotonic()-started<args.seconds or seq==0:
                        if time.monotonic()>=expiry:
                            owner=await json_call("POST",root+"session",200,json={"initData":bot_selftest.signed(KEYS.owner)})
                            expiry=time.monotonic()+870;stats["renewals"]+=1
                        auth={"Authorization":"Bearer "+owner["token"],"Origin":base}
                        if not service and time.monotonic()-started-last>=args.restart_after:
                            await asyncio.sleep(.8)
                            await stop_process(proc);proc,newports=await start_process(directory,ports)
                            assert newports==ports; stats["epochs"]+=1; last=time.monotonic()-started
                        label=LABELS[seq%len(LABELS)]
                        if seq%2:
                            dump={"schema":"mse-diagnostic-2","schema_layer":1,"is_known_layer":True,"qtype":label,
                                  "counts":{"questions":1,"options":seq%7,"controls":1,"images":seq%3},"activity":{
                                      "state":"ready","last_event":"agent","http_status":200,"elapsed_ms":seq%900,"response_bytes":seq%4096}}
                        else:
                            dump={"identity":seq,"question":{"type":label,"text":"fixture-never-returned"},
                                  "protocol":{"qtype":label,"images":list(range(seq%3))},"metadata":{"csrfToken":"fixture-never-returned"}}
                        payload={"type":"report","dump":dump}
                        accepted=await json_call("POST",pub+"/mse/v1/dump",201,headers=device,json=payload)
                        ident=accepted["id"];seq+=1
                        if service and time.monotonic()-started-last>=args.restart_after:
                            await stop_process(proc);proc,newports=await start_process(directory,ports)
                            assert newports==ports; stats["epochs"]+=1; last=time.monotonic()-started
                        async def panel_read(action,body):
                            data=await json_call("POST",root+"api/"+action,200,headers=auth,json=body)
                            stats["reads"]+=1;return data
                        page,detail,state=await asyncio.gather(panel_read("requests",{"limit":"5"}),
                             panel_read("dump",{"id":ident}),panel_read("state",{}))
                        assert "identity" not in detail["dump"] and detail["dump"]["dump"]["qtype"]==label
                        assert detail["dump"]["dump"]["counts"]["images"]==(seq-1)%3
                        assert "fixture-never-returned" not in json.dumps(detail) and "deviceKeyHash" not in detail["dump"]
                        expected=min(seq,500)
                        assert page["matchCount"]==expected and page["records"][0]["dumpId"]==ident
                        assert state["requestActivitySummary"]["kindCounts"]["dump"]==expected
                        assert (seq>500)==page["summary"]["truncated"]
                        dump_files=list((Path(directory)/"dumps").glob("*.json"))
                        assert len(dump_files)==min(seq,100)
                        names.add(label);stats.update({"cycles":seq,"dumpFilesRetained":len(dump_files),"requestsRetained":expected})
                        process_usage();store()
                        await asyncio.sleep(max(0,min(args.interval,args.seconds-(time.monotonic()-started))))
                    assert names==set(LABELS) if seq>=len(LABELS) else len(names)==seq
                    stats["status"]="complete";store()
            except BaseException as e:
                stats["failures"].append(type(e).__name__);stats["status"]="failed"
                stats["routerExitCode"]=proc.returncode
                try:
                    snapshot=await asyncio.to_thread(gw.requests,"5","")
                    stats["journalRowsAtFailure"]=snapshot.get("matchCount")
                    stats["filesAtFailure"]=len(list((Path(directory)/"dumps").glob("*.json")))
                    stats["latestReceiptObserved"]=bool(seq and snapshot.get("records") and snapshot["records"][0].get("dumpId")==ident)
                except Exception: stats["reconciliation"]="unavailable"
                store();raise
            finally:
                await panel.close();await stop_process(proc)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--service-entrypoint",action="store_true")
    p.add_argument("--seconds",type=int,choices=range(3,86401),default=30)
    p.add_argument("--interval",type=float,default=5)
    p.add_argument("--restart-after",type=int,default=300)
    a=p.parse_args()
    if not .05<=a.interval<=60 or not 1<=a.restart_after<=86400:p.error("invalid interval")
    asyncio.run(run(a))
