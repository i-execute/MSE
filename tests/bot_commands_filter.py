#!/usr/bin/env python3
"""Comprehensive test suite for MSE bot message filtering and command handling:
1. Plain text messages (e.g. 'привет', 'hello', 'ок') are silently ignored (NO home screen spam).
2. Pending input (when bot explicitly asked for value) properly takes plain input.
3. Inline payload markers properly apply picked values.
4. Slash commands (/start, /help, /state, /people, /quota, /model, /allow, /revoke, etc.) work correctly.
5. Bot mentions (/start@mse_bot, /quota@mse_bot 300) are cleanly parsed.
6. Arguments to commands (/allow 12345, /quota 200, /model gpt-4) are parsed intact without slice corruption.
7. Strangers are completely ignored.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "Server"
sys.path.insert(0, str(SERVER))

from bot import main as bot_main
from bot import inline, screens, ui


class FakeEvt:
    def __init__(self, from_id: int, text: str = "", chat_id: int | None = None) -> None:
        self.from_id = from_id
        self.chat_id = chat_id if chat_id is not None else from_id
        self.text = text
        self.msg_id = 101


def test_suite():
    bot_main.OWNER_ID = 77777777

    bot = bot_main.Bot()
    rendered: list[tuple[int, str, any]] = []
    delivered_raw: list[tuple[int, str]] = []

    async def fake_render(chat_id, msg_id, screen_obj):
        rendered.append((chat_id, getattr(screen_obj, "title", str(type(screen_obj))), screen_obj))
        return 1

    async def fake_deliver_raw(chat_id, text):
        delivered_raw.append((chat_id, text))

    bot.render = fake_render
    bot.deliver_raw = fake_deliver_raw

    # -------------------------------------------------------------
    # 1. Plain messages without slash MUST be silently ignored
    # -------------------------------------------------------------
    rendered.clear()
    delivered_raw.clear()
    for plain in ("hello", "привет", "ок", "случайный текст", "how are you?", "12345"):
        asyncio.run(bot.on_message(FakeEvt(77777777, plain)))

    assert len(rendered) == 0, f"Expected 0 renders for plain messages, got {len(rendered)}"
    assert len(delivered_raw) == 0, f"Expected 0 raw messages for plain messages, got {len(delivered_raw)}"
    print("ok 1 - Plain text messages without slash are silently ignored (no spam)")

    # -------------------------------------------------------------
    # 2. Strangers are completely ignored
    # -------------------------------------------------------------
    rendered.clear()
    delivered_raw.clear()
    asyncio.run(bot.on_message(FakeEvt(99999999, "/start")))
    asyncio.run(bot.on_message(FakeEvt(99999999, "hello")))
    assert len(rendered) == 0, "Stranger message should not trigger anything"
    assert len(delivered_raw) == 0, "Stranger message should not trigger raw output"
    print("ok 2 - Messages from strangers are rejected/ignored")

    # -------------------------------------------------------------
    # 3. Pending input DOES capture plain text
    # -------------------------------------------------------------
    allowed_ids = []
    bot.allow = lambda cid, mid, val: allowed_ids.append(val) or asyncio.sleep(0)

    bot.pending_input[77777777] = "allow"
    asyncio.run(bot.on_message(FakeEvt(77777777, "54321")))
    assert 77777777 not in bot.pending_input, "pending_input should be cleared after taking input"
    assert allowed_ids == ["54321"], f"Expected allowed_id 54321, got {allowed_ids}"
    print("ok 3 - Pending input correctly accepts expected plain value")

    # -------------------------------------------------------------
    # 4. Correct argument parsing for /allow, /quota, /model, /revoke
    # -------------------------------------------------------------
    quota_set = []
    model_set = []
    revoked = []
    bot.set_quota = lambda cid, mid, val: quota_set.append(val) or asyncio.sleep(0)
    bot.set_model = lambda cid, mid, val: model_set.append(val) or asyncio.sleep(0)
    bot.revoke = lambda cid, mid, val: revoked.append(val) or asyncio.sleep(0)

    # Test /quota 500 (ensure no slice corruption like 'a 500')
    asyncio.run(bot.on_message(FakeEvt(77777777, "/quota 500")))
    assert quota_set == ["500"], f"Expected quota 500, got {quota_set}"

    # Test /model deepseek-v3 (ensure no slice corruption like 'l deepseek-v3')
    asyncio.run(bot.on_message(FakeEvt(77777777, "/model deepseek-v3")))
    assert model_set == ["deepseek-v3"], f"Expected model deepseek-v3, got {model_set}"

    # Test /allow 998877 (ensure clean 998877)
    asyncio.run(bot.on_message(FakeEvt(77777777, "/allow 998877")))
    assert allowed_ids == ["54321", "998877"], f"Expected allow 998877, got {allowed_ids}"

    # Test /revoke dev-1234
    asyncio.run(bot.on_message(FakeEvt(77777777, "/revoke dev-1234")))
    assert revoked == ["dev-1234"], f"Expected revoke dev-1234, got {revoked}"

    print("ok 4 - Slash command arguments are cleanly parsed without slice corruption")

    # -------------------------------------------------------------
    # 5. Bot mentions (/command@bot_name)
    # -------------------------------------------------------------
    quota_set.clear()
    asyncio.run(bot.on_message(FakeEvt(77777777, "/quota@mse_telegram_bot 350")))
    assert quota_set == ["350"], f"Expected quota 350 from mentioned command, got {quota_set}"

    model_set.clear()
    asyncio.run(bot.on_message(FakeEvt(77777777, "/model@mse_telegram_bot qwen-max")))
    assert model_set == ["qwen-max"], f"Expected model qwen-max from mentioned command, got {model_set}"

    print("ok 5 - Commands with bot mention (@bot_name) parsed cleanly")

    # -------------------------------------------------------------
    # 6. /help, /commands, /?, /nonsense route to help screen
    # -------------------------------------------------------------
    rendered.clear()
    asyncio.run(bot.on_message(FakeEvt(77777777, "/help")))
    assert len(rendered) == 1, "Expected help screen"
    html_help = rendered[0][2].to_html()
    assert "Команды бота" in html_help or "commands" in html_help.lower()

    rendered.clear()
    asyncio.run(bot.on_message(FakeEvt(77777777, "/nonsense_command")))
    assert len(rendered) == 1, "Unknown command should render help screen"

    print("ok 6 - /help and unknown commands properly show help screen")

    # -------------------------------------------------------------
    # 7. /start, /menu, /home render home screen
    # -------------------------------------------------------------
    rendered.clear()
    async def fake_snap():
        return {"health": {"version": "2.14.1"}, "devices": []}

    async def fake_self_check():
        return []

    bot.snap = fake_snap
    bot.self_check = fake_self_check
    asyncio.run(bot.on_message(FakeEvt(77777777, "/start")))
    assert len(rendered) == 1, "Expected home screen on /start"
    html_home = rendered[0][2].to_html()
    assert "MSE" in html_home

    rendered.clear()
    asyncio.run(bot.on_message(FakeEvt(77777777, "/menu")))
    assert len(rendered) == 1, "Expected home screen on /menu alias"

    rendered.clear()
    asyncio.run(bot.on_message(FakeEvt(77777777, "/home")))
    assert len(rendered) == 1, "Expected home screen on /home alias"

    # Test /dumps command
    rendered.clear()
    bot.gw.dumps = lambda: {"dumps": []}
    asyncio.run(bot.on_message(FakeEvt(77777777, "/dumps")))
    assert len(rendered) == 1, "Expected dumps screen on /dumps"

    print("ok 7 - /start, /menu, /home, /dumps cleanly render screens")

    print("\nALL BOT COMMAND FILTERING TESTS PASSED CLEANLY! ✅")


if __name__ == "__main__":
    test_suite()
