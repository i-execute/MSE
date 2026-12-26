from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import mimetypes
import os
import re
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


WEB = Path(__file__).resolve().parents[1] / "Server" / "bot" / "web"
BASE = "https://127.0.0.1:18443"
PREFIX = "/miniapp/"
ENTRY = BASE + PREFIX + "index.html"
PROVIDER = "https://example.org/v1"
SESSION = "fixture-owner-session"
PREVIEW = "fixture-preview"
TEST_VALUE = "temporary-fixture-input"
SDK = """
(() => {
  const handlers = new Map(), back = new Set(), haptics = [];
  const BackButton = {
    visible: false, onClick(f) { back.add(f) }, offClick(f) { back.delete(f) },
    show() { this.visible = true }, hide() { this.visible = false }
  };
  const emit = (kind, args) => (handlers.get(kind) || []).forEach(f => f(args));
  window.Telegram = {WebApp: {
    initData: 'fixture-init', version: '8.1', platform: 'ios',
    viewportStableHeight: innerHeight, viewportHeight: innerHeight,
    ready() {}, expand() {}, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {},
    isVersionAtLeast: v => Number(v) <= 8.1,
    onEvent(n, f) { if (!handlers.has(n)) handlers.set(n, new Set()); handlers.get(n).add(f) },
    offEvent(n, f) { handlers.get(n)?.delete(f) }, BackButton,
    HapticFeedback: {
      selectionChanged() { haptics.push('selection') }, notificationOccurred(v) { haptics.push(v) },
      impactOccurred(v) { haptics.push(v) }
    }
  }};
  window.fixtureSdk = { back: () => [...back].forEach(f => f()), emit };
})();
"""


def make_state():
    devices = [
        {"deviceId": "fixture-pending", "deviceName": "Mobile client", "status": "pending",
         "requests": 0, "quotaUsed": 0, "accessMode": "single",
         "accounts": [{"moodleId": "12345", "name": "Test User", "site": "https://example.edu", "status": "pending"}]},
        {"deviceId": "fixture-active", "deviceName": "Studio <sample>", "status": "active",
         "requests": 57, "quotaUsed": 2, "accessMode": "single",
         "accounts": [{"moodleId": "12346", "name": "Test User", "site": "https://example.edu", "status": "active"}]},
    ]
    return {
        "model": "studio-001", "models": ["studio-001", "studio-002", "studio-003"],
        "providerBase": PROVIDER, "devices": devices, "allow": [], "quota": 20, "dumpQuota": 0,
        "accessPolicyVersion": 2, "accessGeneration": 7,
        "log": [{"text": "Access request received", "at": "2026-01-05T10:00:00Z"},
                {"text": "Provider unavailable", "level": "error", "at": "2026-01-05T12:00:00Z"}],
        "version": "1.0.0", "publicUrl": "https://example.org",
    }


def scoped_state():
    state = make_state()
    def device(key, name, accounts):
        return {"deviceId": key, "deviceName": name, "status": "active", "requests": 0,
                "accessMode": "single" if len(accounts) == 1 else "shared", "canLimitAccess": len(accounts) == 1,
                "accounts": [{"moodleId": identity, "site": site, "status": status, "name": name, "expiresAt": None}
                             for identity, site, status, name in accounts]}
    state["devices"] = [
        device("mse-000000000000000a", "Desk A", [("42", "https://example.net", "active", "Shared learner"),
                                     ("42", "https://example.org", "active", "Shared learner"),
                                     ("55", "https://example.net", "pending", "Waiting learner")]),
        device("mse-000000000000000b", "Desk B", [("42", "https://example.net", "active", "Shared learner")])]
    state["devices"][0].update(status="revoked", accessMode="restricted")
    return state


class Fixture:
    def __init__(self):
        self.state = make_state()
        self.services = {"mse-bot": "active", "mse-router": "active"}
        self.calls = []
        self.problems = []
        self.failures = {}
        self.responses = {}
        self.sdk = True
        self.sockets = []
        self.frames = []
        self.hold = {}
        self.held = {}
        self.expected_console = False

    def attach(self, page):
        page.on("pageerror", lambda exc: self.problems.append(str(exc)))
        page.on("console", lambda msg: self.problems.append(msg.text) if msg.type == "error" and not self.expected_console else None)
        page.route("**/*", self.route)
        page.route_web_socket("**/*", self.ws)

    def ws(self, socket):
        assert urlsplit(socket.url).path == PREFIX + "updates"
        assert not urlsplit(socket.url).query
        self.sockets.append(socket)
        socket.on_message(lambda msg: self.frames.append(msg))

    def route(self, route):
        request = route.request
        url = urlsplit(request.url)
        path = url.path
        if url.hostname == "telegram.org" and path == "/js/telegram-web-app.js":
            return route.fulfill(content_type="text/javascript", body=SDK if self.sdk else "")
        if url.hostname != urlsplit(BASE).hostname or not path.startswith(PREFIX):
            self.problems.append("Unexpected network destination")
            return route.abort()
        name = path.removeprefix(PREFIX)
        if name == "session" or name.startswith("api/"):
            assert request.method == "POST"
            assert not url.query
            action = name.split("/")[-1]
            args = request.post_data_json or {}
            self.calls.append((action, args))
            if action == "session":
                assert args == {"initData": "fixture-init"}
            else:
                assert request.headers.get("authorization") == "Bearer " + SESSION
            if action in {"approve", "revoke", "disassociate", "temporary", "revokeAll", "allow", "disallow"}:
                assert isinstance(args.get("generation"), str) and args["generation"].isdigit()
                if args["generation"] != str(self.state["accessGeneration"]):
                    return route.fulfill(status=409, json={"error": "State changed"})
            if action in self.failures:
                status, error = self.failures[action]
                return route.fulfill(status=status, json={"error": error})
            if action in self.hold:
                self.held[action] = route
                return
            if action in self.responses:
                return route.fulfill(json=self.responses[action])
            return route.fulfill(json=self.respond(action, args))
        file = (WEB / name).resolve()
        if WEB not in file.parents or not file.is_file():
            self.problems.append("Missing static resource: " + name)
            return route.fulfill(status=404, body="")
        return route.fulfill(path=file, content_type=mimetypes.guess_type(file.name)[0] or "application/octet-stream")

    def respond(self, action, args):
        if action == "session":
            return {"token": SESSION}
        if action == "state":
            return self.state
        if action == "system":
            return {"services": self.services,
                    "interval": 20, "config": {"MSE_BOT_TOKEN": True}, "owner": 42}
        if action == "dumps":
            return {"dumps": [{"id": "sample-record", "type": "Fixture record", "at": "2026-01-05T10:00:00Z"}]}
        if action == "dump":
            assert args == {"id": "sample-record"}
            return {"dump": {"type": "Fixture record", "key": TEST_VALUE, "description": "Fixture detail"}}
        if action == "log":
            return {"log": "Fixture service started\nFixture check complete"}
        if action == "tunnel" and not args.get("value"):
            return {"running": True, "backend": "fixture-local"}
        if action in {"test", "diagnostics"}:
            return {"ok": True, "verdict": "HEALTHY", "checks": [{"name": "Gateway", "ok": True, "detail": "Ready"}]}
        if action == "previewProvider":
            assert args == {"base": PROVIDER, "key": TEST_VALUE}
            return {"base": PROVIDER, "ticket": PREVIEW, "models": ["candidate-one", "candidate-two"]}
        if action == "applyProvider":
            assert args == {"ticket": PREVIEW, "model": "candidate-two"}
            self.state.update(model=args["model"], models=["candidate-one", "candidate-two"], providerBase=PROVIDER)
        elif action in {"quota", "dumpQuota"}:
            self.state[action] = int(args["value"])
        elif action == "model":
            assert args["value"] in self.state["models"]
            self.state["model"] = args["value"]
        elif action in {"approve", "revoke", "disassociate", "temporary"}:
            device = next(d for d in self.state["devices"] if d["deviceId"] == args["device"])
            current = device["accounts"]
            if "id" in args:
                scoped = [a for a in current if a["moodleId"] == args["id"] and a["site"] == args["site"]]
                assert len(scoped) == 1
            else:
                assert set(args) == {"device", "generation"} and action in {"approve", "revoke"}
                scoped = current[:]
            if action == "disassociate":
                device.update(status="revoked", accessMode="restricted")
                device["accounts"] = [a for a in current if a is not scoped[0]]
            elif action == "temporary":
                hours = args.get("hours", 1)
                assert device["accessMode"] == "single" and len(current) == 1
                assert len(scoped) == 1 and scoped[0]["status"] == "active"
                assert isinstance(hours, str) and hours.isascii() and hours.isdigit() and 1 <= int(hours) <= 24
                deadline = datetime.now(timezone.utc) + timedelta(hours=int(hours))
                if scoped[0].get("expiresAt"):
                    assert deadline < datetime.fromisoformat(scoped[0]["expiresAt"])
                scoped[0]["expiresAt"] = deadline.isoformat()
            elif "id" not in args and action == "revoke":
                device.update(status="revoked", accessMode="restricted", banned=True, canApproveDevice=len(current) == 1)
            else:
                status = "active" if action == "approve" else "revoked"
                if "id" not in args and action == "approve":
                    device.update(status="active", accessMode="single", banned=False)
                if action == "revoke" and len(current) > 1:
                    device.update(status="revoked", accessMode="restricted")
                for account in scoped:
                    account.update(status=status, expiresAt=None)
                if "id" not in args or len(current) == 1:
                    device["status"] = status
        elif action == "revokeAll":
            assert args == {"generation": str(self.state["accessGeneration"])}
            for device in self.state["devices"]:
                device.update(status="revoked", accessMode="restricted", banned=True)
        elif action == "allow":
            self.state["allow"].append({"moodleId": args["id"], "name": args.get("name", "")})
        elif action == "disallow":
            self.state["allow"] = [a for a in self.state["allow"] if a["moodleId"] != args["id"]]
        elif action == "service":
            assert args["id"] in self.services and args["value"] in {"start", "stop", "restart"}
            return {"queued": True}
        elif action=="update":return {"queued":True}
        elif action=="config":return {"saved":True}
        elif action not in {"models", "tunnel"}:
            raise AssertionError("Unexpected action: " + action)
        if action in {"approve", "revoke", "disassociate", "temporary", "revokeAll", "allow", "disallow"}:
            self.state["accessGeneration"] += 1
        return {"ok": True}

    def count(self, action):
        return sum(a == action for a, _ in self.calls)


