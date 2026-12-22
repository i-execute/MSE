from pathlib import Path
from playwright.sync_api import sync_playwright, expect

WEB = Path(__file__).resolve().parents[1] / "Server/bot/web"
device = {
    "status": "pending",
    "deviceId": "device-1",
    "moodleId": "123",
    "name": "<img src=x>",
    "quotaUsed": 2,
    "requests": 57,
    "accounts": [],
}
state = {
    "model": "example-model",
    "models": ["example-model"],
    "version": "2.19.1",
    "devices": [device],
    "allow": [],
    "quota": 20,
    "dumpQuota": 0,
    "log": ["Start"],
}
actions = []


def respond(req):
    assert req["auth"] == "fixture"
    action = req["action"]
    actions.append(action)
    if action == "approve":
        assert req["args"]["device"] == "device-1"
        device["status"] = "active"
    if action == "previewProvider":
        assert req["args"] == {"base": "https://example.com/v1", "key": "fixture"}
        return {"ticket": "test", "models": ["one", "two"], "base": req["args"]["base"]}
    if action == "applyProvider":
        assert req["args"] == {"ticket": "test", "model": "two"}
        state.update(providerBase="https://example.com/v1", models=["one", "two"], model="two")
    if action == "quota":
        state["quota"] = int(req["args"]["value"])
    values = {
        "state": state,
        "dumps": {"dumps": []},
        "system": {"services": {"mse-bot": "active"}, "config": {}, "interval": 20, "owner": 42},
    }
    return values.get(action, {"ok": True})


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={"width": 360, "height": 740})
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.expose_function("respond", respond)
    page.route(
        "https://telegram.org/**",
        lambda route: route.fulfill(
            content_type="application/javascript",
            body="""const replies = new Map()
            window.Telegram={WebApp:{ready(){},expand(){},initData:'fixture',
              Serverless:{async call(name,args,callback){
                if (name !== 'mseAccess') throw Error(name)
                if (args.action) {
                  replies.set(args.id, await window.respond(args))
                  callback(null,{waiting:true})
                } else callback(null,{chunk:JSON.stringify(replies.get(args.id)),total:1})
              }}}}""",
        ),
    )
    page.route("https://miniapp.example.com/MSE/*", lambda route: route.fulfill(path=WEB / route.request.url.split("/")[-1]))
    page.goto("https://miniapp.example.com/MSE/index.html")
    expect(page.locator("h1")).to_have_text("Overview")
    assert page.locator("img").count() == 0
    page.get_by_text("Approve", exact=True).click()
    expect(page.get_by_text("No pending requests")).to_be_visible()
    for title in ("Access", "Gateway", "Activity", "System", "Overview"):
        page.locator("nav").get_by_text(title).click()
        expect(page.locator("h1")).to_have_text(title)
        assert page.evaluate("document.body.scrollWidth <= innerWidth"), title
        if title == "Access":
            page.get_by_text("Revoke").click()
            page.get_by_text("Cancel").click()
            assert "revoke" not in actions
        if title == "Gateway":
            assert actions.count("state") == 2, actions
            page.get_by_label("Base URL").fill("https://example.com/v1")
            page.get_by_label("API key").fill("fixture")
            page.get_by_text("Load models", exact=True).click()
            page.locator("#provider select").select_option("two")
            assert "fixture" not in page.locator("main").inner_html()
            page.get_by_text("Use this router").click()
            expect(page.locator("form[data-action=model] select")).to_have_value("two")
            assert state["model"] == "two"
            page.get_by_label("Requests per device").fill("99")
            page.get_by_text("Save request limit", exact=True).click()
            expect(page.locator("#status")).to_have_text("Saved")
            assert state["quota"] == 99
    page.unroute("https://telegram.org/**")
    page.route("https://telegram.org/**", lambda route: route.fulfill(content_type="application/javascript",body=""))
    page.reload()
    expect(page.locator("#status")).to_have_text("Open the dashboard from your Telegram bot.")
    assert page.locator("main").inner_text() == ""
    assert not errors, errors
    browser.close()
    print("PASS mobile dashboard, navigation, escaping, approval, cancellation, quota")
