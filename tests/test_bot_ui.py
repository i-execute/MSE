import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from telethon import errors, functions, types as tl
from telethon.extensions import BinaryReader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server"))
from bot import main
from bot.i18n import EN, text as tr

URL = "https://miniapp.example.com/dashboard/example"
PEER = tl.InputPeerUser(42, 1)
TYPES = json.loads((ROOT / "Server/layer1-question-types.json").read_text())
INVENTORY = sorted(set(TYPES["moodle_core_5_3"]) | set(TYPES["mse_layer1_declared"]))


def bot_fixture(tmp_path, url=URL):
    client = AsyncMock()
    client.get_input_entity.return_value = PEER
    gw = Mock()
    gw.applications.return_value = {"applications": []}
    gw.dump_notifications.return_value = {"notifications": []}
    gw.admin_state.return_value = {"devices": []}
    return main.Bot(client, gw, 42, url, tmp_path), client, gw


def roundtrip(obj):
    copy = BinaryReader(bytes(obj)).tgread_object()
    assert bytes(copy) == bytes(obj)
    return copy


def test_rich_message_has_plain_literal_content_and_single_safe_button(tmp_path):
    async def run():
        bot, client, _ = bot_fixture(tmp_path)
        content = "Fixture <b>literal</b> [click](now)\nhttps://example.net"
        await bot.send(content)
        req = roundtrip(client.await_args.args[0])
        assert req.message == content and req.noforwards and req.no_webpage
        assert not req.entities and req.peer.user_id == 42
        rich = req.rich_message
        assert rich.noautolink and len(rich.blocks) == 3
        title, body, buttons = rich.blocks
        assert isinstance(title.text, tl.TextBold) and title.text.text.text == tr("title")
        assert isinstance(body.text, tl.TextPlain) and body.text.text == content
        assert buttons.align_center and len(buttons.buttons) == 1
        assert buttons.buttons[0].text.text == tr("open")
        assert buttons.buttons[0].type.url == URL
    asyncio.run(run())


@pytest.mark.parametrize("failure", [errors.BotMethodInvalidError, errors.MessageEmptyError])
def test_rich_fallback_keeps_literal_text_and_same_button(tmp_path, failure):
    async def run():
        bot, client, _ = bot_fixture(tmp_path)
        client.side_effect = [failure(None), None]
        text = "Literal <x> **text** https://example.net"
        await bot.send(text)
        assert client.await_count == 2
        req = roundtrip(client.await_args.args[0])
        assert req.message == text and req.no_webpage and req.noforwards
        assert not req.entities and req.rich_message is None
        button = req.reply_markup.rows[0].buttons[0]
        assert button.text == tr("open") and button.type.url == URL
    asyncio.run(run())


def test_unknown_rich_delivery_error_is_not_retried(tmp_path):
    async def run():
        bot, client, _ = bot_fixture(tmp_path)
        client.side_effect = TimeoutError("uncertain delivery")
        with pytest.raises(TimeoutError):
            await bot.send("Fixture")
        assert client.await_count == 1
    asyncio.run(run())


def test_start_is_owner_private_and_unlinked_messages_have_no_stale_button(tmp_path):
    async def run():
        bot, client, _ = bot_fixture(tmp_path, "")
        for private, sender in [(False, 42), (True, 43), (False, 43)]:
            await bot.start(SimpleNamespace(is_private=private, sender_id=sender))
        client.assert_not_called()
        client.send_message.assert_not_awaited()
        await bot.start(SimpleNamespace(is_private=True, sender_id=42))
        client.send_message.assert_awaited_once_with(42, tr("unlinked"), parse_mode=None, link_preview=False, noforwards=True)
        req = roundtrip(client.await_args.args[0])
        assert isinstance(req.button, tl.BotMenuButtonDefault)
        assert req.user_id.user_id == 42 and bot.menu_url == ""
    asyncio.run(run())


def test_menu_lifecycle_retries_failure_resets_on_unlink_and_relinks(tmp_path):
    async def run():
        bot, client, _ = bot_fixture(tmp_path)
        await bot.refresh_menu()
        assert roundtrip(client.await_args.args[0]).button.url == URL
        await bot.refresh_menu()
        assert client.await_count == 1
        bot.url = ""
        client.side_effect = [errors.BotMethodInvalidError(None), None, None]
        await bot.refresh_menu()
        assert bot.menu_url == URL
        await bot.refresh_menu()
        assert isinstance(roundtrip(client.await_args.args[0]).button, tl.BotMenuButtonDefault)
        assert bot.menu_url == ""
        bot.url = URL + "-next"
        await bot.refresh_menu()
        assert roundtrip(client.await_args.args[0]).button.url == bot.url
        await bot.refresh_menu()
        assert client.await_count == 4
    asyncio.run(run())