@contextmanager
def case(browser, fixture=None, width=390, height=844, control_clock=False):
    f = fixture or Fixture()
    context = browser.new_context(viewport={"width": width, "height": height}, service_workers="block", locale="en-US", timezone_id="UTC")
    page = context.new_page()
    if control_clock:
        page.clock.install()
    page.set_default_timeout(5000)
    f.attach(page)
    try:
        page.goto(ENTRY)
        yield page, f
        assert not f.problems, f.problems
    finally:
        context.close()


def btn(root, text):
    return root.get_by_role("button", name=text, exact=True)


def tab(page, name):
    control = page.locator("nav [data-page=" + name.lower() + "]")
    control.click()
    expect(control).to_have_attribute("aria-current", "page")
    expect(page.locator("main h1").first).to_have_text(name)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def task_page(page):
    return page.locator("main > .task-page")


def close(page):
    page.keyboard.press("Escape")
    expect(page.locator("main > .task-page")).to_have_count(0)


def clean(page):
    assert not page.locator("main sample").count()
    assert TEST_VALUE not in page.locator("body").inner_text()
    assert page.evaluate("localStorage.length + sessionStorage.length") == 0


def core_identity(browser):
    f = Fixture()
    f.hold["session"] = True
    with case(browser, f, width=320, height=568) as (page, _):
        gate = page.locator("#gate")
        image = gate.get_by_role("img", name="MSE")
        expect(gate).to_have_attribute("data-busy", "true")
        expect(gate.get_by_role("status")).to_contain_text("Checking access")
        assert gate.get_by_role("status").evaluate("el => !el.closest('[aria-busy=true]')")
        expect(page.locator("#appbar")).to_be_hidden()
        page.emulate_media(reduced_motion="no-preference")
        page.wait_for_function("document.querySelector('#gate img')?.currentSrc.endsWith('/core.svg')")
        page.emulate_media(reduced_motion="reduce")
        page.wait_for_function("document.querySelector('#gate img')?.currentSrc.endsWith('/core-static.svg')")
        assert image.evaluate("el => el.decode().then(() => el.naturalWidth > 0)")
        f.held["session"].fulfill(json={"token": SESSION})
        expect(page.locator("main h1")).to_have_text("Overview")
        expect(gate.locator("img")).to_have_count(0)
        expect(page.locator("#appbar").get_by_role("img", name="MSE")).to_have_attribute("src", "core-static.svg")
        expect(page.locator("link[rel=icon]")).to_have_attribute("href", "favicon.ico")
        tab(page, "System")
        btn(page, "About").click()
        expect(page.locator(".about-mark")).to_have_attribute("src", "core-static.svg")
        expect(page.locator("#appbar .brand-mark")).to_be_hidden()
        expect(page.locator(".appbar-title")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    class MissingMotion(Fixture):
        def route(self, request):
            if urlsplit(request.request.url).path.endswith("/core.svg"):
                return request.fulfill(status=404, body="")
            return super().route(request)
    f = MissingMotion()
    f.hold["session"] = True
    f.expected_console = True
    with case(browser, f) as (page, _):
        page.emulate_media(reduced_motion="no-preference")
        page.wait_for_function("document.querySelector('#gate img')?.currentSrc.endsWith('/core-static.svg') && !document.querySelector('#gate source')")
        assert page.locator("#gate img").evaluate("el => el.decode().then(() => el.naturalWidth > 0)")
        f.held["session"].fulfill(json={"token": SESSION})
        expect(page.locator("main h1")).to_have_text("Overview")
    f = Fixture()
    f.sdk = False
    with case(browser, f) as (page, _):
        expect(page.locator("#gate")).to_contain_text("Telegram")
        expect(page.locator("#gate source")).to_have_count(0)
        expect(page.locator("#appbar")).to_be_hidden()
        expect(page.locator("#gate img")).to_have_attribute("src", "core-static.svg")
        assert not f.calls


def section_loading(browser):
    f = Fixture()
    with case(browser, f) as (page, _):
        expect(page.locator("main h1")).to_have_text("Overview")
        f.hold["system"] = True
        page.locator("nav [data-page=system]").click()
        status = page.locator("#page-status[role=status]")
        expect(status).to_contain_text("Loading")
        page.emulate_media(reduced_motion="no-preference")
        page.wait_for_function("document.querySelector('.loading-mark')?.currentSrc.endsWith('/core.svg')")
        assert status.evaluate("el => !el.closest('[aria-busy=true]')")
        expect(page.locator(".loading-line img")).to_have_attribute("alt", "")
        page.emulate_media(reduced_motion="reduce")
        page.wait_for_function("document.querySelector('.loading-mark')?.currentSrc.endsWith('/core-static.svg')")
        del f.hold["system"]
        f.held["system"].fulfill(json=f.respond("system", {}))
        expect(page.locator("main h1")).to_have_text("System")
        expect(page.locator(".loading-mark")).to_have_count(0)
        btn(page, "Diagnostics").click()
        f.hold["diagnostics"] = True
        btn(page, "Run diagnostics").click()
        expect(page.locator(".diagnostic-loading [role=status]")).to_be_visible()
        expect(page.locator(".diagnostic-loading img")).to_have_attribute("src", "core-static.svg")
        f.expected_console = True
        del f.hold["diagnostics"]
        f.held["diagnostics"].fulfill(status=502, json={"error":"Fixture unavailable"})
        expect(page.locator(".diagnostic-loading")).to_have_count(0)
        expect(page.get_by_role("heading",name="Degraded")).to_be_visible()
        expect(page.locator("main")).to_contain_text("The dashboard is unavailable.")
        expect(page.locator(".loading-mark")).to_have_count(0)


def live_waits(browser):
    f = Fixture()
    with case(browser, f, width=320, height=568) as (page, _):
        expect(page.locator("main h1")).to_have_text("Overview")
        expect(page.locator(".brand-slot[data-core-wait] .brand-mark")).to_be_visible()
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator(".wait-art")).to_have_count(0)
        page.emulate_media(reduced_motion="no-preference")
        page.wait_for_function("document.querySelector('.brand-slot .brand-mark')?.currentSrc.endsWith('/core-idle.svg')")
        page.context.set_offline(True)
        expect(page.locator("#connection")).to_have_attribute("data-state","offline")
        expect(page.locator(".wait-mark")).to_have_count(0)
        page.context.set_offline(False)
        expect(page.locator(".brand-slot[data-core-wait] .brand-mark")).to_be_visible()
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator(".wait-art")).to_have_count(0)
        f.hold["state"] = True
        page.locator("#refresh").click()
        expect(page.locator("#refresh .wait-mark")).to_be_visible()
        expect(page.locator(".wait-art,.loading-mark")).to_have_count(1)
        f.expected_console = True
        del f.hold["state"]
        f.held["state"].fulfill(status=502,json={"error":"Fixture unavailable"})
        expect(page.locator("#sync-notice")).to_be_visible()
        expect(page.locator(".wait-art")).to_have_count(0)
        tab(page, "Gateway")
        f.hold["test"] = True
        btn(page, "Test model").click()
        expect(btn(page,"Test model").locator(".wait-mark")).to_be_visible()
        page.emulate_media(reduced_motion="reduce")
        page.wait_for_function("document.querySelector('.wait-mark')?.currentSrc.endsWith('/core-static.svg')")
        del f.hold["test"]
        f.held["test"].fulfill(json=f.respond("test", {}))
        expect(page.locator(".wait-art")).to_have_count(0)
        expect(task_page(page)).to_be_visible()
        close(page)
        btn(page, "Replace connection").click()
        dialog=task_page(page)
        dialog.locator("input[name=base]").fill(PROVIDER)
        dialog.locator("input[name=key]").fill(TEST_VALUE)
        f.hold["previewProvider"]=True
        btn(dialog,"Check connection").click()
        expect(dialog.locator("[data-core-wait] .wait-mark")).to_be_visible()
        expect(page.locator(".wait-art,.loading-mark")).to_have_count(1)
        del f.hold["previewProvider"]
        f.held["previewProvider"].fulfill(json=f.respond("previewProvider",{"base":PROVIDER,"key":TEST_VALUE}))
        expect(btn(task_page(page),"candidate-two")).to_be_visible()
        expect(page.locator(".wait-art")).to_have_count(0)
    f = Fixture()
    f.sdk = False
    with case(browser,f) as (page,_):
        expect(page.locator("#gate")).to_contain_text("Telegram")
        assert page.evaluate("performance.getEntriesByType('resource').every(e => !e.name.endsWith('/core.svg'))")


def restart_wait(browser):
    with case(browser) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator("#connection")).to_have_attribute("data-state","connected")
        tab(page,"System")
        btn(page,"Services").click()
        row=page.locator("article").filter(has_text="mse-bot")
        btn(row,"Restart").click()
        expect(task_page(page).get_by_role("heading")).to_have_text("Restart mse-bot?")
        expect(task_page(page).get_by_role("button",name="Cancel")).to_be_focused()
        page.wait_for_timeout(170)
        assert not f.count("service") and page.locator(".wait-art,.loading-mark").count()==0
        assert not row.count() and task_page(page).get_attribute("aria-busy") is None
        f.hold["service"]=True
        btn(task_page(page),"Restart").click()
        expect(btn(row,"Restart").locator(".wait-mark")).to_be_visible()
        assert page.locator(".wait-art,.loading-mark").count()==1
        del f.hold["service"]
        f.held["service"].fulfill(json={"queued":True})
        expect(page.locator("#feedback-live")).to_contain_text("Command queued")
        expect(page.locator(".wait-art")).to_have_count(0)
        assert ("service",{"id":"mse-bot","value":"restart"}) in f.calls


