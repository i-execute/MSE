import asyncio
import json
import os
from copy import deepcopy
from pathlib import Path
from unittest.mock import Mock, patch

from aiohttp.test_utils import TestServer
from playwright.async_api import async_playwright, expect
import bot_selftest
import bot_browser as fx
from bot import credentials, http_panel
from test_request_reports import KEYS


OUT=Path(os.environ.get('MSE_RESUME_EVIDENCE','/tmp/mse-native-resume'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')


async def run():
    ios=ENGINE=='webkit';w,h,dpr=(430,932,3) if ios else (412,915,2.625);state=fx.make_state();calls=[];connections=[];closed=[];frames=[];logins=[];errors=[];outside=[]
    def snapshot():calls.append(1);return deepcopy(state)
    gw=Mock(admin_state=Mock(side_effect=snapshot));server=TestServer(http_panel.create_app(KEYS,gw));await server.start_server();origin=str(server.make_url('/')).rstrip('/');root=origin+credentials.panel_path(KEYS.admin_token)
    def opening(ws):
        connections.append(1);ws.on('close',lambda _:closed.append(1));ws.on('framereceived',lambda frame:frames.append(json.loads(frame).get('model')))
    try:
        with patch.object(http_panel,'settings',return_value={'MSE_PUBLIC_URL':origin}),patch.object(bot_selftest,'TOKEN',KEYS.token):
            async with async_playwright() as pw:
                profile=pw.devices['iPhone 14 Pro Max' if ios else 'Pixel 7'];browser=await getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
                ctx=await browser.new_context(viewport={'width':w,'height':h},device_scale_factor=dpr,is_mobile=True,has_touch=True,user_agent=profile['user_agent'],reduced_motion='reduce')
                p=await ctx.new_page();p.set_default_timeout(12000);p.on('websocket',opening);p.on('response',lambda r:logins.append(r.status) if r.url.endswith('/session') else None);p.on('pageerror',lambda e:errors.append(str(e)))
                async def allow(req):
                    if req.request.url=='https://telegram.org/js/telegram-web-app.js':
                        sdk=fx.SDK.replace("'fixture-init'",json.dumps(bot_selftest.signed(KEYS.owner)))+";Telegram.WebApp.isActive=true;"
                        return await req.fulfill(content_type='application/javascript',body=sdk)
                    if req.request.url.startswith(root):return await req.continue_()
                    outside.append(req.request.resource_type);return await req.abort()
                await p.route('**/*',allow)
                try:
                    await p.goto(root+'#tgWebAppVersion=8.1');await expect(p.locator('#connection')).to_have_attribute('data-state','connected');await p.locator('nav [data-page=gateway]').click();await expect(p.locator('main h1')).to_have_text('Gateway')
                    field=p.locator('input[name=value]').last;await field.fill('27');await field.focus();assert await p.evaluate('!document.hidden')
                    await p.evaluate("Telegram.WebApp.isActive=false;fixtureSdk.emit('deactivated')");await asyncio.sleep(0.7);before=len(calls);state['model']='resumed-model';await asyncio.sleep(7.5);after=len(calls)
                    await p.evaluate("Telegram.WebApp.isActive=true;fixtureSdk.emit('activated')");await expect(p.locator('.active-model')).to_have_text('resumed-model');await expect(p.locator('#connection')).to_have_attribute('data-state','connected');await expect(field).to_be_focused();await expect(field).to_have_value('27')
                    await p.evaluate("fixtureSdk.emit('activated')");await asyncio.sleep(.2)
                    result={'elapsedInactiveSeconds':7.5,'callsBeforeWait':before,'callsDuringWait':after-before,'connections':len(connections),'closuresBeforeTeardown':len(closed),'sessionHTTP':logins,'frames':frames,'draft':await field.input_value(),'errors':errors,'externalDestinations':outside}
                    (OUT/f'{ENGINE}.json').write_text(json.dumps(result,indent=2));assert (after-before,len(connections),len(closed))==(0,2,1) and logins==[200] and frames[-1]=='resumed-model' and not errors and not outside,result
                    print(f'PASS {ENGINE}: actual local aiohttp + WS stopped polling during native minimize; fresh server snapshot, draft kept, no second login')
                finally:await ctx.close();await browser.close()
    finally:await server.close()


if __name__=='__main__':asyncio.run(run())
