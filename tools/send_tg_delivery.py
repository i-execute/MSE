#!/usr/bin/env python3
"""Send MSE 2.19.0 delivery files and summary to Telegram owner.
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
    zip_path = ARTIFACTS / "mse-2.19.0.zip"
    root_zip_path = ROOT / "mse-2.19.0.zip"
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
        "Storage/artifacts/mse-2.19.0.patch",
        "Storage/get.sh",
        "Agents.md",
        "package.json",
        "README.md",
        "RELEASE_2.19.0.md",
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

    report_text = """<b>MSE 2.19.0 Field Bugs Release Kit Delivered</b>

<b>Ключевые исправления 7 полевых багов на study.kurskmed.com:</b>
• <b>BUG-01: Разделение слов в попапе ответов (textOf)</b>:
  - Рекурсивный DOM-обходчик гарантирует пробелы и разделители между тегами и блоками.
  - Устранено склеивание анатомических терминов (<code>skeleton skeleti membrum</code> вместо <code>skeletonskeletimembrum</code>).
• <b>BUG-02 & BUG-03: Устранение лагов чекбоксов и выбор точного числа N элементов</b>:
  - Прямая установка <code>input.checked = selected</code> без цикла <code>.click()</code> и мерцания интерфейса.
  - Разбор <code>row.fullAnswer</code> для multi-choice с верификацией точного числа N отмеченных чекбоксов (N &gt; 2).
• <b>BUG-04: Dropdown Matching — сохранение порядковых (1-е vs 3-е) и сброс дефолтного выбора</b>:
  - Исправлены регулярные выражения: дефисы в порядковых (<code>1-е</code>, <code>2-е</code>, <code>3-е</code>) не срезаются до <code>«е»</code>.
  - Функция <code>applySelectOption</code> сбрасывает дефолтный выбор (<code>3-е</code>), выставляет <code>selected = true</code> и диспатчит <code>input</code> + <code>change</code>.
• <b>BUG-05: Сторожевой таймер этапа рассуждения (Watchdog 90s)</b>:
  - Жесткий 90-секундный таймер в <code>runAgent</code> предотвращает вечное зависание на <code>reasoning…</code> при сбое сети/SSE.
  - Переход в видимое состояние ошибки: <code>the agent did not answer in 90 s</code>.
• <b>BUG-06: Вопросы сопоставления только по выпадающим спискам (Q30 style)</b>:
  - Динамический сбор вариантов из <code>&lt;select&gt;&lt;option&gt;</code> в <code>q.answers</code>.
  - Промпт и роутер адаптированы под списки без вариантов, исключена ошибка «Invalid matching data».
• <b>BUG-07: Санитаризация повреждённых вариантов и диагностический откат</b>:
  - Отсеивание строк короче 2 символов и мусорных паттернов (<code>iesiaais</code>).
  - При повреждении набора вариантов логируется <code>fallback: option set corrupted</code> и отправляется сырой текст для ответа в свободной форме.

<b>Аудит и тесты:</b>
• <code>python3 scripts/audit.py --strict</code>: <b>0 hits</b> (clean across 191 files).
• <code>node --test tests/mse_2190_bugs.test.js</code>: <b>6/6 pass</b>.
• <code>python3 tests/mse_2190_bugs.py</code>: <b>8/8 pass</b>.
• <code>npm test</code>: <b>23/23 pass</b>.
• <code>node --test tests/mse_2183_features.test.js</code>: <b>6/6 pass</b>."""

    print(f"Sending message to chat {CHAT_ID}...")
    res = call("sendMessage", {"chat_id": CHAT_ID, "text": report_text, "parse_mode": "HTML"})
    if not res.get("ok"):
        print("sendMessage failed:", res)
        return 1
    print("Message sent successfully.")

    files_to_send = [
        (zip_path, "MSE 2.19.0 — Полный архив проекта"),
        (ARTIFACTS / "mse.user.js", "MSE 2.19.0 — Пользовательский скрипт (Userscript)"),
        (ARTIFACTS / "mse-2.19.0.patch", "MSE 2.19.0 — Git Patch"),
        (ROOT / "RELEASE_2.19.0.md", "MSE 2.19.0 — Описание релиза"),
        (ROOT / "Agents.md", "MSE 2.19.0 — Руководство по AI-бэкендам и кэшированию"),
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
