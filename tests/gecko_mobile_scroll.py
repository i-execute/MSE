"""Use Firefox wheel scrolling and trusted touch selection inside a long local manual list."""
import time


def exercise(d,target,out,host_selector,wait,png):
    d.call('WebDriver:Navigate',url=target+'/mod/quiz/attempt.php?attempt=local-scroll')
    d.js("""const group=document.querySelector('.answer');group.replaceChildren();document.body.style.minHeight='250vh';
    for(let i=1;i<=30;i++){
      const row=document.createElement('div'),input=document.createElement('input'),label=document.createElement('label');
      input.type='radio';input.name='q1:1_answer';input.id='option'+i;input.value=String(i);
      label.htmlFor=input.id;label.textContent='Entry '+String(i).padStart(2,'0')+' for your outline';
      row.append(input,label);group.append(row);
    }
    document.body.dataset.localInputChanges='0';document.querySelector('.answer').addEventListener('change',()=>{
      document.body.dataset.localInputChanges=String(1+Number(document.body.dataset.localInputChanges));
    });""")
    host=wait(lambda:d.select(host_selector,many=True))[0]
    shadow=next(iter(d.call('WebDriver:GetShadowRoot',id=next(iter(host.values()))).values()))
    pill=d.select('.pill',shadow)
    d.click(pill)
    wait(lambda:len(d.select('.pop.in .ans',shadow,many=True))==30)
    def read():
        return d.js("""const root=arguments[0].getRootNode(),p=root.querySelector('.pop.in'),pb=p.querySelector('.pb');
        const sc=pb.scrollHeight>pb.clientHeight+1&&getComputedStyle(pb).overflowY!=='visible'?pb:p;
        const bounds=sc.getBoundingClientRect(),labels=[...p.querySelectorAll('.ans')];
        const safe=labels.map((n,i)=>{const r=n.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
          return r.top>=bounds.top+2 && r.bottom<=bounds.bottom-2 && root.elementFromPoint(x,y)?.closest('.ans')===n?{x,y,index:i+1}:null;}).filter(Boolean);
        return {pageY:scrollY,top:sc.scrollTop,max:sc.scrollHeight-sc.clientHeight,scroller:sc.className,
          overscroll:getComputedStyle(sc).overscrollBehaviorY,safe,bounds:{l:bounds.left,r:bounds.right,t:bounds.top,b:bounds.bottom},
          checked:document.querySelector('.answer input:checked')?.value??null,changed:Number(document.body.dataset.localInputChanges)};""",pill)
    def move(x,y,duration=0):return {'type':'pointerMove','duration':duration,'origin':'viewport','x':round(x),'y':round(y)}
    down={'type':'pointerDown','button':0};up={'type':'pointerUp','button':0}
    def send(ops):d.call('WebDriver:PerformActions',actions=[{'type':'pointer','id':'scroll-finger','parameters':{'pointerType':'touch'},'actions':ops}])
    def swipe_up(state):
        r=state['bounds'];height=r['b']-r['t']
        x=round((r['l']+r['r'])/2);y=round((r['t']+r['b'])/2)
        d.call('WebDriver:PerformActions',actions=[{'type':'wheel','id':'scroll-wheel','actions':[
            {'type':'scroll','origin':'viewport','x':x,'y':y,'deltaX':0,'deltaY':max(80,round(.65*height)),'duration':250}]}])
    def settle():
        previous=None;equal=0
        for _ in range(32):
            state=read();key=(state['pageY'],state['top'])
            if key==previous:
                equal+=1
                if equal>=3:return state
            else:equal=0
            previous=key;time.sleep(.07)
        return state
    first=read()
    assert first['max']>350 and first['pageY']==0 and first['safe'] and first['checked'] is None,first
    swipe_up(first)
    middle=settle()
    assert middle['top']>first['top']+30 and middle['pageY']==0 and middle['safe'],middle
    assert middle['checked'] is None and middle['changed']==0
    choice=middle['safe'][len(middle['safe'])//2]
    send([move(choice['x'],choice['y']),down,{'type':'pause','duration':70},up])
    wait(lambda:read()['checked']==str(choice['index']))
    assert read()['changed']==1
    png(out/'scroll-manual-choice.png',d.call('WebDriver:TakeScreenshot',full=False))
    d.js("""const p=arguments[0].getRootNode().querySelector('.pop.in'),b=p.querySelector('.pb');
    const sc=b.scrollHeight>b.clientHeight+1&&getComputedStyle(b).overflowY!=='visible'?b:p;
    sc.scrollTop=sc.scrollHeight;""",pill)
    bottom=settle()
    assert abs(bottom['max']-bottom['top'])<2 and bottom['pageY']==0,bottom
    swipe_up(bottom)
    final=settle()
    assert final['checked']==str(choice['index']) and final['changed']==1,final
    assert bottom['overscroll']=='contain'
    standalone_delta=None
    if final['pageY']!=bottom['pageY']:
        d.js("""const test=document.createElement('div');test.id='local-scroll-standard';
        test.style.cssText='position:fixed;left:8px;top:10px;width:210px;height:120px;overflow:auto;overscroll-behavior-y:contain;z-index:2147483647;background:white';
        const content=document.createElement('p');content.style.height='800px';content.textContent='Local scroll reference';
        test.append(content);document.body.append(test);test.scrollTop=test.scrollHeight;""")
        off=d.js('return scrollY')
        d.call('WebDriver:PerformActions',actions=[{'type':'wheel','id':'standalone-wheel','actions':[{'type':'scroll','origin':'viewport','x':90,'y':60,'deltaX':0,'deltaY':160,'duration':250}]}])
        after=settle()
        standalone_delta=round(after['pageY']-off,1)
        assert standalone_delta>0,'Only the extension chained scroll: '+str((bottom,final,after))
        d.js("document.getElementById('local-scroll-standard').remove()")
    png(out/'scroll-boundary.png',d.call('WebDriver:TakeScreenshot',full=False))
    return {'scroller':first['scroller'],'wheelScrolledCssPx':round(middle['top']-first['top'],1),'manualIndex':choice['index'],
      'singleInputChange':True,'emptyBeforeTap':True,'bottomHostScrollDeltaCssPx':round(final['pageY']-bottom['pageY'],1),
      'overscrollPolicy':bottom['overscroll'],'plainHtmlWebDriverOuterScrollCssPx':standalone_delta,
      'physicalWheelVerified':False}
