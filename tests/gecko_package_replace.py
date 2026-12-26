"""Observe same-ID replacement using only disposable native Firefox and loopback data."""
import json


def exercise(d,old,new,srv,out,requests,wait,png,host_selector,toolbar):
    def manifest(folder):
        return json.loads((folder/'manifest.json').read_text())
    oldm,newm=manifest(old),manifest(new)
    key='browser_specific_settings'
    extension_id=oldm[key]['gecko']['id']
    assert extension_id==newm[key]['gecko']['id']
    assert d.call('Addon:Install',path=str(old),temporary=True)==extension_id
    target=f'http://127.0.0.1:{srv.server_port}'
    d.call('WebDriver:Navigate',url=target+'/mod/quiz/attempt.php?attempt=local-package-change')
    practice=d.call('WebDriver:GetWindowHandle')
    def hosts():
        return d.select(host_selector+':not([data-local-sentinel])',many=True)
    def root(host):
        return next(iter(d.call('WebDriver:GetShadowRoot',id=next(iter(host.values()))).values()))
    def style():
        return d.js("return getComputedStyle(document.querySelector('#page-style-probe .row')).display")
    oldhost=wait(hosts)[0]
    shadow=root(oldhost)
    d.click(d.select('.pill',shadow))
    wait(lambda:d.select('.pop.in .ans',shadow,many=True))
    d.click(d.select('.ans',shadow))
    assert d.js("return document.querySelector('#a').checked")
    oldstyle=style()
    marked=d.attr(oldhost,'data-mse-shell-owner')==extension_id
    d.js("""const h=arguments[0],owner=arguments[1];
    for(const mode of ['unmarked','other-owner','with-content','different-style']){
      const n=document.createElement('div');n.dataset.localSentinel=mode;
      n.setAttribute('style',h.getAttribute('style'));
      if(mode==='other-owner')n.setAttribute('data-mse-shell-owner','other-local-fixture');
      if(mode==='with-content'||mode==='different-style')n.setAttribute('data-mse-shell-owner',owner);
      if(mode==='with-content')n.appendChild(document.createElement('span'));
      if(mode==='different-style')n.style.outlineStyle='none';
      document.body.appendChild(n);
    }""",oldhost,extension_id)
    p=out/'before';p.mkdir()
    _,popup_url=toolbar(d,extension_id,p)
    second=d.call('WebDriver:NewWindow',type='tab')['handle']
    d.call('WebDriver:SwitchToWindow',handle=second)
    d.call('WebDriver:Navigate',url=popup_url)
    field=d.select('#gatewayUrl')
    d.call('WebDriver:ElementSendKeys',id=next(iter(field.values())),text=target)
    d.click(d.select('#btnCheck'))
    wait(lambda:d.text(d.select('#statusText'))=='Connected')
    d.call('WebDriver:Refresh')
    wait(lambda:d.js("return document.getElementById('gatewayUrl').value")==target)
    d.call('WebDriver:CloseWindow');d.call('WebDriver:SwitchToWindow',handle=practice)
    assert d.call('Addon:Install',path=str(new),temporary=True)==extension_id
    d.call('WebDriver:ExecuteAsyncScript',script="const done=arguments[arguments.length-1];requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(done,150)));",args=[],newSandbox=True)
    inplace={'hostCount':len(hosts()),'hostStyle':style(),'statePreserved':d.js("return document.querySelector('#a').checked")}
    assert inplace['statePreserved'] and d.js("return document.querySelectorAll('[data-local-sentinel]').length")==4
    if marked:assert inplace['hostCount']==1
    observations=[]
    for h in hosts():
        sh=root(h)
        choices=d.select('.pop.in .ans',sh,many=True)
        was_open=bool(choices)
        if marked and not choices:
            d.click(d.select('.pill',sh))
            choices=wait(lambda:d.select('.pop.in .ans',sh,many=True))
        if len(choices)==2:
            d.click(choices[1])
            try: wait(lambda:d.js("return document.querySelector('#b').checked"),.75)
            except AssertionError: pass
        observations.append({'wasOpen':was_open,'choicesExercised':len(choices),'manualSecondApplied':d.js("return document.querySelector('#b').checked")})
    if marked:assert len(observations)==1 and observations[0]['manualSecondApplied']
    inplace['widgets']=observations
    inplace['unrelatedHostSentinelsPreserved']=4
    inplace['baselineShellMarked']=marked
    png(out/'tab-kept-open.png',d.call('WebDriver:TakeScreenshot',full=False))
    d.call('WebDriver:Refresh')
    host=wait(hosts)[0]
    assert len(hosts())==1
    sh=root(host)
    d.click(d.select('.pill',sh))
    choices=wait(lambda:d.select('.pop.in .ans',sh,many=True))
    assert len(choices)==2
    d.click(choices[1]);assert wait(lambda:d.js("return document.querySelector('#b').checked"))
    assert style()=='grid'
    png(out/'tab-after-reload.png',d.call('WebDriver:TakeScreenshot',full=False))
    after=out/'after';after.mkdir()
    _,new_url=toolbar(d,extension_id,after)
    d.call('WebDriver:Navigate',url=new_url)
    assert wait(lambda:d.js("return document.getElementById('gatewayUrl').value"))==target
    assert target in d.js("return document.getElementById('gatewayUrl').value")
    assert set(requests)<={'/mod/quiz/attempt.php','/health','/favicon.ico'} and requests.count('/health')==1
    return {'extension':new.name,'fixture':'local practice','hostOS':'Linux desktop','actualInstall':True,'phone':False,
        'sameID':True,'temporaryReplacement':True,'sameManifestVersion':oldm['version']==newm['version'],'oldHostStyle':oldstyle,
        'alreadyOpenTab':inplace,'reloadedTab':{'hostCount':1,'manualSecondApplied':True,'hostStyle':'grid'},'toolbarSettingPreserved':True,'requests':requests}
