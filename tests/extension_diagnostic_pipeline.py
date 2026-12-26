import argparse
import asyncio
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

from aiohttp import ClientSession
from aiohttp.test_utils import TestServer
from playwright.async_api import async_playwright,expect

import bot_selftest
from bot import credentials,http_panel
from bot.client import Gateway
from bot_browser import SDK
from panel_restart_browser import spawn,stop
from test_request_reports import KEYS,ROOT
from test_panel_request_contract import INVENTORY,LABELS


def packaged_block(source, marker):
    anchor=source.index(marker)
    start=source.rindex(";(function(){\nvar __ssW=window,__msePageWindow=window;\n",0,anchor)
    end="\n})();\n\n})();"
    return source[start:source.index(end,anchor)+len(end)]


async def activate(page, selector, desktop):
    point=await page.evaluate("""q=>{const el=window.__mse.root().querySelector(q);el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      const r=el.getBoundingClientRect(),v=visualViewport;return [(r.x+r.width/2-v.offsetLeft)*v.scale,(r.y+r.height/2-v.offsetTop)*v.scale]}""",selector)
    if desktop: await page.mouse.click(*point)
    else: await page.touchscreen.tap(*point)



def question_fixture(label):
    select='<select><option>List A</option><option>List B</option></select>'
    inputs='<input type="text" value="Private fixture text">'
    checkbox='<input type="checkbox" value="Private fixture answer">'
    radio='<input type="radio" name="choice" value="Private fixture answer">'
    img='<img alt="Private fixture image">'
    controls=options=images=0
    if label=="none":
        return "",dict(questions=0,controls=0,options=0,images=0)
    if label in ("multichoice","calculatedmulti","truefalse"):
        contents=radio*2;controls=options=2
    elif label=="multichoiceset":
        contents=checkbox*3;controls=options=3
    elif label in ("calculated","calculatedsimple","numerical","shortanswer","gapfill"):
        contents=inputs;controls=1
    elif label in ("match","matching","gapselect","randomsamatch"):
        contents=select*2;controls=2;options=4
    elif label=="multianswer":
        contents=select+inputs;controls=2;options=2
    elif label=="essay":
        contents='<textarea>Private fixture text</textarea>';controls=1
    elif label in ("ddmarker","ddimageortext","dragdrop"):
        contents=img*2+'<span draggable="true">Move item</span>';images=2
    elif label in ("ddwtos","ordering"):
        contents='<ul><li draggable="true">Move item</li></ul>'
    elif label in ("description","other"):
        contents='<p>Static local example</p>'
    else: raise ValueError(f"No fixture for {label}")
    css="schoolfixture" if label=="other" else label
    return (f'<section class="que {css}"><div class="qtext">Private fixture question</div>'
           +contents+'<input type="hidden" value="Private fixture control"></section>'),dict(questions=1,controls=controls,options=options,images=images)

