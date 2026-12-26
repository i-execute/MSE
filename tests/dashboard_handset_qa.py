import json
import os
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright
import bot_browser as fx


ENGINE = os.environ.get('MSE_TEST_BROWSER', 'chromium')
EVIDENCE = Path(os.environ.get('MSE_DASHBOARD_EVIDENCE', '/tmp/mse-handset'))
EVIDENCE.mkdir(exist_ok=True, parents=True)
CHECKS = []
USER_AGENTS = {}


def device_profiles(pw):
    USER_AGENTS.update({
        'ios':pw.devices['iPhone 14 Pro Max']['user_agent'],
        'android':pw.devices['Pixel 7']['user_agent'],
    })
    return USER_AGENTS



class Handset(fx.Fixture):
    def __init__(self, platform, version='8.1', init_data='fixture-init', mode='ready'):
        super().__init__()
        self.mode = mode
        self.sdk_source = fx.SDK + """
        (() => {
          const app=Telegram.WebApp, calls=[];
          Object.assign(app,%s);
          delete app.isVersionAtLeast;
          window.displayCalls=calls;
          for(const method of ['ready','expand','disableVerticalSwipes','enableVerticalSwipes','requestFullscreen','exitFullscreen']){
            app[method]=()=>{calls.push(method);if(window.throwDisplay&&['requestFullscreen','exitFullscreen'].includes(method))throw Error('Unavailable')};
          }
          window.displayConfirm=active=>{app.isFullscreen=active;fixtureSdk.emit('fullscreenChanged')};
        })();
        """ % json.dumps({'platform': platform, 'version': version, 'initData': init_data, 'isFullscreen': False, 'isVerticalSwipesEnabled': True})
        self.state['models'] = ['studio-%03d' % i for i in range(1,111)]
        self.state['log'] = [{'at': f'2026-12-25T10:{i%60:02}:00Z', 'text': f'Update {i:03d}'} for i in range(75)]
        self.state['devices'] = [{'deviceId':f'local-{i:03d}','deviceName':f'Lab {i:03d}','status':'active','requests':i%9,'accounts':[]} for i in range(30)]
        self.state['requestTelemetryVersion'] = 1
        self.state['requestActivitySummary'] = {
            'observedSince':'2026-12-25T00:00:00Z','buckets':[{'start':f'2026-12-25T{i:02}:00:00Z','count':x} for i,x in enumerate([0,2,6,3,7,5,4,9,5,4,6,3])],
            'kindCounts':{'agent':32,'chat':18,'dump':4},'coverage':{'retentionHours':24,'maxRecords':200}}
    def route(self, route):
        url = urlsplit(route.request.url)
        if url.hostname == 'telegram.org' and url.path.endswith('telegram-web-app.js'):
            return route.fulfill(content_type='application/javascript',body=self.sdk_source if self.mode!='absent' else '')
        return super().route(route)


@contextmanager
def handset(browser, platform='ios', width=430, height=932, dpr=3, version='8.1', init_data='fixture-init', mode='ready',hold=False):
    f=Handset(platform,version,init_data,mode)
    if hold:f.hold['session']=True
    ctx=browser.new_context(viewport={'width':width,'height':height},screen={'width':width,'height':height},device_scale_factor=dpr,is_mobile=platform!='desktop',has_touch=platform!='desktop',user_agent=USER_AGENTS.get(platform),reduced_motion='reduce',service_workers='block',locale='en-US',timezone_id='UTC')
    p=ctx.new_page();p.set_default_timeout(5000);f.attach(p)
    try:
        p.goto(fx.ENTRY)
        yield p,f
        assert not f.problems,f.problems
    finally:ctx.close()


def shot(p,name):
    path=EVIDENCE / f'{ENGINE}-{name}.png'
    p.screenshot(path=str(path),scale='device')
    return path


def ready(p,f):
    expect(p.locator('main h1')).to_have_text('Overview')
    f.sockets[-1].send(json.dumps(f.state))
    expect(p.locator('#connection')).to_have_attribute('data-state','connected')