class TelemetryFixture(Fixture):
    def __init__(self):
        super().__init__()
        self.state["requestTelemetryVersion"] = 1
        self.can_send = True
        self.seed = datetime(2026, 12, 23, 16, 40, tzinfo=timezone.utc)
        self.records = []
        ages = [h for h,n in enumerate([3,7,4,1,0,0,2,0,0,5,3,1,0,0,0,4,3,0,0,2,4]) for _ in range(n)]
        for i,age in enumerate(ages):
            stamp = (self.seed - timedelta(hours=age)).replace(minute=35-i%7*4)
            self.records.append({"id": f"{i+1:024x}", "at": stamp.isoformat(timespec="milliseconds").replace("+00:00","Z"),
                "type": ["chat", "agent", "dump"][i % 3], "status": [200, 202, None, 429, 200][i % 5],
                "durationMs": [218, 1640, None, 37, 514][i % 5], "sizeBytes": [1387, 24098, 0, None, 529][i % 5],
                "peerIp": ["192.0.2.10", "2001:db8:14::42", None][i % 3],
                "outcome": "interrupted" if i % 5 == 2 else "finished", "body": "RAW-FIXTURE-DO-NOT-DISPLAY",
                "dumpId": "PRIVATE-ID-NOT-FOR-EXPORT"})
        response=self.respond("requests",{"limit":"1"})
        self.state["requestActivitySummary"]={**response["summary"],"coverage":response["coverage"]}
    def respond(self, action, args):
        if action == "requests":
            assert set(args) <= {"cursor", "limit"} and 1 <= int(args["limit"]) <= 100
            start = int(args["cursor"],16) if args.get("cursor") else 0
            end = start + int(args["limit"])
            origin = self.seed.replace(minute=0) - timedelta(hours=23)
            buckets = []
            for n in range(24):
                at = origin + timedelta(hours=n)
                count = sum(at <= datetime.fromisoformat(r["at"]) < at + timedelta(hours=1) for r in self.records)
                buckets.append({"start": at.isoformat(timespec="milliseconds").replace("+00:00","Z"), "count": count})
            return {"records": self.records[start:end], "nextCursor":self.records[end-1]["id"] if end<len(self.records) else None,
                    "coverage":{"maxRecords":500,"retentionHours":24,"scope":"observed-since-update","ipSource":"socket-peer"},
                    "summary":{"observedSince":(self.seed-timedelta(hours=21)).isoformat(timespec="milliseconds").replace("+00:00","Z") if self.records else None,
                               "buckets":buckets,"truncated":False,"kindCounts":{k:sum(r["type"]==k for r in self.records) for k in ("chat","agent","dump")}}, "canSendLogs":self.can_send}
        if action == "sendLogs":
            assert args == {}
            return {"ok":True,"count":len(self.records)}
        return super().respond(action,args)


def request_metadata(browser):
    f = TelemetryFixture()
    with case(browser,f,width=320,height=568) as (page,_):
        expect(page.locator("main h1")).to_have_text("Overview")
        expect(page.locator(".overview-timeline .request-fill").first).to_be_visible()
        assert not f.count("requests")
        expect(page.locator(".request-legend")).to_contain_text("chat")
        f.sockets[-1].send(json.dumps(f.state))
        btn(page,"View request metadata").click()
        rows=page.locator(".request-row")
        expect(rows).to_have_count(25)
        expect(rows.first).to_contain_text("192.0.2.10")
        expect(rows.nth(1)).to_contain_text("2001:db8:14::42")
        expect(rows.nth(2)).to_contain_text("No HTTP status")
        assert "RAW-FIXTURE" not in page.locator("main").inner_text() and "PRIVATE-ID" not in page.locator("main").inner_text()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.get_by_text("Hourly breakdown",exact=True).click()
        page.get_by_text("Values for observed hours (UTC)",exact=True).click()
        expect(page.locator(".hourly-values li").first).to_be_visible()
        page.get_by_text("Hourly breakdown",exact=True).click()
        btn(page,"Older").click()
        expect(rows).to_have_count(14)
        expect(rows.first).to_be_focused()
        assert 0<=rows.first.bounding_box()["y"]<150
        expect(btn(page,"Older")).to_be_disabled()
        btn(page,"Newer").click()
        expect(rows).to_have_count(25)
        expect(rows.first).to_be_focused()
        assert 0<=rows.first.bounding_box()["y"]<150
        search=page.get_by_role("searchbox",name="Search loaded requests")
        search.fill("2001:db8")
        expect(rows).to_have_count(13)
        search.fill("nomatch")
        expect(rows).to_have_count(0)
        search.fill("")
        send=btn(page,"Send logs to bot")
        send.click()
        expect(task_page(page)).to_contain_text("IPv4 /24, IPv6 /48")
        assert not page.locator(".ledger-head .btn").count() and task_page(page).get_attribute("aria-busy") is None
        assert f.count("sendLogs")==0
        btn(task_page(page),"Cancel").click()
        assert f.count("sendLogs")==0
        send.click();f.hold["sendLogs"]=True
        btn(task_page(page),"Send logs to bot").click()
        pending=btn(page,"Sending logs…");expect(pending).to_be_disabled();expect(pending).to_have_attribute("aria-busy","true")
        expect(pending.locator(".wait-mark")).to_be_visible()
        assert f.calls[-1]==("sendLogs",{})
        del f.hold["sendLogs"];f.held["sendLogs"].fulfill(json={"ok":True,"count":39})
        expect(page.locator(".requests-view")).to_contain_text("39 records sent")
        expect(send).to_be_enabled();expect(pending).to_have_count(0);expect(send.locator(".wait-mark")).to_have_count(0)
        for invalid in ({"queued":True},{"ok":True},{"ok":True,"count":-1},{"ok":True,"count":101},{"ok":True,"count":"20"}):
            f.responses["sendLogs"]=invalid
            send.click();btn(task_page(page),"Send logs to bot").click()
            expect(page.locator(".requests-view")).to_contain_text("Delivery was not confirmed")
        f.expected_console=True;f.failures["sendLogs"]=(503,"upstream unavailable")
        send.click();btn(task_page(page),"Send logs to bot").click()
        expect(page.locator(".requests-view")).to_contain_text("Delivery was not confirmed")
        del f.failures["sendLogs"]
        for status, marker, message in ((429,'not_attempted','No new report was sent'),(502,'not_attempted','The export is unavailable'),(503,'not_attempted','The export is unavailable'),(502,'rejected','Telegram rejected the report'),(504,'rejected','Delivery was not confirmed'),(400,'not_attempted','Delivery was not confirmed'),(503,'rejected','Delivery was not confirmed')):
            send.click();f.hold['sendLogs']=True
            with page.expect_request(lambda r:r.url.endswith('/api/sendLogs')):btn(task_page(page),'Send logs to bot').click()
            del f.hold['sendLogs'];f.held.pop('sendLogs').fulfill(status=status,json={'delivery':marker})
            expect(page.locator('.requests-view')).to_contain_text(message)
        f.sockets[-1].send(json.dumps({"gatewayOffline":True}))
        expect(page.locator(".requests-view")).to_contain_text("not available")
        expect(rows).to_have_count(0)
        expect(send).to_have_count(0)
        clean(page)


def request_compat(browser):
    with case(browser) as (p,f):
        tab(p,"Activity");btn(p,"Requests").click()
        expect(p.locator(".requests-view")).to_contain_text("not available")
        assert not f.count("requests") and not f.count("sendLogs")
    f=TelemetryFixture();f.records=[];f.can_send=False
    with case(browser,f) as (p,_):
        tab(p,"Activity");btn(p,"Requests").click()
        expect(p.locator(".requests-view")).to_contain_text("No request metadata has been recorded")
        expect(p.locator(".request-bars")).to_have_count(0)
        expect(btn(p,"Send logs to bot")).not_to_be_visible()


class SearchFixture(TelemetryFixture):
    def __init__(self):
        super().__init__()
        self.state["requestTelemetrySearchVersion"]=1
        self.records[-1]["peerIp"]="2001:db8:4444::a"
    def respond(self,action,args):
        if action!="requests":return super().respond(action,args)
        result=super().respond("requests",{"limit":"100"})
        q=args.get("q","").casefold()
        assert len(q)<=64 and set(args)<={"cursor","q","limit"}
        fields=("at","type","status","durationMs","sizeBytes","peerIp","outcome","id","dumpId")
        rows=[r for r in result["records"] if any(q in str(r.get(k) or "").casefold() for k in fields)]
        ids=[r["id"] for r in rows];cursor=args.get("cursor","");result["cursorExpired"]=bool(cursor and cursor not in ids)
        start=ids.index(cursor)+1 if cursor in ids else 0
        result["records"]=[] if result["cursorExpired"] else rows[start:start+int(args["limit"])]
        result["matchCount"]=len(rows)
        result["nextCursor"]=result["records"][-1]["id"] if result["records"] and start+len(result["records"])<len(rows) else None
        return result


def retained_search(browser):
    f=SearchFixture()
    with case(browser,f) as (p,_):
        expect(p.locator("main h1")).to_have_text("Overview")
        assert not f.count("requests")
        ui=p.locator("main");btn(p,"View request metadata").click()
        rows=ui.locator(".request-row");expect(rows).to_have_count(25)
        expect(ui.locator(".request-pager")).to_contain_text("1 to 25 of 39 retained matches")
        search=ui.get_by_role("searchbox",name="Search retained requests")
        search.fill("2001:db8:");search.fill("2001:db8:4444")
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text("2001:db8:4444::a")
        assert f.calls[-1]==("requests",{"limit":"25","q":"2001:db8:4444"})
        assert not any(args.get("q")=="2001:db8:" for _,args in f.calls)
        search.fill("RAW-FIXTURE");expect(ui).to_contain_text("0 retained matches")
        search.fill("");expect(rows).to_have_count(25);expect(search).to_be_focused()
        f.hold["requests"]=True;search.fill("agent")
        expect(ui.locator(".loading-mark")).to_be_visible()
        first=f.held["requests"];del f.hold["requests"]
        search.fill("chat");expect(rows).to_have_count(13)
        first.fulfill(json=f.respond("requests",{"limit":"25","q":"agent"}))
        p.wait_for_timeout(120)
        assert all(el.inner_text().casefold()=="chat" for el in rows.locator(".request-kind").all())
        search.fill("");expect(rows).to_have_count(25)
        f.responses["requests"]={"records":[],"nextCursor":None,"cursorExpired":True,"matchCount":39}
        btn(p,"Older").click();expect(ui).to_contain_text("rolled off")
        expect(rows).to_have_count(25);expect(btn(p,"Older")).to_be_disabled()
        assert not f.count("sendLogs")


