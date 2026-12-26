"""Measure SVG motion in the actual installed add-on on real tab visibility changes."""
import json


def exercise(d,extension,srv,out,requests,wait,png,host_selector,reduced):
    manifest=json.loads((extension/'manifest.json').read_text())
    installed=d.call('Addon:Install',path=str(extension),temporary=True)
    assert installed==manifest['browser_specific_settings']['gecko']['id']
    target=f'http://127.0.0.1:{srv.server_port}'
    d.call('WebDriver:Navigate',url=target+'/mod/quiz/attempt.php?attempt=local-motion')
    host=wait(lambda:d.select(host_selector,many=True))[0]
    shadow=next(iter(d.call('WebDriver:GetShadowRoot',id=next(iter(host.values()))).values()))
    def node(q):return d.select(q,shadow)
    pill=node('.pill')
    def sample():
        return d.js("""const n=arguments[0],root=n.getRootNode();
        const marks=[...root.querySelectorAll('.mse-core-mark')].map(mark=>{
          const nodes=[...mark.querySelectorAll('.mse-core-drawing *')];
          const running=nodes.map(e=>{const s=getComputedStyle(e);return [s.animationName,s.animationPlayState,s.animationDuration]}).filter(s=>s[0]!=='none'&&s[1]!=='paused');
          return {mode:mark.getAttribute('data-mse-core-mode'),names:running.map(a=>a[0]),durations:running.map(a=>a[2])};
        });
        return {state:document.visibilityState,hiddenClass:root.querySelector('.mse').classList.contains('mse-core-page-hidden'),marks};""",node('.pill'))
    def running(state):
        return [mark for mark in state['marks'] if mark['names']]
    coarse=d.js("return matchMedia('(pointer:coarse)').matches")
    assert coarse==(extension.name=='Android')
    assert d.js("return matchMedia('(prefers-reduced-motion: reduce)').matches")==reduced
    def idle_state():
        s=sample();active=running(s)
        if reduced:
            return s if not active else None
        return s if len(active)==1 and active[0]['mode']=='idle' else None
    launcher=wait(idle_state)
    d.click(pill)
    wait(lambda:d.select('.pop.in [data-mse=header-core]',shadow,many=True))
    idle=wait(idle_state)
    dims=png(out/'motion-idle.png',d.call('WebDriver:TakeScreenshot',full=False))
    png(out/'motion-mark-idle.png',d.call('WebDriver:TakeScreenshot',id=next(iter(node('.pop.in [data-mse=header-core]').values()))))
    one=d.call('WebDriver:GetWindowHandle')
    two=d.call('WebDriver:NewWindow',type='tab')['handle']
    d.call('WebDriver:SwitchToWindow',handle=two)
    d.call('WebDriver:Navigate',url=target+'/neutral')
    assert d.call('WebDriver:ExecuteAsyncScript',script="const done=arguments[arguments.length-1];requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(()=>done(document.visibilityState),150)));",args=[],newSandbox=True)=='visible'
    d.call('WebDriver:SwitchToWindow',handle=one,focus=False)
    hidden=wait(lambda:(lambda value:value if value['state']=='hidden' else None)(sample()))
    assert hidden['hiddenClass'] and not running(hidden)
    d.call('WebDriver:SwitchToWindow',handle=one)
    foreground=wait(idle_state)
    d.click(node('.pop.in [data-mse=settings-gear]'))
    field=wait(lambda:d.select('.pop.in [data-mse=gateway-url-input]',shadow,many=True))[0]
    d.call('WebDriver:ElementSendKeys',id=next(iter(field.values())),text=target+'/motion')
    d.click(node('.pop.in [data-mse=gateway-check]'))
    def busy_state():
        s=sample()
        return s if (not reduced and any(m['mode']=='busy' for m in running(s))) or (reduced and '/motion/health' in requests) else None
    busy=wait(busy_state)
    png(out/'motion-busy.png',d.call('WebDriver:TakeScreenshot',full=False))
    png(out/'motion-mark-busy.png',d.call('WebDriver:TakeScreenshot',id=next(iter(node('.pop.in [data-mse=header-core]').values()))))
    if reduced:
        assert not running(busy)
    else:
        active=running(busy)
        assert len(active)==1 and len(active[0]['names'])>=2 and '1.25s' in active[0]['durations']
    wait(lambda:'/motion/health' in requests)
    wait(lambda:d.js("const check=arguments[0].getRootNode().querySelector('.pop.in [data-mse=gateway-check]');return check&&!check.textContent.toLowerCase().includes('checking')",pill))
    wait(idle_state)
    assert requests.count('/motion/health')==1 and not any(r.startswith('POST') for r in requests)
    counts=[]
    for state in [launcher,idle,foreground]:
        active=running(state);count=sum(len(m['names']) for m in active);counts.append(count)
        if coarse and not reduced:
            assert count==1 and active[0]['durations']==['5.4s'] and active[0]['names']==['mse-shell-idle-rotate'],state
        elif not reduced:
            assert count>1 and 'mse-shell-idle-rotate' in active[0]['names']
    d.call('WebDriver:SwitchToWindow',handle=two);d.call('WebDriver:CloseWindow');d.call('WebDriver:SwitchToWindow',handle=one)
    return {'extension':extension.name,'actualInstall':True,'phone':False,'screenshots':{'content':dims},'fixture':'local practice','hostOS':'Linux desktop','pointerCoarse':coarse,'reducedMotion':reduced,'visibleIdleCounts':counts,'hiddenAnimationCount':0,'busyAnimationCount':sum(len(m['names']) for m in running(busy)),'requests':requests}