def insets(p, system, content):
    p.evaluate("""([system,content])=>{let a=Telegram.WebApp;
      a.safeAreaInset=Object.fromEntries(['top','right','bottom','left'].map((k,i)=>[k,system[i]]));
      a.contentSafeAreaInset=Object.fromEntries(['top','right','bottom','left'].map((k,i)=>[k,content[i]]));
      fixtureSdk.emit('safeAreaChanged');fixtureSdk.emit('contentSafeAreaChanged');fixtureSdk.emit('viewportChanged',{isStateStable:true})
    }""",[system,content])
    p.wait_for_function("getComputedStyle(document.documentElement).getPropertyValue('--mse-system-inset-top').trim()==='"+str(system[0])+"px'")


def geometry(p):
    return p.evaluate("""()=>{const r=e=>e.getBoundingClientRect(), main=document.querySelector('main'),nav=document.querySelector('nav'),btn=document.querySelector('#fullscreen'),b=r(btn),n=r(nav),css=getComputedStyle(nav);
    const inside=e=>{const box=r(e);return e.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))};
    return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,scrollWidth:document.documentElement.scrollWidth,
      top:parseFloat(getComputedStyle(document.querySelector('#shell')).paddingTop),bottom:parseFloat(css.paddingBottom),
      navTop:n.y,navBottom:n.bottom,dockTargets:[...nav.children].map(inside),button:{left:b.x,top:b.y,width:b.width,height:b.height,hit:inside(btn)},overlays:document.querySelectorAll('dialog,.toast,.sheet,[aria-modal=true]').length};
    }""")


