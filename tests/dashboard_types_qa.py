import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

import bot_browser as fx

ENGINE = os.environ.get('MSE_TEST_BROWSER', 'chromium')
EVIDENCE = Path(os.environ.get('MSE_TYPES_EVIDENCE', '/tmp/mse-types-evidence'))
EVIDENCE.mkdir(exist_ok=True, parents=True)
INVENTORY = json.loads((fx.WEB.parents[1] / 'layer1-question-types.json').read_text())
CORE = INVENTORY['moodle_core_5_3']
ALIASES = [kind for kind in INVENTORY['mse_layer1_declared'] if kind not in CORE]
RESULTS = []
SECRET = 'fixture-sensitive-hash-do-not-render'
SECRET_LINE = 'sesskey=fixture-secret-sess csrf: fixture-secret-csrf deviceKeyHash=fixture-secret-digest https://example.org/page?sesskey=fixture-secret-url&csrfToken=fixture-secret-query&deviceKeyHash=fixture-secret-hash'
SECRET_MARKER = 'fixture-secret-'
LITERAL = '<img src=x onerror=alert(1)> تفاصيل Кириллица'
LONG = 'واجهةОписание🙂' * 180


def screenshot(page, name):
    page.screenshot(path=str(EVIDENCE / f'{ENGINE}-{name}.png'), animations='disabled')


def geometry(page):
    fact = page.evaluate("""() => {
      const outside=[...document.querySelectorAll('main *')].filter(e=>e instanceof HTMLElement&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('.raw-data')).map(e=>({e,r:e.getBoundingClientRect()})).filter(({e,r})=>r.right>innerWidth+1||r.left<-1||(e.scrollWidth>e.clientWidth+2&&getComputedStyle(e).overflowX==='visible')).map(({e})=>e.tagName+'.'+e.className).slice(0,20);
      return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,outside};
    }""")
    assert fact['scrollWidth']<=fact['viewport']+1 and not fact['outside'],fact
    assert not page.locator('dialog,[aria-modal=true],[popover],.toast,.toast-region').count()
    assert page.locator('main img[src=x],main [onerror]').count()==0
    return fact


def summary_value(task, label):
    row=task.get_by_text(label,exact=True).locator('..')
    expect(row).to_have_count(1)
    return row.locator('.row-value').inner_text()


def dump_case(kind, idx):
    rid=f'{idx+1:032x}'
    at=(datetime(2026,1,7,12,tzinfo=timezone.utc)-timedelta(minutes=idx+1)).isoformat().replace('+00:00','Z')
    entry={'id':rid,'type':'report','at':at,'ipSource':'socket-peer','peerIp':'192.0.2.10','requestBytes':2048}
    image_refs=['https://example.org/a.png','https://example.org/b.png'] if kind in {'ddmarker','ddimageortext','multichoice'} else []
    typ=kind
    schema='mse-snif-1';layer=1; page_type=typ; proto_type=typ
    if kind=='null':typ=proto_type=page_type=schema=layer=None;image_refs=None
    elif kind=='page-fallback':typ=page_type='match';proto_type=None;image_refs=None
    elif kind=='conflict':typ=proto_type='match';page_type='essay';image_refs=[]
    elif kind=='xss':typ=proto_type=page_type=LITERAL;image_refs=['https://example.org/a.png',None,'',{},'https://example.org/b.png']
    elif kind=='malformed-type':typ=proto_type=page_type=None;entry['type']={'toString':False}
    elif kind=='long-unicode':typ=proto_type=page_type=LONG
    elif kind=='layer-zero':typ=proto_type=page_type='description';layer=0
    dump={**entry,'deviceKeyHash':SECRET,'dump':{'schema':schema,'schema_layer':layer,'question':{'type':page_type,'text':LITERAL if kind=='xss' else 'Neutral fixture question', 'images':[{'src':'https://example.org/neutral.png','alt':'Fixture'}] if kind=='page-fallback' else None},'protocol':{'qtype':proto_type,'images':image_refs},'diagnostic':SECRET_LINE}}
    if kind=='truncated':dump.pop('dump');dump.update(truncated=True,preview='Truncated neutral fixture');typ=schema=layer=None;image_refs=None
    expected_type=typ if isinstance(typ,str) else 'Not recorded'
    expected_refs=2 if kind=='xss' else 1 if kind=='page-fallback' else 'Not recorded' if image_refs is None else len(image_refs)
    if kind=='long-unicode': expected_type=LONG[:180]
    return entry,dump,expected_type,expected_refs,schema,layer,kind


