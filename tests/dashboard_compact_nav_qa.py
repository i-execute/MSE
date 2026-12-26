import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
import bot_browser as fx
from dashboard_handset_qa import device_profiles, handset, insets, ready


OUT=Path(os.environ.get('MSE_NAV_EVIDENCE','/tmp/mse-compact-nav'))
OUT.mkdir(exist_ok=True,parents=True)
ENGINE=os.environ.get('MSE_TEST_BROWSER','chromium')
CHECKS=[]


def compact_nav(browser,platform,w,h,dpr):
    with handset(browser,platform,w,h,dpr) as (p,f):
        ready(p,f);p.evaluate('displayConfirm(true)')
        nav=p.get_by_role('navigation');body=p.locator('main');expect(nav).to_be_visible()
        for width,height,scale,compact in [(w,h,100,False),(320,320,200,True),(280,360,250,True),(580,300,200,True),(320,568,200,False),(280,650,200,True),(w,h,100,False)]:
            p.set_viewport_size({'width':width,'height':height});p.evaluate('''([s])=>{document.documentElement.style.fontSize=s+'%';Telegram.WebApp.viewportStableHeight=innerHeight;Telegram.WebApp.viewportHeight=innerHeight;fixtureSdk.emit('viewportChanged',{isStateStable:true})}''',[scale]);p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
            insets(p,[0,45,0,59] if width==580 else [0,0,0,0],[0,0,0,0])
            navfacts=nav.evaluate('''n=>({height:n.getBoundingClientRect().height,innerHeight,overflow:n.scrollWidth>n.clientWidth+1,rows:new Set([...n.children].map(c=>Math.round(c.getBoundingClientRect().top))).size,pageOverflow:document.documentElement.scrollWidth>innerWidth+1})''')
            assert not navfacts['pageOverflow'],navfacts
            if width==580:
                for direction in ['rtl','ltr']:
                    p.evaluate('(value)=>document.documentElement.dir=value',direction)
                    box=nav.bounding_box();assert box['x']>=59 and box['x']+box['width']<=width-45,(box,'physical native cutout',direction)
                    for name in ['System','Overview']:
                        tab=nav.get_by_role('button',name=name,exact=True);tab.focus();tab.press('Enter');expect(body.locator('h1')).to_have_text(name)
                        hit=tab.evaluate('''b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}''');assert hit,(name,'native cutout',direction)
            if compact:
                assert navfacts['rows']==1 and navfacts['height']<=height*.44,(width,height,scale,navfacts)
                for name in ['System','Gateway','Activity','Access','Overview']:
                    tab=nav.get_by_role('button',name=name,exact=True);tab.focus();expect(tab).to_be_focused();tab.press('Enter');expect(body.locator('h1')).to_have_text(name)
                    hit=tab.evaluate('''b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}''');assert hit,(name,width,height)
                assert p.locator('#appbar').bounding_box()['height']<=height*.33,(width,height,scale,'appbar too tall')
                assert body.evaluate("m=>m.matches(':focus-visible')&&getComputedStyle(m).outlineStyle==='none'&&getComputedStyle(m.querySelector('.page-heading h1')).textDecorationLine.includes('underline')"),'screen-sized focus outline'
                if width==320 and height==320: p.screenshot(path=str(OUT/(ENGINE+'-compact.png')),scale='device')
            else:
                assert not navfacts['overflow'],navfacts
            CHECKS.append({'viewport':[width,height],'fontPercent':scale,'compact':compact,**navfacts})


if __name__=='__main__':
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.environ.get('MSE_TEST_BROWSER_BIN'))
        try:
            profile=('ios',430,932,3) if ENGINE=='webkit' else ('android',412,915,2.625)
            compact_nav(browser,*profile)
            (OUT/(ENGINE+'.json')).write_text(json.dumps(CHECKS,indent=2));print(f'PASS {ENGINE}: {len(CHECKS)} responsive dock states')
        finally:browser.close()
