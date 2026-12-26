"""Measure Firefox Android-payload rendering with BiDi viewports and trusted WebDriver touch."""
import json
from urllib.parse import urlsplit

PROFILES={"compact":(360,800,3),"wide":(412,915,2.625),"landscape":(873,393,2.75)}


class Viewport:
    def __init__(self,endpoint):
        from websockets.sync.client import connect
        parts=urlsplit(endpoint)
        assert parts.scheme=='ws' and parts.hostname in ('127.0.0.1','localhost') and parts.path.startswith('/session/')
        self.socket=connect(endpoint,proxy=None)
        self.seq=0
        self.context=self.call('browsingContext.getTree',{})['contexts'][0]['context']

    def call(self,method,params):
        self.seq+=1
        self.socket.send(json.dumps(dict(id=self.seq,method=method,params=params)))
        while True:
            result=json.loads(self.socket.recv(timeout=10))
            if result.get('id')==self.seq:
                assert result['type']=='success',result
                return result['result']

    def apply(self,w,h,dpr):
        self.call('browsingContext.setViewport',{'context':self.context,'viewport':{'width':w,'height':h},'devicePixelRatio':dpr})
        self.call('emulation.setScreenOrientationOverride',{'contexts':[self.context],'screenOrientation':{'natural':'portrait','type':'portrait-primary' if w<h else 'landscape-primary'}})
        self.call('emulation.setScreenSettingsOverride',{'contexts':[self.context],'screenArea':{'width':w,'height':h}})


def touch(d,vp,profile,target,out,host_selector,wait,png):
    w,h,dpr=PROFILES[profile]
    d.call('WebDriver:Navigate',url=target+'/mod/quiz/attempt.php?attempt=local-touch')
    def find():
        hosts=wait(lambda:d.select(host_selector,many=True))
        assert len(hosts)==1
        return next(iter(d.call('WebDriver:GetShadowRoot',id=next(iter(hosts[0].values()))).values()))
    shadow=find()
    def node(q):return d.select(q,shadow)
    def rect(q):return d.rect(node(q))
    def expanded():return d.attr(node('.pill'),'aria-expanded')=='true'
    def act(id,ops):return {'type':'pointer','id':id,'parameters':{'pointerType':'touch'},'actions':ops}
    def move(x,y,ms=0):return {'type':'pointerMove','duration':ms,'origin':'viewport','x':int(x),'y':int(y)}
    down={'type':'pointerDown','button':0};up={'type':'pointerUp','button':0};pause={'type':'pause','duration':45}
    def send(*input_sources):d.call('WebDriver:PerformActions',actions=list(input_sources))
    def tap(x,y):send(act('finger1',[move(x,y),down,pause,up]))
    def center(q):
        r=rect(q)
        return [r['x']+r['width']/2,r['y']+r['height']/2]
    def metrics():
        return d.js('return [innerWidth,innerHeight,devicePixelRatio,screen.width,screen.height,screen.orientation.type]')
    media=d.js("""return [matchMedia('(pointer:coarse)').matches,matchMedia('(hover:none)').matches]""")
    assert media==[True,True],media
    assert metrics()==[w,h,dpr,w,h,'portrait-primary' if w<h else 'landscape-primary']
    d.js("""const events=[];document.body.dataset.proof='[]';
    for (const k of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchend']){
      document.addEventListener(k,e=>{events.push([e.type,e.isTrusted,e.pointerType,e.isPrimary]);document.body.dataset.proof=JSON.stringify(events)},true);
    }""")
    x,y=center('.pill')
    send(act('finger1',[move(x,y),down,pause,pause,up]),act('finger2',[move(20,70),pause,down,up,pause]))
    assert not expanded()
    tap(x,y)
    wait(expanded)
    r=rect('.pop.in')
    assert all([r['x']>=-1,r['y']>=-1,r['x']+r['width']<=w+1,r['y']+r['height']<=h+1])
    center_x,center_y=center('.pop.in [data-mse=question-text]')
    send(act('finger1',[move(center_x,center_y),down,pause,pause,up]),act('finger2',[move(6,12),pause,down,up,pause]))
    assert expanded()
    tap(6,12)
    wait(lambda:not expanded())
    send(act('finger1',[move(x,y),down,move(x-62,y-71,105),up]))
    nx,ny=center('.pill')
    assert abs(nx-x+62)<=2 and abs(ny-y+71)<=2 and not expanded(),(x,y,nx,ny)
    events=json.loads(d.js('return document.body.dataset.proof'))
    assert any(e[:3]==['pointerdown',True,'touch'] and e[3] is False for e in events)
    assert any(e[:3]==['pointermove',True,'touch'] for e in events)
    assert any(e[:3]==['pointerup',True,'touch'] for e in events)
    assert any(e[0]=='touchstart' and e[1] for e in events)
    d.call('WebDriver:Refresh')
    shadow=find()
    rx,ry=center('.pill')
    assert abs(rx-nx)<=1 and abs(ry-ny)<=1 and not expanded(),(rx,ry,nx,ny)
    vp.apply(h,w,dpr)
    wait(lambda:metrics()==[h,w,dpr,h,w,'portrait-primary' if h<w else 'landscape-primary'])
    x,y=center('.pill')
    assert 0<x<h and 0<y<w
    tap(x,y)
    wait(expanded)
    r=rect('.pop.in')
    assert all([r['x']>=-1,r['y']>=-1,r['x']+r['width']<=h+1,r['y']+r['height']<=w+1]),r
    rotated=png(out/'rotated-panel.png',d.call('WebDriver:TakeScreenshot',full=False))
    assert all(abs(n-m*dpr)<=1 for n,m in zip(rotated,[h,w]))
    return {'viewport':[w,h],'dpr':dpr,'toolbarEmulated':False,'pointerCoarse':media[0],'hoverNone':media[1],'touchEvents':events,'rotationViewport':[h,w],'rotatedPixels':rotated}


