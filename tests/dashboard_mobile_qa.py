import os
import json
import re
from pathlib import Path
from PIL import Image, ImageChops
from io import BytesIO

from playwright.sync_api import sync_playwright, expect
import bot_browser as fixture


ENGINE = os.environ.get('MSE_TEST_BROWSER', 'chromium')
EVIDENCE = Path(os.environ.get('MSE_DASHBOARD_EVIDENCE', '/tmp/mse-dashboard-mobile-evidence'))
EVIDENCE.mkdir(exist_ok=True, parents=True)
RESULTS = []

def screenshot(page, name):
    return page.screenshot(path=str(EVIDENCE / f'{ENGINE}-{name}.png'))

def no_overlays(page):
    assert not page.locator('#toasts,.toast,.toast-region,dialog,[aria-modal=true],[popover],.sheet').count()

def word_geometry(page):
    return page.locator('#connection').evaluate(r"""e => {
      const node=e.firstChild, rect=e.getBoundingClientRect();
      if(node?.nodeType!==Node.TEXT_NODE) return {missing:true};
      const words=[...node.data.matchAll(/\S+/g)].map(m=>{
        const range=document.createRange();range.setStart(node,m.index);range.setEnd(node,m.index+m[0].length);
        const boxes=[...range.getClientRects()];
        return {word:m[0], fragments:boxes.length, outside:boxes.some(b=>b.left<0||b.right>innerWidth+1)}
      });
      const refresh=document.querySelector('#refresh').getBoundingClientRect();
      const overlap=rect.left<refresh.right&&rect.right>refresh.left&&rect.top<refresh.bottom&&rect.bottom>refresh.top;
      return {words,overlap}
    }""")

def check_header(page):
    result = word_geometry(page)
    assert not result.get('missing'), result
    assert result['words'] and all(w['fragments']==1 and not w['outside'] for w in result['words']), result
    assert not result['overlap'], result
    return result

def layout(page):
    return page.evaluate("""() => {
      const w=innerWidth, root=document.documentElement;
      const outside=[...document.querySelectorAll('main *')].filter(e=>e instanceof HTMLElement&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden').filter(e=>{
         const r=e.getBoundingClientRect();return r.right>w+1||r.left<-1||(e.scrollWidth>e.clientWidth+2&&getComputedStyle(e).overflowX==='visible')
      }).map(e=>e.tagName+'.'+e.className).slice(0,20);
      return {scrollWidth:root.scrollWidth,width:w,outside}
    }""")

def mobile_matrix(browser):
    for width,height in [(320,568),(390,844)]:
        for zoom in (100,200):
            f=fixture.Fixture()
            f.state.update(model='VeryLongModelIdentifier'+'Abcdefghij'*16,
                models=['VeryLongModelIdentifier'+'Abcdefghij'*16,'AnotherModel'+'abcdefghij'*12],
                providerBase='https://'+('verylonghostname'*3)+'.example.com/v1/'+('longpath'*8))
            f.state['devices'][0]['deviceName']='Длинное имя '+('ИмяУстройства'*15)
            f.state['devices'][0]['accounts'][0]['name']='وصف '+('ИмяПользователя'*15)
            f.state['log'].append({'text':'UnbrokenLongEvent'+('verylongsegment'*20),'level':'error','at':'2026-01-05T13:00:00Z'})
            with fixture.case(browser,f,width=width,height=height) as (page,_):
                expect(page.locator('main h1')).to_have_text('Overview')
                page.emulate_media(reduced_motion='reduce')
                page.evaluate(f"document.documentElement.style.fontSize='{zoom}%'")
                expect(page.locator('#connection')).to_have_attribute('data-state','connecting')
                connecting=check_header(page)
                screenshot(page,f'{width}-{zoom}-connecting')
                f.sockets[-1].send(json.dumps(f.state))
                expect(page.locator('#connection')).to_have_attribute('data-state','connected')
                check_header(page)
                for route in ['Overview','Access','Gateway','Activity','System']:
                    fixture.tab(page,route)
                    page.evaluate('window.scrollTo(0,0)')
                    page.wait_for_timeout(50)
                    fact=layout(page)
                    assert fact['scrollWidth']<=width+1 and not fact['outside'], (route,zoom,fact)
                    no_overlays(page)
                    header=check_header(page)
                    screenshot(page,f'{width}-{zoom}-{route.lower()}')
                    page.evaluate('window.scrollTo(0,document.documentElement.scrollHeight)')
                    bottom=page.evaluate("""() => ({main:document.querySelector('main').getBoundingClientRect().bottom,nav:document.querySelector('nav').getBoundingClientRect().top})""")
                    assert bottom['main']<=bottom['nav']+1,(route,zoom,bottom)
                    RESULTS.append({'case':'route','width':width,'zoom':zoom,'route':route,'layout':fact,'bottom':bottom,'header':header})
                page.context.set_offline(True)
                expect(page.locator('#connection')).to_have_attribute('data-state','offline');offline=check_header(page)
                screenshot(page,f'{width}-{zoom}-offline')
                page.context.set_offline(False)
                expect(page.locator('#connection')).to_have_attribute('data-state','connecting')
                f.sockets[-1].close()
                expect(page.locator('#connection')).to_have_attribute('data-state','reconnecting')
                reconnect=check_header(page)
                screenshot(page,f'{width}-{zoom}-reconnecting')
                RESULTS.append({'case':'connection','width':width,'zoom':zoom,'connecting':connecting,'offline':offline,'reconnecting':reconnect})

