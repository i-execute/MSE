import json
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import device_profiles, handset, ready


ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
OUT=Path(os.environ.get('MSE_FORM_EVIDENCE','/tmp/mse-form-qa'))
OUT.mkdir(exist_ok=True,parents=True)
RESULT=[]


def report(control, label, later):
    fact=control.evaluate('''input=>{
      const messages=[...input.form.querySelectorAll('[role=alert]')].filter(e=>e.getClientRects().length), ids=(input.getAttribute('aria-describedby')||'').split(/\\s+/);
      return {focused:input===document.activeElement,invalid:input.getAttribute('aria-invalid')==='true',linked:messages.length===1&&Boolean(messages[0].id)&&ids.includes(messages[0].id),inline:messages.length===1,popup:!!document.querySelector('dialog,[popover],.toast,[aria-modal=true]')}
    }''')
    RESULT.append({'case':label,**fact})
    before=control.get_attribute('aria-describedby') or ''
    related=[v for v in before.split() if not v.startswith('field-error-')]
    control.fill(later)
    cleared=control.evaluate("e=>!e.hasAttribute('aria-invalid') && !e.form.querySelector('[role=alert]:not([hidden])')")
    RESULT.append({'case':label+'-editing','cleared':cleared,'hintsPreserved':(control.get_attribute('aria-describedby') or '').split()==related})


def checks(browser,platform,w,h,dpr):
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);fx.tab(p,'Gateway')
        for form,label in zip(p.locator('form').all(),['request quota','dump quota']):
            ctl=form.locator('input');ctl.fill('-5');form.get_by_role('button',name=re.compile('Save')).click();report(ctl,label,'5')
        fx.btn(p,'Replace connection').click();task=fx.task_page(p);base=task.locator('input[name=base]');key=task.locator('input[name=key]')
        base.fill('not a url');fx.btn(task,'Check connection').click();report(base,'gateway base','https://example.org/v1');fx.btn(task,'Check connection').click();report(key,'gateway key','local-fixture-value')
        assert not f.count('previewProvider') and not f.count('quota') and not f.count('dumpQuota')
        f.responses['previewProvider']={'error':'Provider rejected credentials'}
        fx.btn(task,'Check connection').click();alert=task.get_by_role('alert');expect(alert).to_be_visible()
        RESULT.append({'case':'provider rejection','noFalseInvalid':not task.locator('[aria-invalid=true]').count(),'noSecretEcho':'local-fixture-value' not in task.inner_text(),'secretCleared':key.input_value()==''})
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);fx.tab(p,'Gateway');f.sockets[-1].send(json.dumps({'gatewayOffline':True}));expect(p.locator('main')).to_contain_text('Gateway unavailable')
        expect(p.locator('#connection')).to_have_text('Panel connected');f.sockets[-1].send(json.dumps(f.state));expect(fx.btn(p,'Change model')).to_be_visible()
        RESULT.append({'case':'panel transport distinct from gateway','restored':p.locator('#connection').inner_text()=='Panel connected'})
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);fx.tab(p,'Access');p.get_by_role('button',name=re.compile('Account permissions')).click();p.get_by_role('button',name=re.compile('Saved Moodle IDs')).click();fx.btn(p,'Save Moodle ID').click();task=fx.task_page(p);ctl=task.locator('input[name=id]');ctl.fill('abc');fx.btn(task,'Save Moodle ID').click();report(ctl,'saved Moodle ID','12');assert not f.count('allow')
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);f.state=fx.scoped_state();f.sockets[-1].send(json.dumps(f.state));fx.tab(p,'Access');p.get_by_role('button',name=re.compile('Desk B')).click();p.get_by_role('button',name=re.compile('Shared learner')).click();fx.btn(p,'Set time limit').click();task=fx.task_page(p);ctl=task.get_by_role('spinbutton');ctl.fill('25');fx.btn(task,'Review time limit').click();report(ctl,'time limit','1');assert not f.count('temporary')
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);fx.tab(p,'System');fx.btn(p,'Notifications').click();ctl=p.get_by_role('spinbutton');ctl.fill('-3');fx.btn(p,'Save').click();report(ctl,'notification interval','3');assert not f.count('config')
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);fx.tab(p,'System');fx.btn(p,'Credentials').click();p.get_by_role('button',name=re.compile('Bot token')).click();task=fx.task_page(p);ctl=task.locator('input');fx.btn(task,'Replace').click();report(ctl,'credential value','synthetic-test');assert not f.count('config')


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw)
        browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            platform,w,h,dpr=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            checks(browser,platform,w,h,dpr)
            (OUT/(ENGINE+'.json')).write_text(json.dumps(RESULT,indent=2))
            bad=[row['case'] for row in RESULT if any(not v for k,v in row.items() if k not in ('case','popup')) or row.get('popup')]
            assert not bad,bad
            print(f'PASS {ENGINE} {browser.version} {len(RESULT)} form-state checks')
        finally:browser.close()
