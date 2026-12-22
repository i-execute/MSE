import asyncio
import logging
import os
from pathlib import Path

from aiohttp import web
from telethon import TelegramClient, errors, events, functions, types as tl, utils

from .client import Gateway
from .dashboard import application, settings
from .deploy import origin, publish


def panel(url, text):
    return tl.InputRichMessage(
        [
            tl.PageBlockHeading3(tl.TextBold(tl.TextPlain("MSE"))),
            tl.PageBlockParagraph(tl.TextPlain(text)),
            tl.PageBlockButtonRow(
                [tl.PageButton(tl.TextPlain("Открыть панель"), tl.InlineButtonTypeWebView(url))],
                align_center=True,
            ),
        ],
        noautolink=True,
    )


class Bot:
    def __init__(self, client, gateway, owner, url, data):
        self.client = client
        self.gw = gateway
        self.owner = owner
        self.url = url
        self.data = data
        self.counts = {}

    async def send(self, text):
        peer = await self.client.get_input_entity(self.owner)
        try:
            await self.client(
                functions.messages.SendMessageRequest(
                    peer=peer, message=text, rich_message=panel(self.url, text), noforwards=True
                )
            )
        except (errors.BotMethodInvalidError, errors.MessageEmptyError):
            button = tl.KeyboardInlineButton("Открыть панель", tl.InlineButtonTypeWebView(self.url))
            markup = tl.ReplyInlineMarkup([tl.KeyboardInlineButtonRow([button])])
            await self.client(
                functions.messages.SendMessageRequest(
                    peer=peer, message=text, reply_markup=markup, noforwards=True
                )
            )

    async def start(self, event):
        if not event.is_private or event.sender_id != self.owner:
            return
        await self.send("Управление доступом, моделями и сервером")
        await self.client(
            functions.bots.SetBotMenuButtonRequest(
                user_id=utils.get_input_user(await event.get_input_sender()),
                button=tl.BotMenuButton("Панель", self.url),
            )
        )

    async def notifications(self, step):
        items = (await asyncio.to_thread(self.gw.applications, False))["applications"]
        if items:
            await self.send("Новых заявок: " + str(len(items)))
            await asyncio.to_thread(self.gw.applications, True)
        dumps = (await asyncio.to_thread(self.gw.dump_notifications))["notifications"]
        if dumps:
            await self.send("Новых дампов: " + str(len(dumps)))
            for item in dumps:
                await asyncio.to_thread(self.gw.acknowledge_dump, item["id"])
        if step:
            for d in (await asyncio.to_thread(self.gw.admin_state))["devices"]:
                count = d["requests"] // step
                key = d["deviceId"]
                if count > self.counts.get(key, 0):
                    await self.send(f"Moodle {d['moodleId']} · запросов: {d['requests']}")
                self.counts[key] = count
        notice = self.data / "tunnel-notice"
        if notice.exists():
            await self.send(notice.read_text()[:500])
            notice.unlink(missing_ok=True)

    async def sync_gateway(self, cloud):
        published = os.getenv("MSE_MINIAPP_GATEWAY", "")
        while True:
            try:
                gateway = settings().get("MSE_PUBLIC_URL")
                if gateway and gateway != published:
                    await asyncio.to_thread(publish, cloud, self.owner, gateway, endpoint_only=True)
                    published = gateway
            except Exception as exc:
                logging.warning("Serverless gateway sync failed: %s", type(exc).__name__)
                await asyncio.sleep(120)
            await asyncio.sleep(20)

    async def watch(self):
        while True:
            await asyncio.sleep(max(5, float(os.getenv("MSE_PING_EVERY", "15"))))
            try:
                config = settings()
                await self.notifications(int(config.get("MSE_REQUEST_NOTIFY_EVERY") or 20))
            except Exception as exc:
                logging.warning("Notification failed: %s", type(exc).__name__)


async def run():
    os.umask(0o077)
    data = Path(os.getenv("MSE_DATA_DIR", "/var/lib/mse"))
    data.mkdir(parents=True, exist_ok=True)
    owner = int(os.environ["MSE_OWNER_ID"])
    token = os.environ["MSE_BOT_TOKEN"]
    cloud = os.environ["MSE_TGCLOUD_TOKEN"]
    url = origin(cloud) + "/MSE/index.html"
    if owner <= 0 or not token or not os.environ.get("MSE_API_HASH") or not os.environ.get("MSE_API_ID"):
        raise ValueError("Configure Telegram credentials in mse")
    gateway = Gateway(
        os.getenv("MSE_ADMIN_URL") or "http://127.0.0.1:" + os.environ["MSE_PORT"],
        os.environ["MSE_ADMIN_TOKEN"],
    )
    bot_id = int(token.split(":")[0])
    client = TelegramClient(
        str(data / f"mse-bot-{bot_id}"), int(os.environ["MSE_API_ID"]), os.environ["MSE_API_HASH"]
    )
    bot = Bot(client, gateway, owner, url, data)
    client.add_event_handler(
        bot.start, events.NewMessage(incoming=True, pattern=r"^/start(?:@\w+)?(?:\s.*)?$")
    )
    await client.start(bot_token=token)
    me = await client.get_me()
    if not me.bot or me.id != bot_id:
        await client.disconnect()
        raise RuntimeError("Unexpected Telethon session")
    runner = web.AppRunner(application(gateway, token, owner, cloud), access_log=None)
    await runner.setup()
    await web.UnixSite(runner, str(data / "miniapp.sock")).start()
    tasks = [asyncio.create_task(bot.watch()), asyncio.create_task(bot.sync_gateway(cloud))]
    try:
        await client.run_until_disconnected()
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await runner.cleanup()
        await client.disconnect()


if __name__ == "__main__":
    asyncio.run(run())
