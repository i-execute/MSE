"""Install the unpacked add-on in a temporary local desktop Firefox and exercise its UI."""
import argparse
import base64
import contextlib
import functools
import hashlib
import json
import os
import signal
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import gecko_question_matrix
import gecko_persistent
import gecko_history_restore
import gecko_package_replace
import gecko_tab_motion
import gecko_mobile_viewport
import gecko_mobile_scroll


ROOT = Path(__file__).resolve().parents[1]
HOST = 'div[style*="2147483640"]'
PRACTICE = Path(__file__).parent / "fixtures/ui/mobile-practice.html"
PRIVILEGED_SHOT = """
const el=arguments[0], done=arguments[arguments.length-1], wg=el.browsingContext.currentWindowGlobal;
if(wg.documentURI.scheme!=='moz-extension'||wg.documentURI.filePath!=='/popup.html'){
  done('Unexpected popup');return;
}
wg.drawSnapshot(null,1,'rgb(255,255,255)').then(bitmap=>{
  const c=document.createElementNS('http://www.w3.org/1999/xhtml','canvas');
  c.width=bitmap.width;c.height=bitmap.height;
  const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);bitmap.close();
  const data=ctx.getImageData(0,0,c.width,c.height).data;
  let dark=0,light=0;
  for(let i=0;i<data.length;i+=16){if(data[i]<60&&data[i+1]<60&&data[i+2]<60)dark++;if(data[i]>175&&data[i+1]>175&&data[i+2]>175)light++;}
  done({uri:c.toDataURL('image/png'),width:c.width,height:c.height,darkFraction:dark/(data.length/16),brightSamples:light});
}).catch(e=>done(String(e)));
"""


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait(check, timeout=6):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            result = check()
        except (ConnectionError, OSError):
            result = None
        if result:
            return result
        time.sleep(0.06)
    raise AssertionError(f"Timed out: {check}")


def png(target, raw):
    data = base64.b64decode(raw, validate=True)
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    target.write_bytes(data)
    return list(int.from_bytes(data[i:i+4], "big") for i in (16, 20))


class Driver:
    def __init__(self, sock):
        self.socket = sock
        self.reader = sock.makefile("rb")
        self.sequence = 0

    def read(self):
        size = bytearray()
        while True:
            char = self.reader.read(1)
            if not char:
                raise EOFError("Firefox closed its test socket")
            if char == b":":
                break
            if len(size) >= 10 or not char.isdigit():
                raise ValueError("Invalid Marionette frame")
            size.extend(char)
        return json.loads(self.reader.read(int(size)))

    def call(self, cmd, **params):
        self.sequence += 1
        blob = json.dumps([0, self.sequence, cmd, params], separators=(",", ":")).encode()
        self.socket.sendall(str(len(blob)).encode() + b":" + blob)
        while True:
            kind, seq, error, result = self.read()
            if kind == 1 and seq == self.sequence:
                if error:
                    raise RuntimeError(f"{cmd}: {error['error']}: {error['message']}")
                if isinstance(result, dict) and set(result) == {"value"}:
                    return result["value"]
                return result

    def js(self, script, *args):
        return self.call("WebDriver:ExecuteScript", script=script, args=list(args), newSandbox=True)

    def chord(self, *keys):
        downs = [{"type":"keyDown","value":key} for key in keys]
        ups = [{"type":"keyUp","value":key} for key in reversed(keys)]
        self.call("WebDriver:PerformActions", actions=[{"id":"keys","type":"key","actions":downs+ups}])

    def select(self, selector, shadow=None, many=False):
        name = "WebDriver:FindElement" + ("s" if many else "")
        data = {"using": "css selector", "value": selector}
        if shadow is not None:
            name += "FromShadowRoot"
            data["shadowRoot"] = shadow
        return self.call(name, **data)

    def click(self, node):
        self.call("WebDriver:ElementClick", id=next(iter(node.values())))

    def rect(self, node):
        return self.call("WebDriver:GetElementRect", id=next(iter(node.values())))

    def text(self, node):
        return self.call("WebDriver:GetElementText", id=next(iter(node.values())))

    def attr(self, node, key):
        return self.call("WebDriver:GetElementAttribute", id=next(iter(node.values())), name=key)