def quiet_feedback(browser):
    with case(browser,width=320,height=568) as(p,f):
        expect(p.locator("main h1")).to_have_text("Overview")
        f.sockets[-1].send(json.dumps(f.state))
        assert not p.locator("#toasts,.toast,.toast-region").count()
        p.emulate_media(reduced_motion="reduce")
        p.evaluate("""() => {window.__fixtureCopy={fail:false,writes:0};Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(){if(window.__fixtureCopy.fail)throw Error('fixture');window.__fixtureCopy.writes++}}})}""")
        live=p.locator("#feedback-live")
        tab(p,"Activity");p.get_by_role("button",name=re.compile("Provider unavailable")).click()
        d=task_page(p);d.get_by_text("View raw data",exact=True).click()
        copy=btn(d,"Copy");copy.click()
        expect(copy).to_have_attribute("data-feedback-kind","check")
        expect(live).to_have_text("Copied")
        assert p.evaluate("window.__fixtureCopy.writes")==1
        assert live.bounding_box()["height"]<=1 and not d.locator(".action-feedback").count()
        assert copy.evaluate("e=>getComputedStyle(e).animationName")=="none"
        p.evaluate("window.__fixtureCopy.fail=true");copy.click()
        issue=d.locator(".action-feedback[role=alert]")
        expect(issue).to_contain_text("Could not copy")
        assert issue.locator("xpath=preceding-sibling::*[1]").evaluate("e=>e.textContent").strip()=="Copy"
        assert issue.evaluate("e=>getComputedStyle(e).position") not in {"fixed","absolute"}
        close(p);tab(p,"Access")
        p.get_by_role("button",name=re.compile("Studio <sample>")).click()
        idcopy=btn(p,"Copy ID");p.evaluate("window.__fixtureCopy.fail=false");idcopy.click()
        expect(idcopy).to_have_attribute("data-feedback-kind","check")
        expect(live).to_have_text("ID copied")
        p.evaluate("window.__fixtureCopy.fail=true");idcopy.click()
        expect(p.locator(".action-feedback[role=alert]")).to_contain_text("Could not copy")
        tab(p,"System");btn(p,"Services").click()
        panel=p.locator("article").filter(has_text="mse-bot");restart=btn(panel,"Restart")
        restart.click();expect(task_page(p)).to_be_visible()
        assert not f.count("service") and not overlay_feedback(p)
        btn(task_page(p),"Restart").click()
        expect(panel.locator(".action-feedback")).to_contain_text("Command queued")
        expect(live).to_contain_text("Command queued")
        assert panel.locator(".action-feedback").evaluate("e=>getComputedStyle(e).position") not in {"fixed","absolute"}
        tab(p,"Overview");expect(p.locator(".action-feedback")).to_have_count(0)
        expect(live).to_have_text("")
        p.locator("#refresh").click();expect(live).to_have_text("Status refreshed")
        expect(p.locator("#refresh")).to_have_attribute("data-feedback-kind","check")
        assert not overlay_feedback(p) and p.evaluate("document.documentElement.scrollWidth<=innerWidth")


def overlay_feedback(page):
    return page.locator("#toasts,.toast-region,.toast").count()


def scoped_waits(browser):
    with case(browser) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator("#connection")).to_have_attribute("data-state","connected")
        tab(page,"Access")
        page.get_by_role("button",name=re.compile("Account permissions")).click()
        page.get_by_role("button",name=re.compile("Saved Moodle IDs")).click()
        btn(page,"Save Moodle ID").click()
        dialog=task_page(page)
        dialog.locator("input[name=id]").fill("23456")
        dialog.locator("input[name=name]").fill("Fixture learner")
        btn(dialog,"Save Moodle ID").click()
        expect(task_page(page)).to_contain_text("23456")
        page.wait_for_timeout(170)
        assert not f.count("allow") and page.locator(".wait-art").count()==0
        f.hold["allow"]=True
        btn(task_page(page),"Save Moodle ID").click()
        expect(task_page(page).locator(".wait-mark")).to_be_visible()
        assert page.locator(".wait-art,.loading-mark").count()==1
        del f.hold["allow"]
        f.expected_console=True
        f.held["allow"].fulfill(status=409,json={"error":"State changed"})
        expect(page.locator(".wait-art")).to_have_count(0)
        assert not f.state["allow"]
    with case(browser) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator("#connection")).to_have_attribute("data-state","connected")
        tab(page,"Activity")
        btn(page,"Dumps").click()
        item=page.locator(".record-row").first
        expect(item).to_be_visible()
        f.hold["dump"]=True
        item.click()
        expect(item.locator(".wait-mark")).to_be_visible()
        expect(item).to_have_attribute("aria-busy","true")
        assert page.locator(".wait-art,.loading-mark").count()==1
        del f.hold["dump"]
        f.expected_console=True
        f.held["dump"].fulfill(status=502,json={"error":"Fixture unavailable"})
        expect(page.locator(".wait-art")).to_have_count(0)
        expect(item).to_be_enabled()
        assert not item.get_attribute("aria-busy")


def long_directory_rows(browser):
    f = Fixture()
    title = "الجهاز " + "имя_устройства_" * 14
    f.state["devices"][0]["deviceName"] = title
    f.state["devices"][0]["accounts"][0]["name"] = "وصف " + "Описание " * 22
    with case(browser, f, width=320, height=568) as (page, _):
        expect(page.locator("main h1")).to_have_text("Overview")
        page.evaluate("document.documentElement.style.fontSize='200%'")
        tab(page, "Access")
        row = page.locator(".section > .list button.list-row").filter(has_text=title)
        expect(row).to_have_count(1)
        assert row.bounding_box()["height"] < 340
        expect(row.locator(".row-title")).to_have_attribute("dir", "auto")
        row.click()
        expect(page.locator("main")).to_contain_text(title)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")


def adaptive_shell(browser):
    with case(browser, width=1440, height=900) as (page, _):
        expect(page.locator("main h1")).to_have_text("Overview")
        nav, screen = page.locator("nav").bounding_box(), page.locator("main").bounding_box()
        assert nav["x"] + nav["width"] <= screen["x"] and nav["height"] > nav["width"]
        page.set_viewport_size({"width":390, "height":844})
        nav = page.locator("nav").bounding_box()
        assert nav["y"] + nav["height"] >= 842 and nav["width"] > nav["height"]
        tab(page, "Activity")
        field = page.get_by_role("searchbox", name="Search activity")
        field.fill("Provider")
        field.focus()
        page.evaluate("""() => {
          Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>460})
          visualViewport.dispatchEvent(new Event('resize'))
        }""")
        expect(page.locator("html")).to_have_attribute("data-keyboard-open", "")
        expect(page.locator("nav")).to_be_hidden()
        expect(field).to_be_focused()
        expect(field).to_have_value("Provider")
        page.evaluate("""() => {
          delete visualViewport.height
          visualViewport.dispatchEvent(new Event('resize'))
        }""")
        expect(page.locator("nav")).to_be_visible()
        expect(field).to_have_value("Provider")
        page.set_viewport_size({"width":320,"height":568})
        page.evaluate("document.documentElement.style.fontSize='200%'")
        expect(page.locator("nav")).to_be_visible()
        assert page.evaluate("""() => [...document.querySelectorAll('nav .tab-label')].every(el => {
          const range=document.createRange();range.selectNodeContents(el)
          return range.getClientRects().length===1
        })""")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
    f = Fixture()
    f.sdk = False
    with case(browser, f, width=320, height=568) as (page, _):
        expect(page.locator("#gate")).to_contain_text("Telegram")
        mark = page.locator(".gate-mark").bounding_box()
        assert abs(mark["x"] + mark["width"] / 2 - 160) < 2
        assert page.evaluate("document.documentElement.scrollHeight <= innerHeight+1")


def navigation(browser):
    with case(browser) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        assert f.count("state") == 1
        assert not any(f.count(a) for a in ("dumps", "log", "system"))
        for title in ("Access", "Gateway", "Activity", "System", "Overview"):
            tab(page, title)
        assert f.count("state") == 1
        assert f.count("dumps") == 0 and f.count("log") == 0
        assert f.frames == [SESSION]
        clean(page)


def gateway(browser):
    with case(browser) as (page, f):
        tab(page, "Gateway")
        btn(page, "Change model").click()
        dialog = task_page(page)
        search = dialog.get_by_role("searchbox")
        search.fill("not-a-model")
        expect(dialog.get_by_text("No results", exact=True)).to_be_visible()
        search.fill("studio-")
        search.press("ArrowDown")
        expect(btn(dialog, "studio-001")).to_be_focused()
        for key_name, model in (("ArrowDown", "studio-002"), ("End", "studio-003"), ("Home", "studio-001")):
            page.keyboard.press(key_name)
            expect(btn(dialog, model)).to_be_focused()
        page.keyboard.press("ArrowUp")
        expect(search).to_be_focused()
        search.fill("studio-003")
        search.press("ArrowDown")
        expect(btn(dialog, "studio-003")).to_be_focused()
        page.keyboard.press("Enter")
        expect(btn(dialog, "studio-003")).to_have_attribute("aria-pressed", "true")
        assert not f.count("model")
        btn(dialog, "Apply").click()
        expect(page.locator("main")).to_contain_text("studio-003")
        assert f.count("model") == 1
        btn(page, "Replace connection").click()
        dialog = task_page(page)
        dialog.locator("input[name=base]").fill(PROVIDER)
        key = dialog.locator("input[name=key]")
        key.fill(TEST_VALUE)
        expect(key).to_have_attribute("type", "password")
        btn(dialog, "Show key").click()
        expect(key).to_have_attribute("type", "text")
        btn(dialog, "Hide key").click()
        btn(dialog, "Check connection").click()
        expect(btn(dialog, "candidate-two")).to_be_visible()
        assert f.count("applyProvider") == 0
        clean(page)
        btn(dialog, "candidate-two").click()
        btn(dialog, "Save connection").click()
        btn(task_page(page), "Save connection").click()
        expect(page.locator("main")).to_contain_text("candidate-two")
        assert f.count("applyProvider") == 1
        clean(page)
        for label, save, action, value in (("Requests per device", "Save request limit", "quota", "15"),
                                           ("Dumps per device", "Save dump limit", "dumpQuota", "0")):
            form = page.locator("form").filter(has=btn(page, save))
            form.get_by_role("spinbutton").fill(value)
            with page.expect_response(lambda r: r.url.endswith("/api/" + action)):
                btn(form, save).click()
            assert f.state[action] == int(value)
            expect(form).to_contain_text(label)
        btn(page, "Test model").click()
        expect(task_page(page)).to_contain_text("Check complete")
        close(page)
        btn(page, "Refresh models").click()
        assert f.count("models") == 1


def activity(browser):
    f = Fixture()
    private = "mse_" + "fixture" * 5 + "-"
    f.responses["dump"] = {"dump": {"type": "Fixture record", "key": TEST_VALUE,
                                    "description": "Fixture detail " + private,
                                    **{k: "sensitive-fixture-" + k for k in ("deviceKey", "keyHash", "keyDigest", "accessCredential")}}}
    with case(browser, f) as (page, _):
        tab(page, "Activity")
        search = page.get_by_role("searchbox", name="Search activity")
        search.fill("Provider unavailable")
        event = page.get_by_role("button", name=re.compile("Provider unavailable"))
        expect(event).to_have_count(1)
        event.click()
        expect(task_page(page)).to_contain_text("Event details")
        task_page(page).get_by_text("View raw data", exact=True).click()
        expect(task_page(page).locator("pre")).to_contain_text("2026-01-05")
        close(page)
        btn(page, "Dumps").click()
        page.get_by_role("button", name=re.compile("Fixture record")).click()
        dialog = task_page(page)
        dialog.get_by_text("View raw data", exact=True).click()
        expect(dialog.locator("pre")).to_contain_text("[redacted]")
        expect(dialog.locator("pre")).not_to_contain_text(TEST_VALUE)
        scrubbed = json.loads(dialog.locator("pre").inner_text())
        for key in ("deviceKey", "keyHash", "keyDigest", "accessCredential"):
            assert scrubbed[key] == "[redacted]"
        assert private not in dialog.inner_text() and "sensitive-fixture-" not in dialog.inner_text()
        close(page)
        btn(page, "Logs").click()
        expect(page.get_by_text("Fixture service started", exact=True)).to_be_visible()
        assert f.count("dumps") == f.count("dump") == f.count("log") == 1


