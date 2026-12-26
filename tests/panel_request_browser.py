import asyncio
import json
import os
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

from aiohttp.test_utils import TestServer
from playwright.async_api import async_playwright, expect

import bot_selftest
from bot import credentials, http_panel
from bot_browser import SDK
from test_panel_request_contract import COVERAGE, LABELS
from test_request_reports import KEYS, STAMP, record


async def run():
    rows = [record(i + 1, type="agent", outcome="interrupted" if i % 2 else "finished",
                   questionType=label, question="fixture-private-question",
                   status=200) for i, label in enumerate(LABELS)]
    summary = {"observedSince": STAMP, "truncated": False, "buckets": [{"start": STAMP, "count": len(rows)}],
               "kindCounts": {"agent": len(rows), "chat": 0, "dump": 0}}
    gateway = Mock(admin_state=Mock(return_value={
        "devices": [], "allow": [], "log": [], "model": "neutral/model",
        "requestTelemetryVersion": 1, "requestTelemetrySearchVersion": 1,
        "requestActivitySummary": {**summary, "coverage": COVERAGE, "records": rows},
    }), requests=Mock(return_value={"records": rows, "summary": summary, "matchCount": len(rows)}))
    sender = AsyncMock()
    server = TestServer(http_panel.create_app(KEYS, gateway, report_sender=sender))
    await server.start_server()
    origin = str(server.make_url("/")).rstrip("/")
    root = credentials.panel_path(KEYS.admin_token)
    with patch.object(bot_selftest, "TOKEN", KEYS.token):
        init_data = bot_selftest.signed(KEYS.owner)
    sdk = SDK.replace("'fixture-init'", json.dumps(init_data))
    info = {"records": len(rows), "engine": os.environ.get("MSE_TEST_BROWSER", "chromium")}
    errors, unexpected = [], []
    try:
        with patch.object(http_panel, "settings", return_value={"MSE_PUBLIC_URL": origin}):
            async with async_playwright() as pw:
                browser = await getattr(pw, info["engine"]).launch(executable_path=os.environ.get("MSE_TEST_BROWSER_BIN"))
                try:
                    page = await browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    async def route_request(route):
                        url = route.request.url
                        if url == "https://telegram.org/js/telegram-web-app.js":
                            return await route.fulfill(content_type="text/javascript", body=sdk)
                        if url.startswith(origin + root):
                            return await route.continue_()
                        unexpected.append(url)
                        return await route.abort()
                    await page.route("**/*", route_request)
                    await page.goto(origin + root)
                    await expect(page.locator("main h1")).to_have_text("Overview")
                    await expect(page.locator(".overview-timeline .request-fill").first).to_be_visible()
                    sender.assert_not_awaited()
                    await page.get_by_role("button", name="View request metadata").click()
                    await expect(page.locator(".request-row")).to_have_count(len(rows))
                    await expect(page.locator(".request-row").nth(1)).to_contain_text("No HTTP status")
                    text = await page.locator("main").inner_text()
                    assert "fixture-private-question" not in text and "questionType" not in text
                    assert [v.lower() for v in await page.locator(".request-kind").all_inner_texts()] == ["agent"] * len(rows)
                    assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                    dest = os.environ.get("MSE_PANEL_BROWSER_EVIDENCE")
                    if dest:
                        target = Path(dest)
                        target.mkdir(parents=True, exist_ok=True)
                        await page.screenshot(path=str(target / (info["engine"] + "-actual-http-ledger.png")))
                    await page.get_by_role("button", name="Send logs to bot").click()
                    await page.get_by_text("Send request metadata to your bot?", exact=True).wait_for()
                    sender.assert_not_awaited()
                    await page.get_by_role("button", name="Send logs to bot").click()
                    await expect(page.locator(".requests-view")).to_contain_text(f"{len(rows)} records sent")
                    sender.assert_awaited_once()
                    payload = sender.await_args.args[1]
                    assert b"fixture-private-question" not in payload and b"192.0.2.10" not in payload
                    assert all(label.encode() not in payload for label in LABELS)
                    if dest:
                        await page.screenshot(path=str(target / (info["engine"] + "-actual-http-export.png")))
                    info.update(delivered=len(rows), pageErrors=errors, unexpectedRequests=unexpected)
                    assert not errors and not unexpected
                    print(json.dumps(info), flush=True)
                finally:
                    await browser.close()
    finally:
        await server.close()


if __name__ == "__main__":
    asyncio.run(run())
