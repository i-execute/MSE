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
BASE = "https://example.net"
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
        "version": "2.19.1", "publicUrl": "https://example.org",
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
        elif action not in {"models", "config", "update", "tunnel"}:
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


def modal(page):
    return page.locator("dialog[open]").last


def close(page):
    page.keyboard.press("Escape")
    expect(page.locator("dialog[open]")).to_have_count(0)


def clean(page):
    assert not page.locator("main sample").count()
    assert TEST_VALUE not in page.locator("body").inner_text()
    assert page.evaluate("localStorage.length + sessionStorage.length") == 0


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
        dialog = modal(page)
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
        dialog = modal(page)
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
        btn(modal(page), "Save connection").click()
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
        expect(modal(page)).to_contain_text("Check complete")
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
        expect(modal(page)).to_contain_text("Event details")
        modal(page).get_by_text("View raw data", exact=True).click()
        expect(modal(page).locator("pre")).to_contain_text("2026-01-05")
        close(page)
        btn(page, "Dumps").click()
        page.get_by_role("button", name=re.compile("Fixture record")).click()
        dialog = modal(page)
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
        btn(modal(page), "Cancel").click()
        assert f.count("revoke") == 0
        page.evaluate("window.fixtureSdk.back()")
        expect(page.get_by_role("searchbox")).to_have_value("Studio <sample>")
        field.fill("")
        page.get_by_role("button", name=re.compile("1 access request")).click()
        page.get_by_role("button", name=re.compile("Test User")).click()
        btn(page, "Approve account").click()
        with page.expect_response(lambda r: r.url.endswith("/api/approve")):
            btn(modal(page), "Approve account").click()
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
        expect(modal(page).get_by_role("heading")).to_have_text("Stop mse-bot?")
        expect(modal(page)).to_contain_text("The Telegram bot will stop responding")
        expect(btn(modal(page), "Cancel")).to_be_focused()
        btn(modal(page), "Cancel").click()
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
        field = modal(page).locator("input[type=password]")
        expect(field).to_have_value("")
        field.fill(TEST_VALUE)
        btn(modal(page), "Replace").click()
        btn(modal(page), "Cancel").click()
        page.keyboard.press("Escape")
        btn(modal(page), "Discard").click()
        expect(page.locator("dialog[open]")).to_have_count(0)
        assert f.count("config") == 1
        clean(page)
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Maintenance").click()
        btn(page, "Update MSE").click()
        btn(modal(page), "Cancel").click()
        assert not f.count("update")
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Network & Tailscale").click()
        with page.expect_response(lambda r: r.url.endswith("/api/tunnel")):
            btn(page, "Status").click()
        btn(page, "Turn off").click()
        btn(modal(page), "Cancel").click()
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
            expect(modal(page).get_by_role("heading")).to_have_text(label + " mse-bot?")
            btn(modal(page), label).click()
            expect(page.locator("#toasts")).to_contain_text("Command queued")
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
                expect(modal(page)).to_be_visible()
                assert ("tunnel", {"value": action}) not in f.calls
                active = modal(page)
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
        modal(page).locator("input[type=password]").fill(TEST_VALUE)
        btn(modal(page), "Replace").click()
        btn(modal(page), "Replace").click()
        expect(page.locator("dialog[open]")).to_have_count(0)
        assert ("config", {"id": "MSE_BOT_TOKEN", "value": TEST_VALUE}) in f.calls
        btn_token.click()
        expect(modal(page).locator("input[type=password]")).to_have_value("")
        close(page)
        clean(page)
        page.evaluate("window.fixtureSdk.back()")
        btn(page, "Maintenance").click()
        btn(page, "Update MSE").click()
        assert not f.count("update")
        with page.expect_response(lambda r: r.url.endswith("/api/update")):
            btn(modal(page), "Update MSE").click()
        assert f.count("update") == 1


def session_lifecycle(browser):
    with case(browser, control_clock=True) as (page, f):
        expect(page.locator("main h1")).to_have_text("Overview")
        tab(page, "Gateway")
        btn(page, "Replace connection").click()
        modal(page).locator("input[name=key]").fill(TEST_VALUE)
        page.clock.fast_forward(901000)
        expect(page.locator("#gate")).to_contain_text("Session expired")
        expect(page.locator("nav")).to_be_hidden()
        expect(page.locator("main")).to_be_empty()
        expect(page.locator("dialog")).to_have_count(0)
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
        expect(modal(page)).to_contain_text("Jan 5, 2026")
        close(page)
        page.get_by_role("button", name=re.compile("Missing date")).click()
        expect(modal(page)).to_contain_text("Time not available")


