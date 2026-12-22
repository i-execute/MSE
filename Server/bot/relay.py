import asyncio
import json
import logging
import re
import time
from pathlib import Path

import aiohttp

from .client import Gateway
from .credentials import Credentials, app_id
from .dashboard import authorized, execute
from .i18n import text

MODULE = "endpoints/mseExchange"
SOURCE = Path(__file__).with_name("exchange.js").read_text()


class Relay:
    def __init__(self, keys, session):
        self.throttled_until = self.resume_at = 0
        self.keys = keys
        self.session = session
        self.url = f"https://cloud.telegram.org/{app_id(keys.cloud)}/manage/run"
        self.gateway = Gateway(keys.admin_url, keys.admin_token)

    async def exchange(self, args):
        payload = {"module": MODULE, "sources": {MODULE: SOURCE}, "args": args, "ctx": {}}
        headers = {"Authorization": "Bearer " + self.keys.cloud}
        deadline = time.monotonic() + (45 if args else 20)
        while True:
            async with self.session.post(self.url, json=payload, headers=headers, allow_redirects=False) as response:
                if response.status != 429:
                    response.raise_for_status()
                    envelope = await response.json()
                    if not envelope.get("ok"):
                        raise RuntimeError
                    return envelope["result"]["result"]
                error = await response.json(content_type=None)
                seconds = (error.get("parameters") or {}).get("retry_after") or response.headers.get("Retry-After")
                wait = max(1, float(seconds or 6)) + 0.5
            self.throttled_until = time.monotonic() + 180
            logging.warning(text("relay_error"), f"HTTP 429, {wait}s")
            if time.monotonic() + wait > deadline:
                self.resume_at = time.monotonic() + wait
                raise RuntimeError("HTTP 429")
            await asyncio.sleep(wait)

    async def dispatch(self, job):
        if (job.get("owner") != self.keys.owner
                or not isinstance(job.get("created"), int)
                or not -5 <= time.time() - job["created"] / 1000 <= 30
                or not authorized(job.get("auth"), self.keys.token, self.keys.owner)):
            return {"error": text("denied")}
        args = job.get("args")
        if not isinstance(args, dict) or any(not isinstance(v, str) for v in args.values()):
            return {"error": text("parameters")}
        try:
            result = await asyncio.to_thread(execute, self.gateway, job["action"], args)
            if job["action"] in ("quota", "dumpQuota", "approve", "revoke", "disassociate", "allow",
                                 "disallow", "model", "models", "applyProvider") and "error" not in result:
                try:
                    result["dashboardState"] = await asyncio.to_thread(execute, self.gateway, "state", {})
                except Exception:
                    pass
            return result
        except (ValueError, KeyError, TypeError):
            return {"error": text("parameters")}
        except Exception as exc:
            logging.warning(text("relay_error"), type(exc).__name__)
            return {"error": text("operation_failed")}

    async def step(self):
        job = await self.exchange({})
        if not job or not re.fullmatch(r"[a-f0-9]{32}", str(job.get("id", ""))):
            return False
        result = await self.dispatch(job)
        raw = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        if len(raw) > 16000000:
            raw = json.dumps({"error": text("too_large")})
        parts = [raw[i:i+10000] for i in range(0, len(raw), 10000)]
        for index, chunk in enumerate(parts):
            reply = {"id": job["id"], "part": index, "total": len(parts), "chunk": chunk}
            for attempt in range(3):
                try:
                    await self.exchange({"reply": reply})
                    break
                except (aiohttp.ClientError, TimeoutError):
                    if attempt == 2:
                        raise
                    await asyncio.sleep(1 + attempt)
        return True

    async def run(self):
        delay = 1
        fast_polls = 0
        while True:
            try:
                worked = await self.step()
                if worked:
                    fast_polls = 2
                if time.monotonic() < self.throttled_until:
                    delay = 12
                elif fast_polls:
                    delay = 2
                    fast_polls -= 1
                else:
                    delay = 10
            except Exception as exc:
                logging.warning(text("relay_error"), type(exc).__name__)
                delay = min(60, max(3, delay * 2))
            await asyncio.sleep(max(delay, self.resume_at - time.monotonic()))


async def main():
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=18)) as session:
        await Relay(Credentials(), session).run()


if __name__ == "__main__":
    asyncio.run(main())
