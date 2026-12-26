import asyncio
import json
import mimetypes
import os
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlparse
from zipfile import ZipFile

from test_core_extension_pages import PAGES, build_packages


FIXTURE = """
window.chrome=window.chrome||{};
window.chrome.runtime=window.chrome.runtime||{};
window.q={requests:[],writes:[],deferWrite:false};
chrome.storage={local:{
  get:(keys,done)=>{q.read=done;},
  set:(value,done)=>{q.writes.push({value,done});if(!q.deferWrite)done();}
}};
window.fetch=(url,options={})=>new Promise((resolve,reject)=>{
  q.requests.push({url,signal:options.signal,finish:(ok,model)=>resolve({
    ok,status:ok?200:503,json:async()=>({name:"MSE",model})
  }),badPayload:()=>resolve({ok:true,status:200,json:async()=>null})});
});
"""


async def examine(browser, packages, platform, surface):
    context = await browser.new_context(viewport={"width": 320, "height": 568}, service_workers="block")
    await context.add_init_script(FIXTURE)
    page = await context.new_page()
    errors = []
    unexpected = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    options = surface == "options"
    field = page.locator("#optGatewayUrl" if options else "#gatewayUrl")
    action = page.locator("#btnTest" if options else "#btnCheck")
    live = page.get_by_role("status")
    with ZipFile(packages[platform]) as bundle:
        async def route(req):
            url = urlparse(req.request.url)
            name = url.path.lstrip("/")
            if url.hostname == "extension.example.com" and name == "done.html":
                await req.fulfill(content_type="text/html", body="<!doctype html><title>Closed</title>")
            elif url.hostname == "extension.example.com" and name in bundle.namelist():
                await req.fulfill(content_type=mimetypes.guess_type(name)[0] or "application/octet-stream", body=bundle.read(name))
            else:
                unexpected.append(req.request.url)
                await req.abort()

        await context.route("**/*", route)
        try:
            await page.goto(f"https://extension.example.com/{surface}.html")
            await page.wait_for_function("typeof q.read === 'function'")
            assert await field.is_disabled() and await action.is_disabled()
            await page.wait_for_function("document.querySelector('#coreMotion').srcset.endsWith('core.svg')")
            assert "Loading" in await live.inner_text()
            await page.evaluate("q.read({mse_gateway_url:'https://saved.example.com',mse_auto_solve:false})")
            await page.wait_for_function("document.querySelector('#coreMotion').srcset.endsWith('core-idle.svg')")
            assert await field.input_value() == "https://saved.example.com"
            assert await action.is_enabled()
            if options:
                save = page.locator("#btnSave")
                await page.evaluate("q.deferWrite=true")
                await save.click()
                await page.locator(".core-brand").scroll_into_view_if_needed()
                await page.wait_for_function("document.querySelector('#coreMotion').srcset.endsWith('core.svg')")
                assert await save.is_disabled() and await action.is_disabled()
                assert await field.is_disabled() and "Saving" in await live.inner_text()
                assert await page.evaluate("q.writes.length") == 1
                await page.evaluate("q.writes[0].done();q.deferWrite=false")
                await page.wait_for_function("!document.querySelector('#btnSave').disabled")
                assert "saved successfully" in await live.inner_text()
                assert await page.evaluate("q.writes[0].value.mse_auto_solve") is False
                await page.evaluate("q.deferWrite=true")
                await save.click()
                await page.wait_for_function("q.writes.length === 2")
                await page.evaluate("chrome.runtime.lastError={message:'Fixture storage unavailable'};q.writes[1].done();delete chrome.runtime.lastError;q.deferWrite=false")
                assert "Could not confirm" in await live.inner_text()
                assert await save.is_enabled()
            for bad in ("not-an-address", "https://", "ftp://example.com", "https://example.com/?q=test"):
                await field.fill(bad)
                await action.click()
                assert await page.evaluate("q.requests.length") == 0
                assert await action.is_enabled()
                assert not (await page.locator("#coreMotion").get_attribute("srcset")).endswith("/core.svg")
            await field.fill("https://a.example.com/a/")
            await action.click()
            assert await page.evaluate("q.requests[0].url") == "https://a.example.com/a/health"
            await field.fill("https://b.example.com")
            assert await page.evaluate("q.requests[0].signal.aborted")
            assert await action.is_enabled()
            await action.click()
            await page.evaluate("q.requests[0].finish(true,'OLD')")
            assert await action.is_disabled() and "connection" in await live.inner_text()
            await page.evaluate("q.requests[1].finish(true,'NEW')")
            await page.wait_for_function("!document.querySelector('#btnCheck,#btnTest').disabled")
            assert "Connected" in await live.inner_text()
            if not options:
                assert await page.locator("#modelText").inner_text() == "NEW"
                assert await page.evaluate("q.writes.map(w=>w.value.mse_gateway_url)") == ["https://b.example.com"]
            await field.fill("https://timeout.example.com")
            await action.click()
            await page.wait_for_function("q.requests[2].signal.aborted", timeout=35000)
            assert await action.is_enabled()
            desc = await live.inner_text() if options else await page.locator("#modelText").inner_text()
            assert "30 seconds" in desc
            await page.evaluate("q.requests[2].finish(true,'LATE')")
            assert "Connected" not in await live.inner_text()
            await action.click()
            await page.evaluate("q.requests[3].finish(true,'RECOVERED')")
            await page.wait_for_function("!document.querySelector('#btnCheck,#btnTest').disabled")
            assert "Connected" in await live.inner_text()
            await action.click()
            await page.evaluate("q.requests[4].badPayload()")
            await page.wait_for_function("!document.querySelector('#btnCheck,#btnTest').disabled")
            desc = await live.inner_text() if options else await page.locator("#modelText").inner_text()
            assert "Gateway identity was not confirmed." in desc
            await action.click()
            await page.evaluate("""() => window.addEventListener('pagehide',()=>sessionStorage.setItem('testClosed',JSON.stringify({
              aborted:q.requests[5].signal.aborted,src:document.querySelector('#coreMotion').getAttribute('srcset')
            })),{once:true})""")
            await page.goto("https://extension.example.com/done.html")
            closed = json.loads(await page.evaluate("sessionStorage.getItem('testClosed')"))
            assert closed == {"aborted":True,"src":"icons/core-static.svg"}
            await page.goto(f"https://extension.example.com/{surface}.html")
            await page.wait_for_function("typeof q.read === 'function'")
            await page.wait_for_function("!document.querySelector('input').disabled", timeout=8000)
            assert "saved settings" in (await live.inner_text()).lower()
            assert await action.is_enabled()
            if options:
                assert await page.locator("#btnSave").is_disabled()
            await field.fill("https://typed.example.com")
            await page.evaluate("q.read({mse_gateway_url:'https://stale.example.com'})")
            assert await field.input_value() == "https://typed.example.com"
            if not options:
                await page.evaluate("q.deferWrite=true")
                await field.fill("https://save-a.example.com")
                await action.click()
                await page.evaluate("q.requests[0].finish(true,'SAVE A')")
                await page.wait_for_function("q.writes.length === 1")
                assert await field.is_disabled()
                await page.wait_for_function("!document.querySelector('#btnCheck').disabled", timeout=8000)
                assert "unconfirmed" in await live.inner_text()
                await field.fill("https://save-b.example.com")
                await action.click()
                await page.evaluate("q.requests[1].finish(true,'SAVE B')")
                await page.wait_for_function("document.querySelector('#gatewayUrl').disabled")
                assert await page.evaluate("q.writes.length") == 1
                await page.evaluate("q.writes[0].done()")
                await page.wait_for_function("q.writes.length === 2")
                assert await page.evaluate("q.writes.map(w => w.value.mse_gateway_url)") == ["https://save-a.example.com", "https://save-b.example.com"]
                assert await action.is_disabled()
                await page.evaluate("q.writes[1].done()")
                await page.wait_for_function("!document.querySelector('#btnCheck').disabled")
                assert await live.inner_text() == "Connected"
                assert await page.locator("#modelText").inner_text() == "SAVE B"
            assert not errors, errors
            assert not unexpected, unexpected
        finally:
            await context.close()


