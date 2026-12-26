import html
import json
import subprocess


def load(repo):
    module = repo/"tests/lib/native_question_fixtures.js"
    data = subprocess.run(
        ["node", "-e", "process.stdout.write(JSON.stringify(require(process.argv[1])))", str(module.resolve())],
        capture_output=True, check=True, text=True
    )
    fixture = json.loads(data.stdout)
    assert len(fixture["questionTypes"]) == 17
    result = {}
    for family, key in (("standard", "questionTypes"), ("extra", "special")):
        for name, item in fixture[key].items():
            slot = f'<section id="question-1-1" class="que notyetanswered {html.escape(item.get("type", name))} deferredfeedback">'
            slot += '<div class="formulation"><div class="qtext">'+html.escape(item["label"])+'</div><div class="answer">'
            slot += item["body"]+'</div></div></section>'
            page = fixture["neutralPage"].replace('<div id="fixture"></div>', '<div id="fixture">'+slot+'</div>')
            assert slot in page
            result[name] = {**item, "family":family, "html":page.encode("utf-8")}
    return result


def exercise(driver, target, fixture, output, wait, png):
    output.mkdir(exist_ok=True)
    records = []
    for name,item in fixture.items():
        driver.call("WebDriver:Navigate", url=f"{target}/mod/quiz/attempt.php?fixture={name}")
        host = wait(lambda:driver.select('div[style*="2147483640"]', many=True))[0]
        shadow=next(iter(driver.call("WebDriver:GetShadowRoot",id=next(iter(host.values()))).values()))
        def scope(selector):
            return selector if selector == ".pill" else ".pop:not(.out) " + selector
        def first(selector):
            return driver.select(scope(selector), shadow=shadow)
        def all_of(selector):
            return driver.select(scope(selector), shadow=shadow, many=True)
        driver.click(first(".pill"))
        q="[data-mse=question-text]"
        wait(lambda: all_of(q))
        assert driver.text(first(q))==item["label"],(name,driver.text(first(q)))
        type_=item["edit"]
        field=lambda kind:f"[data-mse=manual-{kind}]"
        def val(id_):
            return driver.js("return document.getElementById(arguments[0]).value",id_)
        def flag(id_):
            return driver.js("return document.getElementById(arguments[0]).checked",id_)
        def choose(index,value):
            opts=all_of(field("select")+" option[value="+value+"]")
            assert index<len(opts),(name,value,len(opts))
            driver.click(opts[index])
        def type_text(kind,value,index=0):
            node=all_of(field(kind))[index]
            driver.call("WebDriver:ElementSendKeys",id=next(iter(node.values())),text=value)
        def img(suffix):
            return png(output/(name+"-"+suffix+".png"),driver.call("WebDriver:TakeScreenshot",full=False))
        if type_ in ("text","number","textarea"):
            native_id={"text":("sample" if name=="calculatedsimple" else "note"),"number":"number","textarea":"essay"}[type_]
            value="4.5" if type_=="number" else "Paper notes"
            type_text("textarea" if type_=="textarea" else "input",value)
            wait(lambda: val(native_id)==value)
        elif type_ in ("select","matching","mixed","replaced","duplicate"):
            if type_=="duplicate":
                choose(0,"second");wait(lambda:val("dup")=="second")
            else:
                native_id={"select":"gap","matching":"matchA","mixed":"clozeA","replaced":"gap"}[type_]
                choose(0,"d");wait(lambda:val(native_id)=="d")
                if type_=="matching":
                    choose(1,"s");assert val("matchA")=="d" and val("matchB")=="s"
                elif type_=="mixed":
                    type_text("input","Paper notes");assert val("clozeB")=="Paper notes" and val(native_id)=="d"
                elif type_=="replaced":
                    driver.js("const a=document.getElementById('gap'),b=a.cloneNode(true);b.value='s';a.replaceWith(b)")
                    driver.click(first("[data-mse=panel-close]"))
                    wait(lambda: driver.attr(first(".pill"),"aria-expanded")=="false")
                    driver.click(first(".pill"));wait(lambda:all_of(field("select")))
                    assert val(native_id)=="s"
                    choose(0,"d");wait(lambda:val(native_id)=="d")
        elif type_=="multi":
            assert driver.attr(first(field("select")),"multiple") is not None
            choose(0,"c")
            wait(lambda:driver.js("return [...document.getElementById('multi').selectedOptions].map(x=>x.value).join('|')")== "a|c")
        elif type_ in ("radio","checks"):
            buttons=all_of(".group>.ans");assert len(buttons)==2,(name,len(buttons))
            driver.click(buttons[0]);wait(lambda:flag("a0"))
            driver.click(buttons[1]);wait(lambda:flag("a1"));assert flag("a0")== (type_=="checks")
            if type_=="checks":
                driver.click(buttons[1]);wait(lambda:not flag("a1"));assert flag("a0")
        elif type_=="native":
            assert all_of("[data-mse=native-controls]"),name
            before=driver.js("return document.getElementById('hiddenPlace')?.value??null")
            img("native")
            driver.click(first("[data-mse=native-controls]"))
            wait(lambda:driver.attr(first(".pill"),"aria-expanded")=="false")
            assert driver.js("return document.getElementById('hiddenPlace')?.value??null")==before
        elif type_=="description":
            assert all_of("[data-mse=question-description]") and not all_of('[data-mse^="manual-"] input'),name
        elif type_ in ("hiddenonly","missing"):
            assert not all_of(field("input")) and not all_of(field("select")),name
            if type_=="hiddenonly":assert not all_of(".group>.ans") and val("hiddenSelect")==""
        elif type_=="disabled":
            assert driver.attr(first(field("select")),"disabled") is not None
            assert val("readOnly")=="Fixed note" and val("hiddenText")=="Private placeholder" and val("hiddenValue")=="keep"
        else:
            raise AssertionError(f"Unknown fixture interaction: {type_}")
        if type_!="native":
            img("after")
        records.append({"name":name,"family":item["family"],"mode":type_,"pass":True})
    return records
