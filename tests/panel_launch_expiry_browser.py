import asyncio
import json
import os
from pathlib import Path
from unittest.mock import Mock, patch

from aiohttp.test_utils import TestServer
from playwright.async_api import async_playwright, expect
import bot_selftest
import bot_browser as fx
from bot import credentials, http_panel
from test_request_reports import KEYS


OUT=Path(os.environ.get('MSE_EXPIRY_EVIDENCE','/tmp/mse-expiry-qa'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')


async def test_page(browser,pw,root,kind,offset):
    ios=ENGINE=='webkit';w,h,dpr=(430,932,3) if ios else (412,915,2.625);profile=pw.devices['iPhone 14 Pro Max' if ios else 'Pixel 7']
    ctx=await browser.new_context(viewport={'width':w,'height':h},screen={'width':w,'height':h},device_scale_factor=dpr,is_mobile=True,has_touch=True,user_agent=profile['user_agent'],reduced_motion='reduce')
    p=await ctx.new_page();p.set_default_timeout(12000);errors=[];blocked=[];logins=[];frames=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('response', lambda r:logins.append(r.status) if r.url.endswith('/session') else None)
    p.on('websocket',lambda ws:ws.on('framereceived',lambda frame:frames.append(1)))
    async def route(req):
        if req.request.url=='https://telegram.org/js/telegram-web-app.js':
            with patch.object(bot_selftest,'TOKEN',KEYS.token):init=bot_selftest.signed(KEYS.owner,offset=offset)
            sdk=fx.SDK.replace("'fixture-init'",json.dumps(init))+";window.closedFromButton=0;Telegram.WebApp.close=()=>{window.closedFromButton++};"
            return await req.fulfill(content_type='application/javascript',body=sdk)
        if req.request.url.startswith(root):return await req.continue_()
        blocked.append(req.request.resource_type);return await req.abort()
    await p.route('**/*',route)
    try:
        await p.goto(root+'#tgWebAppVersion=8.1');gate=p.locator('#gate');retry=p.get_by_role('button',name='Try again');home=p.locator('main h1')
        if kind!='stale-initial':
            await expect(home).to_have_text('Overview');await expect(p.locator('#connection')).to_have_attribute('data-state','connected')
            await expect(gate).to_contain_text('Session expired',timeout=14000)
        else:await expect(gate).to_contain_text('Open',timeout=7000)
        close=p.get_by_role('button',name='Return to bot');realFresh=kind=='early-restart';report={'case':kind,'initialStatus':logins[0],'cleared':await p.locator('main').inner_text()=='','serverFrames':len(frames),'retry':await retry.count()>0,'return':await close.count()>0,'beforeTapClosed':await p.evaluate('closedFromButton')}
        if realFresh:
            if await retry.count():
                await retry.click();await expect(home).to_have_text('Overview');report['reopened']=logins[-1]==200
        elif await close.count():
            await p.screenshot(path=str(OUT/(ENGINE+'-'+kind+'.png')),scale='device');await close.click();report['afterTapClosed']=await p.evaluate('closedFromButton')
        report['requests']=logins;report['pageErrors']=errors;report['unexpectedNetwork']=blocked;return report
    finally:await ctx.close()


async def run():
    gateway=Mock(admin_state=Mock(return_value=fx.make_state()));server=TestServer(http_panel.create_app(KEYS,gateway));await server.start_server();origin=str(server.make_url('/')).rstrip('/');root=origin+credentials.panel_path(KEYS.admin_token)
    try:
        with patch.object(http_panel,'settings',return_value={'MSE_PUBLIC_URL':origin}),patch.object(http_panel,'SESSION_SECONDS',4):
            async with async_playwright() as pw:
                browser=await getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
                try:
                    results=await asyncio.gather(*(test_page(browser,pw,root,k,ofs) for k,ofs in [('natural-window',-896),('early-restart',0),('stale-initial',-902)]))
                    (OUT/(ENGINE+'.json')).write_text(json.dumps(results,indent=2));assert all(not x['pageErrors'] and not x['unexpectedNetwork'] and x['cleared'] and not x['beforeTapClosed'] for x in results),results
                    assert all((x['retry'] and not x['return'] and x.get('reopened') and x['requests']==[200,200]) if x['case']=='early-restart' else (not x['retry'] and x['return'] and x.get('afterTapClosed')==1 and len(x['requests'])==1) for x in results),results
                    print(f'PASS {ENGINE}: 3 actual local HTTP/WS authorization expiry/recovery branches (accelerated server session TTL; synthetic signed owner launch)')
                finally:await browser.close()
    finally:await server.close()


if __name__=='__main__':asyncio.run(run())
