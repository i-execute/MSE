import json
import os
from datetime import datetime,timedelta,timezone
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import device_profiles,handset,ready


OUT=Path(os.environ.get('MSE_FEED_EVIDENCE','/tmp/mse-activity-scroll'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]


def row(i):
    return {'at':(datetime(2026,1,1,12,tzinfo=timezone.utc)+timedelta(seconds=i)).isoformat(),'text':f'Local change {i:03d}'}


def exercise(browser,profile):
    with handset(browser,*profile) as (p,f):
        ready(p,f);f.state['log']=[row(i) for i in range(50)];f.sockets[-1].send(json.dumps(f.state));fx.tab(p,'Activity');records=p.locator('.record-row');expect(records).to_have_count(50)
        watched=p.get_by_role('button',name='Local change 028',exact=False);watched.evaluate('b=>{document.activeElement?.blur();window.scrollBy(0,b.getBoundingClientRect().top-38)}');p.wait_for_timeout(160)
        baseline=watched.bounding_box()['y'];focus=p.evaluate('document.activeElement.tagName');p.screenshot(path=str(OUT/(ENGINE+'-reading-before.png')),scale='device')
        f.state['log']=[row(i) for i in range(5,55)];f.sockets[-1].send(json.dumps(f.state));expect(records.first).to_contain_text('Local change 054');p.wait_for_timeout(160);after=watched.bounding_box()['y']
        p.screenshot(path=str(OUT/(ENGINE+'-reading-after.png')),scale='device')
        CHECKS.append({'case':'five arriving records keep mid-feed reader anchored','pass':abs(after-baseline)<=1.5 and p.evaluate('document.activeElement.tagName')==focus,'beforeY':baseline,'afterY':after})
        p.evaluate('scrollTo(0,0)');f.state['log']=[row(i) for i in range(6,56)];f.sockets[-1].send(json.dumps(f.state));expect(records.first).to_contain_text('Local change 055');CHECKS.append({'case':'at the top new content appears normally','pass':p.evaluate('scrollY')<=1})
        watched.evaluate('b=>{window.scrollBy(0,b.getBoundingClientRect().top-39)}');p.wait_for_timeout(100);f.state['log']=[row(i) for i in range(200,250)];f.sockets[-1].send(json.dumps(f.state));expect(watched).to_have_count(0);expect(records).to_have_count(50)
        CHECKS.append({'case':'purged source does not preserve a false anchor or stale records','pass':records.first.inner_text().startswith('Local change 249')})


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625);exercise(browser,profile);(OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));assert all(c['pass'] for c in CHECKS),CHECKS;print(f'PASS {ENGINE}: {len(CHECKS)} live ledger scroll scenarios')
        finally:browser.close()