def overview_and_access(browser):
    with case(browser) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        expect(page.locator(".hero-value")).to_have_text("57")
        btn(page, "Today").click()
        expect(page.locator(".hero-value")).to_have_text("2")
        btn(page, "All time").click()
        tab(page, "Access")
        field = page.get_by_role("searchbox")
        field.fill("Studio <sample>")
        expect(page.get_by_role("button", name=re.compile("Studio <sample>"))).to_have_count(1)
        field.focus()
        updated = f.state["devices"][1]
        updated["requests"] += 1
        assert f.sockets
        f.sockets[0].send(json.dumps(f.state))
        expect(field).to_be_focused()
        expect(field).to_have_value("Studio <sample>")
        assert not page.locator("sample").count()
        page.get_by_role("button", name=re.compile("Studio <sample>")).click()
        expect(page.locator("main")).to_contain_text("fixture-active")
        btn(page, "Revoke all device access").click()
        btn(task_page(page), "Cancel").click()
        assert f.count("revoke") == 0
        page.evaluate("window.fixtureSdk.back()")
        expect(page.get_by_role("searchbox")).to_have_value("Studio <sample>")
        field.fill("")
        page.get_by_role("button", name=re.compile("1 access request")).click()
        page.get_by_role("button", name=re.compile("Test User")).click()
        btn(page, "Approve account").click()
        with page.expect_response(lambda r: r.url.endswith("/api/approve")):
            btn(task_page(page), "Approve account").click()
        assert ("approve", {"generation": "7", "id": "12345", "device": "fixture-pending", "site": "https://example.edu"}) in f.calls
        tab(page, "Overview")
        expect(page.locator(".hero-value")).to_have_text("58")
        expect(page.get_by_role("button", name=re.compile("1 access request"))).to_have_count(0)


def system(browser):
    with case(browser) as (page, f):
        tab(page, "System")
        btn(page, "Diagnostics").click()
        btn(page, "Run diagnostics").click()
        expect(page.get_by_role("heading", name="Healthy")).to_be_visible()
        expect(page.locator("main")).to_contain_text("4 of 4 checks passed")
        assert [action for action, _ in f.calls[-3:]] == ["diagnostics", "system", "tunnel"]
        assert f.calls[-1] == ("tunnel", {"value": ""})
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Services").click()
        panel = page.locator("article").filter(has_text="mse-bot")
        btn(panel, "Stop").focus()
        btn(panel, "Stop").press("Enter")
        expect(task_page(page).get_by_role("heading")).to_have_text("Stop mse-bot?")
        expect(task_page(page)).to_contain_text("The Telegram bot will stop responding")
        expect(btn(task_page(page), "Cancel")).to_be_focused()
        btn(task_page(page), "Cancel").click()
        expect(btn(panel, "Stop")).to_be_focused()
        assert not f.count("service")
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Notifications").click()
        page.get_by_role("spinbutton").fill("0")
        with page.expect_response(lambda r: r.url.endswith("/api/config")):
            btn(page, "Save").click()
        expect(btn(page, "Save")).to_be_enabled()
        assert ("config", {"id": "MSE_REQUEST_NOTIFY_EVERY", "value": "0"}) in f.calls
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Credentials").click()
        page.get_by_role("button", name=re.compile("Bot token")).click()
        field = task_page(page).locator("input[type=password]")
        expect(field).to_have_value("")
        field.fill(TEST_VALUE)
        btn(task_page(page), "Replace").click()
        btn(task_page(page), "Cancel").click()
        page.keyboard.press("Escape")
        btn(task_page(page), "Discard").click()
        expect(page.locator("main > .task-page")).to_have_count(0)
        assert f.count("config") == 1
        clean(page)
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Maintenance").click()
        btn(page, "Update MSE").click()
        btn(task_page(page), "Cancel").click()
        assert not f.count("update")
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Network & Tailscale").click()
        with page.expect_response(lambda r: r.url.endswith("/api/tunnel")):
            btn(page, "Status").click()
        btn(page, "Turn off").click()
        btn(task_page(page), "Cancel").click()
        assert f.count("tunnel") == 2
        assert all(not args["value"] for action, args in f.calls if action == "tunnel")
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Telegram").click()
        expect(page.locator("main")).to_contain_text("Telegram owner ID")
        expect(page.locator("main")).to_contain_text("42")
        expect(btn(page, "Credentials")).to_be_visible()
        expect(btn(page, "Notifications")).to_be_visible()


def boundaries(browser):
    f = Fixture()
    f.sdk = False
    with case(browser, f) as (page, _):
        expect(page.locator("nav")).to_be_hidden()
        expect(page.locator("#gate")).to_contain_text("Telegram")
        assert not f.calls
    f = Fixture()
    f.expected_console = True
    f.failures["session"] = (404, "Not authorized")
    with case(browser, f) as (page, _):
        expect(page.locator("#gate")).to_contain_text("Telegram")
        expect(page.locator("nav")).to_be_hidden()
        assert not f.count("state")
    f = Fixture()
    f.expected_console = True
    f.failures["state"] = (504, "Fixture timeout")
    with case(browser, f) as (page, _):
        expect(page.locator("#gate")).to_contain_text("time")
        f.failures.clear()
        btn(page, "Try again").click()
        expect(page.locator("main h1")).to_have_text("Overview")
        f.failures["dumps"] = (404, "Expired")
        tab(page, "Activity")
        btn(page, "Dumps").click()
        expect(page.locator("#gate")).to_contain_text("expired", ignore_case=True)
        expect(page.locator("nav")).to_be_hidden()
        expect(page.locator("main")).to_be_hidden()
        assert f.count("dumps") == 1


def operation_controls(browser):
    with case(browser) as (page, f):
        tab(page, "System")
        btn(page, "Services").click()
        row = page.locator("article").filter(has_text="mse-bot")
        for label, next_label in (("Stop", "Start"), ("Start", "Stop"), ("Restart", "Stop")):
            btn(row, label).click()
            expect(task_page(page).get_by_role("heading")).to_have_text(label + " mse-bot?")
            btn(task_page(page), label).click()
            expect(page.locator("#feedback-live")).to_contain_text("Command queued")
            expect(btn(row, label)).to_be_visible()
            assert ("service", {"id": "mse-bot", "value": label.lower()}) in f.calls
            f.services["mse-bot"] = "inactive" if label == "Stop" else "active"
            with page.expect_response(lambda r: r.url.endswith("/api/system")):
                btn(page, "Refresh").click()
            expect(btn(row, next_label)).to_be_visible()
        btn(page, "View server log").click()
        expect(page.get_by_text("Fixture service started", exact=True)).to_be_visible()
        assert f.count("service") == 3 and f.count("log") == 1
    with case(browser) as (page, f):
        tab(page, "System")
        btn(page, "Network & Tailscale").click()
        actions = (("Check", "doctor"), ("Sign in", "up"), ("Funnel", "funnel"),
                   ("Serve", "serve"), ("Reset Funnel", "funnel-reset"), ("Turn off", "off"))
        for label, action in actions:
            if action != "doctor":
                btn(page, label).click()
                expect(task_page(page)).to_be_visible()
                assert ("tunnel", {"value": action}) not in f.calls
                active = task_page(page)
            else:
                active = page
            with page.expect_response(lambda r: r.url.endswith("/api/tunnel")):
                btn(active, label).click()
            assert ("tunnel", {"value": action}) in f.calls
        assert f.count("tunnel") == len(actions)
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Credentials").click()
        btn_token = page.get_by_role("button", name=re.compile("Bot token"))
        btn_token.click()
        task_page(page).locator("input[type=password]").fill(TEST_VALUE)
        btn(task_page(page), "Replace").click()
        expect(task_page(page)).to_have_attribute("data-task", "review")
        btn(task_page(page), "Replace").click()
        expect(page.locator("main > .task-page")).to_have_count(0)
        assert ("config", {"id": "MSE_BOT_TOKEN", "value": TEST_VALUE}) in f.calls
        btn_token.click()
        expect(task_page(page).locator("input[type=password]")).to_have_value("")
        close(page)
        clean(page)
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Maintenance").click()
        btn(page, "Update MSE").click()
        assert not f.count("update")
        with page.expect_response(lambda r: r.url.endswith("/api/update")):
            btn(task_page(page), "Update MSE").click()
        assert f.count("update") == 1


def session_lifecycle(browser):
    with case(browser, control_clock=True) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        tab(page, "Gateway")
        btn(page, "Replace connection").click()
        task_page(page).locator("input[name=key]").fill(TEST_VALUE)
        page.clock.fast_forward(901000)
        expect(page.locator("#gate")).to_contain_text("Session expired")
        expect(page.locator("nav")).to_be_hidden()
        expect(page.locator("main")).to_be_empty()
        expect(page.locator("main > .task-page,dialog,[aria-modal=true]")).to_have_count(0)
        clean(page)
        requests = len(f.calls)
        page.clock.fast_forward(900000)
        assert len(f.calls) == requests

    with case(browser) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        tab(page, "Activity")
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
        expect(page.locator("main")).to_be_empty()
        expect(page.locator("nav")).to_be_hidden()
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        expect(page.locator("main h1")).to_have_text("Overview")
        assert f.count("session") == 2 and f.count("state") == 2
        clean(page)


def diagnostic_failures(browser):
    f = Fixture()
    f.expected_console = True
    with case(browser, f) as (page, _):
        tab(page, "System")
        btn(page, "Diagnostics").click()
        f.responses["diagnostics"] = {"checks": [{"name": "Provider", "ok": True, "detail": "Ready"}]}
        f.failures["tunnel"] = (503, "not available")
        btn(page, "Run diagnostics").click()
        expect(page.get_by_role("heading", name="Some checks could not complete")).to_be_visible()
        expect(page.locator("main")).to_contain_text("3 of 4 checks passed")
        expect(page.locator("article").filter(has_text="Tailscale service")).to_contain_text("Unknown")
        assert [action for action, _ in f.calls[-3:]] == ["diagnostics", "system", "tunnel"]
        f.responses["diagnostics"] = {"checks": [{"name": "Provider", "ok": False, "detail": "Provider unavailable"}]}
        btn(page, "Run diagnostics").click()
        expect(page.get_by_role("heading", name="Degraded")).to_be_visible()
        expect(page.locator("main")).to_contain_text("2 of 4 checks passed")
        expect(page.locator("article").filter(has_text="Provider")).to_contain_text("Failed")
        expect(page.locator("article").filter(has_text="Tailscale service")).to_contain_text("Unknown")
        del f.failures["tunnel"]
        btn(page, "Run diagnostics").click()
        expect(page.get_by_role("heading", name="Degraded")).to_be_visible()
        expect(page.locator("main")).to_contain_text("3 of 4 checks passed")
        assert not f.count("service") and not f.count("config")
        assert all(not args["value"] for action, args in f.calls if action == "tunnel")


