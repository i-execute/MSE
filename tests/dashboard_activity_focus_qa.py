import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import device_profiles, handset, ready


OUT=Path(os.environ.get('MSE_ACTIVITY_FOCUS_EVIDENCE','/tmp/mse-activity-focus'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]


def check(browser,profile,duplicate_time,stable,removed=False):
    with handset(browser,*profile) as (p,f):
        ready(p,f);a='2026-01-05T12:15:01Z';b=a if duplicate_time else '2026-01-05T12:15:45Z'
        f.state['log']=[{'at':a,'text':'Repeated event','detail':'First record'},{'at':b,'text':'Repeated event','detail':'Second record'}]
        if stable:
            for i,item in enumerate(f.state['log']):item['id']=f'sample-{i}'
        f.sockets[-1].send(json.dumps(f.state));fx.tab(p,'Activity');rows=p.locator('.record-row');expect(rows).to_have_count(2)
        origin=rows.nth(1);label=origin.get_attribute('aria-label');assert label==rows.first.get_attribute('aria-label')
        origin.click();task=fx.task_page(p);task.get_by_text('View raw data',exact=True).click();before=json.loads(task.locator('pre').inner_text())['detail']
        if removed:f.state['log']=[item for item in f.state['log'] if item['detail']!=before]
        f.state['log'].append({'at':'2026-01-05T13:00:00Z','text':'New record'});f.sockets[-1].send(json.dumps(f.state));p.wait_for_timeout(160);fx.close(p);expect(rows).to_have_count(2 if removed else 3)
        restored=p.locator('.record-row:focus');was=restored.count()==1
        after=None
        if was:
            restored.press('Enter');task=fx.task_page(p);task.get_by_text('View raw data',exact=True).click();after=json.loads(task.locator('pre').inner_text())['detail']
        CHECKS.append({'identicalTimestamp':duplicate_time,'withID':stable,'removed':removed,'correctFocus':(not was if removed else was and before==after)})

if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            for stable in [False,True]:
                for duplicate_time in [False,True]:check(browser,profile,duplicate_time,stable)
                check(browser,profile,True,stable,removed=True)
            (OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));assert all(c['correctFocus'] for c in CHECKS),CHECKS
            print(f'PASS {ENGINE}: {len(CHECKS)} same-label live event focus checks')
        finally:browser.close()
