import argparse
import asyncio
import json
import tempfile
import time
from pathlib import Path

from aiohttp import ClientSession,ClientTimeout,ClientConnectionError,TCPConnector

from panel_restart_browser import spawn_service,stop_service
from bot.client import Gateway
from test_request_reports import KEYS


async def run(args):
    with tempfile.TemporaryDirectory() as directory:
        proc,ports=await spawn_service(directory,{"port":0,"admin":0})
        pub="http://127.0.0.1:"+str(ports["port"])
        gateway=Gateway("http://127.0.0.1:"+str(ports["admin"]),KEYS.admin_token)
        async def sample(index,idle,pool):
            key="mse_"+str(index)*48
            trace={"clientPoolSeconds":pool,"idleSeconds":idle,"confirmed":[],"unconfirmed":0,"attempts":0,"errors":[]}
            async with ClientSession(timeout=ClientTimeout(total=7),connector=TCPConnector(keepalive_timeout=pool),trust_env=False) as http:
                async with http.post(pub+"/mse/v1/register",json={"key":key,"moodleId":str(40+index),"site":"https://example.net"}) as response:
                    assert response.status==202;identity=(await response.json())["device"]["deviceId"]
                previous=0
                for _ in range(args.rounds):
                    if previous: await asyncio.sleep(max(0,previous+idle-time.monotonic()))
                    trace["attempts"]+=1
                    try:
                        async with http.post(pub+"/mse/v1/dump",json={"type":"report","dump":{"question":{"type":"description"}}},headers={"authorization":"Bearer "+key}) as response:
                            assert response.status==201
                            trace["confirmed"].append((await response.json())["id"])
                            trace["serverKeepAliveHeader"]=response.headers.get("Keep-Alive")
                    except ClientConnectionError as err:
                        trace["unconfirmed"]+=1;trace["errors"].append(type(err).__name__)
                    previous=time.monotonic()
            return identity,trace
        try:
            samples=await asyncio.gather(*(sample(i+1,delay,timeout) for i,(delay,timeout) in enumerate(
                [(5.95,15),(5.99,15),(5.995,15),(6,15),(6.005,15),(6.02,15),(6.0,3)])))
            files=[json.loads(p.read_text()) for p in (Path(directory)/"dumps").glob("*.json")]
            batch=await asyncio.to_thread(gateway.requests,"100","")
            assert not batch["nextCursor"] and len(batch["records"])==len(files)
            reports=[]
            for identity,tr in samples:
                saved={f["id"] for f in files if f["deviceId"]==identity}
                confirmed=set(tr.pop("confirmed"))
                assert confirmed<=saved and len(saved)<=tr["attempts"]
                tr.update({"confirmed":len(confirmed),"persisted":len(saved),"persistedWithoutReceipt":len(saved-confirmed)})
                if tr["clientPoolSeconds"]==3:assert tr["unconfirmed"]==0
                reports.append(tr)
            result={"scope":"Synthetic loopback client at the advertised idle-lifetime boundary; no automatic retry and no external traffic.",
                    "cases":reports}
            args.out.write_text(json.dumps(result,indent=2));print(json.dumps(result),flush=True)
        finally:await stop_service(proc)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--rounds",type=int,choices=range(3,14),default=10)
    asyncio.run(run(p.parse_args()))