def fullscreen_case(browser,platform,w,h,dpr):
    with handset(browser,platform,w,h,dpr,hold=True) as (p,f):
        sw=p.locator('#fullscreen');gate=p.locator('#gate')
        expect(gate).to_have_attribute('data-busy','true')
        expect(p.locator('#gate-message')).to_contain_text('Checking access')
        expect(gate.locator('#fullscreen')).to_be_visible()
        assert p.evaluate("displayCalls.indexOf('ready')<displayCalls.indexOf('expand') && displayCalls.indexOf('expand')<displayCalls.indexOf('requestFullscreen')")
        expect(sw).to_have_attribute('aria-busy','true');expect(sw).to_have_attribute('aria-pressed','false')
        p.evaluate("fixtureSdk.emit('fullscreenFailed',{error:'UNSUPPORTED'})")
        expect(sw).not_to_have_attribute('aria-busy','true');expect(p.locator('#fullscreen-note')).to_be_hidden()
        p.emulate_media(reduced_motion='no-preference')
        p.wait_for_function("document.querySelector('#gate img')?.currentSrc.endsWith('/core.svg')")
        picture=p.locator('#gate-emblem');a=picture.screenshot();p.wait_for_timeout(270);b=picture.screenshot()
        import io
        assert ImageChops.difference(Image.open(io.BytesIO(a)).convert('RGB'),Image.open(io.BytesIO(b)).convert('RGB')).getbbox()
        checking=shot(p,platform+'-checking')
        assert Image.open(checking).size==(round(w*dpr),round(h*dpr))
        p.emulate_media(reduced_motion='reduce');p.wait_for_function("document.querySelector('#gate img')?.currentSrc.endsWith('/core-static.svg')")
        f.held['session'].fulfill(json={'token':fx.SESSION});ready(p,f);expect(gate).to_be_hidden()
        assert p.evaluate("displayCalls.filter(x=>x==='ready').length===1 && displayCalls.filter(x=>x==='expand').length===1 && displayCalls.filter(x=>x==='disableVerticalSwipes').length===1")
        expect(sw).to_have_accessible_name('Enter fullscreen')
        no_full=shot(p,platform+'-overview')
        expect(sw).to_have_attribute('aria-pressed','false');sw.click()
        expect(sw).to_have_attribute('aria-busy','true');expect(sw).to_have_attribute('aria-pressed','false')
        p.evaluate("Telegram.WebApp.isFullscreen=true;fixtureSdk.emit('viewportChanged',{isStateStable:true})")
        expect(sw).to_have_attribute('aria-pressed','false')
        assert p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===2")
        p.evaluate("document.querySelector('#fullscreen').click()")
        assert p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===2")
        p.evaluate('displayConfirm(true)');expect(sw).to_have_accessible_name('Exit fullscreen');expect(sw).to_have_attribute('aria-pressed','true')
        top=54 if platform=='ios' else 27
        insets(p,[top,0,34 if platform=='ios' else 0,0],[12,0,0,0])
        facts=geometry(p)
        facts['userAgent']=p.evaluate('navigator.userAgent')
        if platform in USER_AGENTS:assert facts['userAgent']==USER_AGENTS[platform]

        assert facts['top']==top+12 and facts['button']['top']>=facts['top']
        assert min(facts['button']['width'],facts['button']['height'])>=44 and facts['button']['hit']
        assert all(facts['dockTargets']) and not facts['overlays'] and facts['scrollWidth']==w
        assert facts['bottom']>=(56 if platform=='android' else 34)
        for route in ['Overview','System','Access','Activity','Gateway']:
            fx.tab(p,route);p.wait_for_timeout(90)
            if route=='System':expect(p.get_by_role('heading',name='2 of 2 running')).to_be_visible()
            path=shot(p,platform+'-full-'+route.lower())
            assert Image.open(path).size==(round(w*dpr),round(h*dpr))
            CHECKS.append({'case':'fullscreen-route','platform':platform,'route':route,'viewport':[w,h],'dpr':dpr,'screenshot':path.name})
        change=fx.btn(p,'Change model');shape=change.bounding_box();assert shape['y']+shape['height']<facts['navTop']
        sw.click();p.evaluate('displayConfirm(false)');expect(sw).to_have_attribute('aria-pressed','false')
        sw.click();p.evaluate("fixtureSdk.emit('fullscreenFailed',{error:'UNSUPPORTED'})")
        expect(p.locator('#fullscreen-note')).to_be_visible();expect(sw).to_have_attribute('aria-pressed','false')
        p.evaluate('window.throwDisplay=true');sw.click();expect(sw).not_to_have_attribute('aria-busy','true');expect(p.locator('#fullscreen-note')).to_be_visible()
        p.evaluate('window.throwDisplay=false');sw.click();p.evaluate('displayConfirm(true)');expect(p.locator('#fullscreen-note')).to_be_hidden()
        p.set_viewport_size({'width':h,'height':w});p.evaluate("Telegram.WebApp.viewportStableHeight=innerHeight;Telegram.WebApp.viewportHeight=innerHeight")
        insets(p,[0,45,21,59],[12,4,1,1]);p.wait_for_timeout(180)
        land=geometry(p)
        assert land['scrollWidth']==h and land['top']==12 and all(land['dockTargets']) and land['button']['hit']
        primary=fx.btn(p,'Change model');shape=primary.bounding_box()
        assert shape['y']+shape['height']<=land['navTop'],(platform,land,shape)
        assert primary.evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}')
        shot(p,platform+'-full-landscape')
        p.evaluate('displayConfirm(false)')
        expect(sw).to_have_accessible_name('Enter fullscreen')
        CHECKS.append({'case':'fullscreen-lifecycle','platform':platform,'normalScreenshot':no_full.name,'portrait':facts,'landscape':land})
        fx.tab(p,'Gateway');field=p.locator('form').last.get_by_role('spinbutton')
        field.focus();field.fill('42')
        p.evaluate("Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>180});visualViewport.dispatchEvent(new Event('resize'))")
        expect(p.locator('nav')).to_be_hidden();p.wait_for_timeout(200)
        box=field.bounding_box();assert box['y']>=-1 and box['y']+box['height']<=181,box
        expect(field).to_be_focused();expect(field).to_have_value('42')
        p.evaluate("delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'))")
        expect(p.locator('nav')).to_be_visible()
        CHECKS.append({'case':'soft-keyboard-simulation','platform':platform,'focusedBox':box})