class LocalPage(BaseHTTPRequestHandler):
    def __init__(self, *args, readings, matrix, **kwargs):
        self.matrix = matrix
        self.readings = readings
        super().__init__(*args, **kwargs)

    def do_GET(self):
        path = urlsplit(self.path).path
        self.readings.append(path)
        status = 200
        content_type = "text/html;charset=utf-8"
        if path == "/mod/quiz/attempt.php":
            case = parse_qs(urlsplit(self.path).query).get("fixture")
            if case and case[0] in self.matrix:
                payload = self.matrix[case[0]]["html"]
            else:
                payload = PRACTICE.read_bytes()
        elif path in ("/health","/offline/health","/motion/health"):
            if path=="/motion/health":time.sleep(1.0)
            status = 200 if path == "/health" else 503
            content_type = "application/json;charset=utf-8"
            payload = json.dumps({"name":"MSE","model":"Local sample"} if status == 200 else {"detail":"Local offline fixture"}).encode()
        elif path == "/neutral":
            payload = b"<!doctype html><title>Noneligible page</title>Outside quiz"
        elif path == "/favicon.ico":
            status, payload = 204, b""
        else:
            status, payload = 404, b""
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        cache_eligible=parse_qs(urlsplit(self.path).query).get("memory")==["eligible"]
        self.send_header("Cache-Control", "private, max-age=60" if cache_eligible else "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        self.readings.append("POST " + urlsplit(self.path).path)
        self.send_error(405)

    def log_message(self, fmt, *args):
        pass


def profile_prefs(target, marionette, unused_proxy):
    prefs = {
        "marionette.enabled": True, "marionette.port": marionette,
        "network.proxy.type": 1, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": unused_proxy,
        "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": unused_proxy,
        "network.proxy.no_proxies_on": "127.0.0.1, localhost", "network.trr.mode": 5,
        "network.captive-portal-service.enabled": False, "network.connectivity-service.enabled": False,
        "network.prefetch-next": False, "network.dns.disablePrefetch": True,
        "browser.shell.checkDefaultBrowser": False, "browser.startup.homepage_override.mstone": "ignore",
        "app.update.auto": False, "extensions.update.enabled": False,
        "ui.prefersReducedMotion": 1,
    }
    target.write_text("".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items()))


def capture_toolbar(driver, extension_id, output, shortcut=False):
    driver.call("Marionette:SetContext", value="chrome")
    if shortcut:
        driver.chord("\ue00a", "m")
    else:
        driver.click(driver.select("#unified-extensions-button"))
        item = '[data-extensionid="' + extension_id + '"][id$="-BAP"]'
        match = wait(lambda: driver.select(item, many=True))[0]
        driver.click(match)
    last = []
    def stable_render():
        visible = driver.select("panel[panelopen] browser.webextension-popup-browser", many=True)
        if not visible:
            return None
        popup = visible[0]
        try:
            screenshot = driver.call("WebDriver:ExecuteAsyncScript", script=PRIVILEGED_SHOT, args=[popup], newSandbox=True)
        except RuntimeError as err:
            if "stale element reference" not in str(err):
                raise
            return None
        if not isinstance(screenshot, dict) or screenshot["darkFraction"] < .65 or screenshot["brightSamples"] < 100:
            last.clear()
            return None
        dims = [screenshot["width"], screenshot["height"]]
        last.append(dims)
        return screenshot if len(last) >= 3 and last[-3:] == [dims]*3 and min(dims) > 180 else None
    image = wait(stable_render)["uri"]
    prefix = "data:image/png;base64,"
    assert image.startswith(prefix), "Could not capture popup surface"
    dims = png(output / "toolbar-popup.png", image.removeprefix(prefix))
    surface = driver.select("panel[panelopen] browser.webextension-popup-browser")
    popup_url = driver.js("const a=arguments[0].browsingContext.currentWindowGlobal.documentURI;return a.scheme==='moz-extension'&&a.filePath==='/popup.html'?a.spec:null",surface)
    assert popup_url and urlsplit(popup_url).path == "/popup.html"
    driver.chord("\ue00c")
    driver.call("Marionette:SetContext", value="content")
    return dims,popup_url


