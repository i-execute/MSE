import asyncio
import logging
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from telethon import TelegramClient, errors, events, functions, types as tl, utils

from .client import Gateway
from .credentials import Credentials, panel_url, settings
from .i18n import text as tr


def panel(url, text):
    return tl.InputRichMessage(
        [
            tl.PageBlockHeading3(tl.TextBold(tl.TextPlain(tr("title")))),
            tl.PageBlockParagraph(tl.TextPlain(text)),
            tl.PageBlockButtonRow(
                [tl.PageButton(tl.TextPlain(tr("open")), tl.InlineButtonTypeWebView(url))],
                align_center=True,
            ),
        ],
        noautolink=True,
    )


def application_message(item):
    kinds = {"new_device": "application_new_device", "new_account": "application_new_account"}
    kind = item.get("kind")
    headline = tr(kinds.get(kind, "application_request") if isinstance(kind, str) else "application_request")
    moodle_id = item.get("moodleId")
    device_id = item.get("deviceId")
    site = item.get("site")
    parts = [headline]
    if isinstance(moodle_id, str) and re.fullmatch(r"[0-9]{1,12}", moodle_id):
        parts.append(tr("application_account", id=moodle_id))
    if isinstance(device_id, str) and re.fullmatch(r"mse-[a-f0-9]{16}", device_id):
        parts.append(tr("application_device", id=device_id))
    if isinstance(site, str) and len(site) <= 200:
        try:
            parsed = urlsplit(site if "://" in site else "https://" + site)
            if parsed.scheme in ("http", "https") and not parsed.username and not parsed.password:
                host = parsed.hostname
                if host and re.fullmatch(r"[a-zA-Z0-9.-]{1,253}", host):
                    parts.append(tr("application_site", host=host))
        except ValueError:
            pass
    parts.append(tr("application_review"))
    return "\n".join(parts)


class Bot:
    def __init__(self, client, gateway, owner, url, data):
        self.client = client
        self.gw = gateway
        self.owner = owner
        self.url = url
        self.data = data
        self.counts = {}
        self.delivered_applications = set()

    async def send(self, text):
        if not self.url:
            await self.client.send_message(self.owner, text, parse_mode=None)
            return
        peer = await self.client.get_input_entity(self.owner)
        try:
            await self.client(
                functions.messages.SendMessageRequest(
                    peer=peer, message=text, rich_message=panel(self.url, text), noforwards=True
                )
            )
        except (errors.BotMethodInvalidError, errors.MessageEmptyError):
            button = tl.KeyboardInlineButton(tr("open"), tl.InlineButtonTypeWebView(self.url))
            markup = tl.ReplyInlineMarkup([tl.KeyboardInlineButtonRow([button])])
            await self.client(
                functions.messages.SendMessageRequest(
                    peer=peer, message=text, reply_markup=markup, noforwards=True
                )
            )

    async def start(self, event):
        if not event.is_private or event.sender_id != self.owner:
            return
        if not self.url:
            await self.client.send_message(self.owner, tr("unlinked"))
            return
        await self.send(tr("welcome"))
        await self.set_menu(await event.get_input_sender())

    async def set_menu(self, peer):
        await self.client(
            functions.bots.SetBotMenuButtonRequest(
                user_id=utils.get_input_user(peer),
                button=tl.BotMenuButton(tr("menu"), self.url),
            )
        )

    async def notifications(self, step):
        items = (await asyncio.to_thread(self.gw.applications, False))["applications"]
        ids = {
            item["id"] for item in items if isinstance(item, dict)
            and isinstance(item.get("id"), str) and re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", item["id"])
        }
        self.delivered_applications.intersection_update(ids)
        for item in items:
            if not isinstance(item, dict) or not isinstance(item.get("id"), str) or item["id"] not in ids:
                continue
            application_id = item["id"]
            if application_id not in self.delivered_applications:
                await self.send(application_message(item))
                self.delivered_applications.add(application_id)
            await asyncio.to_thread(self.gw.acknowledge_application, application_id)
        dumps = (await asyncio.to_thread(self.gw.dump_notifications))["notifications"]
        if dumps:
            await self.send(tr("dumps", count=len(dumps)))
            for item in dumps:
                await asyncio.to_thread(self.gw.acknowledge_dump, item["id"])
        if step:
            for d in (await asyncio.to_thread(self.gw.admin_state))["devices"]:
                count = d["requests"] // step
                key = d["deviceId"]
                if count > self.counts.get(key, 0):
                    await self.send(tr("milestone", user=d["moodleId"], count=d["requests"]))
                self.counts[key] = count
        notice = self.data / "tunnel-notice"
        if notice.exists():
            await self.send(notice.read_text()[:500])
            notice.unlink(missing_ok=True)

    async def watch(self):
        while True:
            await asyncio.sleep(max(5, float(os.getenv("MSE_PING_EVERY", "15"))))
            try:
                config = settings()
                if self.url != panel_url(config):
                    self.url = panel_url(config)
                    if self.url:
                        await self.set_menu(await self.client.get_input_entity(self.owner))
                await self.notifications(int(config.get("MSE_REQUEST_NOTIFY_EVERY") or 20))
            except Exception as exc:
                logging.warning(tr("notify_failed"), type(exc).__name__)


async def run():
    os.umask(0o077)
    data = Path(os.getenv("MSE_DATA_DIR", "/var/lib/mse"))
    data.mkdir(parents=True, exist_ok=True)
    keys = Credentials()
    if not keys.api_id or not keys.api_hash:
        raise ValueError(tr("credentials"))
    url = panel_url(settings())
    gateway = Gateway(keys.admin_url, keys.admin_token)
    bot_id = int(keys.token.split(":")[0])
    client = TelegramClient(str(data / f"mse-bot-{bot_id}"), keys.api_id, keys.api_hash)
    bot = Bot(client, gateway, keys.owner, url, data)
    client.add_event_handler(
        bot.start, events.NewMessage(incoming=True, pattern=r"^/start(?:@\w+)?(?:\s.*)?$")
    )
    await client.start(bot_token=keys.token)
    me = await client.get_me()
    if not me.bot or me.id != bot_id:
        await client.disconnect()
        raise RuntimeError(tr("session"))
    if bot.url:
        try:
            await bot.set_menu(await client.get_input_entity(bot.owner))
        except (ValueError, errors.RPCError) as exc:
            logging.warning(tr("menu_failed"), type(exc).__name__)
    watch = asyncio.create_task(bot.watch())
    try:
        await client.run_until_disconnected()
    finally:
        watch.cancel()
        await asyncio.gather(watch, return_exceptions=True)
        await client.disconnect()


if __name__ == "__main__":
    asyncio.run(run())