async def capture(args,browser,http,storage,pub,root,entry,idx):
    target=entry.split("/")[0].lower()
    desktop=target=="desktop"
    width,height=(1280,800) if desktop else (430,932) if target=="ios" else (360,800)
    dpr=1 if desktop else 3
    ctx=await browser.new_context(viewport={"width":width,"height":height},screen={"width":width,"height":height},
        device_scale_factor=dpr,has_touch=not desktop,is_mobile=not desktop,reduced_motion="reduce")
    page=await ctx.new_page()
    page.set_default_timeout(10000)
    prohibited=[];exceptions=[];wire=[]
    key="mse_"+str(idx+1)*48
    course=pub+"/course/diagnostic-fixture"
    sdk=SDK.replace("'fixture-init'",json.dumps(bot_selftest.signed(KEYS.owner))).replace("platform: 'ios'","platform: '"+target+"'")
    html='''<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Local course</h1><main id="fixture"></main>'''
    async def route(r):
        url=r.request.url
        if url==course and r.request.is_navigation_request():
            return await r.fulfill(content_type="text/html; charset=utf-8",body=html)
        if url=="https://telegram.org/js/telegram-web-app.js":
            return await r.fulfill(content_type="text/javascript",body=sdk)
        if url==pub+"/mse/v1/dump" and r.request.method=="POST":
            wire.append(r.request.post_data_json);return await r.continue_()
        if url.startswith(root) or (url.startswith(pub+"/") and r.request.method in ("GET","OPTIONS")):
            return await r.continue_()
        prohibited.append(r.request.method+" "+r.request.resource_type);return await r.abort()
    await ctx.route("**/*",route)
    try:
        async with http.post(pub+"/mse/v1/register",json={"key":key,"moodleId":str(40+idx),"site":"https://example.net"}) as response:
            assert response.status==202
        page.on("pageerror",lambda e:exceptions.append(str(e)))
        await page.goto(course)
        source=(args.extension_root/entry).read_text()
        await page.add_script_tag(content=packaged_block(source,"function safeDiagnosticSummary(input)"))
        await page.evaluate("([url,key])=>{MSEBridge.setUrl(url);MSEBridge.setKey(key);MSEBridge.setDebugEnabled(false)}",[pub,key])
        await page.add_script_tag(content=packaged_block(source,"var shellCoreArt ="))
        await page.wait_for_function("() => !!window.__mse")
        await page.evaluate("() => window.__mse.route('gateway')")
        await page.wait_for_function("() => !!window.__mse.root().querySelector('[data-mse=debug-mode]')")
        await activate(page,"[data-mse=debug-mode]",desktop)
        await page.wait_for_function("() => !!window.__mse.root().querySelector('[data-mse=report]')")
        assert wire==[]
        owner=await ctx.new_page();owner.on("pageerror",lambda e:exceptions.append(str(e)))
        await owner.goto(root)
        await expect(owner.locator("main h1")).to_have_text("Overview")
        await owner.locator("nav [data-page=activity]").click()
        args.out.mkdir(exist_ok=True,parents=True)
        results=[]
        for label in (["multichoice"] if args.smoke else ["multichoice"]+[x for x in LABELS if x!="multichoice"]+["other","none"]):
            before=len(wire)
            markup, counts=question_fixture(label)
            await page.evaluate("markup=>document.querySelector('#fixture').innerHTML=markup",markup)
            await page.wait_for_function("q=>window.__mse.snifDump().qtype===q",arg=label)
            await page.evaluate("""() => {window.fixtureClick=null;const root=window.__mse.root();
              function onReport(e) {if(e.target.dataset?.mse!=='report')return;root.removeEventListener('click',onReport);
                 window.fixtureClick={trusted:e.isTrusted,type:e.type};queueMicrotask(()=>window.__mse.onDumpQueueChange());}
              root.addEventListener('click',onReport);}""")
            assert len(wire)==before
            try:
                async with page.expect_response(lambda r:r.url==pub+"/mse/v1/dump" and r.request.method=="POST") as pending:
                    await activate(page,"[data-mse=report]",desktop)
                response=await pending.value
            except Exception as exc:
                snapshot=await page.evaluate("""() => {const button=window.__mse.root().querySelector('[data-mse=report]'); return {click:window.fixtureClick,debug:MSEBridge.debugEnabled(),hasKey:!!MSEBridge.key(),hasUrl:!!MSEBridge.url(),label:button?.textContent,queued:MSEBridge.dumpsQueued,net:navigator.connection?.effectiveType,hasDataSaver:navigator.connection?.saveData};}""")
                raise RuntimeError(f"{target}/{label}: {snapshot}; network={prohibited}; pageErrors={exceptions}; sent={len(wire)}") from exc
            receipt=await response.json()
            assert response.status==201 and receipt["ok"] is True
            assert await page.evaluate("window.fixtureClick") == {"trusted":True,"type":"click"}
            await page.wait_for_function("() => window.__mse.root().querySelector('[data-mse=report]')?.textContent==='Sent'")
            if label=="multichoice":
                await page.screenshot(path=str(args.out/(args.engine+"-"+target+"-sent.png")),animations="disabled")
            assert len(wire)==before+1 and wire[-1]["type"]=="report"
            outgoing=wire[-1]["dump"]
            assert outgoing["schema"]=="mse-diagnostic-2" and outgoing["qtype"]==label
            assert outgoing["counts"]==counts and outgoing["is_known_layer"]==(label in INVENTORY["mse_layer1_declared"])
            stored=json.loads((Path(storage)/"dumps"/(receipt["id"]+".json")).read_text())
            assert stored["dump"]==outgoing and "identity" not in stored
            assert "Private fixture" not in json.dumps(stored) and key not in json.dumps(stored)
            await owner.get_by_role("button",name="Dumps",exact=True).click()
            rows=owner.locator(".activity-list .record-row")
            await expect(rows.first).to_be_visible()
            async with owner.expect_response(lambda r:r.url==root+"api/dump") as lookup:
                await rows.first.click()
            result=await (await lookup.value).json()
            assert result["dump"]["id"]==receipt["id"] and result["dump"]["dump"]==outgoing
            task=owner.locator("main > .task-page")
            await expect(task).to_contain_text("mse-diagnostic-2")
            await expect(task).to_contain_text(label)
            if label=="multichoice":
                await owner.screenshot(path=str(args.out/(args.engine+"-"+target+"-owner.png")),animations='disabled')
            await task.get_by_text("View diagnostic fields",exact=True).click()
            raw=json.loads(await task.locator("pre.raw-data").inner_text())
            assert raw==outgoing and not prohibited and not exceptions
            await owner.keyboard.press("Escape")
            await expect(task).to_have_count(0)
            await owner.get_by_role("button",name="Events",exact=True).click()
            results.append({"qtype":label,"counts":counts,"status":response.status})
        return {"sourcePackage":entry,"screen":[width,height],"dpr":dpr,"manualReports":len(wire),"sameFileAndOwnerView":True,
                "cases":results,"pageErrors":exceptions,"unexpectedRequests":prohibited}
    finally:await ctx.close()