def check_popup_settings(d, popup_url, target, out, requests):
    d.call("WebDriver:Navigate", url=popup_url)
    field=d.select("#gatewayUrl")
    fid=next(iter(field.values()))
    def type_and_submit(value):
        d.call("WebDriver:ElementClear",id=fid)
        d.call("WebDriver:ElementSendKeys",id=fid,text=value)
        d.chord("\ue007")
    type_and_submit("not-an-address")
    wait(lambda:d.attr(field,"aria-invalid")=="true")
    assert "/health" not in requests
    type_and_submit(target)
    wait(lambda:d.text(d.select("#statusText"))=="Connected")
    assert d.text(d.select("#modelText"))=="Local sample"
    assert requests.count("/health")==1
    png(out/"settings-page-connected.png", d.call("WebDriver:TakeScreenshot",full=False))
    d.call("WebDriver:Refresh")
    assert wait(lambda:d.js("return document.getElementById('gatewayUrl').value"))==target
    field=d.select("#gatewayUrl")
    fid=next(iter(field.values()))
    type_and_submit(target+"/offline")
    wait(lambda:d.text(d.select("#statusText"))=="Offline")
    assert "503" in d.text(d.select("#modelText"))
    assert requests.count("/offline/health")==1
    png(out/"settings-page-unavailable.png", d.call("WebDriver:TakeScreenshot",full=False))
    d.call("WebDriver:Refresh")
    assert wait(lambda:d.js("return document.getElementById('gatewayUrl').value"))==target
    return {"actualExtensionPageInTab":True, "invalidRejected":True, "localHealthStatus":[200,503], "confirmedAddressPersisted":True}


