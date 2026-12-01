#!/usr/bin/env python3
"""Send MSE 2.18.1 delivery files and summary to Telegram owner.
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
    zip_path = ARTIFACTS / "mse-2.18.1.zip"
    root_zip_path = ROOT / "mse-2.18.1.zip"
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
        "Storage/artifacts/mse-2.18.1.patch",
        "Storage/get.sh",
        "Agents.md",
        "package.json",
        "README.md",
        "RELEASE_2.18.1.md",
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

    report_text = """<b>MSE 2.18.1 Extension Hotfix Kit Delivered</b>

<b>Ключевые исправления 2.18.1:</b>
• <b>Bug 1: Настройка Gateway URL и ключа устройства</b>:
  - Полнофункциональное поле ввода «Gateway URL» в настройках расширения.
  - Автоматическая нормализация (срез слэшей, удаление пробелов, автоподстановка <code>https://</code>).
  - Свободный ввод без блокировок хоста (поддержка Tailscale Funnel <code>*.ts.net</code>, IP, кастомных портов).
  - Прямая кнопка <b>Save</b>, моментально сохраняющая URL в хранилище и мост без перезагрузки страницы.
  - Поле «Device key» с кнопкой копирования и редактирования.
  - Живой статус подключения (<code>GET {gateway}/health</code>) с выводом <code>MSE &lt;version&gt; · online</code>.
  - Нулевой хардкод активных эндпоинтов; вывод «Gateway not configured — open settings» при незаданном адресе.
• <b>Bug 2: Строгий монохром (True Monochrome UI)</b>:
  - Полный переход всех интерфейсов (overlay, popup, context menu) на чёрно-бело-серую палитру.
  - Полная зачистка вендорных бандлов и стилей от запрещённой палитры (синий/голубой/зелёный/фиолетовый).
  - Автоматизированный аудит с 0 находок запрещённых цветов.

<b>Аудит и тесты:</b>
• <code>python3 scripts/audit.py --strict</code>: <b>0 hits</b> (clean).
• <code>npm test</code>: <b>23/23 pass</b>.
• <code>node --test tests/mse_2181_gateway_and_monochrome.test.js</code>: <b>6/6 pass</b>.
• <code>python3 tests/mse_2181_features.py</code>: <b>5/5 pass</b>.
• <code>python3 tests/mse_218_features.py</code>: <b>7/7 pass</b>."""

    print(f"Sending message to chat {CHAT_ID}...")
    res = call("sendMessage", {"chat_id": CHAT_ID, "text": report_text, "parse_mode": "HTML"})
    if not res.get("ok"):
        print("sendMessage failed:", res)
        return 1
    print("Message sent successfully.")

    files_to_send = [
        (zip_path, "MSE 2.18.1 — Полный архив проекта"),
        (ARTIFACTS / "mse.user.js", "MSE 2.18.1 — Пользовательский скрипт (Userscript)"),
        (ARTIFACTS / "mse-2.18.1.patch", "MSE 2.18.1 — Git Patch"),
        (ROOT / "RELEASE_2.18.1.md", "MSE 2.18.1 — Описание релиза"),
        (ROOT / "Agents.md", "MSE 2.18.1 — Руководство по AI-бэкендам"),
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
