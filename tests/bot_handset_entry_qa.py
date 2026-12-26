import asyncio
import html
import json
import os
import socket
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from telethon import errors, types as tl
import bot_browser as fx
from bot_message_visual import document, render_request
from dashboard_handset_qa import Handset, device_profiles
from test_bot_ui import bot_fixture, roundtrip
from bot.credentials import panel_url


ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
EVIDENCE=Path(os.environ.get('MSE_DASHBOARD_EVIDENCE','/tmp/mse-handset'))
EVIDENCE.mkdir(exist_ok=True,parents=True)


async def controls(tmp):
    url=panel_url({'MSE_PUBLIC_URL':'https://mse-qa.example.ts.net','MSE_ADMIN_TOKEN':'local-ui-test'})
    bot,client,_=bot_fixture(tmp,url)
    await bot.start(SimpleNamespace(is_private=True,sender_id=42))
    rich=roundtrip(client.await_args_list[0].args[0])
    menu=roundtrip(client.await_args_list[1].args[0]).button
    assert isinstance(menu,tl.BotMenuButton)
    client.side_effect=[errors.BotMethodInvalidError(None),None]
    await bot.send('Manage access, models and services.')
    fallback=roundtrip(client.await_args.args[0])
    links=[
        ('rich',rich.rich_message.blocks[-1].buttons[0].type.url,render_request(rich)),
        ('fallback',fallback.reply_markup.rows[0].buttons[0].type.url,render_request(fallback)),
        ('owner-menu',menu.url,'<p>Owner bot menu</p><button type="button">'+html.escape(menu.text)+'</button>')]
    assert all(value==url for _,value,_ in links)
    return links


class Entry(Handset):
    def __init__(self,platform,source,body):
        super().__init__(platform)
        self.source=source
        self.body=body
    def route(self,route):
        url=urlsplit(route.request.url)
        if url.scheme!='http' or url.netloc!=urlsplit(self.source).netloc or url.hostname!='127.0.0.1':
            self.problems.append('Non-loopback HTTP destination');return route.abort()
        policy={"Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://"+url.netloc+"; form-action 'self'; base-uri 'none'"}
        if route.request.url==self.source:return route.fulfill(content_type='text/html',body=self.body,headers=policy)
        if url.path==fx.PREFIX+'fixture-host.js':return route.fulfill(content_type='application/javascript',body=self.sdk_source)
        if url.path==fx.PREFIX:
            source=(fx.WEB/'index.html').read_text()
            official='src="https://telegram.org/js/telegram-web-app.js"'
            assert source.count(official)==1
            return route.fulfill(content_type='text/html',body=source.replace(official,'src="fixture-host.js"'),headers=policy)
        return super().route(route)
    def ws(self,route):
        u=urlsplit(route.url)
        if u.scheme!='ws' or u.netloc!=urlsplit(self.source).netloc or u.hostname!='127.0.0.1':
            self.problems.append('Non-loopback socket destination');return route.close()
        return super().ws(route)



def run():
    with tempfile.TemporaryDirectory() as work:links=asyncio.run(controls(Path(work)))
    result=[]
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as reserved,sync_playwright() as pw:
        reserved.bind(('127.0.0.1',0));origin='http://127.0.0.1:'+str(reserved.getsockname()[1])
        profiles=device_profiles(pw)
        browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            for platform,w,h,dpr in [('ios',430,932,3),('android',412,915,2.625)]:
                for kind,url,rich in links:
                    u=urlsplit(url)
                    assert u.scheme=='https' and u.hostname=='mse-qa.example.ts.net' and not u.query and not u.fragment
                    target=origin+u.path
                    mock=origin+'/fixture/telegram-chat'
                    rich=rich.replace('<button type="button">','<form method="get" action="'+html.escape(target,quote=True)+'"><button type="submit">').replace('</button>','</button></form>')
                    with patch.object(fx,'BASE',origin), patch.object(fx,'PREFIX',u.path):
                        f=Entry(platform,mock,document('Owner / '+kind,rich,'Menu: Dashboard','dark'))
                        ctx=browser.new_context(viewport={'width':w,'height':h},device_scale_factor=dpr,is_mobile=True,has_touch=True,user_agent=profiles[platform],reduced_motion='reduce',service_workers='block',locale='en-US',timezone_id='UTC')
                        try:
                            p=ctx.new_page();p.set_default_timeout(10000);f.attach(p);destinations=[];p.on('request',lambda r:destinations.append(urlsplit(r.url).netloc));p.goto(mock)
                            action='Dashboard' if kind=='owner-menu' else 'Open dashboard'
                            button=p.get_by_role('button',name=action);expect(button).to_be_visible()
                            assert button.bounding_box()['height']>=44
                            before=f'{ENGINE}-{platform}-{kind}-telegram-mock.png'
                            p.screenshot(path=str(EVIDENCE/before),scale='device')
                            button.tap()
                            expect(p.locator('main h1')).to_have_text('Overview')
                            assert urlsplit(p.url).path==u.path and urlsplit(p.url).netloc==urlsplit(origin).netloc and f.count('session')==1
                            assert p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===1")
                            p.evaluate('displayConfirm(true)')
                            f.sockets[-1].send(json.dumps(f.state));expect(p.locator('#connection')).to_have_attribute('data-state','connected')
                            expect(p.locator('#fullscreen')).to_have_accessible_name('Exit fullscreen')
                            assert set(destinations)=={urlsplit(origin).netloc} and not f.problems,(destinations,f.problems)
                            if kind=='rich':
                                p.screenshot(path=str(EVIDENCE/f'{ENGINE}-{platform}-opened-dashboard.png'),scale='device')
                            result.append({'platform':platform,'button':kind,'viewport':[w,h],'dpr':dpr,'screenshot':before,'ownerSession':1,'wireURLVerifiedInMemory':True,'navigationHost':'127.0.0.1','allHTTPHostsLoopback':True,'unexpectedRequests':f.problems})
                        finally:ctx.close()
            (EVIDENCE/f'{ENGINE}-bot-links.json').write_text(json.dumps({'scope':'Serialized target verified in memory; path mapped to loopback for the simulated bot-to-panel handoff. No external SDK, Telegram client, or remote server.','engine':browser.version,'cases':result},indent=2))
            print(f'PASS {ENGINE} {browser.version} {len(result)} serialized TL targets verified in memory, then opened their loopback-mapped Mini App paths')
        finally:browser.close()


if __name__=='__main__':run()
