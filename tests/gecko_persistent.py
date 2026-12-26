"""Re-use a single disposable Firefox profile to check back navigation and tab isolation."""
import functools
import json
import time


def exercise(d, target, out, count, interval, host_selector, wait):
    one = d.call('WebDriver:GetWindowHandle')
    two = d.call('WebDriver:NewWindow', type='tab')['handle']
    def tab(handle):
        d.call('WebDriver:SwitchToWindow', handle=handle)
    def navigate(url):
        d.call('WebDriver:Navigate', url=target + url)
    def inspect():
        hosts = wait(lambda:d.select(host_selector, many=True))
        assert len(hosts) == 1
        root = next(iter(d.call('WebDriver:GetShadowRoot', id=next(iter(hosts[0].values()))).values()))
        select = functools.partial(d.select, shadow=root)
        if d.attr(select('.pill'),'aria-expanded') == 'false':
            d.click(select('.pill'))
        wait(lambda: select('.pop.in',many=True))
        return select
    def choose(idx):
        s = inspect()
        try:
            rows=wait(lambda:s('.pop.in .ans',many=True))
        except AssertionError:
            raise AssertionError('No answer rows: '+d.text(s('.pop.in'))+'; URL '+str(d.js('return location.href')))
        assert len(rows)==2
        if d.attr(rows[idx],'aria-pressed')!='true':
            d.click(rows[idx])
        wait(lambda: d.js('return document.getElementById(arguments[0]).checked', 'ab'[idx]))
        assert d.attr(s('.pop.in .ans',many=True)[idx],'aria-pressed')=='true'
    elapsed=time.monotonic()
    report=[]
    for i in range(count):
        clock=time.monotonic()
        tab(one)
        if i==0:
            navigate('/mod/quiz/attempt.php?attempt=local-a')
        else:
            assert d.js("return location.search")=='?attempt=local-a'
            assert d.js("return document.getElementById(arguments[0]).checked", 'ab'[(i-1)%2])
        choose(i%2)
        tab(two)
        if i==0:
            navigate('/mod/quiz/attempt.php?attempt=local-b')
        choose(1-i%2)
        tab(one)
        assert d.js("return document.getElementById(arguments[0]).checked", 'ab'[i%2])
        navigate('/neutral')
        assert not d.select(host_selector,many=True)
        d.call('WebDriver:Back')
        assert d.js("return location.search")=='?attempt=local-a'
        persisted=d.js("return document.getElementById(arguments[0]).checked", 'ab'[i%2])
        choose(i%2)
        tab(two)
        assert d.js("return document.getElementById(arguments[0]).checked", 'ab'[1-i%2])
        s=inspect()
        d.click(s('.pop.in [data-mse=settings-gear]'))
        wait(lambda:s('.pop.in [data-mse=back-btn]',many=True))
        d.click(s('.pop.in [data-mse=back-btn]'))
        wait(lambda:s('.pop.in .ans',many=True))
        s=inspect()
        d.click(s('.pop.in [data-mse=panel-close]'))
        wait(lambda:d.attr(s('.pill'),'aria-expanded')=='false')
        tab(one)
        case={'cycle':i+1,'elapsedSec':round(time.monotonic()-elapsed,2),'navigationPreservedRadio':persisted,'tabs':2}
        report.append(case)
        with (out/'persistent.jsonl').open('a') as log:
            log.write(json.dumps(case)+'\n')
        if i+1<count:
            time.sleep(max(0,interval-(time.monotonic()-clock)))
    tab(two)
    d.call('WebDriver:CloseWindow')
    tab(one)
    return report