def test_surface(driver, extension, server, output, toolbar, requests, matrix):
    manifest = json.loads((extension / "manifest.json").read_text())
    manifest_id = manifest["browser_specific_settings"]["gecko"]["id"]
    installed = driver.call("Addon:Install", path=str(extension), temporary=True)
    assert installed == manifest_id
    target = f"http://127.0.0.1:{server.server_port}"
    driver.call("WebDriver:Navigate", url=target + "/mod/quiz/attempt.php?attempt=local")
    host = wait(lambda: driver.select(HOST, many=True))[0]
    shadow = next(iter(driver.call("WebDriver:GetShadowRoot", id=next(iter(host.values()))).values()))
    first = functools.partial(driver.select, shadow=shadow)
    all_of = functools.partial(driver.select, shadow=shadow, many=True)
    launcher = first(".pill")
    assert driver.attr(launcher, "aria-expanded") == "false"
    shortcut = toolbar and extension.name == "Desktop"
    if shortcut:
        driver.call("Marionette:SetContext", value="chrome")
        driver.chord("\ue009", "\ue008", "u")
        driver.call("Marionette:SetContext", value="content")
    else:
        driver.click(launcher)
    wait(lambda: all_of(".pop.in"))
    dialog = first(".pop.in")
    assert driver.attr(dialog, "role") == "dialog"
    assert "Gateway not configured" in driver.text(dialog)
    assert len(all_of(".ans")) == 2
    site_css = driver.js("""const s=q=>getComputedStyle(document.querySelector('#page-style-probe '+q));
        return [s('.row').display,s('.btn').fontSize,s('.pop').borderRadius]""")
    assert site_css == ["grid", "18px", "3px"], f"Addon styles escaped their shell: {site_css}"
    dims = png(output / "panel.png", driver.call("WebDriver:TakeScreenshot",full=False))
    driver.click(first(".ans"))
    wait(lambda: driver.js("return document.getElementById('a').checked&&!document.getElementById('b').checked"))
    assert [driver.attr(node, "aria-pressed") for node in all_of(".ans")] == ["true", "false"]
    driver.click(all_of(".ans")[1])
    wait(lambda: driver.js("return !document.getElementById('a').checked&&document.getElementById('b').checked"))
    assert [driver.attr(node, "aria-pressed") for node in all_of(".ans")] == ["false", "true"]
    png(output/"manual.png", driver.call("WebDriver:TakeScreenshot",full=False))
    driver.click(first("[data-mse=settings-gear]"))
    wait(lambda: all_of("[data-mse=back-btn]"))
    wait(lambda: "Gateway URL" in driver.text(first(".pop.in")))
    driver.click(first("[data-mse=back-btn]"))
    wait(lambda: all_of("[data-mse=profile-btn]"))
    driver.click(first("[data-mse=profile-btn]"))
    wait(lambda: all_of("[data-mse=back-btn]"))
    wait(lambda: all_of("[data-mse-value-key]"))
    driver.click(first("[data-mse=panel-close]"))
    wait(lambda: driver.attr(first(".pill"), "aria-expanded") == "false")
    driver.call("WebDriver:Refresh")
    assert len(wait(lambda: driver.select(HOST, many=True))) == 1
    driver.call("WebDriver:Navigate", url=target+"/neutral")
    assert not driver.select(HOST, many=True)
    cases = gecko_question_matrix.exercise(driver, target, matrix, output/"types", wait, png) if matrix else []
    toolbar_size=None
    settings_result=None
    if toolbar:
        toolbar_size,popup_url = capture_toolbar(driver, manifest_id, output, shortcut=shortcut)
        settings_result=check_popup_settings(driver,popup_url,target,output,requests)
    assert set(requests) <= {"/mod/quiz/attempt.php", "/favicon.ico", "/neutral", "/health", "/offline/health"}, requests
    return {"extension": extension.name, "manifestVersion": manifest["manifest_version"],
            "manifestSha256": hashlib.sha256((extension / "manifest.json").read_bytes()).hexdigest(),
            "contentSha256": hashlib.sha256((extension / "content.js").read_bytes()).hexdigest(),
            "screenshots": {"content": dims, "toolbar": toolbar_size}, "requests": requests,
            "siteStyleSentinel": site_css, "installedSettingsCheck": settings_result, "questionCases": cases, "keyboard": "Firefox browser UI Ctrl+Shift+U and Alt+M" if shortcut else None, "actualInstall": True, "hostOS": "Linux desktop", "fixture": "local practice", "phone": False}


