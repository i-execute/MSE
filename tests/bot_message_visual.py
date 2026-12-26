import asyncio
import html
import json
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from playwright.sync_api import sync_playwright
from telethon import errors, types as tl
from telethon.extensions import BinaryReader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'Server'))
from bot import main
from bot.i18n import text as tr

URL = 'https://miniapp.example.com/dashboard/example'
ENGINE = os.getenv('MSE_TEST_BROWSER', 'chromium')
OUT = Path(os.getenv('MSE_BOT_MESSAGE_EVIDENCE', '/tmp/mse-bot-message-evidence'))


def serialized(obj):
    value = BinaryReader(bytes(obj)).tgread_object()
    assert bytes(value) == bytes(obj)
    return value


def rich_text(node):
    if isinstance(node, tl.TextPlain):
        return html.escape(node.text)
    if isinstance(node, tl.TextBold):
        return '<strong>' + rich_text(node.text) + '</strong>'
    raise AssertionError(type(node).__name__)


def render_request(req):
    req = serialized(req)
    if req.rich_message:
        blocks = []
        for item in req.rich_message.blocks:
            if isinstance(item, tl.PageBlockHeading3):
                blocks.append('<h1>' + rich_text(item.text) + '</h1>')
            elif isinstance(item, tl.PageBlockParagraph):
                blocks.append('<p>' + rich_text(item.text) + '</p>')
            elif isinstance(item, tl.PageBlockButtonRow):
                blocks.extend('<button type="button">' + rich_text(button.text) + '</button>' for button in item.buttons)
            else:
                raise AssertionError(type(item).__name__)
        return ''.join(blocks)
    buttons = [button for row in req.reply_markup.rows for button in row.buttons] if req.reply_markup else []
    return '<p>' + html.escape(req.message) + '</p>' + ''.join('<button type="button">' + html.escape(b.text) + '</button>' for b in buttons)


def document(label, body, menu, theme):
    return '''<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>
    *{box-sizing:border-box}html{font:16px/1.5 system-ui,sans-serif;color-scheme:dark}body{margin:0;min-height:100vh;background:#101010;color:#ededed;display:grid;grid-template-rows:auto 1fr auto}
    body.light{color:#171717;background:#e8e8e8;color-scheme:light}header,footer{padding:14px 16px;border-block-end:1px solid #444;font-weight:600;background:#171717;color:#eee}footer{border-block-end:0;border-block-start:1px solid #444}
    .light header,.light footer{background:#fff;color:#171717;border-color:#aaa}header small{display:block;color:#a0a0a0;font-weight:400;font-size:12px;letter-spacing:.04em}.light header small{color:#444}
    main{padding:18px 12px;min-width:0;max-width:560px;width:100%;margin:auto}aside{font-size:12px;text-align:center;margin:0 0 18px;letter-spacing:.06em;font-weight:600;color:#aaa}.light aside{color:#555}
    article{max-width:100%;min-width:0;border:1px solid #414141;background:#1a1a1a;padding:14px;border-radius:12px;box-shadow:0 4px 16px #0003}.light article{background:#fff;border-color:#b9b9b9}
    h1{font-size:20px;line-height:1.2;margin:0 0 10px;font-weight:650}p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;margin:0}button{font:inherit;font-weight:600;min-height:44px;width:100%;border:1px solid #777;border-radius:8px;background:#282828;color:#eee;padding:8px 10px;margin-top:12px;text-align:center;overflow-wrap:anywhere}.light button{background:#f4f4f4;color:#171717;border-color:#666}button:focus-visible{outline:2px solid currentColor;outline-offset:3px}
    footer{font-size:13px;font-weight:400;text-align:center}small{overflow-wrap:anywhere}</style><body class="''' + theme + '"><header>MSE<small>LOCAL MOCK · NOT TELEGRAM CLIENT</small></header><main><aside>' + html.escape(label) + '</aside><article>' + body + '</article></main><footer>' + html.escape(menu) + '</footer></body>'