async def check_page_order(browser, archive):
    context = await browser.new_context(service_workers="block")
    order = []
    await context.expose_binding("captureSave", lambda _, url: order.append(url))
    await context.add_init_script(FIXTURE + """
      q.deferWrite=true;
      const write=chrome.storage.local.set;
      chrome.storage.local.set=(value,done)=>{captureSave(value.mse_gateway_url);write(value,done);};
    """)
    with ZipFile(archive) as bundle:
        async def route(req):
            url = urlparse(req.request.url)
            name = url.path.lstrip("/")
            if url.hostname != "extension.example.com":
                await req.abort()
            elif name == "done.html":
                await req.fulfill(content_type="text/html", body="<!doctype html><title>Closed</title>")
            elif name in bundle.namelist():
                await req.fulfill(content_type=mimetypes.guess_type(name)[0] or "application/octet-stream", body=bundle.read(name))
            else:
                await req.abort()

        await context.route("**/*", route)
        async def popup():
            page = await context.new_page()
            await page.goto("https://extension.example.com/popup.html")
            await page.wait_for_function("typeof q.read === 'function'")
            await page.evaluate("q.read({})")
            return page
        async def validate(page, label):
            await page.locator("#gatewayUrl").fill("https://" + label + ".example.com")
            await page.locator("#btnCheck").click()
            await page.evaluate("q.requests[q.requests.length-1].finish(true,'Preview')")
            await page.wait_for_function("document.querySelector('#gatewayUrl').disabled")

        try:
            a = await popup()
            b = await popup()
            if not await a.evaluate("!!navigator.locks"):
                return
            await validate(a, "first")
            await a.wait_for_function("q.writes.length === 1")
            await validate(b, "second")
            await b.wait_for_timeout(200)
            assert await b.evaluate("q.writes.length") == 0
            await a.evaluate("q.writes[0].done()")
            await b.wait_for_function("q.writes.length === 1")
            await b.evaluate("q.writes[0].done()")
            await b.wait_for_function("!document.querySelector('#btnCheck').disabled")
            assert order == ["https://first.example.com", "https://second.example.com"]
            await validate(a, "third")
            await a.wait_for_function("q.writes.length === 2")
            await validate(b, "abandoned")
            await b.goto("https://extension.example.com/done.html")
            await a.evaluate("q.writes[1].done()")
            await a.wait_for_function("!document.querySelector('#btnCheck').disabled")
            await a.wait_for_timeout(200)
            assert order == ["https://first.example.com", "https://second.example.com", "https://third.example.com"]
        finally:
            await context.close()


class NativeCoreLifecycle(unittest.IsolatedAsyncioTestCase):
    async def test_real_waits_and_stale_results(self):
        try:
            from playwright.async_api import async_playwright
        except ImportError:
            self.skipTest("Install Playwright to run packaged-surface tests")
        with tempfile.TemporaryDirectory() as temp:
            packages = await asyncio.to_thread(build_packages, Path(temp))
            async with async_playwright() as pw:
                engine = os.environ.get("MSE_CORE_BROWSER", "chromium")
                browser = await getattr(pw, engine).launch(executable_path=os.environ.get("MSE_CORE_BROWSER_BIN"))
                try:
                    await asyncio.gather(check_page_order(browser, packages["Desktop"]), *(examine(browser, packages, platform, name) for platform, name in PAGES))
                finally:
                    await browser.close()


if __name__ == "__main__":
    unittest.main()