def run(args, platform):
    output = args.output.resolve() / platform.lower()
    output.mkdir(parents=True, exist_ok=True)
    requests = []
    matrix = gecko_question_matrix.load(args.repo.resolve()) if args.types else {}
    handler = functools.partial(LocalPage, readings=requests, matrix=matrix)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as srv, tempfile.TemporaryDirectory(prefix="mse-gecko-test-") as tmp:
        worker = threading.Thread(target=srv.serve_forever, daemon=True)
        worker.start()
        folder = Path(tmp)
        profile = folder/"profile"
        home = folder/"home"
        profile.mkdir()
        home.mkdir()
        mport = port()
        profile_prefs(profile/"user.js", mport, port())
        env = dict(os.environ, HOME=str(home), XDG_CACHE_HOME=str(home/"cache"), XDG_CONFIG_HOME=str(home/"config"),
                   XDG_DATA_HOME=str(home/"data"), XDG_STATE_HOME=str(home/"state"), MOZ_HEADLESS="1",
                   MOZ_CRASHREPORTER_DISABLE="1", MOZ_HEADLESS_WIDTH="1000" if platform=="Desktop" else "500",
                   MOZ_HEADLESS_HEIGHT="900")
        env.pop("MOZ_REMOTE_ALLOW_SYSTEM_ACCESS", None)
        if args.toolbar:
            env["MOZ_REMOTE_ALLOW_SYSTEM_ACCESS"]="1"
        extension = folder / platform
        shutil.copytree(args.repo.resolve()/"Extensions"/platform, extension)
        package_hashes = {str(f.relative_to(extension)):hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(extension.rglob("*")) if f.is_file()}
        profile_name=args.android_profile
        if profile_name or args.motion_audit and platform=="Android":
            with (profile/"user.js").open("a") as profile_file:
                for key in ("ui.primaryPointerCapabilities","ui.allPointerCapabilities"):
                    profile_file.write('user_pref('+json.dumps(key)+', 1);\n')
        if args.motion_audit:
            with (profile/"user.js").open("a") as profile_file:
                profile_file.write('user_pref("ui.prefersReducedMotion", '+("1" if args.motion_audit=="reduce" else "0")+');\n')
        if args.large_text:
            with (profile/"user.js").open("a") as profile_file:
                for group in ("x-western","x-cyrillic","x-unicode"):
                    profile_file.write('user_pref("font.minimum-size.'+group+'", 22);\n')
        bidi_args=["--remote-debugging-port",str(port())] if profile_name else []
        with open(output/"run.log","wb") as log:
            proc = subprocess.Popen([str(args.firefox.resolve()), "--headless", "--marionette", "--new-instance",
                                     "--profile",str(profile),*bidi_args,"about:blank"],env=env,stdout=log,stderr=log,start_new_session=True)
            try:
                def connect():
                    if proc.poll() is not None:
                        raise RuntimeError("Firefox exited before startup; see run.log")
                    return socket.create_connection(("127.0.0.1",mport),timeout=.25)
                with wait(connect,25) as conn, contextlib.ExitStack() as cleanup:
                    conn.settimeout(35)
                    driver=Driver(conn)
                    assert driver.read()["applicationType"] == "gecko"
                    caps={"webSocketUrl":True} if profile_name else {}
                    session=driver.call("WebDriver:NewSession",pageLoadStrategy="normal",**caps)
                    vp=None
                    if profile_name:
                        vp=gecko_mobile_viewport.Viewport(session["capabilities"]["webSocketUrl"])
                        cleanup.callback(vp.socket.close)
                        vp.apply(*gecko_mobile_viewport.PROFILES[profile_name])
                    if args.history_restore:
                        report=gecko_history_restore.exercise(driver,extension,srv,output,requests,wait,png,HOST)
                    elif args.replace_from:
                        old=folder/"previous"/platform
                        shutil.copytree(args.replace_from.resolve()/"Extensions"/platform,old)
                        report=gecko_package_replace.exercise(driver,old,extension,srv,output,requests,wait,png,HOST,capture_toolbar)
                    elif args.motion_audit:
                        report=gecko_tab_motion.exercise(driver,extension,srv,output,requests,wait,png,HOST,args.motion_audit=="reduce")
                        assert set(requests)<={"/mod/quiz/attempt.php","/favicon.ico","/neutral","/motion/health"}
                    else:
                        report=test_surface(driver,extension,srv,output,args.toolbar,requests,matrix)
                    report["packageFileDigests"]=package_hashes
                    if vp and not args.motion_audit:
                        w,h,scale=gecko_mobile_viewport.PROFILES[profile_name]
                        assert all(abs(n-m*scale)<=1 for n,m in zip(report["screenshots"]["content"],[w,h]))
                        report["mobileEmulation"]=gecko_mobile_viewport.touch(driver,vp,profile_name,f"http://127.0.0.1:{srv.server_port}",output,HOST,wait,png)
                        vp.apply(*gecko_mobile_viewport.PROFILES[profile_name])
                        report["nativeScroll"]=gecko_mobile_scroll.exercise(driver,f"http://127.0.0.1:{srv.server_port}",output,HOST,wait,png)
                        report["mobileKeyboard"]=gecko_mobile_viewport.keyboard(driver,vp,profile_name,f"http://127.0.0.1:{srv.server_port}",output,HOST,wait,png)
                        assert set(requests) <= {"/mod/quiz/attempt.php","/favicon.ico","/neutral"}
                    if vp and args.motion_audit:
                        w,h,scale=gecko_mobile_viewport.PROFILES[profile_name]
                        assert all(abs(n-m*scale)<=1 for n,m in zip(report["screenshots"]["content"],[w,h]))
                        report["viewport"]=[w,h]
                        report["dpr"]=scale
                    if args.large_text:
                        vp.apply(*gecko_mobile_viewport.PROFILES[profile_name])
                        report["largeText"]=gecko_mobile_viewport.large_text(driver,f"http://127.0.0.1:{srv.server_port}",output,HOST,wait,png)
                    if args.persistent_cycles:
                        assert not args.toolbar, "Use a separate nonprivileged profile for the endurance pass"
                        report["persistent"]=gecko_persistent.exercise(driver,f"http://127.0.0.1:{srv.server_port}",output,args.persistent_cycles,args.interval,HOST,wait)
                        assert set(requests) <= {"/mod/quiz/attempt.php","/favicon.ico","/neutral"}
                    report["browser"]=session["capabilities"]["browserVersion"]
                    report["buildID"]=session["capabilities"]["moz:buildID"]
                    (output/"result.json").write_text(json.dumps(report,indent=2))
                    driver.call("Marionette:Quit",flags=["eForceQuit"])
                    print(json.dumps(report,ensure_ascii=False))
            finally:
                if proc.poll() is None:
                    os.killpg(proc.pid,signal.SIGTERM)
                try:
                    proc.wait(5)
                except subprocess.TimeoutExpired:
                    os.killpg(proc.pid,signal.SIGKILL)
                    proc.wait()
                srv.shutdown()


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firefox",required=True,type=Path,help="Local official Firefox executable")
    parser.add_argument("--repo",type=Path,default=ROOT)
    parser.add_argument("--output",required=True,type=Path)
    parser.add_argument("--platform",choices=("Android","Desktop","both"),default="both")
    parser.add_argument("--types",action="store_true",help="Render all standard and supplemental synthetic question fixtures")
    parser.add_argument("--toolbar",action="store_true",help="Permit native browser UI automation only in the temporary empty test profile")
    parser.add_argument("--persistent-cycles",type=int,default=0,help="Repeat history and two-tab checks in this local profile")
    parser.add_argument("--interval",type=float,default=0,help="Start-to-start seconds between persistent cycles")
    parser.add_argument("--android-profile",choices=gecko_mobile_viewport.PROFILES,help="Use real Gecko at this emulated viewport and DPR with synthetic trusted touch input")
    parser.add_argument("--large-text",action="store_true",help="Verify minimum font size 22px on multiline Cyrillic controls")
    parser.add_argument("--motion-audit",choices=("full","reduce"),help="Verify actual tab visibility, idle and busy animation against a local delayed error")
    parser.add_argument("--replace-from",type=Path,help="Inspect replacing a temporary same-ID add-on in this fresh local test profile")
    parser.add_argument("--history-restore",action="store_true",help="Measure native history Back/Forward on an explicitly cache-eligible local document")
    args=parser.parse_args()
    if args.history_restore and (args.toolbar or args.types or args.persistent_cycles or args.motion_audit or args.android_profile or args.replace_from):
        parser.error("--history-restore is a separate native test")
    if args.replace_from and (not args.toolbar or args.types or args.persistent_cycles or args.motion_audit):
        parser.error("--replace-from requires standalone --toolbar")
    if args.motion_audit and (args.toolbar or args.types or args.persistent_cycles or args.large_text):
        parser.error("--motion-audit is a separate installed add-on test")
    if args.large_text and not args.android_profile:
        parser.error("--large-text requires an emulated Android profile")
    if args.android_profile and (args.platform!="Android" or args.toolbar or args.persistent_cycles):
        parser.error("--android-profile requires --platform Android without --toolbar or --persistent-cycles")
    if args.toolbar and args.persistent_cycles or not 0 <= args.persistent_cycles <= 120 or not 0 <= args.interval <= 300:
        parser.error("Use 0-120 persistent cycles, 0-300 second intervals, without --toolbar")
    for platform in (("Android","Desktop") if args.platform=="both" else (args.platform,)):
        run(args,platform)