async def samples(data):
    client = AsyncMock()
    client.get_input_entity.return_value = tl.InputPeerUser(42, 1)
    gw = Mock()
    gw.applications.return_value = {'applications': []}
    gw.dump_notifications.return_value = {'notifications': []}
    gw.admin_state.return_value = {'devices': []}
    bot = main.Bot(client, gw, 42, URL, data)
    results = []
    await bot.start(SimpleNamespace(is_private=True, sender_id=42))
    results.append(('Welcome / rich', render_request(client.await_args_list[0].args[0]), 'Menu: Dashboard'))
    long_host = '.'.join(['a' * 63, 'b' * 63, 'c' * 57, 'net'])
    for label, kind, site in [('New device / long host', 'new_device', long_host), ('New account', 'new_account', 'example.net')]:
        gw.applications.return_value = {'applications': [{'id': ('a' if kind == 'new_device' else 'b')*8+'-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'kind': kind,
            'moodleId': '123456789012', 'deviceId': 'mse-'+'b'*16, 'site': 'https://'+site}]}
        await bot.notifications(0)
        results.append((label, render_request(client.await_args.args[0]), 'Menu: Dashboard'))
    gw.applications.return_value = {'applications': []}
    gw.dump_notifications.return_value = {'notifications': [{'id': f'{i:032x}'} for i in range(21)]}
    await bot.notifications(0)
    results.append(('Dump summary / 21 fixtures', render_request(client.await_args.args[0]), 'Menu: Dashboard'))
    gw.dump_notifications.return_value = {'notifications': []}
    gw.admin_state.return_value = {'devices': [{'deviceId': 'mse-'+'1'*16, 'moodleId': '123456789012', 'requests': 200}]}
    await bot.notifications(20)
    results.append(('Request milestone', render_request(client.await_args.args[0]), 'Menu: Dashboard'))
    client.side_effect = [errors.BotMethodInvalidError(None), None]
    await bot.send(tr('welcome'))
    results.append(('Rich unsupported / fallback', render_request(client.await_args.args[0]), 'Menu: Dashboard'))
    client.side_effect = None
    bot.url = ''
    await bot.start(SimpleNamespace(is_private=True, sender_id=42))
    args = client.send_message.await_args.args
    assert isinstance(serialized(client.await_args.args[0]).button, tl.BotMenuButtonDefault)
    results.append(('Unlinked / no stale button', '<p>' + html.escape(args[1]) + '</p>', 'Menu: default'))
    return results


def run():
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        scenarios = asyncio.run(samples(Path(tmp)))
    results = []
    with sync_playwright() as pw:
        browser = getattr(pw, ENGINE).launch(executable_path=os.getenv('MSE_TEST_BROWSER_BIN'))
        try:
            for width in (320, 390, 1280):
                for theme in ('dark', 'light'):
                    page = browser.new_page(viewport={'width': width, 'height': 720}, device_scale_factor=1)
                    requests, errors = [], []
                    page.on('request', lambda req: requests.append(req.url))
                    page.on('pageerror', lambda exc: errors.append(str(exc)))
                    page.route('**/*', lambda route: route.abort())
                    for i, (label, body, menu) in enumerate(scenarios):
                        page.set_content(document(label, body, menu, theme))
                        shape = page.evaluate('''() => {let a=document.querySelector('article'), b=a.querySelector('button'), r=a.getBoundingClientRect();return {w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,left:r.left,right:r.right,button:b ? {w:b.clientWidth,h:b.getBoundingClientRect().height,center:getComputedStyle(b).textAlign} : null}}''')
                        assert shape['scroll'] == shape['w'] and shape['left'] >= 0 and shape['right'] <= width
                        if shape['button']:
                            assert shape['button']['h'] >= 44 and shape['button']['center'] == 'center'
                            page.keyboard.press('Tab')
                            assert page.evaluate('document.activeElement.tagName') == 'BUTTON'
                            page.locator('button').blur()
                        else:
                            assert i == 6
                        screenshot = f'{ENGINE}-{width}-{theme}-{i+1:02d}.png'
                        page.screenshot(path=str(OUT / screenshot), full_page=True)
                        results.append({'width':width,'theme':theme,'scenario':label,'shape':shape,'screenshot':screenshot})
                    assert not errors and not requests
                    page.close()
            (OUT / f'{ENGINE}-bot-message-visual.json').write_text(json.dumps({'engine':ENGINE,'version':browser.version,'scope':'Local mock rendering of actual serialized TL payloads; not native Telegram UI','records':results},indent=2))
            print(f'PASS {ENGINE} {browser.version} {len(results)} local mock visual scenarios')
        finally:
            browser.close()


if __name__ == '__main__':
    run()
