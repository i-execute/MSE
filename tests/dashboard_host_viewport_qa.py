import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import handset, device_profiles, ready


OUT=Path(os.environ.get('MSE_HOST_EVIDENCE','/tmp/mse-host-viewport'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]


def host(p,live,stable=None):
    p.evaluate('''([height,stable])=>{const a=Telegram.WebApp;a.viewportHeight=height;if(stable!==null)a.viewportStableHeight=stable;fixtureSdk.emit('viewportChanged',{isStateStable:stable!==null})}''',[live,stable]);p.wait_for_timeout(160)


def rect(p,el):
    return el.evaluate('''e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,visible:!!r.height,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}}''')


def check(browser,profile):
    platform,width,height,dpr=profile
    with handset(browser,*profile) as (p,f):
        ready(p,f);p.evaluate("fixtureSdk.emit('fullscreenFailed',{error:'UNSUPPORTED'})")
        full=rect(p,p.locator('nav'));partial=round(height*0.68)
        host(p,partial-55);moving=rect(p,p.locator('nav'))
        CHECKS.append({'case':'dock holds previously stable edge while sheet moves','pass':abs(moving['bottom']-full['bottom'])<1.5})
        host(p,partial,partial);settled=rect(p,p.locator('nav'))
        screenshot=OUT/f'{ENGINE}-partial-sheet.png';p.screenshot(path=str(screenshot),clip={'x':0,'y':0,'width':width,'height':partial},scale='device')
        CHECKS.append({'case':'all five nav targets in settled visible sheet','pass':abs(settled['bottom']-partial)<1.5 and all(rect(p,b)['bottom']<=partial+1 for b in p.locator('nav button').all()),'dock':settled,'hostHeight':partial})
        fx.tab(p,'Gateway');field=p.locator('input').last;field.focus();p.wait_for_timeout(180)
        CHECKS.append({'case':'focus in already-partial app is not mistaken for keyboard','pass':p.locator('nav').is_visible() and field.evaluate('e=>e===document.activeElement')})
        keyboard=partial-210;host(p,keyboard,keyboard);field_box=rect(p,field)
        CHECKS.append({'case':'native-only keyboard leaves amount field in view','pass':not p.locator('nav').is_visible() and field_box['bottom']<=keyboard-2 and field_box['top']>=0 and field_box['hit'],'field':field_box,'hostHeight':keyboard})
        p.screenshot(path=str(OUT/(ENGINE+'-native-inset-field.png')),clip={'x':0,'y':0,'width':width,'height':keyboard},scale='device')
        host(p,partial,partial)
        CHECKS.append({'case':'same focused field after keyboard closes','pass':p.locator('nav').is_visible() and field.evaluate('e=>e===document.activeElement') and abs(rect(p,p.locator('nav'))['bottom']-partial)<1.5})
        field.evaluate('e=>e.blur()');host(p,height,height)
        CHECKS.append({'case':'dock restored after expansion','pass':abs(rect(p,p.locator('nav'))['bottom']-height)<1.5})


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            check(browser,profile);(OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));assert all(x['pass'] for x in CHECKS),CHECKS
            print(f'PASS {ENGINE}: {len(CHECKS)} Telegram sheet and keyboard geometry cases')
        finally:browser.close()