def large_text(d,target,out,host_selector,wait,png):
    d.call('WebDriver:Navigate',url=target+'/mod/quiz/attempt.php?attempt=local-large-text')
    host=wait(lambda:d.select(host_selector,many=True))[0]
    shadow=next(iter(d.call('WebDriver:GetShadowRoot',id=next(iter(host.values()))).values()))
    d.js("""document.querySelector('.qtext').textContent='Как вам удобнее вести конспект и сохранять длинные учебные заметки?';
    document.querySelector('label[for=a]').textContent='В виде последовательного списка с развернутыми пояснениями к каждому пункту';""")
    d.click(d.select('.pill',shadow))
    label=wait(lambda:d.select('.pop.in .ans .lbl',shadow,many=True))[0]
    rows=d.js("""const range=document.createRange();range.selectNodeContents(arguments[0]);
    return [...range.getClientRects()].filter(r=>r.width>0).map(r=>[r.top,r.bottom]);""",label)
    png(out/'large-text.png',d.call('WebDriver:TakeScreenshot',full=False))
    option=d.select('.pop.in .ans',shadow)
    png(out/'large-text-option.png',d.call('WebDriver:TakeScreenshot',id=next(iter(option.values()))))
    assert len(rows)>=3 and rows[0][1]-rows[0][0]>=20,rows
    gaps=[round(b[0]-a[1],3) for a,b in zip(rows,rows[1:])]
    assert min(gaps)>=-1,'Overlapping multiline option at 22px: '+str(gaps)
    return {'preferenceMinimumPx':22,'measuredLines':len(rows),'minimumLineGapCssPx':min(gaps)}


def keyboard(d,vp,profile,target,out,host_selector,wait,png):
    w,h,scale=PROFILES[profile]
    vp.apply(w,h,scale)
    d.call('WebDriver:Navigate',url=target+'/mod/quiz/attempt.php?attempt=local-keyboard')
    host=wait(lambda:d.select(host_selector,many=True))[0]
    shadow=next(iter(d.call('WebDriver:GetShadowRoot',id=next(iter(host.values()))).values()))
    def node(q):return d.select(q,shadow)
    def is_open():return d.attr(node('.pill'),'aria-expanded')=='true'
    selector='.pop.in [data-mse=gateway-url-input]'
    def open_settings():
        if not is_open():d.click(node('.pill'))
        if not d.select(selector,shadow,many=True):
            gear=wait(lambda:d.select('.pop.in [data-mse=settings-gear]',shadow,many=True))[0]
            d.click(gear)
        return wait(lambda:d.select(selector,shadow,many=True))[0]
    field=open_settings()
    draft=target+'/local-draft'
    d.call('WebDriver:ElementSendKeys',id=next(iter(field.values())),text=draft)
    d.js("arguments[0].setSelectionRange(3,8)",field)
    shorter=max(180,min(h//2,318))
    vp.call('browsingContext.setViewport',{'context':vp.context,'viewport':{'width':w,'height':shorter},'devicePixelRatio':scale})
    wait(lambda:d.js('return [innerWidth,innerHeight,screen.width,screen.height]')==[w,shorter,w,h])
    def measure():
        return d.js("""const n=arguments[0],r=n.getBoundingClientRect(),p=n.closest('.pop'),
        clipped=el=>{const box=el.getBoundingClientRect();return [Math.max(0,box.top),Math.min(innerHeight,box.bottom)];},
        pc=clipped(p),bc=clipped(n.closest('.pb')),t=Math.max(pc[0],bc[0],r.top),b=Math.min(pc[1],bc[1],r.bottom);
        return {focused:n.getRootNode().activeElement===n, height:r.height,visible:Math.max(0,b-t),
          caret:[n.selectionStart,n.selectionEnd],value:n.value};""",node(selector))
    observed=wait(lambda:(lambda m:m if m['visible']>=min(m['height'],44)-2 else None)(measure()))
    assert observed['focused'] and observed['value']==draft and observed['caret']==[3,8], observed
    png(out/'viewport-height-focus.png',d.call('WebDriver:TakeScreenshot',full=False))
    vp.apply(w,h,scale)
    assert wait(lambda:measure()['focused']) and measure()['caret']==[3,8]
    def simulated(key,composing,code):
        field=open_settings()
        d.js("arguments[0].value='';arguments[0].focus()",field)
        return d.js("""const n=arguments[0],evt=new KeyboardEvent('keydown',{key:arguments[1],isComposing:arguments[2],
        keyCode:arguments[3],bubbles:true,composed:true,cancelable:true});
        n.dispatchEvent(evt);return {prevented:evt.defaultPrevented,attached:n.isConnected};""",field,key,composing,code)
    results=[]
    for composing,code in [(True,0),(False,229)]:
        for key in ['Escape','Enter']:
            observed=simulated(key,composing,code)
            results.append([key,composing,code,observed['prevented'],observed['attached'],is_open()])
    assert all(not c[3] and c[4] and c[5] for c in results),'Composition key interrupted editor: '+str(results)
    d.chord('\ue00c')
    wait(lambda:not is_open())
    return {'shrunkenViewport': [w,shorter], 'screenSizeUnchanged':[w,h], 'draftAndSelectionKept':True,
        'simulatedCompositionKeys':results,'physicalOSKeyboard':False}