def activity_context(browser):
    f = Fixture()
    f.state["log"] = [{"text": "Gateway event " + str(i), "level": "error" if i < 110 else "info",
                       "at": 1767520800 + i} for i in range(130)]
    with case(browser, f) as (page, _):
        tab(page, "Activity")
        search = page.get_by_role("searchbox", name="Search activity")
        rows = page.locator(".record-row")
        search.fill("GateWAY")
        btn(page, "Errors").click()
        expect(rows).to_have_count(50)
        btn(page, "Show more").click()
        expect(rows).to_have_count(100)
        offset = page.evaluate("window.scrollTo(0,620);scrollY")
        assert offset >= 600
        tab(page, "Gateway")
        tab(page, "Activity")
        expect(rows).to_have_count(100)
        expect(search).to_have_value("GateWAY")
        expect(btn(page, "Errors")).to_have_attribute("aria-pressed", "true")
        assert abs(page.evaluate("scrollY") - offset) <= 2
        btn(page, "Logs").click()
        expect(search).to_have_value("")
        search.fill("Started")
        btn(page, "Events").click()
        expect(search).to_have_value("GateWAY")
        expect(rows).to_have_count(100)
        btn(page, "Logs").click()
        expect(search).to_have_value("Started")
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        expect(page.locator("main h1")).to_have_text("Overview")
        tab(page, "Activity")
        expect(search).to_have_value("")
        expect(rows).to_have_count(50)
        expect(btn(page, "All")).to_have_attribute("aria-pressed", "true")


def partial_system(browser):
    f = Fixture()
    f.responses["system"] = {"services": {"mse-router": "active"}, "config": {"MSE_BOT_TOKEN": True}}
    with case(browser, f) as (page, _):
        tab(page, "System")
        btn(page, "Services").click()
        unknown = page.locator("article").filter(has_text="mse-bot")
        expect(unknown).to_contain_text("Unknown")
        expect(unknown.get_by_role("button")).to_have_count(0)
        expect(btn(page.locator("article").filter(has_text="mse-router"), "Stop")).to_be_visible()
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Credentials").click()
        expect(page.get_by_role("button", name=re.compile("Bot token"))).to_contain_text("Configured")
        missing = page.locator(".setting-link small").filter(has_text=re.compile("^Unknown$"))
        assert missing.count() > 0
        expect(page.locator("main")).not_to_contain_text("Not configured")
        assert f.count("service") == 0 and f.count("config") == 0


def chronology(browser):
    f = Fixture()
    f.state["log"] = [
        {"text": "Missing date"}, {"text": "Early", "at": "2026-01-03T01:00:00Z"},
        {"text": "Late", "at": "2026-01-05T13:00:00Z"}, {"text": "Mid", "at": 1767520800},
        {"text": "Malformed date", "at": "fixture-invalid"}
    ]
    with case(browser, f) as (page, _):
        tab(page, "Activity")
        rows = page.locator(".record-row")
        assert rows.locator("strong").all_text_contents()[:3] == ["Late", "Mid", "Early"]
        assert set(rows.locator("strong").all_text_contents()[3:]) == {"Malformed date", "Missing date"}
        expect(page.get_by_role("heading", name="Undated")).to_have_count(1)
        expect(rows.first).to_have_accessible_name(re.compile(r"Late.+Jan 5, 2026"))
        expect(rows.first.locator("small")).not_to_contain_text("2026")
        rows.first.click()
        expect(task_page(page)).to_contain_text("Jan 5, 2026")
        close(page)
        page.get_by_role("button", name=re.compile("Missing date")).click()
        expect(task_page(page)).to_contain_text("Time not available")


def access_management(browser):
    with case(browser) as (page, f):
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Account permissions")).click()
        page.get_by_role("button", name=re.compile("Saved Moodle IDs")).click()
        btn(page, "Save Moodle ID").click()
        sheet = task_page(page)
        sheet.locator("input[name=id]").fill("23456")
        sheet.locator("input[name=name]").fill("Demo learner")
        btn(sheet, "Save Moodle ID").click()
        expect(task_page(page)).to_contain_text("23456")
        btn(task_page(page), "Save Moodle ID").click()
        row = page.get_by_role("button", name=re.compile("Demo learner"))
        expect(row).to_be_visible()
        assert ("allow", {"generation": "7", "id": "23456", "name": "Demo learner"}) in f.calls
        row.click()
        btn(page, "Remove saved ID").click()
        btn(task_page(page), "Cancel").click()
        assert not f.count("disallow")
        btn(page, "Remove saved ID").click()
        btn(task_page(page), "Remove saved ID").click()
        expect(row).to_have_count(0)
        expect(btn(page, "Save Moodle ID")).to_be_visible()
        assert ("disallow", {"generation": "8", "id": "23456"}) in f.calls
        page.evaluate("window.fixtureSdk.back()")
        expect(page.locator("main h1")).to_have_text("Account permissions")
        page.evaluate("window.fixtureSdk.back()")
        page.get_by_role("button", name=re.compile("Studio <sample>")).click()
        btn(page, "Revoke all device access").click()
        btn(task_page(page), "Revoke all device access").click()
        expect(btn(page, "Approve device")).to_be_visible()
        assert ("revoke", {"device": "fixture-active", "generation": "9"}) in f.calls
        page.get_by_role("button", name=re.compile("Test User")).click()
        btn(page, "Unlink").click()
        btn(task_page(page), "Cancel").click()
        assert not f.count("disassociate")
        btn(page, "Unlink").click()
        btn(task_page(page), "Unlink").click()
        expect(page.locator("main h1")).to_have_text("Device details")
        assert ("disassociate", {"generation": "10", "device": "fixture-active", "id": "12346", "site": "https://example.edu"}) in f.calls
        expect(page.get_by_role("button", name=re.compile("Test User"))).to_have_count(0)


def scoped_access(browser):
    f = Fixture()
    f.state = scoped_state()
    before = deepcopy(f.state)
    site = "https://example.org"
    exact = {"device": "mse-000000000000000a", "id": "42", "site": site}
    with case(browser, f) as (page, _):
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Desk A")).click()
        shared = page.get_by_role("button", name=re.compile("Shared learner"))
        expect(shared).to_have_count(2)
        south = shared.filter(has_text="example.org")
        north = shared.filter(has_text="example.net")
        south.click()
        expect(page.locator("main")).to_contain_text("example.org")
        expect(btn(page, "Set time limit")).to_have_count(0)
        btn(page, "Revoke account").click()
        dialog = task_page(page)
        for text in ("example.org", "42", "mse-000000000000000a"):
            expect(dialog).to_contain_text(text)
        expect(btn(dialog, "Cancel")).to_be_focused()
        page.keyboard.press("Escape")
        expect(page.locator("main > .task-page")).to_have_count(0)
        expect(btn(page.locator("main"), "Revoke account")).to_be_focused()
        assert not f.count("revoke")
        btn(page, "Revoke account").click()
        btn(task_page(page), "Revoke account").click()
        expect(page.locator("main")).to_contain_text("Revoked")
        assert [args for action, args in f.calls if action == "revoke"] == [{**exact, "generation": "7"}]
        assert f.state["devices"][0]["accounts"][0] == before["devices"][0]["accounts"][0]
        assert f.state["devices"][0]["accounts"][2] == before["devices"][0]["accounts"][2]
        assert f.state["devices"][1] == before["devices"][1]
        assert f.state["devices"][0]["accessMode"] == "restricted" and f.state["allow"] == []
        page.evaluate("window.fixtureSdk.back()")
        expect(north).to_contain_text("Device access blocked")
        expect(south).to_contain_text("Revoked")
        south.click()
        btn(page, "Unlink").click()
        expect(task_page(page)).to_contain_text("example.org")
        btn(task_page(page), "Unlink").click()
        expect(south).to_have_count(0)
        expect(north).to_contain_text("Device access blocked")
        assert [args for action, args in f.calls if action == "disassociate"] == [{**exact, "generation": "8"}]
        assert [a["moodleId"] for a in f.state["devices"][0]["accounts"]] == ["42", "55"]
        assert f.state["devices"][1] == before["devices"][1]

    f = Fixture()
    f.state = scoped_state()
    with case(browser, f) as (page, _):
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Desk A")).click()
        page.get_by_role("button", name=re.compile("Shared learner")).filter(has_text="example.org").click()
        btn(page, "Unlink").click()
        f.state["devices"][0]["accounts"].pop(1)
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator("main")).not_to_contain_text("example.org")
        if task_page(page).count():
            btn(task_page(page), "Unlink").click()
        assert f.count("disassociate") == 0
        assert [a["moodleId"] for a in f.state["devices"][0]["accounts"]] == ["42", "55"]


def temporary_access(browser):
    f = Fixture()
    f.state = scoped_state()
    with case(browser, f) as (page, _):
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Desk B")).click()
        page.get_by_role("button", name=re.compile("Shared learner")).click()
        btn(page, "Set time limit").click()
        sheet = task_page(page)
        hours = sheet.get_by_role("spinbutton", name="Duration in hours")
        expect(hours).to_have_value("1")
        hours.fill("25")
        btn(sheet, "Review time limit").click()
        assert not f.count("temporary")
        expect(hours).to_be_visible()
        hours.fill("2")
        btn(sheet, "Review time limit").click()
        dialog = task_page(page)
        for text in ("42", "mse-000000000000000b", "example.net"):
            expect(dialog).to_contain_text(text)
        btn(dialog, "Cancel").click()
        assert not f.count("temporary")
        expect(hours).to_have_value("2")
        btn(task_page(page), "Review time limit").click()
        btn(task_page(page), "Set time limit").click()
        expect(page.locator("main")).to_contain_text("Access ends")
        assert [args for action, args in f.calls if action == "temporary"] == [
            {"device": "mse-000000000000000b", "id": "42", "site": "https://example.net", "hours": "2", "generation": "7"}]
        btn(page, "Shorten time limit").click()
        shorter = task_page(page).get_by_role("spinbutton", name="Duration in hours")
        expect(shorter).to_have_attribute("max", "1")
        btn(task_page(page), "Review time limit").click()
        btn(task_page(page), "Shorten time limit").click()
        expect(btn(page, "Shorten time limit")).to_have_count(0)
        assert f.calls.count(("temporary", {"device": "mse-000000000000000b", "id": "42", "site": "https://example.net", "hours": "1", "generation": "8"})) == 1
        assert f.state["devices"][0] == scoped_state()["devices"][0]
        f.state["devices"][1]["accounts"][0]["status"] = "expired"
        f.state["devices"][1]["accounts"][0]["expiresAt"] = "2021-01-01T00:00:00.000Z"
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator("main")).to_contain_text("Expired")
        expect(btn(page, "Set time limit")).to_have_count(0)
        assert f.count("temporary") == 2
        page.reload()
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Desk B")).click()
        expect(page.get_by_role("button", name=re.compile("Shared learner"))).to_contain_text("Expired")


