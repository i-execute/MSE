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
    "log": ["Запуск"],
}
actions = []


def respond(route):
    req = route.request.post_data_json
    assert req["auth"] == "fixture"
    action = req["action"]
    actions.append(action)
    if action == "approve":
        assert req["args"]["device"] == "device-1"
        device["status"] = "active"
    if action == "quota":
        state["quota"] = int(req["args"]["value"])
    values = {
        "state": state,
        "dumps": {"dumps": []},
        "system": {"services": {"mse-bot": "active"}, "config": {}, "interval": 20, "owner": 42},
    }
    route.fulfill(json=values.get(action, {"ok": True}), headers={"access-control-allow-origin": "*"})


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={"width": 360, "height": 740})
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.route(
        "https://telegram.org/**",
        lambda route: route.fulfill(
            content_type="application/javascript",
            body="""window.Telegram={WebApp:{ready(){},expand(){},initData:'fixture',
          Serverless:{call(name,args,callback){callback(null,{gateway:'https://gateway.example.com'})}}}}""",
        ),
    )
    page.route("https://gateway.example.com/miniapp", respond)
    page.goto((WEB / "index.html").as_uri())
    expect(page.locator("h1")).to_have_text("Обзор")
    assert page.locator("img").count() == 0
    page.get_by_text("Разрешить", exact=True).click()
    expect(page.get_by_text("Нет новых заявок")).to_be_visible()
    for title in ("Доступ", "Модели", "Журнал", "Система", "Обзор"):
        page.locator("nav").get_by_text(title).click()
        expect(page.locator("h1")).to_have_text(title)
        assert page.evaluate("document.body.scrollWidth <= innerWidth"), title
        if title == "Доступ":
            page.get_by_text("Отозвать").click()
            page.get_by_text("Отмена").click()
            assert "revoke" not in actions
        if title == "Модели":
            page.get_by_label("Запросы на устройство").fill("99")
            page.get_by_text("Сохранить лимит", exact=True).click()
            expect(page.locator("#status")).to_have_text("Сохранено")
            assert state["quota"] == 99
    assert not errors, errors
    browser.close()
    print("PASS mobile dashboard, navigation, escaping, approval, cancellation, quota")
