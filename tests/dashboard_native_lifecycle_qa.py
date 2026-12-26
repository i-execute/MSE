import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import Handset, device_profiles, ready


OUT=Path(os.environ.get('MSE_LIFECYCLE_EVIDENCE','/tmp/mse-native-lifecycle'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]


def native(page,active):
    page.evaluate("v=>{Telegram.WebApp.isActive=v;fixtureSdk.emit(v?'activated':'deactivated')}",active);page.wait_for_timeout(125)


def run(browser,platform,width,height,dpr,version):
    f=Handset(platform,version)
    ctx=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=dpr,is_mobile=True,has_touch=True,user_agent=device_profiles_map[platform],service_workers='block',reduced_motion='no-preference')
    p=ctx.new_page();p.clock.install();p.set_default_timeout(10000);f.attach(p)
    try:
        p.goto(fx.ENTRY);ready(p,f);p.evaluate('displayConfirm(true)') if version=='8.1' else None
        fx.tab(p,'Gateway');field=p.locator('input').last;field.fill('123');field.focus();expect(field).to_be_focused()
        p.clock.run_for(200);assert p.evaluate('!document.hidden')
        n=len(f.sockets);reads=f.count('state');auth=f.count('session');closed=[];f.sockets[-1].on_close(lambda code,reason:closed.append(code));native(p,False)
        inactive=p.evaluate("({actualVisible:!document.hidden,animatedHeader:!!document.querySelector('.brand-slot picture')})")
        CHECKS.append({'case':'native minimize '+version,'pass':inactive['actualVisible'] and (bool(closed) and not inactive['animatedHeader'] if version=='8.1' else not closed),'closed':list(closed),**inactive})
        p.evaluate("window.dispatchEvent(new Event('online'))");p.clock.fast_forward(35000);p.wait_for_timeout(100)
        CHECKS.append({'case':'no background request/reconnect '+version,'pass':len(f.sockets)==n and f.count('state')==reads})
        native(p,True);p.wait_for_timeout(200)
        if version=='8.1' and len(f.sockets)>n:f.sockets[-1].send(json.dumps(f.state))
        if version=='8.1':
            CHECKS.append({'case':'resume genuinely reconnects and refreshes once','pass':len(f.sockets)==n+1 and f.count('state')==reads+1 and f.count('session')==auth,'sockets':len(f.sockets),'reads':f.count('state')})
            native(p,True);CHECKS.append({'case':'duplicate activation does not repeat boot','pass':len(f.sockets)==n+1 and p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===1")})
        CHECKS.append({'case':'maintains pending user edit '+version,'pass':field.input_value()=='123' and field.evaluate('e=>e===document.activeElement')})
        if version=='8.1':
            native(p,False);p.clock.fast_forward(901000);expect(p.locator('#gate')).to_be_visible();native(p,True)
            CHECKS.append({'case':'background session expires without implicit auth','pass':not p.locator('main input').count() and f.count('session')==auth})
    finally:ctx.close()


def initially_inactive(browser,platform,width,height,dpr):
    f=Handset(platform);f.sdk_source+=';Telegram.WebApp.isActive=false;'
    ctx=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=dpr,is_mobile=True,has_touch=True,user_agent=device_profiles_map[platform],service_workers='block')
    p=ctx.new_page();p.set_default_timeout(10000);f.attach(p)
    try:
        p.goto(fx.ENTRY);expect(p.locator('main h1')).to_have_text('Overview');p.wait_for_timeout(100)
        CHECKS.append({'case':'background launch defers fullscreen and socket','pass':not f.sockets and p.evaluate("!displayCalls.includes('requestFullscreen')")})
        native(p,True);p.wait_for_function("displayCalls.includes('requestFullscreen')");assert len(f.sockets)==1
        f.sockets[-1].send(json.dumps(f.state));p.evaluate('displayConfirm(true)');p.locator('#fullscreen').click();p.evaluate('displayConfirm(false)')
        native(p,False);native(p,True)
        CHECKS.append({'case':'first activation only, never re-enters after manual exit','pass':p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===1") and len(f.sockets)==2 and f.count('session')==1})
    finally:ctx.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles_map=device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            for version in ['8.1','7.7']:run(browser,*profile,version)
            initially_inactive(browser,*profile)
            (OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));assert all(x['pass'] for x in CHECKS),CHECKS
            print(f'PASS {ENGINE}: {len(CHECKS)} Telegram minimize/resume checks')
        finally:browser.close()