def pagination(browser, platform,w,h,dpr):
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);p.evaluate('displayConfirm(true)')
        for route,selector,start,more in [('Gateway','.model-option',80,'Show more'),('Activity','.record-row',50,'Show more'),('Access','section.section > .list > .list-row',25,'Show more')]:
            fx.tab(p,route)
            if route=='Gateway':
                fx.btn(p,'Change model').click()
                expect(p.locator('.model-picker [role=status]')).to_have_text('Showing 80 of 110 models')
                p.locator('.model-option').first.evaluate('e=>window.firstModel=e')
            items=p.locator(selector);expect(items).to_have_count(start)
            control=p.locator('.directory-pagination button') if route=='Access' else fx.btn(p,more)
            control.focus();control.press('Enter')
            expect(items.nth(start)).to_be_focused()
            p.wait_for_timeout(180)
            data=items.nth(start).evaluate("""e=>{const r=e.getBoundingClientRect(),n=document.querySelector('nav').getBoundingClientRect();return {text:e.textContent,top:r.top,bottom:r.bottom,nav:n.top,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}}""")
            assert data['hit'] and data['bottom']<=data['nav']+1,data
            if route=='Gateway':
                assert p.evaluate("window.firstModel===document.querySelector('.model-option')")
                expect(p.locator('.model-picker [role=status]')).to_have_text('110 models')
                p.keyboard.press('ArrowDown');expect(items.nth(start+1)).to_be_focused();fx.close(p)
            CHECKS.append({'case':'pagination-focus','route':route,'platform':platform,**data})


def pointer_scroll(browser):
    with handset(browser) as (p,f):
        ready(p,f);p.evaluate('displayConfirm(true)');fx.tab(p,'Activity')
        fx.btn(p,'Show more').click()
        expect(p.locator('.record-row')).to_have_count(75)
        offset=p.evaluate('window.scrollTo(0,320);scrollY')
        p.wait_for_timeout(220)
        assert abs(p.evaluate('scrollY')-offset)<=2
        fx.tab(p,'Gateway');fx.tab(p,'Activity')
        assert abs(p.evaluate('scrollY')-offset)<=2
        CHECKS.append({'case':'pointer-scroll-after-pagination','offset':offset})


def rotated_gate(browser):
    with handset(browser,hold=True) as (p,f):
        p.evaluate('displayConfirm(true)')
        insets(p,[44,0,34,0],[12,0,0,0])
        p.set_viewport_size({'width':932,'height':430})
        insets(p,[0,45,21,59],[12,4,0,0])
        f.expected_console=True;f.held['session'].fulfill(status=503,json={'error':'unavailable'})
        retry=fx.btn(p,'Try again');expect(retry).to_be_visible()
        p.wait_for_function("getComputedStyle(document.documentElement).getPropertyValue('--mse-visible-height').trim()==='430px'")
        rect=retry.bounding_box()
        assert p.evaluate('Telegram.WebApp.viewportStableHeight')==932 and p.evaluate('scrollY')==0
        assert rect['y']+rect['height']<=430-21 and p.evaluate('document.documentElement.scrollHeight')<=430
        assert retry.evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}')
        shot(p,'rotated-gate-available')
        p.evaluate("Telegram.WebApp.viewportHeight=300;fixtureSdk.emit('viewportChanged',{isStateStable:false})")
        p.wait_for_function("getComputedStyle(document.documentElement).getPropertyValue('--mse-visible-height').trim()==='300px'")
        rect=retry.bounding_box();assert rect['y']+rect['height']<=300-21
        CHECKS.append({'case':'rotated-gate-primary-action','staleStableHeight':932,'layout':430,'reported':300,'rect':rect})