async def run(args):
    with tempfile.TemporaryDirectory() as storage:
        proc,ports=await spawn(storage,{"port":0,"admin":0})
        pub="http://127.0.0.1:"+str(ports["port"])
        panel=TestServer(http_panel.create_app(KEYS,Gateway("http://127.0.0.1:"+str(ports["admin"]),KEYS.admin_token)))
        await panel.start_server(access_log=None)
        try:
            origin=str(panel.make_url("/")).rstrip("/")
            root=origin+credentials.panel_path(KEYS.admin_token)
            with patch.object(http_panel,"settings",return_value={"MSE_PUBLIC_URL":origin}),patch.object(bot_selftest,"TOKEN",KEYS.token):
                async with ClientSession(trust_env=False) as http,async_playwright() as pw:
                    browser=await getattr(pw,args.engine).launch(executable_path=args.browser)
                    try:
                        entries=["iOS/mse.user.js"] if args.engine=="webkit" else ["Android/content.js","Desktop/content.js"]
                        records=[await capture(args,browser,http,storage,pub,root,entry,i) for i,entry in enumerate(entries)]
                        report={"engine":args.engine,"browserVersion":browser.version,"cases":records,
                                "scope":"Actual packaged bridge and panel modules injected in browser; real local router POST, on-disk file, authenticated owner Mini App. Synthetic course + Telegram launch; not native extension installation."}
                        (args.out/(args.engine+"-manual.json")).write_text(json.dumps(report,indent=2))
                        print(json.dumps(report),flush=True)
                    finally:await browser.close()
        finally:await panel.close();await stop(proc)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--engine",choices=["webkit","chromium"],required=True)
    p.add_argument("--browser",required=True)
    p.add_argument("--extension-root",type=Path,default=ROOT/"Extensions")
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--smoke",action="store_true")
    asyncio.run(run(p.parse_args()))
