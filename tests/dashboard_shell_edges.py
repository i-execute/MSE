import json
import os
from io import BytesIO
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright
import bot_browser as fixture

ENGINE = os.environ.get('MSE_TEST_BROWSER', 'chromium')
EVIDENCE = Path(os.environ.get('MSE_DASHBOARD_EVIDENCE', '/tmp/mse-dashboard-shell-edges'))
EVIDENCE.mkdir(parents=True, exist_ok=True)
RESULTS = []


def shot(page, name):
    path=EVIDENCE / f'{ENGINE}-{name}.png'
    page.screenshot(path=str(path))
    return path.read_bytes()


def connect(page, f):
    expect(page.locator('main h1')).to_have_text('Overview')
    f.sockets[-1].send(json.dumps(f.state))
    expect(page.locator('#connection')).to_have_attribute('data-state', 'connected')


def shell_geometry(page):
    return page.evaluate("""() => {
      const nav=document.querySelector('nav'), active=nav.querySelector('[aria-current="page"]'),
        n=nav.getBoundingClientRect(), a=active.getBoundingClientRect(), marker=active.querySelector('.tab-indicator'), mark=marker.getBoundingClientRect(),
        refresh=document.querySelector('#refresh').getBoundingClientRect(),chip=document.querySelector('#connection').getBoundingClientRect();
      const center=r=>(r.left+r.right)/2, middle=r=>(r.top+r.bottom)/2;
      const icon=active.querySelector('.tab-icon'), glyph=icon.querySelector('svg');
      const markerCenter=marker.getClientRects().length?center(mark):null;
      const labels=[...nav.querySelectorAll('.tab-label')].map(e=>({active:e.closest('.tab').hasAttribute('aria-current'),...e.getBoundingClientRect().toJSON()}));
      const arrows=[...document.querySelectorAll('main .icon.directional')].filter(e=>e.getClientRects().length).map(e=>{const b=e.firstElementChild.getBBox();return {centerX:b.x+b.width/2,centerY:b.y+b.height/2,flipped:new DOMMatrix(getComputedStyle(e).transform==='none'?'matrix(1,0,0,1,0,0)':getComputedStyle(e).transform).m11}});
      return {page:active.dataset.page,activeCount:nav.querySelectorAll('[aria-current="page"]').length,visualCount:nav.querySelectorAll('.tab-current').length,markerCount:nav.querySelectorAll('.tab-indicator').length,direction:getComputedStyle(nav).direction,
        markerCenter, markerError:markerCenter===null?null:Math.abs(markerCenter-center(a)), markerY:markerCenter===null?null:mark.top, navTop:n.top, activeCenter:center(a),
        iconError:Math.abs(center(icon.getBoundingClientRect())-center(glyph.getBoundingClientRect())),headerError:Math.abs(middle(chip)-middle(refresh)),refreshWidth:refresh.width,refreshHeight:refresh.height,
        scrollWidth:document.documentElement.scrollWidth,width:innerWidth,arrows,labels,overlays:document.querySelectorAll('#toasts,.toast,.toast-region,dialog,[aria-modal=true],[popover],.sheet').length};
    }""")


def raster_marker(png, fact):
    if fact['markerCenter'] is None:
        return None
    image=Image.open(BytesIO(png)).convert('RGB')
    y0=max(0,round(fact['markerY']))
    y1=min(image.height,y0+2)
    pixels=[x for y in range(y0,y1) for x in range(image.width) if min(image.getpixel((x,y)))>=225]
    assert pixels, fact
    for label in fact['labels']:
        peak=max((min(image.getpixel((x,y))) for y in range(max(0,int(label['top'])),min(image.height,int(label['bottom']+1))) for x in range(max(0,int(label['left'])),min(image.width,int(label['right']+1)))),default=0)
        assert (peak>=190 if label['active'] else peak<=180),(label,peak,fact)
    center=(min(pixels)+max(pixels)+1)/2
    error=abs(center-fact['activeCenter'])
    assert error<=1.5, (fact,error)
    return error