def test_concurrent_menu_refresh_cannot_finish_with_old_button(tmp_path):
    async def run():
        bot, client, _ = bot_fixture(tmp_path)
        started, release = asyncio.Event(), asyncio.Event()
        sent = []
        async def hold(req):
            sent.append(req.button)
            if len(sent) == 1:
                started.set()
                await release.wait()
        client.side_effect = hold
        old = asyncio.create_task(bot.refresh_menu())
        await asyncio.wait_for(started.wait(), 1)
        bot.url = ""
        new = asyncio.create_task(bot.refresh_menu())
        await asyncio.sleep(0)
        assert len(sent) == 1
        release.set()
        await asyncio.gather(old, new)
        assert isinstance(sent[-1], tl.BotMenuButtonDefault) and bot.menu_url == ""
    asyncio.run(run())


def test_menu_failure_does_not_skip_notifications(tmp_path, monkeypatch):
    async def run():
        bot, client, _ = bot_fixture(tmp_path)
        client.side_effect = errors.BotMethodInvalidError(None)
        bot.notifications = AsyncMock()
        async def sleep(_):
            if bot.notifications.await_count:
                raise asyncio.CancelledError()
        monkeypatch.setattr(main.asyncio, "sleep", sleep)
        monkeypatch.setattr(main, "settings", lambda: {"MSE_REQUEST_NOTIFY_EVERY": "20"})
        monkeypatch.setattr(main, "panel_url", lambda _: URL)
        with pytest.raises(asyncio.CancelledError):
            await bot.watch()
        bot.notifications.assert_awaited_once_with(20)
    asyncio.run(run())


def test_application_display_suppresses_unverified_fields_and_unlinked_action(tmp_path):
    long_host = ".".join(["a" * 63, "b" * 63, "c" * 57, "net"])
    source = {'kind': 'new_account', 'moodleId': '123456789012', 'deviceId': 'mse-' + '0'*16,
              'site': 'https://' + long_host, 'name': '<b>never display</b>', 'deviceKey': 'fixture-private'}
    displayed = main.application_message(source)
    assert long_host in displayed and tr("application_review") in displayed
    assert 'never display' not in displayed and 'fixture-private' not in displayed
    unlinked = main.application_message(source, linked=False)
    assert tr("application_review_unlinked") in unlinked and tr("application_review") not in unlinked
    attack = main.application_message({'kind': [], 'moodleId': '<b>fake</b>\n', 'deviceId': 'mse-<fake>', 'site': 'https://secret:user' + chr(64) + 'example.net/'})
    assert attack == tr("application_request") + '\n' + tr("application_review")
    assert all(not any(ch in label for ch in "\u2013\u2014") for label in EN.values())


def test_dump_notification_ack_retry_only_notifies_once_per_id(tmp_path):
    async def run():
        bot, client, gw = bot_fixture(tmp_path)
        bot.send = AsyncMock()
        a, b = {'id': 'a'*32}, {'id': 'b'*32}
        gw.dump_notifications.return_value = {'notifications': [a, a, {'id': '../bad'}, None]}
        gw.acknowledge_dump.side_effect = OSError('fixture retry')
        with pytest.raises(OSError):
            await bot.notifications(0)
        bot.send.assert_awaited_once_with(tr('dumps', count=1))
        gw.acknowledge_dump.side_effect = None
        gw.dump_notifications.return_value = {'notifications': [a, b]}
        await bot.notifications(0)
        assert [x.args[0] for x in bot.send.await_args_list] == [tr('dumps', count=1)]*2
        assert [x.args[0] for x in gw.acknowledge_dump.call_args_list] == [a['id'], a['id'], b['id']]
        await bot.notifications(0)
        assert bot.send.await_count == 2
        gw.dump_notifications.return_value = {'notifications': []}
        await bot.notifications(0)
        assert not bot.delivered_dumps
    asyncio.run(run())


def test_malformed_milestones_cannot_inject_or_abort_valid_notification(tmp_path):
    async def run():
        bot, client, gw = bot_fixture(tmp_path)
        bot.send = AsyncMock()
        key = 'mse-' + '0'*16
        gw.admin_state.return_value = {'devices': [None, {'deviceId': [], 'requests': 20},
            {'deviceId': key, 'requests': 'not int'}, {'deviceId': key, 'requests': True},
            {'deviceId': key, 'requests': 20, 'moodleId': 'Fake\n**label**'},
            {'deviceId': 'mse-'+'1'*16, 'requests': 40, 'moodleId': '123456789012'}]}
        await bot.notifications(20)
        assert [x.args[0] for x in bot.send.await_args_list] == [tr('milestone_device', device=key, count=20), tr('milestone', user='123456789012', count=40)]
    asyncio.run(run())


@pytest.mark.parametrize('qtype', INVENTORY)
def test_bot_dump_notice_is_schema_independent_and_contains_only_count(tmp_path, qtype):
    async def run():
        bot, client, gw = bot_fixture(tmp_path)
        gw.dump_notifications.return_value = {'notifications': [{'id': 'a'*32, 'type': 'fixture', 'qtype': qtype, 'question': 'private body', 'answer': 'private answer', 'deviceKeyHash': 'private hash'}]}
        await bot.notifications(0)
        req = roundtrip(client.await_args.args[0])
        assert req.message == tr('dumps', count=1)
        assert req.rich_message.blocks[1].text.text == req.message
        assert qtype not in req.message and 'private' not in req.message
        gw.acknowledge_dump.assert_called_once_with('a'*32)
    asyncio.run(run())