def pending_expiry(browser):
    f = Fixture()
    f.state = scoped_state()
    with case(browser, f, control_clock=True) as (page, _):
        expect(page.locator("main h1")).to_have_text("Overview")
        account = f.state["devices"][1]["accounts"][0]
        account["expiresAt"] = page.evaluate("new Date(Date.now()+120000).toISOString()")
        f.sockets[-1].send(json.dumps(f.state))
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Desk B")).click()
        page.get_by_role("button", name=re.compile("Shared learner")).click()
        expect(page.locator("main .status-pill").first).to_have_text("Temporary")
        count = f.count("state")
        f.hold["state"] = True
        with page.expect_request(lambda r: r.url.endswith("/api/state")):
            page.clock.fast_forward(121000)
        expect(page.locator("main .status-pill").first).to_have_text("Expiry needs confirmation")
        expect(btn(page, "Set time limit")).to_have_count(0)
        expect(btn(page, "Shorten time limit")).to_have_count(0)
        assert f.count("state") == count + 1 and not f.count("temporary")
        account["status"] = "expired"
        f.state["devices"][1].update(status="revoked", accessMode="restricted", canLimitAccess=False)
        f.held.pop("state").fulfill(json=f.state)
        expect(page.locator("main .status-pill").first).to_have_text("Expired")
        assert not f.count("temporary")


def individual_conflict(browser):
    f = Fixture()
    f.state = scoped_state()
    f.expected_console = True
    with case(browser, f) as (page, _):
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Desk B")).click()
        page.get_by_role("button", name=re.compile("Shared learner")).click()
        btn(page, "Revoke account").click()
        f.state["accessGeneration"] += 1
        exact = f.state["devices"][1]["accounts"][0]
        exact["name"] = "Updated label"
        before = f.count("state")
        with page.expect_response(lambda r: r.url.endswith("/api/revoke") and r.status == 409):
            btn(task_page(page), "Revoke account").click()
        expect(page.locator("main")).to_contain_text("Updated label")
        expect(page.locator("#feedback-live")).to_contain_text("Permissions changed")
        assert f.count("state") == before + 1 and f.count("revoke") == 1
        assert exact["status"] == "active"
        assert f.state["accessGeneration"] == 8


def global_access(browser):
    f = Fixture()
    f.state = scoped_state()
    with case(browser, f) as (page, _):
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Account permissions")).click()
        action = btn(page, "Revoke all access")
        action.click()
        sheet = task_page(page)
        expect(sheet).to_contain_text("2 registered devices")
        expect(sheet).to_contain_text("4 linked account records")
        expect(btn(sheet, "Cancel")).to_be_focused()
        btn(sheet, "Cancel").click()
        expect(action).to_be_focused()
        assert f.count("revokeAll") == 0
        action.click()
        f.state["accessGeneration"] += 1
        added = deepcopy(f.state["devices"][1])
        added.update(deviceId="mse-000000000000000c", deviceName="Desk C")
        added["accounts"][0]["name"] = "Newly reported account"
        f.state["devices"].append(added)
        f.sockets[-1].send(json.dumps(f.state))
        expect(page.locator("main")).to_contain_text("Newly reported account")
        expect(task_page(page)).to_have_count(0)
        assert f.count("revokeAll") == 0
        action.click()
        btn(task_page(page), "Revoke all access").click()
        expect(page.locator("#feedback-live")).to_contain_text("All device access revoked")
        assert [args for name, args in f.calls if name == "revokeAll"] == [{"generation": "8"}]
        assert [len(d["accounts"]) for d in f.state["devices"]] == [3, 1, 1]


def concurrency(browser):
    with case(browser) as (page, f):
        expect(page.locator(".hero-value")).to_have_text("57")
        f.hold["state"] = True
        with page.expect_request(lambda r: r.url.endswith("/api/state")):
            btn(page, "Refresh status").click()
        f.sockets[0].send(json.dumps(dict(f.state, devices=[dict(f.state["devices"][1], requests=73)])))
        expect(page.locator(".hero-value")).to_have_text("73")
        f.held.pop("state").fulfill(json=f.state)
        expect(btn(page, "Refresh status")).not_to_have_attribute("aria-busy", "true")
        expect(page.locator(".hero-value")).to_have_text("73")
        assert f.count("state") == 2
        f.hold.clear()
        tab(page, "Gateway")
        form = page.locator("form").filter(has=btn(page, "Save request limit"))
        field = form.get_by_role("spinbutton")
        field.fill("8")
        f.responses["quota"] = {"ok": False}
        btn(form, "Save request limit").click()
        expect(form.get_by_role("alert")).to_be_visible()
        expect(field).to_have_value("8")
        assert f.count("quota") == 1 and f.count("state") == 2
        assert f.state["quota"] == 20
        btn(page, "Refresh status").click()
        expect(field).to_have_value("8")


def provider_failures(browser):
    f = Fixture()
    with case(browser, f) as (page, _):
        tab(page, "Gateway")
        btn(page, "Replace connection").click()
        dialog = task_page(page)
        base = dialog.locator("input[name=base]")
        key = dialog.locator("input[name=key]")
        base.fill(PROVIDER)
        for payload, hint in (
            ({"models": [], "ticket": "fixture-preview"}, re.compile("No models were returned")),
            ({"error": "Provider rejected credentials"}, re.compile("reject", re.I)),
            ({"error": "429 rate limited"}, re.compile("rate.limit|too many requests", re.I)),
            ({"error": "request timed out"}, re.compile("time", re.I)),
        ):
            f.responses["previewProvider"] = payload
            key.fill(TEST_VALUE)
            btn(dialog, "Check connection").click()
            expect(dialog.get_by_text(hint)).to_be_visible()
            expect(key).to_have_value("")
            expect(base).to_have_value(PROVIDER)
            assert f.count("applyProvider") == 0
            assert f.state["model"] == "studio-001"
            clean(page)


def live_and_export(browser):
    with case(browser) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        chip = page.locator("#connection")
        f.sockets[-1].send(json.dumps(f.state))
        expect(chip).to_have_attribute("data-state", "connected")
        page.context.set_offline(True)
        expect(chip).to_have_attribute("data-state", "offline")
        page.context.set_offline(False)
        expect(chip).to_have_attribute("data-state", "connecting")
        page.wait_for_function("document.querySelector('#connection').dataset.state === 'connecting'")
        assert len(f.sockets) == 2 and f.frames == [SESSION, SESSION]
        f.sockets[-1].send(json.dumps(f.state))
        expect(chip).to_have_attribute("data-state", "connected")
        tab(page, "Activity")
        search = page.get_by_role("searchbox", name="Search activity")
        search.fill("Provider")
        search.focus()
        updated = dict(f.state, log=[*f.state["log"], {
            "text": "Provider restored", "at": "2026-01-05T13:00:00Z", "privateFixture": TEST_VALUE
        }])
        f.sockets[-1].send(json.dumps(updated))
        expect(search).to_be_focused()
        expect(search).to_have_value("Provider")
        search.blur()
        expect(page.get_by_role("button", name=re.compile("Provider restored"))).to_have_count(1)
        btn(page, "Export records").click()
        with page.expect_download() as download:
            btn(task_page(page), "Export records").click()
        assert download.value.suggested_filename == "mse-activity.json"
        content = Path(download.value.path()).read_text()
        assert TEST_VALUE not in content and "privateFixture" not in content
        records = json.loads(content)
        assert [x["text"] for x in records["records"]] == ["Provider restored", "Provider unavailable"]
        assert records["kind"] == "events"

def empty_and_pressure(browser):
    f = Fixture()
    f.state.update(devices=[], models=[], model="", log=[], providerBase="")
    with case(browser, f, width=320, height=568) as (page, _):
        expect(page.locator("main")).to_contain_text("Request activity appears when a device connects.")
        tab(page, "Access")
        expect(page.locator("main")).to_contain_text("No devices")
        tab(page, "Gateway")
        expect(btn(page, "Configure connection")).to_be_visible()
        tab(page, "Activity")
        expect(page.locator("main")).to_contain_text("No")
    f = Fixture()
    f.state["models"] = ["fixture-model-%03d" % i for i in range(300)]
    f.state["model"] = f.state["models"][0]
    with case(browser, f, width=320, height=568) as (page, _):
        tab(page, "Gateway")
        btn(page, "Change model").click()
        dialog = task_page(page)
        search = dialog.get_by_role("searchbox")
        assert dialog.locator("[data-model]").count() < 300
        search.fill("fixture-model-299")
        expect(dialog.locator("[data-model]")).to_have_count(1)
        btn(dialog, "fixture-model-299").click()
        btn(dialog, "Apply").click()
        expect(page.locator("main")).to_contain_text("fixture-model-299")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def inline_route_contract(browser):
    with case(browser, width=320, height=568) as (p, f):
        native=[]
        p.on('dialog',lambda d:(native.append(d.type),d.dismiss()))
        p.emulate_media(reduced_motion='reduce')
        tab(p,'System');btn(p,'Credentials').click();p.get_by_role('button',name=re.compile('Bot token')).click()
        screen=task_page(p);field=screen.locator('input[type=password]')
        p.evaluate("window.__invalid=0;document.addEventListener('invalid',()=>window.__invalid++,true)")
        btn(screen,'Replace').click();expect(screen.locator('.field-error')).to_be_visible();expect(field).to_be_focused()
        assert p.evaluate('window.__invalid')==0 and f.count('config')==0
        field.fill(TEST_VALUE)
        btn(screen,'Replace').click();expect(screen).to_have_attribute('data-task','review')
        cancel=btn(screen,'Cancel');expect(cancel).to_be_focused()
        assert cancel.evaluate("e=>!!document.getElementById(e.getAttribute('aria-describedby'))?.textContent")
        assert not p.locator('dialog,[aria-modal=true],[popover],.sheet,#toasts').count()
        assert screen.evaluate("e=>getComputedStyle(e).position==='static' && e.parentNode===document.querySelector('main') && e.querySelector('.task-return').getBoundingClientRect().height>=44")
        assert not p.locator('main input[type=password]').count()
        cancel.click();expect(field).to_have_value(TEST_VALUE)
        p.locator('nav [data-page=gateway]').click();expect(screen).to_have_attribute('data-task','review');btn(screen,'Cancel').click();expect(field).to_have_value(TEST_VALUE)
        expect(p.locator('nav [data-page=system]')).to_have_attribute('aria-current','page')
        p.locator('nav [data-page=gateway]').click();btn(screen,'Discard').click();expect(p.locator('main h1')).to_have_text('Gateway')
        assert not f.count('config') and not native and not p.locator('main input[type=password],.task-page').count()
        tab(p,'Activity');btn(p,'Dumps').click();expect(p.get_by_role('button',name=re.compile('Fixture record'))).to_be_visible()
        baseline=(f.count('state'),f.count('dumps'));f.hold['dumps']=True
        with p.expect_request(lambda r:r.url.endswith('/api/dumps')):p.locator('#refresh').click()
        expect(p.locator('#refresh')).to_have_attribute('aria-busy','true');p.locator('#refresh').dispatch_event('click')
        assert (f.count('state'),f.count('dumps'))==(baseline[0]+1,baseline[1]+1)
        del f.hold['dumps'];f.held['dumps'].fulfill(json={'unrelated':'fixture'})
        expect(p.locator('#refresh')).not_to_have_attribute('aria-busy','true');expect(p.locator('#feedback-live')).not_to_contain_text('Status refreshed');expect(p.locator('#refresh')).not_to_have_attribute('data-feedback-kind','check')
        assert not native