def nav_matrix(browser):
    for width,height in [(320,568),(390,844),(1280,800)]:
        for zoom in (100,200):
            for direction in ('ltr','rtl'):
                with fixture.case(browser,width=width,height=height) as (page,f):
                    connect(page,f)
                    page.emulate_media(reduced_motion='reduce')
                    page.evaluate("""([zoom,direction])=>{document.documentElement.style.fontSize=zoom+'%';document.documentElement.dir=direction;window.Telegram.WebApp.safeAreaInset={top:2,right:9,bottom:3,left:3};window.fixtureSdk.emit('safeAreaChanged')}""",[zoom,direction])
                    page.wait_for_function("document.documentElement.style.getPropertyValue('--mse-system-inset-right')==='9px'")
                    for route in ['Overview','Access','Gateway','Activity','System']:
                        fixture.tab(page,route)
                        page.evaluate('window.scrollTo(0,0)')
                        page.wait_for_timeout(80)
                        facts=shell_geometry(page)
                        assert facts['page']==route.lower() and facts['activeCount']==facts['visualCount']==facts['markerCount']==1, facts
                        assert facts['markerError'] is None or facts['markerError']<=1.2,facts
                        assert facts['headerError']<=1.2 and facts['iconError']<=1.2,facts
                        assert facts['refreshWidth']>=44 and facts['refreshHeight']>=44,facts
                        assert facts['scrollWidth']<=width+1 and not facts['overlays'],facts
                        for arrow in facts['arrows']:
                            assert abs(arrow['centerX']-12)<.02 and abs(arrow['centerY']-12)<.02,arrow
                            assert arrow['flipped']==(-1 if direction=='rtl' else 1),arrow
                        if zoom==100 or route=='Gateway':
                            png=shot(page,f'{width}-{zoom}-{direction}-{route.lower()}')
                            facts['rasterMarkerError']=raster_marker(png,facts)
                        RESULTS.append({'case':'navigation','width':width,'height':height,'zoom':zoom,'direction':direction,'route':route,**facts})
    with fixture.case(browser,width=390,height=844) as (page,f):
        connect(page,f)
        page.emulate_media(reduced_motion='no-preference')
        for direction in ('ltr','rtl'):
            page.evaluate('(direction)=>document.documentElement.dir=direction',direction)
            for route in ['Overview','System','Access','Gateway']:
                fixture.tab(page,route)
                page.wait_for_timeout(350)
                fact=shell_geometry(page)
                assert fact['markerError'] is not None and fact['markerError']<=1.2, fact
                fact['rasterMarkerError']=raster_marker(shot(page,f'motion-{direction}-{route.lower()}'),fact)
                RESULTS.append({'case':'motion','direction':direction,'route':route,**fact})


def focus_geometry(page):
    return page.evaluate("""() => {
      let e=document.activeElement,n=document.querySelector('nav'),r=e.getBoundingClientRect(),v=visualViewport;
      const top=v?.offsetTop||0,bottom=Math.min(top+(v?.height||innerHeight),n.getClientRects().length&&getComputedStyle(n).position==='fixed'?n.getBoundingClientRect().top:Infinity);
      return {tag:e.tagName,text:e.getAttribute('aria-label')||e.name||e.textContent?.slice(0,50),controlTop:r.top,controlBottom:r.bottom,viewportTop:top,viewportBottom:bottom,inMain:document.querySelector('main').contains(e),height:r.height,scrollY:scrollY,visible:r.top>=top-1&&r.bottom<=bottom+1};
    }""")


