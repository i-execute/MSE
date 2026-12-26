import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import device_profiles, handset, ready


OUT=Path(os.environ.get('MSE_MODEL_NAME_EVIDENCE','/tmp/mse-model-identity'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]
LONG='VeryLongModelIdentifier'+'Abcdefghij'*16


def geometry(p):
    return p.evaluate("""()=>{const title=document.querySelector('.active-model'),primary=document.querySelector('.model-hero>.btn-primary'),dock=document.querySelector('nav');let a=title.getBoundingClientRect(),b=primary.getBoundingClientRect(),n=dock.getBoundingClientRect();return {lines:Math.round(a.height/parseFloat(getComputedStyle(title).lineHeight)),buttonBottom:b.bottom,dockTop:n.top,hit:primary.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)),fullString:title.textContent,width:innerWidth,scrollWidth:document.documentElement.scrollWidth}}""")


def run(browser,platform,w,h,dpr):
    with handset(browser,platform,320,568,dpr) as (p,f):
        ready(p,f);p.evaluate('displayConfirm(true)');f.state['model']=LONG;f.sockets[-1].send(json.dumps(f.state));fx.tab(p,'Gateway');p.evaluate('scrollTo(0,0)');title=p.locator('.active-model');expect(title).to_have_text(LONG)
        fact=geometry(p);shot=OUT/f'{ENGINE}-folded.png';p.screenshot(path=str(shot),scale='device')
        CHECKS.append({'case':'model remains readable in compact panel','pass':fact['lines']<=2 and fact['buttonBottom']<=fact['dockTop'] and fact['hit'] and fact['fullString']==LONG,**fact})
        show=fx.btn(p,'Show full model ID')
        if not show.count():return
        show.focus();show.press('Enter');hide=fx.btn(p,'Hide full model ID');expect(hide).to_be_focused();expect(hide).to_have_attribute('aria-expanded','true');fact=geometry(p)
        CHECKS.append({'case':'inline full model ID via keyboard','pass':fact['lines']>2 and fact['fullString']==LONG and fact['scrollWidth']==fact['width'] and not p.locator('dialog,[popover],.toast').count()})
        f.sockets[-1].send(json.dumps(f.state));expect(hide).to_be_focused();expect(hide).to_have_attribute('aria-expanded','true');hide.press('Space');expect(show).to_be_focused();expect(show).to_have_attribute('aria-expanded','false')
        CHECKS.append({'case':'same stream frame preserves disclosure, keyboard can collapse it','pass':geometry(p)['lines']<=2 and show.get_attribute('aria-controls')==title.get_attribute('id')})
        f.state['model']='s';f.sockets[-1].send(json.dumps(f.state));expect(title).to_have_text('s');expect(show).to_be_hidden();expect(fx.btn(p,'Change model')).to_be_focused()
        CHECKS.append({'case':'changing to short ID restores action focus and hides unnecessary control','pass':True})
        f.state['model']='ModelId0123456789ABCDEFGHIJKLMN';f.sockets[-1].send(json.dumps(f.state));p.evaluate("document.documentElement.style.fontSize='190%' ");p.wait_for_timeout(175);assert title.inner_text()==f.state['model'];expect(show).to_be_visible()
        p.set_viewport_size({'width':1280,'height':800});p.evaluate("document.documentElement.style.fontSize='100%';Telegram.WebApp.viewportStableHeight=innerHeight;Telegram.WebApp.viewportHeight=innerHeight;fixtureSdk.emit('viewportChanged',{isStateStable:true})");expect(show).to_be_hidden();CHECKS.append({'case':'fits after resize without data mutation','pass':geometry(p)['lines']<=2})


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            run(browser,*profile);(OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));assert len(CHECKS)==5 and all(x['pass'] for x in CHECKS),CHECKS
            print(f'PASS {ENGINE}: {len(CHECKS)} long model identity cases')
        finally:browser.close()