class TypesFixture(fx.TelemetryFixture):
    def __init__(self):
        super().__init__()
        self.entries=[]
        self.details={}
        self.state['log']=[]
    def respond(self,action,args):
        if action=='dumps':
            assert args=={}
            return {'dumps':self.entries}
        if action=='dump':
            assert set(args)=={'id'} and args['id'] in self.details
            return {'dump':self.details[args['id']]}
        return super().respond(action,args)
    def use_batch(self,batch):
        self.entries=[x[0] for x in batch]+[None,[],{'id':None,'type':'invalid fixture'},{'id':{},'type':'invalid fixture'}]
        self.details={x[0]['id']:x[1] for x in batch}


def dumps_matrix(browser,width,height,zoom=100,subset=False):
    labels=CORE+ALIASES+['plugin-unknown','null','page-fallback','conflict','xss','malformed-type','long-unicode','truncated','layer-zero']
    if subset:labels=['multichoice','ddimageortext','long-unicode','null','xss','conflict']
    cases=[dump_case(kind,i) for i,kind in enumerate(labels)]
    f=TypesFixture()
    with fx.case(browser,f,width=width,height=height) as (page,_):
        expect(page.locator('main h1')).to_have_text('Overview')
        f.sockets[-1].send(json.dumps(f.state))
        page.emulate_media(reduced_motion='reduce')
        page.evaluate(f"document.documentElement.style.fontSize='{zoom}%'")
        fx.tab(page,'Activity')
        for start in range(0,len(cases),10):
            batch=cases[start:start+10];f.use_batch(batch)
            if start:fx.btn(page,'Events').click()
            fx.btn(page,'Dumps').click()
            rows=page.locator('.activity-list .record-row')
            expect(rows).to_have_count(len(batch))
            assert 'Cannot read properties' not in page.locator('main').inner_text()
            assert 'null is not an object' not in page.locator('main').inner_text()
            geometry(page)
            if start==0:screenshot(page,f'{width}-{zoom}-dumps-list')
            for i,(entry,dump,expected_type,expected_refs,schema,layer,kind) in enumerate(batch):
                rows.nth(i).click()
                task=fx.task_page(page)
                expect(task).to_contain_text('Saved entry')
                assert f.calls[-1]==('dump',{'id':entry['id']})
                actual=summary_value(task,'Question type')
                if kind=='long-unicode':assert actual.startswith(expected_type[:60]) and len(actual)<240,actual
                else: assert actual==expected_type,(kind,actual,expected_type)
                assert summary_value(task,'Schema')==(schema or 'Not recorded')
                assert summary_value(task,'Schema layer')==(str(layer) if layer is not None else 'Not recorded')
                assert summary_value(task,'Image references')==str(expected_refs),(kind,expected_refs)
                assert summary_value(task,'Socket peer')=='192.0.2.10'
                assert summary_value(task,'Input size')=='2 KiB'
                if kind=='conflict': assert summary_value(task,'Page question type')=='essay'
                else: assert not task.get_by_text('Page question type',exact=True).count()
                page.evaluate('window.scrollTo(0,0)')
                geometry(page)
                screenshot(page,f'{width}-{zoom}-{kind}-detail')
                task.get_by_text('View raw data',exact=True).click()
                raw=task.locator('pre.raw-data')
                expect(raw).to_be_visible()
                obj=json.loads(raw.inner_text())
                assert obj['deviceKeyHash']=='[redacted]'
                assert SECRET not in task.inner_text() and SECRET_MARKER not in task.inner_text()
                if 'dump' in obj:assert '[redacted]' in obj['dump']['diagnostic']
                if kind=='xss':assert obj['dump']['protocol']['qtype']==LITERAL
                if kind=='truncated':assert obj['truncated'] is True and 'dump' not in obj
                else:assert obj['dump']['protocol']['qtype']==dump['dump']['protocol']['qtype']
                if kind=='xss' or kind=='long-unicode':
                    raw.scroll_into_view_if_needed();geometry(page);screenshot(page,f'{width}-{zoom}-{kind}-raw')
                assert page.locator('main img[src=x],main [onerror]').count()==0
                fx.close(page)
                expect(rows.nth(i)).to_be_focused()
                geometry(page)
                RESULTS.append({'case':'dump detail','width':width,'zoom':zoom,'kind':kind,'type':actual,'imageReferences':expected_refs,'rawLiteral':True,'focusRestored':True})
        assert f.count('dump')==len(cases)
        assert not f.count('sendLogs')


