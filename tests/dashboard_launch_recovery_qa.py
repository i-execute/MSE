import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import handset, device_profiles, ready


OUT=Path(os.environ.get('MSE_RECOVERY_EVIDENCE','/tmp/mse-launch-recovery'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]


def probe(browser,platform,w,h,dpr):
    with handset(browser,platform,w,h,dpr,hold=True) as (p,f):
        gate=p.locator('#gate');f.expected_console=True;f.failures['state']=(503,'Service unavailable')
        p.wait_for_function("document.querySelector('#gate').dataset.busy==='true'")
        f.held['session'].fulfill(json={'token':fx.SESSION});retry=fx.btn(p,'Try again');expect(retry).to_be_visible()
        del f.failures['state'];f.hold['state']=True
        retry.click();p.wait_for_timeout(225)
        fact={'case':'retry loading view','singleAuth':f.count('session')==1,'oneRead':f.count('state')==2,'busy':gate.get_attribute('data-busy')=='true','retryHidden':not retry.is_visible(),'honestLabel':'Loading dashboard' in gate.inner_text()}
        p.screenshot(path=str(OUT/(ENGINE+'-state-retry.png')),scale='device')
        CHECKS.append(fact);f.held['state'].fulfill(json=f.state);ready(p,f)
        CHECKS.append({'case':'restored owner view','oneMain':p.get_by_role('main').count()==1,'oneTab':p.locator('nav [aria-current=page]').count()==1,'noDuplicateAuth':f.count('session')==1})


def display_focus(browser,platform,w,h,dpr):
    with handset(browser,platform,w,h,dpr,hold=True) as (p,f):
        sw=p.locator('#fullscreen');f.hold['state']=True
        expect(sw).to_be_visible();sw.focus()
        f.held['session'].fulfill(json={'token':fx.SESSION});expect(p.locator('#gate-message')).to_contain_text('Loading dashboard')
        sameGate=sw.evaluate('el=>el===document.activeElement');f.held['state'].fulfill(json=f.state);ready(p,f)
        sameShell=sw.evaluate('el=>el===document.activeElement');CHECKS.append({'case':'focused fullscreen follows gate transition','sameGate':sameGate,'sameShell':sameShell})


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            probe(browser,*profile);display_focus(browser,*profile)
            (OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));assert all(all(v is True for k,v in row.items() if k!='case') for row in CHECKS),CHECKS
            print(f'PASS {ENGINE}: {len(CHECKS)} launch recovery groups')
        finally:browser.close()