def pending_focus(browser):
    with handset(browser,hold=True) as (p,f):
        expect(p.get_by_role('main')).to_have_count(1)
        expect(p.get_by_role('heading',name='Checking access…',level=1)).to_be_visible()
        f.held['session'].fulfill(json={'token':fx.SESSION});ready(p,f);p.evaluate('displayConfirm(true)')
        f.hold['system']=True
        p.locator('nav [data-page=system]').click()
        expect(p.locator('main')).to_have_attribute('aria-busy','true')
        expect(p.locator('main h1')).to_have_count(1)
        refresh=p.locator('#refresh');refresh.focus()
        del f.hold['system'];f.held['system'].fulfill(json=f.respond('system',{}))
        expect(p.locator('main h1')).to_have_text('System');expect(refresh).to_be_focused()
        CHECKS.append({'case':'accessible-gate-and-preserved-focus-during-loading'})


def legacy_and_browser(browser):
    with handset(browser,hold=True) as (p,f):
        sw=p.locator('#fullscreen');expect(sw).to_have_attribute('aria-pressed','false')
        p.evaluate('displayConfirm(true)');expect(sw).to_have_accessible_name('Exit fullscreen')
        f.held['session'].fulfill(json={'token':fx.SESSION});ready(p,f)
        sw.click();p.evaluate('displayConfirm(false)')
        expect(sw).to_have_accessible_name('Enter fullscreen')
        for key in ['viewportChanged','safeAreaChanged','contentSafeAreaChanged','themeChanged']:
            p.evaluate('name=>fixtureSdk.emit(name)',key)
        fx.tab(p,'Gateway');fx.tab(p,'Overview')
        assert p.evaluate("displayCalls.filter(x=>x==='requestFullscreen').length===1 && displayCalls.filter(x=>x==='exitFullscreen').length===1")
        CHECKS.append({'case':'automatic-launch-user-exit-no-reentry'})
    with handset(browser,version='7.6') as (p,f):
        ready(p,f);expect(p.locator('#fullscreen')).to_be_hidden()
        assert p.evaluate("!displayCalls.includes('disableVerticalSwipes')&&!displayCalls.includes('requestFullscreen')")
        CHECKS.append({'case':'legacy-telegram'})
    with handset(browser,version='7.7') as (p,f):
        ready(p,f);expect(p.locator('#fullscreen')).to_be_hidden()
        assert p.evaluate("displayCalls.filter(x=>x==='disableVerticalSwipes').length===1")
        CHECKS.append({'case':'telegram-swipes-without-fullscreen'})
    with handset(browser,'desktop',1280,800,1,init_data='') as (p,f):
        expect(p.locator('#gate-message')).to_contain_text('Telegram bot');sw=p.locator('#fullscreen')
        assert not f.calls and p.evaluate('displayCalls.length===0')
        if p.evaluate("document.fullscreenEnabled&&typeof document.documentElement.requestFullscreen==='function'&&typeof document.exitFullscreen==='function'"):
            expect(sw).to_be_visible();sw.click();expect(sw).to_have_attribute('aria-pressed','true')
            assert p.evaluate('document.fullscreenElement===document.documentElement')
            sw.click();expect(sw).to_have_attribute('aria-pressed','false');assert not p.evaluate('Boolean(document.fullscreenElement)')
            detail='native DOM enter/exit'
        else:
            expect(sw).to_be_hidden();detail='Fullscreen API unavailable in this browser'
        CHECKS.append({'case':'ordinary-browser','detail':detail})


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw)
        browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            for platform,w,h,dpr in [('ios',430,932,3),('android',412,915,2.625)]:
                fullscreen_case(browser,platform,w,h,dpr)
                pagination(browser,platform,w,h,dpr)
            pointer_scroll(browser)
            rotated_gate(browser)
            pending_focus(browser)
            legacy_and_browser(browser)
            (EVIDENCE/f'{ENGINE}-handset.json').write_text(json.dumps({'engine':ENGINE,'version':browser.version,'scope':'Local browser, mock Telegram SDK and synthetic data; not a physical handset','checks':CHECKS},indent=2))
            print(f'PASS {ENGINE} {browser.version} {len(CHECKS)} case groups')
        finally:browser.close()