def activity_edges(browser,width,height):
    f=TypesFixture()
    stages=['Sending request','Looking at image','Thinking','Writing answer','Provider error']
    f.state['log']=[{'text':v,'at':f'2026-01-05T10:{i:02d}:00Z','level':'error' if i==4 else 'info'} for i,v in enumerate(stages)] + [None,False,{'text':{'toString':False},'at':None}, {'text':LITERAL+' '+SECRET_LINE+' '+LONG,'at':'2026-01-05T10:06:00Z'}]
    f.responses['log']={'log':[{'text':LITERAL+' '+SECRET_LINE,'at':None},None,'Fixture timeout','Fixture complete',{'text':{'toString':False}}]}
    f.records=[{'id':f'{i+1:024x}','type':kind,'at':f'2026-01-05T10:{i:02d}:00Z','status':status,'outcome':outcome,'durationMs':duration,'sizeBytes':size,'peerIp':peer,'questionType':qtype,'body':'UNPROJECTED-FIXTURE-DATA'} for i,(kind,status,outcome,duration,size,peer,qtype) in enumerate([
        ('agent',200,'finished',500,1024,'2001:db8:14::42','match'),('chat',429,'finished',10,0,'192.0.2.10','essay'),('dump',None,'interrupted',None,None,None,'ddmarker'),('unknown',200,'finished',1,1,'',None)])]+[None]
    f.state['requestActivitySummary']={'observedSince':None,'buckets':[],'kindCounts':{'agent':1,'chat':1,'dump':1},'coverage':{'retentionHours':24,'maxRecords':500}}
    f.responses['requests']={'records':f.records,'nextCursor':None,'summary':f.state['requestActivitySummary'],'coverage':{'retentionHours':24,'maxRecords':500},'canSendLogs':False}
    with fx.case(browser,f,width=width,height=height) as (page,_):
        expect(page.locator('main h1')).to_have_text('Overview');page.emulate_media(reduced_motion='reduce');f.sockets[-1].send(json.dumps(f.state));fx.tab(page,'Activity')
        rows=page.locator('.activity-list .record-row')
        expect(rows).to_have_count(7)
        for val in stages:assert val in page.locator('.activity-list').inner_text()
        geometry(page);screenshot(page,f'{width}-events')
        fx.btn(page,'Errors').click();expect(rows).to_have_count(1);expect(rows.first).to_contain_text('Provider error')
        fx.btn(page,'All').click();expect(rows).to_have_count(7)
        search=page.get_by_role('searchbox',name='Search activity');search.fill('looking at image');expect(rows).to_have_count(1);expect(rows.first).to_contain_text('Looking at image')
        search.fill('');rows.first.click();task=fx.task_page(page);expect(task).to_contain_text('Event details');task.get_by_text('View raw data',exact=True).click();assert LITERAL in task.locator('pre').inner_text() and SECRET_MARKER not in task.inner_text();geometry(page);screenshot(page,f'{width}-event-unicode');fx.close(page)
        fx.btn(page,'Logs').click();expect(rows).to_have_count(4);fx.btn(page,'Errors').click();expect(rows).to_have_count(1);expect(rows.first).to_contain_text('Fixture timeout');geometry(page)
        fx.btn(page,'All').click();expect(rows).to_have_count(4);assert SECRET_MARKER not in page.locator('.activity-list').inner_text();screenshot(page,f'{width}-logs')
        fx.btn(page,'Requests').click();req=page.locator('.request-row');expect(req).to_have_count(3)
        expect(req.nth(0)).to_contain_text('HTTP 200');expect(req.nth(1)).to_contain_text('HTTP 429');expect(req.nth(2)).to_contain_text('No HTTP status');expect(req.nth(2)).to_contain_text('Interrupted')
        expect(req.nth(0)).to_contain_text('2001:db8:14::42');expect(req.nth(1)).to_contain_text('192.0.2.10');expect(req.nth(2)).to_contain_text('Not recorded')
        for private in ('UNPROJECTED-FIXTURE-DATA','ddmarker','essay','match'):
            assert private not in page.locator('.request-list').inner_text()
        geometry(page);screenshot(page,f'{width}-requests')
        filter=page.get_by_role('searchbox',name='Search loaded requests')
        for query,want in [('agent',1),('429',1),('2001:db8',1),('nomatch',0),('',3)]:
            filter.fill(query);expect(req).to_have_count(want);geometry(page)
        assert not f.count('sendLogs')
        RESULTS.append({'case':'activity/request presentation','width':width,'stages':len(stages),'filters':5,'events':7,'logs':4,'requests':3,'unprojectedFieldsHidden':True})


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            for w,h in [(320,568),(390,844),(1280,800)]:
                dumps_matrix(browser,w,h)
                activity_edges(browser,w,h)
            dumps_matrix(browser,320,568,200,True)
        finally:browser.close()
    (EVIDENCE/f'{ENGINE}-types-report.json').write_text(json.dumps(RESULTS,ensure_ascii=False,indent=2))
    print(f'{ENGINE}: {len(RESULTS)} cases, {len(CORE)} core + {len(ALIASES)} aliases; local fixture checks passed')
