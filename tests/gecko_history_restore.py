"""Differentiate Firefox's in-memory history restoration from a normal fresh load."""
import json


def exercise(d,extension,srv,out,requests,wait,png,host_selector):
    m=json.loads((extension/'manifest.json').read_text())
    base=f'http://127.0.0.1:{srv.server_port}'
    def nav(path):d.call('WebDriver:Navigate',url=base+path)
    def observe():
        d.js("""const doc=document;doc.body.dataset.localHistory='attached';
        addEventListener('pagehide',e=>{doc.body.dataset.localHidden=String(e.persisted)});
        addEventListener('pageshow',e=>{doc.body.dataset.localShown=String(e.persisted)});
        """)
    def history():return d.js("const a=document.body.dataset;return [a.localHistory,a.localHidden,a.localShown]")
    def back():d.call('WebDriver:Back')
    def forward():d.call('WebDriver:Forward')
    def shadow():
        hosts=wait(lambda:d.select(host_selector,many=True));assert len(hosts)==1
        return next(iter(d.call('WebDriver:GetShadowRoot',id=next(iter(hosts[0].values()))).values()))
    def choices(sh):
        if not d.select('.pop.in .ans',sh,many=True):d.click(d.select('.pill',sh))
        return wait(lambda:d.select('.pop.in .ans',sh,many=True))
    nav('/mod/quiz/attempt.php?attempt=local-history&memory=eligible')
    observe();nav('/neutral?memory=destination');back()
    bare=history()
    nav('/neutral?memory=destination')
    assert d.call('Addon:Install',path=str(extension),temporary=True)==m['browser_specific_settings']['gecko']['id']
    nav('/neutral?memory=eligible')
    observe();nav('/neutral?memory=destination');back()
    reference=history()
    nav('/mod/quiz/attempt.php?attempt=local-history&memory=eligible')
    observe();sh=shadow();rows=choices(sh)
    d.click(rows[1]);assert wait(lambda:d.js("return document.getElementById('b').checked"))
    d.click(d.select('.pop.in [data-mse=settings-gear]',sh))
    inp=wait(lambda:d.select('.pop.in [data-mse=gateway-url-input]',sh,many=True))[0]
    draft=base+'/local-draft-not-saved'
    d.call('WebDriver:ElementSendKeys',id=next(iter(inp.values())),text=draft)
    nav('/neutral?memory=destination');assert not d.select(host_selector,many=True)
    back()
    observed=history();sh=shadow()
    from_cache=observed==['attached','true','true']
    field=d.select('.pop.in [data-mse=gateway-url-input]',sh,many=True)
    checked=d.js("return document.getElementById('b').checked")
    if from_cache:
        assert checked and len(field)==1 and d.js('return arguments[0].value',field[0])==draft
        d.click(d.select('.pop.in [data-mse=back-btn]',sh))
    rows=choices(sh);d.click(rows[0]);assert wait(lambda:d.js("return document.getElementById('a').checked"))
    png(out/'history-back.png',d.call('WebDriver:TakeScreenshot',full=False))
    forward();assert d.js("return location.pathname")=="/neutral" and not d.select(host_selector,many=True)
    back();sh=shadow();rows=choices(sh)
    d.click(rows[1]);assert wait(lambda:d.js("return document.getElementById('b').checked"))
    assert set(requests)<={'/mod/quiz/attempt.php','/neutral','/favicon.ico'}
    return {'extension':extension.name,'actualInstall':True,'phone':False,'fixture':'local practice','hostOS':'Linux desktop',
        'uninstalledSameQuestionTransitions':bare,'uninstalledSameQuestionRestoredFromMemory':bare==['attached','true','true'],
        'controlPageRestoredFromMemory':reference==['attached','true','true'],'controlTransitions':reference,
        'courseRestoredFromMemory':from_cache,'courseTransitions':observed,'courseKeptManualChoice':checked,
        'restoredGatewayDraft':from_cache and bool(field),'workingManualControlAfterBothReturns':True,'requests':requests}