def focus_matrix(browser):
    for width,height in [(320,568),(390,844),(844,390),(1280,800)]:
        for zoom in (100,200):
            with fixture.case(browser,width=width,height=height) as (page,f):
                connect(page,f);page.emulate_media(reduced_motion='reduce')
                page.evaluate('(z)=>document.documentElement.style.fontSize=z+"%"',zoom)
                fixture.tab(page,'Gateway')
                controls=[]
                for i in range(25):
                    page.keyboard.press('Tab');page.wait_for_timeout(170)
                    fact=focus_geometry(page)
                    if not fact['inMain'] or fact['tag']=='MAIN':continue
                    assert fact['visible'], (width,height,zoom,fact)
                    controls.append(fact)
                    if fact['tag']=='INPUT' or fact['text']=='Test model':shot(page,f'{width}-{height}-{zoom}-tab-{i}')
                assert len(controls)>=7,controls
                RESULTS.append({'case':'keyboard','width':width,'height':height,'zoom':zoom,'controls':controls})
    with fixture.case(browser,width=390,height=844) as (page,f):
        connect(page,f);fixture.tab(page,'Gateway')
        field=page.locator('form').last.get_by_role('spinbutton')
        field.focus();field.fill('12');page.wait_for_timeout(180)
        page.evaluate("""()=>{Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>250});visualViewport.dispatchEvent(new Event('resize'))}""")
        expect(page.locator('nav')).to_be_hidden();page.wait_for_timeout(180)
        fact=focus_geometry(page);assert fact['visible'],fact
        expect(field).to_be_focused();expect(field).to_have_value('12');shot(page,'keyboard-short-viewport')
        page.evaluate("""()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'))}""")
        expect(page.locator('nav')).to_be_visible();expect(field).to_be_focused();expect(field).to_have_value('12')
        RESULTS.append({'case':'keyboard-viewport',**fact})


def status_and_forced_colors(browser):
    with fixture.case(browser,width=390,height=844) as (page,f):
        connect(page,f);page.emulate_media(reduced_motion='reduce');fixture.tab(page,'Gateway')
        pill=page.locator('.provider-connection .status-pill');dot=pill.locator('.status-dot')
        def status(expected,filled):
            expect(pill).to_have_attribute('data-state',expected)
            fact=dot.evaluate("""el=>{const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect(),style=getComputedStyle(el);return {background:style.backgroundColor,border:style.borderColor,centerError:Math.abs((a.top+a.bottom-b.top-b.bottom)/2)}}""")
            assert fact['centerError']<=1.2,fact
            assert (fact['background']==fact['border'])==filled,fact
            shot(page,'gateway-'+expected);RESULTS.append({'case':'gateway-dot','expected':expected,**fact})
        status('unknown',False)
        fixture.btn(page,'Test model').click();expect(fixture.task_page(page)).to_be_visible();fixture.close(page);status('active',True)
        page.evaluate("window.__marker=document.querySelector('.provider-connection .status-dot');window.__changes=0;window.__watcher=new MutationObserver(records=>window.__changes+=records.length);window.__watcher.observe(window.__marker.parentElement,{subtree:true,childList:true,attributes:true,characterData:true})")
        for _ in range(15):f.sockets[-1].send(json.dumps(f.state))
        page.wait_for_timeout(120)
        assert page.evaluate("window.__marker===document.querySelector('.provider-connection .status-dot')&&window.__changes===0")
        f.responses['test']={'ok':False,'error':'fixture check failed'}
        fixture.btn(page,'Test model').click();expect(page.locator('.action-feedback[role=alert]')).to_be_visible();expect(fixture.task_page(page)).to_have_count(0);status('failed',False)
        f.state['model']='studio-002';f.sockets[-1].send(json.dumps(f.state));expect(page.locator('.active-model')).to_have_text('studio-002');status('unknown',False)
        page.evaluate('window.scrollTo(0,0)');page.emulate_media(forced_colors='active')
        if page.evaluate("matchMedia('(forced-colors:active)').matches"):
            fact=lambda:page.locator('#connection').evaluate("el=>{const s=getComputedStyle(el,'::before');return {background:s.backgroundColor,border:s.borderColor}}")
            online=fact();assert online['background']==online['border'],online;shot(page,'forced-online')
            page.context.set_offline(True);expect(page.locator('#connection')).to_have_attribute('data-state','offline');offline=fact();assert offline['background']!=offline['border'],offline;shot(page,'forced-offline')
            RESULTS.append({'case':'forced-colors','online':online,'offline':offline})


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            nav_matrix(browser)
            focus_matrix(browser)
            status_and_forced_colors(browser)
        finally:
            browser.close()
    (EVIDENCE/f'{ENGINE}-shell-edges.json').write_text(json.dumps(RESULTS,ensure_ascii=False,indent=2))
    print(f'{ENGINE}: {len(RESULTS)} cases passed')
