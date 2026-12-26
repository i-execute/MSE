import asyncio
import logging
import math
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from telethon import TelegramClient, errors, events, functions, types as tl, utils

from .client import Gateway, GatewayError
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


def application_message(item, linked=True):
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
    parts.append(tr("application_review" if linked else "application_review_unlinked"))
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
        self.delivered_dumps = set()
        self.menu_url = None
        self.menu_lock = asyncio.Lock()

    async def send(self, text):
        url = self.url
        if not url:
            await self.client.send_message(self.owner, text, parse_mode=None, link_preview=False, noforwards=True)
            return
        peer = await self.client.get_input_entity(self.owner)
        try:
            await self.client(
                functions.messages.SendMessageRequest(
                    peer=peer, message=text, rich_message=panel(url, text), no_webpage=True, noforwards=True
                )
            )
        except (errors.BotMethodInvalidError, errors.MessageEmptyError):
            button = tl.KeyboardInlineButton(tr("open"), tl.InlineButtonTypeWebView(url))
            markup = tl.ReplyInlineMarkup([tl.KeyboardInlineButtonRow([button])])
            await self.client(
                functions.messages.SendMessageRequest(
                    peer=peer, message=text, reply_markup=markup, no_webpage=True, noforwards=True
                )
            )

    async def start(self, event):
        if not event.is_private or event.sender_id != self.owner:
            return
        await self.send(tr("welcome" if self.url else "unlinked"))
        await self.refresh_menu()

    async def set_menu(self, peer):
        url = self.url
        await self.client(
            functions.bots.SetBotMenuButtonRequest(
                user_id=utils.get_input_user(peer),
                button=tl.BotMenuButton(tr("menu"), url) if url else tl.BotMenuButtonDefault(),
            )
        )
        self.menu_url = url

    async def refresh_menu(self):
        async with self.menu_lock:
            if self.menu_url == self.url:
                return
            try:
                await self.set_menu(await self.client.get_input_entity(self.owner))
            except (ValueError, errors.RPCError, OSError) as exc:
                logging.warning(tr("menu_failed"), type(exc).__name__)

    async def notifications(self, step):
        unavailable = object()
        first_error = None

        async def gateway_call(method, *args, rows=None):
            nonlocal first_error
            try:
                reply = await asyncio.to_thread(method, *args)
                if rows is None:
                    return reply
                if not isinstance(reply, dict) or not isinstance(reply.get(rows), list):
                    raise ValueError(tr("unexpected"))
                return reply[rows]
            except (GatewayError, OSError, TypeError, ValueError) as exc:
                if first_error is None:
                    first_error = exc
                return unavailable

        items = await gateway_call(self.gw.applications, False, rows="applications")
        if items is not unavailable:
            applications = {}
            for item in items:
                key = item.get("id") if isinstance(item, dict) else None
                if isinstance(key, str) and re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", key):
                    applications.setdefault(key, item)
            self.delivered_applications.intersection_update(applications)
            for key, item in applications.items():
                if key not in self.delivered_applications:
                    await self.send(application_message(item, linked=bool(self.url)))
                    self.delivered_applications.add(key)
                if await gateway_call(self.gw.acknowledge_application, key) is unavailable:
                    break

        dumps = await gateway_call(self.gw.dump_notifications, rows="notifications")
        if dumps is not unavailable:
            dump_ids = dict.fromkeys(
                item["id"] for item in dumps if isinstance(item, dict)
                and isinstance(item.get("id"), str) and re.fullmatch(r"[0-9a-f]{32}", item["id"])
            )
            self.delivered_dumps.intersection_update(dump_ids)
            pending = set(dump_ids).difference(self.delivered_dumps)
            if pending:
                await self.send(tr("dumps", count=len(pending)))
                self.delivered_dumps.update(pending)
            for key in dump_ids:
                if await gateway_call(self.gw.acknowledge_dump, key) is unavailable:
                    break

        devices = await gateway_call(self.gw.admin_state, rows="devices") if step else unavailable
        if devices is not unavailable:
            for d in devices:
                if not isinstance(d, dict):
                    continue
                key, requests, user = d.get("deviceId"), d.get("requests"), d.get("moodleId")
                if not isinstance(key, str) or not re.fullmatch(r"mse-[a-f0-9]{16}", key):
                    continue
                if type(requests) is not int or not 0 <= requests <= 2**53-1:
                    continue
                if requests // step > self.counts.get(key, 0) // step:
                    if isinstance(user, str) and re.fullmatch(r"[0-9]{1,12}", user):
                        message = tr("milestone", user=user, count=requests)
                    else:
                        message = tr("milestone_device", device=key, count=requests)
                    await self.send(message)
                self.counts[key] = requests
        notice = self.data / "tunnel-notice"
        if notice.exists():
            with notice.open(encoding="utf-8") as file:
                message = file.read(500)
            await self.send(message)
            notice.unlink(missing_ok=True)
        if first_error is not None:
            raise first_error

    async def watch(self):
        while True:
            try:
                delay = float(os.getenv("MSE_PING_EVERY", "15"))
            except ValueError:
                delay = 15
            await asyncio.sleep(max(5, delay) if math.isfinite(delay) else 15)
            try:
                config = settings()
                self.url = panel_url(config)
                await self.refresh_menu()
                value = str(config.get("MSE_REQUEST_NOTIFY_EVERY", 20))
                await self.notifications(int(value) if re.fullmatch(r"[0-9]{1,8}", value) else 0)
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
    await bot.refresh_menu()
    watch = asyncio.create_task(bot.watch())
    try:
        await client.run_until_disconnected()
    finally:
        watch.cancel()
        await asyncio.gather(watch, return_exceptions=True)
        await client.disconnect()


if __name__ == "__main__":
    asyncio.run(run())