def latest_state_races(browser):
    with case(browser) as (p,f):
        tab(p,'System');btn(p,'Notifications').click()
        field=p.get_by_role('spinbutton');field.fill('11');f.hold['config']=True
        with p.expect_request(lambda r:r.url.endswith('/api/config')):btn(p,'Save').click()
        field.fill('12');del f.hold['config'];f.held.pop('config').fulfill(json={'saved':True})
        expect(p.locator('#feedback-live')).to_contain_text('Current edits are not saved yet')
        expect(field).to_have_value('12')
        p.locator('nav [data-page=gateway]').click();btn(task_page(p),'Cancel').click();expect(field).to_have_value('12')
        btn(p,'Save').click();expect(btn(p,'Save')).to_be_enabled()
        assert [args['value'] for action,args in f.calls if action=='config']==['11','12']
        tab(p,'Gateway');f.hold['test']=True
        with p.expect_request(lambda r:r.url.endswith('/api/test')):btn(p,'Test model').click()
        f.state['model']='studio-002';f.sockets[-1].send(json.dumps(f.state))
        expect(p.locator('main')).to_contain_text('studio-002')
        del f.hold['test'];f.held.pop('test').fulfill(json={'ok':True,'latency_ms':23})
        expect(p.locator('#feedback-live')).to_contain_text('Configuration changed during the check')
        expect(task_page(p)).to_have_count(0)
        for malformed in ('',False,[], -1):
            f.responses['test']={'ok':True,'latency_ms':malformed}
            btn(p,'Test model').click();expect(task_page(p)).to_contain_text('Check complete')
            assert ' ms' not in task_page(p).inner_text();close(p)
        f.responses['test']={'ok':True,'latency_ms':0}
        btn(p,'Test model').click();expect(task_page(p)).to_contain_text('0 ms');close(p)


def pending_form_write(browser):
    with case(browser) as (p,f):
        tab(p,'System');btn(p,'Notifications').click();field=p.get_by_role('spinbutton');field.fill('11');f.hold['config']=True
        with p.expect_request(lambda r:r.url.endswith('/api/config')):btn(p,'Save').click()
        p.locator('nav [data-page=gateway]').click()
        expect(p.locator('#feedback-live')).to_contain_text('This change was already sent')
        expect(task_page(p)).to_have_count(0);expect(field).to_have_value('11')
        p.evaluate('window.fixtureSdk.back()');expect(p.locator('main h1')).to_have_text('Notifications')
        p.locator('#refresh').click();expect(btn(p,'Save')).to_be_disabled();assert f.count('config')==1
        del f.hold['config'];f.held.pop('config').fulfill(json={'saved':True});expect(btn(p,'Save')).to_be_enabled()
        tab(p,'Gateway');field=p.locator('form').filter(has=btn(p,'Save request limit')).get_by_role('spinbutton');field.fill('12');f.hold['quota']=True
        with p.expect_request(lambda r:r.url.endswith('/api/quota')):btn(p,'Save request limit').click()
        field.fill('13');p.locator('nav [data-page=activity]').click();expect(p.locator('#feedback-live')).to_contain_text('This change was already sent')
        expect(task_page(p)).to_have_count(0);expect(field).to_have_value('13')
        del f.hold['quota'];f.state['quota']=12;f.held.pop('quota').fulfill(json={'ok':True});expect(btn(p,'Save request limit')).to_be_enabled()
        expect(p.locator('#feedback-live')).to_contain_text('Current edits are not saved yet');expect(field).to_have_value('13')
        p.locator('nav [data-page=activity]').click();btn(task_page(p),'Discard').click();expect(p.locator('main h1')).to_have_text('Activity');assert f.count('quota')==1


def stable_gateway_frames(browser):
    with case(browser) as (p,f):
        tab(p,'Gateway');field=p.locator('form').filter(has=btn(p,'Save request limit')).get_by_role('spinbutton');field.fill('8');field.focus()
        p.evaluate("""()=>{window.observed=0;window.originalDot=document.querySelector('main .provider-connection .status-dot');window.watcher=new MutationObserver(records=>{window.observed+=records.filter(r=>r.type==='childList'||r.type==='characterData').length});window.watcher.observe(document.querySelector('main'),{subtree:true,childList:true,characterData:true});}""")
        for _ in range(60):f.sockets[-1].send(json.dumps(f.state))
        p.wait_for_timeout(250)
        assert p.evaluate("window.observed === 0 && window.originalDot === document.querySelector('main .provider-connection .status-dot')")
        expect(field).to_be_focused();expect(field).to_have_value('8')
        f.state['model']='studio-002';f.sockets[-1].send(json.dumps(f.state));expect(p.locator('.active-model')).to_have_text('studio-002')
        assert p.evaluate('window.observed>0');expect(field).to_be_focused();expect(field).to_have_value('8')


def activity_focus_and_chart(browser):
    with case(browser) as (p,f):
        tab(p,'Activity');event=p.get_by_role('button',name=re.compile('Provider unavailable'));event.click()
        f.state['log'].append({'text':'Unrelated fixture event','level':'info','at':'2026-01-05T13:00:00Z'});f.sockets[-1].send(json.dumps(f.state));p.wait_for_timeout(150)
        close(p);expect(event).to_be_focused();expect(p.get_by_role('button',name=re.compile('Unrelated fixture event'))).to_be_visible()
        event.click();f.state['log']=[r for r in f.state['log'] if r.get('text')!='Provider unavailable'];f.sockets[-1].send(json.dumps(f.state));p.wait_for_timeout(150);close(p);expect(p.locator('main')).to_be_focused()
    f=SearchFixture()
    with case(browser,f) as (p,_):
        btn(p,'View request metadata').click();expect(p.locator('.request-row')).to_have_count(25)
        p.get_by_text('Hourly breakdown',exact=True).click();p.get_by_text('Values for observed hours (UTC)',exact=True).click();inner=p.locator('.hourly-details');expect(inner).to_have_attribute('open','')
        p.evaluate("window.__chart=document.querySelector('.request-chart')")
        search=p.get_by_role('searchbox',name='Search retained requests');search.fill('chat');expect(p.locator('.request-row')).to_have_count(13)
        expect(inner).to_have_attribute('open','');assert p.evaluate("window.__chart===document.querySelector('.request-chart')")
        f.records[0]['type']='agent';search.fill('agent');expect(p.locator('.request-row').first).to_be_visible()
        expect(inner).to_have_attribute('open','')


def stale_model_picker(browser):
    with case(browser) as (p,f):
        tab(p,'Gateway');btn(p,'Change model').click();btn(task_page(p),'studio-002').click()
        f.state.update(providerBase='https://example.net/v2',model='new-one',models=['new-one','new-two']);f.sockets[-1].send(json.dumps(f.state));p.wait_for_timeout(150)
        btn(task_page(p),'Apply').click();expect(task_page(p)).to_have_count(0);expect(p.locator('#feedback-live')).to_contain_text('Model list or connection changed');assert not f.count('model')
        btn(p,'Change model').click();btn(task_page(p),'new-two').click();f.hold['model']=True
        with p.expect_request(lambda r:r.url.endswith('/api/model')):btn(task_page(p),'Apply').click()
        p.keyboard.press('Escape');expect(task_page(p)).to_have_count(1);assert f.count('model')==1
        assert task_page(p).locator('.model-picker').evaluate('e=>e.inert===true')
        expect(btn(task_page(p),'Apply')).to_be_disabled();expect(task_page(p).locator('[data-model="new-two"]')).to_have_attribute('aria-pressed','true')
        del f.hold['model'];f.state['model']='new-two';f.held.pop('model').fulfill(json={'ok':True});expect(task_page(p)).to_have_count(0);expect(p.locator('.active-model')).to_have_text('new-two')


def main():
    suites = (stale_model_picker,activity_focus_and_chart,stable_gateway_frames,pending_form_write,latest_state_races,inline_route_contract, quiet_feedback,retained_search, request_metadata, request_compat, core_identity, live_waits, restart_wait, scoped_waits, section_loading, adaptive_shell, long_directory_rows, navigation, overview_and_access, gateway, activity, system, boundaries, empty_and_pressure, concurrency, provider_failures, live_and_export, access_management, chronology, session_lifecycle, diagnostic_failures, operation_controls, activity_context, scoped_access, temporary_access, global_access, partial_system, individual_conflict, pending_expiry)
    with sync_playwright() as pw:
        engine = os.environ.get("MSE_TEST_BROWSER", "chromium")
        browser = getattr(pw, engine).launch(executable_path=os.environ.get("MSE_TEST_BROWSER_BIN") or os.environ.get("MSE_TEST_CHROMIUM") or None)
        try:
            for suite in suites:
                suite(browser)
                print(suite.__name__ + ": passed", flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
