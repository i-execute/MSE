import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import Handset, device_profiles, ready


OUT=Path(os.environ.get('MSE_BRIDGE_EVIDENCE','/tmp/mse-bridge-qa'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]


class DelayedSdk(Handset):
    def route(self,route):
        if urlsplit(route.request.url).hostname=='telegram.org':
            self.script=route;self.seen=getattr(self,'seen',0)+1;return
        return super().route(route)


def late(browser,profile,standalone=False):
    platform,w,h,dpr=profile; f=DelayedSdk(platform);f.hold['session']=True
    ctx=browser.new_context(viewport={'width':w,'height':h},device_scale_factor=dpr,is_mobile=True,has_touch=True,reduced_motion='reduce')
    p=ctx.new_page();p.set_default_timeout(5000);f.attach(p)
    try:
        url=fx.ENTRY if standalone else fx.ENTRY+'#tgWebAppPlatform='+platform+'&tgWebAppVersion=8.1';p.goto(url,wait_until='commit');p.wait_for_function("document.readyState!=='loading' && !!document.querySelector('#gate-message')")
        p.wait_for_timeout(450)
        status=p.locator('#gate-message').inner_text(); js=p.evaluate("!!document.querySelector('#fullscreen svg')");before=f.count('session')
        CHECKS.append({'case':'independent startup '+('ordinary' if standalone else 'Telegram'),'localModuleReady':js,'noUntrustedLogin':before==0,'truthfulMessage':('Telegram bot' in status if standalone else 'Telegram' in status and 'Telegram bot' not in status)})
        if standalone:
            f.script.fulfill(content_type='application/javascript',body='');expect(p.locator('#gate-message')).to_contain_text('Telegram bot');CHECKS.append({'case':'ordinary blocked SDK','stillNoOwnerRequest':not f.calls});return
        f.script.fulfill(content_type='application/javascript',body=f.sdk_source)
        expect(p.locator('#gate-message')).to_contain_text('Checking access');f.held['session'].fulfill(json={'token':fx.SESSION});ready(p,f)
        p.wait_for_function("document.querySelector('#gate').hidden && !document.querySelector('main').hidden")
        CHECKS.append({'case':'genuine late init','oneLogin':f.count('session')==1,'oneFullscreen':p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===1")})
    finally:ctx.close()


def broken_or_slow(browser,profile,mode):
    platform,w,h,dpr=profile; f=DelayedSdk(platform);f.expected_console=True;ctx=browser.new_context(viewport={'width':w,'height':h},device_scale_factor=dpr,is_mobile=True,has_touch=True,reduced_motion='reduce')
    p=ctx.new_page();p.set_default_timeout(5000);f.attach(p)
    try:
        p.goto(fx.ENTRY+'#tgWebAppVersion=8.1',wait_until='commit');expect(p.locator('#gate-message')).to_contain_text('Connecting to Telegram')
        expect(p.locator('#fullscreen')).to_be_hidden()
        if mode=='empty':
            f.script.fulfill(content_type='application/javascript',body=f.sdk_source+";Telegram.WebApp.initData=''");expect(p.locator('#gate-message')).to_contain_text('Telegram bot')
            CHECKS.append({'case':'empty init after host signal','noOwnerRequest':not f.calls,'noNativeFullscreen':p.evaluate('displayCalls.length===0')});return
        if mode=='failure':f.script.abort()
        expect(p.locator('#gate-message')).to_contain_text('Telegram hasn’t connected',timeout=8500)
        retry=fx.btn(p,'Try again');expect(retry).to_be_visible()
        if mode=='failure':p.screenshot(path=str(OUT/(ENGINE+'-'+mode+'.png')),scale='device')
        assert not f.calls
        if mode=='failure':
            with p.expect_navigation(wait_until='commit'): retry.click(no_wait_after=True)
            expect(p.locator('#gate-message')).to_contain_text('Connecting to Telegram');assert f.seen==2
        f.script.fulfill(content_type='application/javascript',body=f.sdk_source);ready(p,f)
        CHECKS.append({'case':'recover '+mode,'exactScriptRequests':f.seen==(2 if mode=='failure' else 1),'oneLogin':f.count('session')==1,'oneFullscreen':p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===1")})
    finally:ctx.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            late(browser,profile);late(browser,profile,True)
            for mode in ['empty','failure','slow']:broken_or_slow(browser,profile,mode)
            (OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));assert all(all(value is True for key,value in row.items() if key!='case') for row in CHECKS),CHECKS
            print(f'PASS {ENGINE}: {len(CHECKS)} bridge timing checks')
        finally:browser.close()