def keyboard_and_receipts(browser, motion):
    for width,height in [(320,568),(390,844)]:
        with fixture.case(browser,width=width,height=height) as (page,f):
            expect(page.locator('main h1')).to_have_text('Overview')
            f.sockets[-1].send(json.dumps(f.state))
            expect(page.locator('#connection')).to_have_attribute('data-state','connected')
            page.emulate_media(reduced_motion=motion)
            fixture.tab(page,'Activity')
            field=page.get_by_role('searchbox',name='Search activity')
            field.fill('Provider');field.focus()
            page.evaluate("""() => {Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>innerHeight-250});visualViewport.dispatchEvent(new Event('resize'))}""")
            expect(page.locator('html')).to_have_attribute('data-keyboard-open','')
            expect(page.locator('nav')).to_be_hidden()
            expect(field).to_be_focused();expect(field).to_have_value('Provider')
            screenshot(page,f'{width}-{motion}-keyboard-open')
            page.evaluate("""() => {delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'))}""")
            expect(page.locator('nav')).to_be_visible();expect(field).to_have_value('Provider')
            page.get_by_role('button',name=re.compile('Provider unavailable')).click()
            task=fixture.task_page(page)
            task.get_by_text('View raw data',exact=True).click()
            copy=fixture.btn(task,'Copy')
            page.evaluate("""() => {window.__fixtureCopy={fail:false,writes:0};Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(){if(window.__fixtureCopy.fail)throw Error('fixture');window.__fixtureCopy.writes++}}})}""")
            copy.scroll_into_view_if_needed()
            page.wait_for_timeout(80)
            before=screenshot(page,f'{width}-{motion}-before-copy')
            copy.evaluate('''b=>{window.receiptMotion=null;const o=new MutationObserver(()=>{if(b.dataset.actionFeedback==='confirmed'){window.receiptMotion=getComputedStyle(b).animationName;o.disconnect()}});o.observe(b,{attributes:true,attributeFilter:['data-action-feedback']})}''')
            copy.click()
            expect(copy).to_have_attribute('data-feedback-kind','check')
            expect(page.locator('#feedback-live')).to_have_text('Copied')
            after=screenshot(page,f'{width}-{motion}-after-copy')
            box=copy.bounding_box()
            diff=ImageChops.difference(Image.open(BytesIO(before)).convert('RGB'),Image.open(BytesIO(after)).convert('RGB')).convert('L')
            pixels=diff.load();changed=outside=0
            for y in range(diff.height):
                for x in range(diff.width):
                    if pixels[x,y]>30:
                        changed+=1
                        if not (box['x']-6<=x<=box['x']+box['width']+6 and box['y']-6<=y<=box['y']+box['height']+6):
                            outside+=1
            assert outside<=diff.width*diff.height*.03, {'changed':changed,'outside':outside}
            no_overlays(page)
            assert page.locator('#feedback-live').bounding_box()['height']<=1
            assert page.evaluate('window.receiptMotion')==('none' if motion=='reduce' else 'control-receipt')
            page.evaluate('window.__fixtureCopy.fail=true')
            copy.focus()
            copy.click()
            error=task.locator('.action-feedback[role=alert]')
            expect(error).to_contain_text('Could not copy')
            assert error.evaluate("e=>getComputedStyle(e).position") not in {'fixed','absolute'}
            expect(copy).to_be_focused()
            error_rect=error.bounding_box();nav_rect=page.locator('nav').bounding_box();copy_rect=copy.bounding_box()
            assert error_rect['y']+error_rect['height']<=nav_rect['y']+1,(error_rect,nav_rect)
            assert copy_rect['y']>=-1 and copy_rect['y']+copy_rect['height']<=nav_rect['y']+1,(copy_rect,nav_rect)
            no_overlays(page);screenshot(page,f'{width}-{motion}-copy-error')
            fixture.close(page)
            expect(page.get_by_role('button',name=re.compile('Provider unavailable'))).to_be_focused()
            RESULTS.append({'case':'receipt','width':width,'motion':motion,'errorBottom':error_rect['y']+error_rect['height'],'navTop':nav_rect['y'],'changedPixels':changed,'outsideControlPixels':outside,'totalPixels':diff.width*diff.height,'keyboardFocus':True,'localError':True})

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            mobile_matrix(browser)
            keyboard_and_receipts(browser,'reduce')
            keyboard_and_receipts(browser,'no-preference')
        finally:
            browser.close()
    (EVIDENCE/f'{ENGINE}-mobile-qa.json').write_text(json.dumps(RESULTS,ensure_ascii=False,indent=2))
    print(f'{ENGINE}: {len(RESULTS)} test records; all fixture checks passed')
