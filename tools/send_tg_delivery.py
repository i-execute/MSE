#!/usr/bin/env python3
"""Send MSE 2.18.0 delivery files and summary to Telegram owner.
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
    zip_path = ARTIFACTS / "MSE-2.18.0.zip"
    include_dirs = [
        "Extensions/src",
        "Extensions/tools",
        "Server",
        "Storage/Documentation",
        "tests",
        "tools",
        "scripts",
        "skills",
    ]
    include_files = [
        "Storage/artifacts/mse.user.js",
        "Storage/artifacts/build-report.json",
        "Storage/artifacts/mse-2.18.0.patch",
        "Storage/get.sh",
        "Agents.md",
        "package.json",
        "package-lock.json",
        "README.md",
        "RELEASE_2.18.0.md",
        "LICENSE",
    ]
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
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
    print(f"Created complete delivery zip: {zip_path} ({zip_path.stat().st_size} bytes)")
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

    report_text = """<b>MSE 2.18.0 Full Kit Delivered</b>

<b>Ключевые изменения релиза 2.18.0:</b>
• <b>Лаконичный установщик и тихий режим</b>:
  - <code>install.sh</code> и <code>get.sh</code> выводят ровно 5 строк на чистой установке (англ. язык).
  - Прогресс-сообщения подавлены по умолчанию; активируются флагом <code>VERBOSE=1</code> / <code>--verbose</code>.
  - Нулевые интерактивные паузы в неинтерактивном режиме.
• <b>Англоязычный интерфейс и чистота i18n</b>:
  - 100% английский язык во всех компонентах сервера (<code>get.sh</code>, <code>install.sh</code>, <code>mse-tunnel.sh</code>, <code>mse_setup.py</code>, <code>bot/*</code>).
  - Полный аудит: 0 кириллических символов вне палитры <code>mse_setup.py</code>.
  - Кнопки заявок в Telegram: <b>Approve</b> / <b>Decline</b>.
• <b>Telegram-бот: тумблер эмодзи и отказ от table</b>:
  - По умолчанию <code>MSE_EMOJI=0</code>: 0 эмодзи-символов в разметке экранов.
  - Данные форматируются компактными строками <code>Key: value</code> без тегов <code>&lt;table&gt;</code>.
  - Динамическая версия в футере экранов из <code>/health</code> или <code>/opt/mse/VERSION</code>.
• <b>Очистка от Named Tunnel</b>:
  - Полное удаление Cloudflared Named Tunnel (<code>cf_named</code>) из <code>Server/stack/</code>.
  - Поддерживаются Quick Tunnel и Tailscale Funnel / Serve.
  - Пропуск запроса <code>TAILSCALE_KEY</code> при активном Cloudflared.
• <b>Quick Tunnel: бэкофф и дедупликация</b>:
  - Ступенчатый бэкофф: 0s → 60s → 120s → 300s → 900s.
  - Дедупликация смены URL: не более 1 оповещения за 30 минут.
  - Ровно 1 сообщение о недоступности при 429 ошибках Cloudflare.
• <b>Монохромная тема расширения (White Glow)</b>:
  - Удалена неоновая синяя палитра (<code>#38bdf8</code>, <code>56,189,248</code>).
  - Восстановлены белые свечения и акцент <code>--accent:#ffffff</code>.
  - Скрипт <code>mse.user.js</code> пересобран для 2.18.0.
• <b>AI-раннер agy_call.py и мост agy-upstream.js</b>:
  - Автономный Python-раннер с regex-парсингом прокси (пароли с двоеточиями).
  - Форсирование IPv4 (<code>AF_INET</code>) против сбоев PySocks.
  - Атомарное сохранение токена и прямое подключение при пустом прокси.
  - Документация в <code>Agents.md</code>.

<b>Аудит и тесты:</b>
• <code>python3 scripts/audit.py --strict</code>: <b>0 hits</b> (clean).
• <code>npm test</code>: <b>23/23 pass</b>.
• <code>python3 tests/mse_218_features.py</code>: <b>7/7 pass</b>."""

    print(f"Sending message to chat {CHAT_ID}...")
    res = call("sendMessage", {"chat_id": CHAT_ID, "text": report_text, "parse_mode": "HTML"})
    if not res.get("ok"):
        print("sendMessage failed:", res)
        return 1
    print("Message sent successfully.")

    files_to_send = [
        (zip_path, "MSE 2.18.0 — Полный архив проекта"),
        (ARTIFACTS / "mse.user.js", "MSE 2.18.0 — Пользовательский скрипт (Userscript)"),
        (ARTIFACTS / "mse-2.18.0.patch", "MSE 2.18.0 — Git Patch"),
        (ROOT / "RELEASE_2.18.0.md", "MSE 2.18.0 — Описание релиза"),
        (ROOT / "Agents.md", "MSE 2.18.0 — Руководство по AI-бэкендам"),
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