def access_management(browser):
    with case(browser) as (page, f):
        tab(page, "Access")
        page.get_by_role("button", name=re.compile("Account permissions")).click()
        page.get_by_role("button", name=re.compile("Saved Moodle IDs")).click()
        btn(page, "Save Moodle ID").click()
        sheet = modal(page)
        sheet.locator("input[name=id]").fill("23456")
        sheet.locator("input[name=name]").fill("Demo learner")
        btn(sheet, "Save Moodle ID").click()
        expect(modal(page)).to_contain_text("23456")
        btn(modal(page), "Save Moodle ID").click()
        row = page.get_by_role("button", name=re.compile("Demo learner"))
        expect(row).to_be_visible()
        assert ("allow", {"generation": "7", "id": "23456", "name": "Demo learner"}) in f.calls
        row.click()
        btn(page, "Remove saved ID").click()
        btn(modal(page), "Cancel").click()
        assert not f.count("disallow")
        btn(page, "Remove saved ID").click()
        btn(modal(page), "Remove saved ID").click()
        expect(row).to_have_count(0)
        expect(btn(page, "Save Moodle ID")).to_be_visible()
        assert ("disallow", {"generation": "8", "id": "23456"}) in f.calls
        page.evaluate("window.fixtureSdk.back()")
        expect(page.locator("main h1")).to_have_text("Account permissions")
        page.evaluate("window.fixtureSdk.back()")
        page.get_by_role("button", name=re.compile("Studio <sample>")).click()
        btn(page, "Revoke all device access").click()
        btn(modal(page), "Revoke all device access").click()
        expect(btn(page, "Approve device")).to_be_visible()
        assert ("revoke", {"device": "fixture-active", "generation": "9"}) in f.calls
        page.get_by_role("button", name=re.compile("Test User")).click()
        btn(page, "Unlink").click()
        btn(modal(page), "Cancel").click()
        assert not f.count("disassociate")
        btn(page, "Unlink").click()
        btn(modal(page), "Unlink").click()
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
        dialog = modal(page)
        for text in ("example.org", "42", "mse-000000000000000a"):
            expect(dialog).to_contain_text(text)
        expect(btn(dialog, "Cancel")).to_be_focused()
        page.keyboard.press("Escape")
        expect(page.locator("dialog[open]")).to_have_count(0)
        expect(btn(page.locator("main"), "Revoke account")).to_be_focused()
        assert not f.count("revoke")
        btn(page, "Revoke account").click()
        btn(modal(page), "Revoke account").click()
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
        expect(modal(page)).to_contain_text("example.org")
        btn(modal(page), "Unlink").click()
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
        if modal(page).count():
            btn(modal(page), "Unlink").click()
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
        sheet = modal(page)
        hours = sheet.get_by_role("spinbutton", name="Duration in hours")
        expect(hours).to_have_value("1")
        hours.fill("25")
        btn(sheet, "Review time limit").click()
        assert not f.count("temporary")
        expect(hours).to_be_visible()
        hours.fill("2")
        btn(sheet, "Review time limit").click()
        dialog = modal(page)
        for text in ("42", "mse-000000000000000b", "example.net"):
            expect(dialog).to_contain_text(text)
        btn(dialog, "Cancel").click()
        assert not f.count("temporary")
        expect(hours).to_have_value("2")
        btn(modal(page), "Review time limit").click()
        btn(modal(page), "Set time limit").click()
        expect(page.locator("main")).to_contain_text("Access ends")
        assert [args for action, args in f.calls if action == "temporary"] == [
            {"device": "mse-000000000000000b", "id": "42", "site": "https://example.net", "hours": "2", "generation": "7"}]
        btn(page, "Shorten time limit").click()
        shorter = modal(page).get_by_role("spinbutton", name="Duration in hours")
        expect(shorter).to_have_attribute("max", "1")
        btn(modal(page), "Review time limit").click()
        btn(modal(page), "Shorten time limit").click()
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
            btn(modal(page), "Revoke account").click()
        expect(page.locator("main")).to_contain_text("Updated label")
        expect(page.locator("#toasts")).to_contain_text("Permissions changed")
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
        sheet = modal(page)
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
        btn(modal(page), "Revoke all access").click()
        assert f.count("revokeAll") == 0
        action.click()
        btn(modal(page), "Revoke all access").click()
        expect(page.locator("#toasts")).to_contain_text("All device access revoked")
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
        dialog = modal(page)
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
            btn(modal(page), "Export records").click()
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
        dialog = modal(page)
        search = dialog.get_by_role("searchbox")
        assert dialog.locator("[data-model]").count() < 300
        search.fill("fixture-model-299")
        expect(dialog.locator("[data-model]")).to_have_count(1)
        btn(dialog, "fixture-model-299").click()
        btn(dialog, "Apply").click()
        expect(page.locator("main")).to_contain_text("fixture-model-299")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def main():
    suites = (navigation, overview_and_access, gateway, activity, system, boundaries, empty_and_pressure, concurrency, provider_failures, live_and_export, access_management, chronology, session_lifecycle, diagnostic_failures, operation_controls, activity_context, scoped_access, temporary_access, global_access, partial_system, individual_conflict, pending_expiry)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("MSE_TEST_CHROMIUM") or None)
        try:
            for suite in suites:
                suite(browser)
                print(suite.__name__ + ": passed", flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
