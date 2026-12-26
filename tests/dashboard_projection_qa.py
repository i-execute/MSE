import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import device_profiles, handset, ready
from dashboard_types_qa import CORE, ALIASES, summary_value


OUT=Path(os.environ.get('MSE_PROJECTION_EVIDENCE','/tmp/mse-projection-qa'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]
MARKER='not-in-projected-diagnostic'


def matrix(browser,profile):
    with handset(browser,*profile) as (p,f):
        ready(p,f);fx.tab(p,'Activity')
        cases=[(kind,'mse-diagnostic-2') for kind in CORE+ALIASES+['other','none']]+[(kind,'mse-diagnostic-legacy-summary') for kind in ['multichoice',None]]+[(MARKER,'mse-diagnostic-2')]
        for start in range(0,len(cases),8):
            batch=cases[start:start+8];entries=[{'id':f'{start+i+1:032x}','type':'Diagnostic','at':f'2026-01-05T12:{58-i:02}:00Z','ipSource':'socket-peer','peerIp':'192.0.2.10','requestBytes':2048} for i in range(len(batch))]
            f.responses['dumps']={'dumps':entries}
            if start:fx.btn(p,'Events').click()
            fx.btn(p,'Dumps').click();rows=p.locator('.activity-list .record-row');expect(rows).to_have_count(len(batch))
            for i,(kind,version) in enumerate(batch):
                legacy=version.endswith('legacy-summary');malformed=kind==MARKER;cnt=None if kind is None else 0 if kind=='none' else 2
                data={'schema':version,'schema_layer':None if kind is None else 1,'is_known_layer':None if kind is None else not malformed,'qtype':kind,'counts':{'questions':0 if not cnt else 1,'options':cnt,'controls':cnt,'images':cnt},'question':{'type':'legacy-should-not-win','text':MARKER},'protocol':{'qtype':'covert-fallback','images':[MARKER]*5},'unused':MARKER}
                if not legacy:data['activity']={'state':'busy','last_event':'agent','http_status':200,'elapsed_ms':400,'response_bytes':1000,'nonDiagnostic':MARKER}
                if malformed:data['activity']={'state':MARKER,'last_event':MARKER,'http_status':900,'elapsed_ms':-1,'response_bytes':30000000};data['counts']={'questions':-1,'options':True,'controls':4097,'images':'3'}
                f.responses['dump']={'dump':{**entries[i],'unexpectedEnvelope':MARKER,'dump':data}}
                rows.nth(i).click();task=fx.task_page(p);want=kind if kind and not malformed else 'Not recorded'
                assert summary_value(task,'Question type')==want,(kind,version,summary_value(task,'Question type'))
                assert summary_value(task,'Schema')==version
                assert summary_value(task,'Image references')==(str(cnt) if cnt is not None and not malformed else 'Not recorded')
                assert not task.get_by_text('Page question type',exact=True).count()
                if kind=='ddimageortext':p.screenshot(path=str(OUT/(ENGINE+'-image-diagnostic.png')),scale='device')
                task.get_by_text('View diagnostic fields',exact=True).click();raw=task.locator('pre');expect(raw).to_be_visible();value=json.loads(raw.inner_text());assert MARKER not in task.inner_text() and 'covert-fallback' not in task.inner_text() and 'legacy-should-not-win' not in task.inner_text()
                assert value['schema']==version and value['qtype']==(None if malformed else kind) and value['counts']['images']==(None if malformed else cnt)
                if legacy:assert 'activity' not in value
                elif malformed:assert all(v is None for v in value['activity'].values()) and all(v is None for v in value['counts'].values())
                else:assert value['activity']=={'state':'busy','last_event':'agent','http_status':200,'elapsed_ms':400,'response_bytes':1000}
                assert not set(value)-{'schema','schema_layer','is_known_layer','qtype','counts','activity'}
                fx.close(p);expect(rows.nth(i)).to_be_focused();CHECKS.append({'type':kind if not malformed else 'invalid','schema':version,'rawAllowlisted':True,'returnedFocus':True})


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            matrix(browser,profile);(OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));print(f'PASS {ENGINE}: {len(CHECKS)} projected records')
        finally:browser.close()
