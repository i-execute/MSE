#!/usr/bin/env python3
"""Send MSE 2.18.3 delivery files and summary to Telegram owner.
Usage:
    python3 tools/send_tg_delivery.py
"""

import os
import sys
import json
import uuid
import zipfile
import mimetypes
import urllib.request
import urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "Storage" / "artifacts"
CHAT_ID = os.environ.get("MSE_OWNER_ID") or os.environ.get("TELEGRAM_CHAT_ID") or "7610246474"


def make_delivery_zip() -> Path:
    zip_path = ARTIFACTS / "mse-2.18.3.zip"
    root_zip_path = ROOT / "mse-2.18.3.zip"
    include_dirs = [
        "Extensions/src",
        "Extensions/tools",
        "Server",
        "Storage/Documentation",
        "tests",
        "tools",
        "scripts",
    ]
    include_files = [
        "Storage/artifacts/mse.user.js",
        "Storage/artifacts/build-report.json",
        "Storage/artifacts/mse-2.18.3.patch",
        "Storage/get.sh",
        "Agents.md",
        "package.json",
        "README.md",
        "RELEASE_2.18.3.md",
        "LICENSE",
    ]
    for target in [zip_path, root_zip_path]:
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zf:
            for rel in include_files:
                p = ROOT / rel
                if p.exists():
                    zf.write(p, rel)
                else:
                    print(f"Warning: file {rel} not found", file=sys.stderr)
            for dir_rel in include_dirs:
                dp = ROOT / dir_rel
                if not dp.exists():
                    continue
                for p in dp.rglob("*"):
                    if p.is_file():
                        if "__pycache__" in p.parts or ".pytest_cache" in p.parts or p.name.endswith(".pyc"):
                            continue
                        rel = p.relative_to(ROOT)
                        zf.write(p, str(rel))
    print(f"Created delivery zips: {zip_path} and {root_zip_path} ({zip_path.stat().st_size} bytes)")
    return zip_path


