import json
import math
import os
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw
from playwright.sync_api import expect, sync_playwright
from dashboard_handset_qa import device_profiles, handset, ready


ENGINE=os.getenv('MSE_TEST_BROWSER','chromium')
OUT=Path(os.getenv('MSE_PRESS_EVIDENCE','/tmp/mse-press-pixels'))


def run_case(browser,platform,width,height,dpr):
    with handset(browser,platform,width,height,dpr) as (p,f):
        ready(p,f);p.evaluate('displayConfirm(true)');p.wait_for_function("document.fonts.status==='loaded'")
        use_touch=ENGINE=='chromium' and platform=='android'
        device=p.context.new_cdp_session(p) if use_touch else None
        def snapshot():
            return Image.open(BytesIO(p.screenshot(scale='css',animations='disabled'))).convert('RGB')
        result=[]
        for name,selector in [('refresh','#refresh'),('gateway-tab','nav [data-page=gateway]'),('statistic-range','main .segmented button:last-child')]:
            if name=='statistic-range':p.locator('nav [data-page=overview]').click()
            btn=p.locator(selector).first;expect(btn).to_be_visible();btn.scroll_into_view_if_needed();box=btn.bounding_box()
            assert box and box['x']>=-1 and box['y']>=-1 and box['x']+box['width']<=width+1 and box['y']+box['height']<=height+1
            x=box['x']+box['width']/2;y=box['y']+box['height']/2
            if not use_touch:p.mouse.move(x,y)
            p.wait_for_timeout(160);before=snapshot()
            btn.evaluate("""el=>{window.qaPressSignals=[];for(const ev of ['pointerdown','touchstart'])el.addEventListener(ev,e=>{if(el.contains(e.target))qaPressSignals.push(ev)},{once:true,passive:true})}""")
            if use_touch:device.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
            else:p.mouse.down()
            try:
                p.wait_for_timeout(100)
                down=p.evaluate("([x,y])=>{const el=document.elementFromPoint(x,y)?.closest('button');return {press:el?.matches(':active'),el:el?.getAttribute('aria-label')||el?.textContent?.trim()}}",[x,y]);assert down['el']
                signals=p.evaluate('qaPressSignals');assert 'pointerdown' in signals and (not use_touch or 'touchstart' in signals),signals
                if not use_touch:assert down['press'],down
                tap=btn.evaluate('el=>getComputedStyle(el).webkitTapHighlightColor');assert tap in ('rgba(0, 0, 0, 0)','transparent'),tap
                during=snapshot();diff=ImageChops.difference(before,during);channels=diff.split();mask=ImageChops.lighter(ImageChops.lighter(channels[0],channels[1]),channels[2]).point(lambda v:255 if v>=16 else 0)
                region=(math.floor(box['x'])-5,math.floor(box['y'])-5,math.ceil(box['x']+box['width'])+5,math.ceil(box['y']+box['height'])+5)
                outside=mask.copy();ImageDraw.Draw(outside).rectangle(region,fill=0);n=outside.histogram()[255];changed=mask.histogram()[255];area=width*height
                assert n<=max(8,int(area*.0004)),(platform,name,n,changed,outside.getbbox())
                assert not p.locator('[aria-modal=true],.toast,dialog,[popover]').count()
                lead=f'{ENGINE}-{platform}-{name}';before.save(OUT/(lead+'-before.png'));during.save(OUT/(lead+'-press.png'))
                result.append({'control':name,'platform':platform,'input':'CDP touch contact' if use_touch else 'Playwright mouse down','buttonActive':bool(down['press']),'inputEvents':signals,'tapHighlight':tap,'cssViewport':[width,height],'changedPixels':changed,'outsideButtonPixels':n,'pixelThreshold':16,'controlBounds':box})
            finally:
                if use_touch:device.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
                else:p.mouse.up()
            if name=='gateway-tab':expect(p.locator('main h1')).to_have_text('Gateway')
        if device:device.detach()
        return result


if __name__=='__main__':
    OUT.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        device_profiles(pw);browser=getattr(pw,ENGINE).launch(executable_path=os.getenv('MSE_TEST_BROWSER_BIN'))
        try:
            cases=[]
            for profile in ([('android',412,915,2.625),('desktop',1440,900,1)] if ENGINE=='chromium' else [('ios',430,932,3)]):cases+=run_case(browser,*profile)
            (OUT/f'{ENGINE}.json').write_text(json.dumps({'browserVersion':browser.version,'cases':cases},indent=2));print(f'PASS {ENGINE}: {len(cases)} held presses, changed pixels outside button: {[x["outsideButtonPixels"] for x in cases]}',flush=True)
        finally:browser.close()