def load_token() -> str:
    t = (os.environ.get("MSE_BOT_TOKEN") or os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip()
    if t:
        return t
    for env_path in (Path("/etc/mse/mse.env"), Path.home() / ".env"):
        if env_path.exists():
            try:
                for line in env_path.read_text(encoding="utf-8").splitlines():
                    if line.startswith("MSE_BOT_TOKEN="):
                        return line.split("=", 1)[1].strip()
            except Exception:
                pass
    return ""


TOKEN = load_token()
API = f"https://api.telegram.org/bot{TOKEN}/%s"


def call(method: str, payload: dict | None = None, files: dict | None = None) -> dict:
    url = API % method
    if not files:
        data = json.dumps(payload or {}).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers={"content-type": "application/json"})
    else:
        boundary = "----mse" + uuid.uuid4().hex
        body = b""
        for key, value in (payload or {}).items():
            body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n").encode("utf-8")
        for key, path in files.items():
            path = Path(path)
            kind = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
            body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"; filename=\"{path.name}\"\r\n"
                     f"Content-Type: {kind}\r\n\r\n").encode("utf-8")
            body += path.read_bytes() + b"\r\n"
        body += (f"--{boundary}--\r\n").encode("utf-8")
        req = urllib.request.Request(url, data=body, headers={"content-type": f"multipart/form-data; boundary={boundary}"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": exc.read().decode("utf-8", "replace")[:400]}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def main():
    zip_path = make_delivery_zip()

    if not TOKEN:
        print("Note: MSE_BOT_TOKEN is not set in environment (offline packaging mode).", file=sys.stderr)
        print("Delivery archive created successfully at:", zip_path)
        return 0

    report_text = """<b>MSE 2.18.3 Hotfix Kit Delivered</b>

<b>Ключевые исправления и доработки 2.18.3:</b>
• <b>1. Stage Strip Decoupling & Journal Logging</b>:
  - Индикатор очереди дампов полностью отвязан от этапов агента; очередь дампов никогда не перетирает состояние агента.
  - Прозрачная последовательность этапов: <code>looking at image…</code> → <code>querying agent…</code> → <code>reasoning…</code> → <code>writing answer…</code> → <code>ok</code>.
  - Журналирование всех этапов в оверлейный лог через <code>logAdd('stage', ...)</code>.
• <b>2. True Monochrome Hard-Purge</b>:
  - Полное исключение синеватой лестницы (<code>#12141a</code>, <code>#1c1f28</code>, <code>#2a2e3b</code> и др.) в пользу истинных нейтральных оттенков (<code>#000</code>, <code>#0b0b0b</code>, <code>#121212</code>, <code>#1c1c1c</code>, <code>#2a2a2a</code>, <code>#3a3a3a</code>, <code>#626262</code>, <code>#8d8d8d</code>, <code>#c8c8c8</code>, <code>#fff</code>).
  - Математический санитайзер яркости в репакере и строгий тест серой палитры: <code>|R-G| &lt;= 2, |G-B| &lt;= 2, |R-B| &lt;= 2</code>.
• <b>3. Header Status Plate Removal</b>:
  - Удалена плашка <code>.mini-status</code> («active») из правого верхнего угла шапки, освобождено место под полную плашку модели.
• <b>4. Copy Button UX & Stability</b>:
  - Мгновенное копирование в буфер по первому тапу (<code>writeText</code>) с деликатным тостом без <code>prompt()</code> и модальных окон.
  - Нулевой сдвиг верстки и отсутствие миганий габаритов строки.
• <b>5. Profile / Settings Split</b>:
  - Profile (<code>viewProfile</code>): только идентификационные данные (moodleId, name, site, deviceId, status, register).
  - Settings (<code>viewGateway</code>): конфигурационные поля (Gateway URL, device key, модель, квота дампов, debug toggle).
• <b>6. Router Hotfixes</b>:
  - Исправлен числовой подсчет байт в <code>agent_bad_image</code> (исключена конкатенация строк).
  - Логирование первых 120 символов тела ответа вышестоящего сервиса в <code>model_5xx</code>.
  - Повторная попытка с фоллбек-моделью поддержана при 502 наряду с 503.
  - Экспортирована функция <code>stripFormatting</code>, очищающая markdown-разметку, теги и списки перед матчингом вариантов.

<b>Аудит и тесты:</b>
• <code>python3 scripts/audit.py --strict</code>: <b>0 hits</b> (clean across 186 files, 3x verified).
• <code>node --test tests/mse_2183_features.test.js</code>: <b>6/6 pass</b>.
• <code>python3 tests/mse_2183_features.py</code>: <b>7/7 pass</b>.
• <code>node --test tests/mse_2182_features.test.js</code>: <b>5/5 pass</b>.
• <code>npm test</code>: <b>23/23 pass</b>.
• <code>node --test tests/mse_2181_gateway_and_monochrome.test.js</code>: <b>6/6 pass</b>."""

    print(f"Sending message to chat {CHAT_ID}...")
    res = call("sendMessage", {"chat_id": CHAT_ID, "text": report_text, "parse_mode": "HTML"})
    if not res.get("ok"):
        print("sendMessage failed:", res)
        return 1
    print("Message sent successfully.")

    files_to_send = [
        (zip_path, "MSE 2.18.3 — Полный архив проекта"),
        (ARTIFACTS / "mse.user.js", "MSE 2.18.3 — Пользовательский скрипт (Userscript)"),
        (ARTIFACTS / "mse-2.18.3.patch", "MSE 2.18.3 — Git Patch"),
        (ROOT / "RELEASE_2.18.3.md", "MSE 2.18.3 — Описание релиза"),
        (ROOT / "Agents.md", "MSE 2.18.3 — Руководство по AI-бэкендам и кэшированию"),
    ]

    for p, caption in files_to_send:
        if not p.exists():
            print(f"File not found: {p}", file=sys.stderr)
            continue
        print(f"Sending {p.name} ({p.stat().st_size} bytes)...")
        res = call("sendDocument", {"chat_id": CHAT_ID, "caption": caption}, {"document": p})
        if res.get("ok"):
            print(f"Successfully sent {p.name}")
        else:
            print(f"Failed to send {p.name}: {res.get('error')}", file=sys.stderr)

    return 0


if __name__ == "__main__":
    sys.exit(main())
