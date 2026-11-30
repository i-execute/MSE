"""The MSE screens: home, people (allow list), model, quota, tunnel, services, log, config, update, help.

Every screen is a GoyGram Rich message with real buttons, designed after `BOT/screens.py` in i-execute/obhod:
styled headings, summary and facts tables, details accordions, accented chips, copy rows, and danger styles.
Nothing here talks to the network — screens only format a snapshot, so the tests can render them without a gateway.
"""
from __future__ import annotations

from typing import Any, Iterable

from goygram.rich import Rich

from .ui import (
    SEP, banner, bold, bullet_list, button, chip, chip_html, code, copy_button, copy_row,
    details, divider, esc, facts, heading, ico, input_row, link_button, muted, pre, quote,
    row, rows, screen, status_chip, table,
)

STATE_WORD = {
    "active": "active",
    "approved": "active",
    "pending": "pending",
    "waiting": "pending",
    "revoked": "revoked",
    "banned": "revoked",
}


def device_state(device: dict[str, Any]) -> str:
    return STATE_WORD.get(str(device.get("status") or ""), str(device.get("status") or "unknown"))


def _health(snap: dict[str, Any]) -> dict[str, Any]:
    return snap.get("health") or {}


def _devices(snap: dict[str, Any]) -> list[dict[str, Any]]:
    return list(snap.get("devices") or [])


def _counts(devices: list[dict[str, Any]]) -> tuple[int, int]:
    active = len([d for d in devices if d.get("status") in ("active", "approved")])
    pending = len([d for d in devices if d.get("status") in ("pending", "waiting")])
    return active, pending


# ------------------------------------------------------------------ home
def home(snap: dict[str, Any], notice: str = "") -> Rich:
    health = _health(snap)
    devices = _devices(snap)
    active, pending = _counts(devices)
    url = str(health.get("publicUrl") or "")
    router_ok = bool(health) and not snap.get("error")

    blocks: list[str] = []
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")

    if router_ok:
        blocks.append(f"<p>{status_chip(True, 'Шлюз активен · система готова к работе', icon='ok')}</p>")
    else:
        blocks.append(f"<p>{status_chip(False, 'Шлюз недоступен · роутер не отвечает', icon='fail')}</p>")

    # Primary summary table (OBHOD style)
    summary_rows = [
        ("world", "Шлюз", status_chip(router_ok, "онлайн" if router_ok else "оффлайн", "ok" if router_ok else "fail")),
        ("cpu", "AI Модель", chip(health.get("model") or "—")),
        ("chart", "Квота", code(str(health.get("quota") or "—")) + " " + muted("запр/день")),
        ("users", "Студенты", code(str(len(devices))) + muted(SEP) + status_chip(True, f"{active} акт", icon="ok")),
        ("bell", "Заявки", status_chip(False, f"{pending} новых", icon="bell") if pending else muted("нет заявок")),
    ]
    blocks.append(table(summary_rows, ("Компонент", "Состояние")))

    # Secondary technical details in accordion (OBHOD details pattern)
    tech_facts = [
        ("world", "Публичный URL", code(url) if url else chip("не опубликован")),
        ("server", "Внутренний порт", code(str(health.get("port") or "8787"))),
        ("bot", "Версия стека", code(str(health.get("version") or "2.14.1"))),
        ("shield", "Безопасность", code("Tailscale + Auth")),
    ]
    blocks.append(details("Технические параметры шлюза", table(tech_facts, ("Параметр", "Значение"))))

    if url:
        blocks.append(copy_row("Скопировать адрес шлюза", url, icon="copy"))

    if snap.get("error") and not health:
        blocks.append(quote(esc(snap.get("error")), "the router does not answer"))
    problems = [str(p) for p in (snap.get("problems") or []) if str(p).strip()]
    if problems:
        blocks.append(quote(bullet_list([esc(p) for p in problems[:6]]), "check these first"))
    if pending:
        blocks.append(heading("Ожидают подтверждения", 3, icon="bell"))
        blocks.append(_pending_list(devices))

    buttons = [
        row(button("Студенты", "dev:list", icon="users"), button(f"Заявки ({pending})" if pending else "Заявки", "dev:pending", icon="bell")),
        row(button("Tailscale", "tunnel:show", icon="tunnel"), button("Службы", "svc:show", icon="restart")),
        row(button("AI Модель", "model:show", icon="cpu"), button("Квота", "quota:show", icon="chart")),
        row(button("Настройки", "cfg:show", icon="settings"), button("Журнал", "log:show", icon="logs")),
        row(button("дампы/логи", "dump:all")),
        row(button("Обновление", "upd:check", icon="update"), button("Обновить", "home", icon="refresh")),
    ]
    subtitle = muted("Moodle answer panel " + SEP + " router, AI backend, tailscale, telegram")
    if not router_ok:
        subtitle = status_chip(False, "router is not answering") + " " + muted(SEP + " everything below may be stale")
    return screen("MSE · Control Center", subtitle, blocks, buttons, footer=muted("version 2.14.1 · MSE Control Center"), icon="bot")


def _pending_list(devices: list[dict[str, Any]]) -> str:
    items = []
    for device in devices:
        if device.get("status") not in ("pending", "waiting"):
            continue
        name = device.get("name") or "Новое устройство"
        m_id = str(device.get("moodleId") or "?")
        site = str(device.get("site") or "")
        site_part = f" {muted(SEP)} {muted(site)}" if site else ""
        items.append(
            f"<li>{ico('bell')}{bold(name)} {muted('Moodle ID:')} {code(m_id)}{site_part}</li>"
        )
    return bullet_list(items) if items else ""


# ------------------------------------------------------------------ dumps
def dumps_screen(items: list[dict[str, Any]]) -> Rich:
    blocks: list[str] = []
    buttons: list[str] = []
    blocks.append(quote(muted("Диагностические дампы содержат текст вопросов и ответы для отладки."), "конфиденциально"))
    for item in items[:8]:
        dump_id = str(item.get("id") or "")
        at = str(item.get("at") or "?")
        tp = str(item.get("type") or "dump")
        m_id = str(item.get("moodleId") or "?")
        dev_id = str(item.get("deviceId") or "?")
        blocks.append(quote(f"{code(at)} {chip(tp)} {muted('ID')} {code(m_id)} {muted('dev')} {code(dev_id[:16])}"))
        buttons.append(row(button("get dump", "dump:get:" + dump_id, icon="logs")))
    if not items:
        blocks.append(quote(muted("нет сохранённых дампов"), "empty"))
    buttons.append(row(button("дампы/логи", "dump:all", icon="logs")))
    buttons.append(row(button("Назад", "home", icon="back")))
    return screen("Диагностические дампы", muted("последние отчёты и дампы вопросов MSE"), blocks, buttons, icon="logs")


# ------------------------------------------------------------------ people
def people(snap: dict[str, Any], notice: str = "", only: str = "") -> Rich:
    devices = _devices(snap)
    active, pending = _counts(devices)
    if only == "pending":
        shown = [d for d in devices if d.get("status") in ("pending", "waiting")]
    else:
        shown = devices
    allow = list(snap.get("allow") or [])

    blocks: list[str] = []
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")

    # Summary table
    blocks.append(
        table(
            [
                ("users", "Всего устройств", code(str(len(devices)))),
                ("ok", "Активных студентов", status_chip(True, f"{active} онлайн")),
                ("bell", "Заявок на рассмотрении", status_chip(False, f"{pending} новых") if pending else muted("0")),
            ],
            ("Показатель", "Значение"),
        )
    )

    if not shown:
        blocks.append(quote(muted("список пуст: устройства появятся автоматически при первом запросе из Moodle"), "нет устройств"))
    else:
        for device in shown[:10]:
            state = device_state(device)
            icon = {"active": "ok", "pending": "bell", "revoked": "fail"}.get(state, "info")
            name = device.get("name") or "Устройство"
            dev_id = str(device.get("deviceId") or "?")
            m_id = str(device.get("moodleId") or "?")
            seen = str(device.get("seen") or "—")
            quota_val = str(device.get("quota") or 0)
            lines = [
                f"{ico(icon)}{bold(name)} {muted('· Moodle ID')} {code(m_id)}",
                f"{muted('Устройство:')} {code(dev_id[:18])} {muted(str(device.get('deviceName') or ''))}",
                f"Статус: {status_chip(state == 'active', state)} {SEP} В сети: {muted(seen)} {SEP} Запросов: {code(quota_val)}",
            ]
            accounts = list(device.get("accounts") or [])
            acc_btns = []
            if len(accounts) > 1:
                acc_lines = []
                for acc in accounts:
                    acc_st = acc.get("status") or "pending"
                    sub_id = str(acc.get("moodleId") or "")
                    acc_name = str(acc.get("name") or "")
                    acc_lines.append(f"• ID {code(sub_id or '?')} {muted(acc_name)} [{acc_st}]")
                    if sub_id:
                        if acc_st == "active":
                            acc_btns.append(button(f"Отозвать {sub_id}", f"dev:revoke:{dev_id}:{sub_id}", icon="stop"))
                        else:
                            acc_btns.append(button(f"Одобрить {sub_id}", f"dev:approve:{dev_id}:{sub_id}", icon="ok"))
                lines.append("<br>".join(acc_lines))
            blocks.append(quote("<br>".join(lines)))
            if acc_btns:
                blocks.append(row(*acc_btns[:4], align="left"))
            elif state == "pending":
                blocks.append(
                    row(
                        button("Принять", "dev:approve:" + dev_id, icon="ok"),
                        button("Отклонить", "dev:revoke:" + dev_id, style="danger", icon="fail"),
                        align="left",
                    )
                )
            elif state == "active":
                blocks.append(row(button("Отозвать", "dev:revoke:" + dev_id, style="danger", icon="stop")))

    if allow:
        ids = ", ".join(code(a.get("moodleId") if isinstance(a, dict) else a) for a in allow[:20]
                       if (a.get("moodleId") if isinstance(a, dict) else a))
        blocks.append(details(f"Разрешённые Moodle ID ({len(allow)})", f"<p>{ids}</p>"))

    buttons = [
        row(button("Ожидающие", "dev:pending", icon="bell"), button("Все устройства", "dev:list", icon="users")),
        input_row("Разрешить по ID", "allow_id", icon="add"),
        input_row("Отозвать по ID", "revoke_id", icon="stop"),
        row(button("Назад", "home", icon="back")),
    ]
    title = "Заявки на доступ" if only == "pending" else "Студенты и устройства"
    return screen(title, muted("управление доступом к базе ответов MSE"), blocks, buttons, footer=muted("version 2.14.1 · MSE Control Center"), icon="users")


# ------------------------------------------------------------------ model
def model_screen(snap: dict[str, Any], notice: str = "", error: str = "") -> Rich:
    health = _health(snap)
    offered = [str(m) for m in (health.get("models") or [])]
    current = str(health.get("model") or "")
    source = str(health.get("modelsSource") or "")
    blocks: list[str] = []
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    if error:
        blocks.append(quote(esc(error), "the router did not take it"))

    if not offered:
        blocks.append(quote(muted("бэкенд не предоставил список моделей"), "nothing to pick"))
        return screen(
            "AI Модель", muted("локальный бэкенд не отвечает"),
            blocks,
            [row(button("Опросить бэкенд", "model:refresh", icon="refresh"),
                 input_row("Ввести вручную", "model", icon="tag")),
             row(button("Назад", "home", icon="back"))],
            icon="cpu",
        )

    # Active model card
    blocks.append(
        table(
            [
                ("cpu", "Активная модель", chip(current or "не выбрана")),
                ("server", "Источник", code(source or "локальный бэкенд")),
                ("info", "Доступно вариантов", code(str(len(offered)))),
            ],
            ("Параметр", "Состояние"),
        )
    )

    rows_data: list[tuple[str, str, str]] = []
    for idx, name in enumerate(offered[:10], start=1):
        is_curr = (name == current)
        st_label = chip("АКТИВНА") if is_curr else muted("готова")
        rows_data.append(("ok" if is_curr else "cpu", f"{idx} · {name}", st_label))
    blocks.append(table(rows_data, ("Модель нейросети", "Статус")))

    numbers = [button(str(idx), "model:set:" + name, icon="ok" if name == current else "cpu")
               for idx, name in enumerate(offered[:10], start=1)]
    buttons = [row(*numbers[:5])]
    if len(numbers) > 5:
        buttons.append(row(*numbers[5:10]))
    buttons.append(
        row(
            button("Опросить бэкенд", "model:refresh", icon="refresh"),
            input_row("Ввести вручную", "model", icon="tag"),
        )
    )
    buttons.append(row(button("Назад", "home", icon="back")))
    return screen("AI Модель", muted("выбор языковой модели для решения тестов"), blocks, buttons, icon="cpu")


# ------------------------------------------------------------------ quota
def quota_screen(snap: dict[str, Any], notice: str = "") -> Rich:
    health = _health(snap)
    now = health.get("quota")
    blocks = [
        table(
            [
                ("chart", "Текущий лимит", code(str(now) if now is not None else "—") + " " + muted("запросов/день")),
                ("shield", "Политика", code("суточный сброс в 00:00")),
                ("target", "Ограничение", code("по идентификатору устройства")),
            ],
            ("Параметр", "Настройка"),
        )
    ]
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    steps = [str(v) for v in (50, 100, 200, 500, 1000, 2000)]
    buttons = [row(*[button(v, "quota:set:" + v, icon="chart") for v in steps])]
    buttons.append(input_row("Задать число", "quota", icon="tag"))
    buttons.append(row(button("Назад", "home", icon="back")))
    return screen("Дневная квота", muted("ограничение количества запросов к AI на устройство в сутки"), blocks, buttons, icon="chart")


# ------------------------------------------------------------------ tunnel
def tunnel_screen(info: dict[str, Any], notice: str = "", error: str = "") -> Rich:
    url = str(info.get("url") or "")
    installed = bool(info.get("installed"))
    running = bool(info.get("running"))
    mode = str(info.get("mode") or "off")
    ip = str(info.get("ip") or "")

    blocks = [
        table(
            [
                ("tunnel", "Tailscale демон", status_chip(installed, "установлен" if installed else "не установлен", "ok" if installed else "fail")),
                ("server", "Нода туннеля", status_chip(running, "онлайн" if running else "остановлен", "ok" if running else "fail")),
                ("route", "Режим шлюза", code(mode)),
                ("plug", "Tailnet IP", code(ip or "—")),
                ("world", "Публичный URL", code(url) if url else chip("не опубликован")),
            ],
            ("Компонент", "Состояние"),
        )
    ]
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    if error:
        blocks.append(quote(esc(error), "the tunnel did not comply"))
    if url:
        blocks.append(copy_row("Скопировать адрес шлюза", url, icon="copy"))
        blocks.append(row(link_button("Проверить /health", url.rstrip("/") + "/health", icon="world")))

    buttons = [
        row(button("Диагностика", "tunnel:doctor", icon="health"), button("Сбросить Funnel", "tunnel:funnel-reset", icon="refresh")),
        row(button("Tailscale up", "tunnel:up", icon="plug"), button("Funnel", "tunnel:funnel", icon="world")),
        row(button("Serve режим", "tunnel:serve", icon="route"), button("Отключить", "tunnel:off", style="danger", icon="stop")),
        row(button("Обновить", "tunnel:show", icon="refresh"), button("Назад", "home", icon="back")),
    ]
    return screen("Tailscale & Funnel", muted("безопасный туннель и постоянный HTTPS адрес " + SEP + "вход из интернета"),
                  blocks, buttons, icon="tunnel")


# ------------------------------------------------------------------ services
def services_screen(snap: dict[str, Any], notice: str = "") -> Rich:
    services = snap.get("services") or {}
    rows_data = []
    for name in ("mse-router", "mse-bot"):
        state = str(services.get(name) or "unknown")
        is_act = (state == "active")
        rows_data.append(("ok" if is_act else "fail", name, status_chip(is_act, state)))
    blocks = [table(rows_data, ("Служба systemd", "Состояние"))]
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    buttons = [
        row(button("Перезапуск роутера", "svc:restart:mse-router", icon="restart"),
            button("Перезапуск бота", "svc:restart:mse-bot", icon="restart")),
        row(button("Остановить роутер", "svc:stop:mse-router", style="danger", icon="stop"),
            button("Запустить роутер", "svc:start:mse-router", icon="play")),
        row(button("Журнал", "log:show", icon="logs"), button("Назад", "home", icon="back")),
    ]
    return screen("Службы стека", muted("управление системными юнитами systemd"), blocks, buttons, icon="restart")


# ------------------------------------------------------------------ log
def log_screen(snap: dict[str, Any]) -> Rich:
    records = list(snap.get("log") or [])[-20:]
    if not records:
        blocks: list[str] = [quote(muted("событий пока нет"), "log")]
    else:
        lines = []
        for record in records:
            when = str(record.get("t") or record.get("at") or "")
            when = when[11:19] if len(when) > 19 else when
            text = str(record.get("what") or record.get("text") or record.get("line") or "")
            lines.append(f"{muted(when)}  {esc(text)}")
        blocks = [pre("\n".join(lines))]
    buttons = [row(button("Обновить", "log:show", icon="refresh"), button("Назад", "home", icon="back"))]
    return screen("Журнал роутера", muted("последние 20 событий шлюза MSE"), blocks, buttons, icon="logs")


# ------------------------------------------------------------------ config
def config_screen(cfg: dict[str, Any], notice: str = "") -> Rich:
    def masked(value: Any, keep: int = 4) -> str:
        text = str(value or "")
        if not text:
            return chip("не задан")
        if len(text) <= keep + 2:
            return code("*" * len(text))
        return code(text[:keep] + "*" * 6 + text[-2:])

    blocks = [
        heading("Параметры шлюза", 3, icon="server"),
        table(
            [
                ("cpu", "Модель", code(cfg.get("model") or "—")),
                ("chart", "Квота", code(str(cfg.get("quota") or "—"))),
                ("plug", "Порт бэкенда", code(str(cfg.get("upstream_port") or "—"))),
                ("world", "Публичный URL", code(cfg.get("public_url") or "—")),
                ("bell", "Интервал уведомлений", code(str(cfg.get("notify_step") or "20") + " запр")),
            ],
            ("Параметр", "Значение"),
        ),
        heading("Секреты и токены", 3, icon="lock"),
        table(
            [
                ("bot", "Bot Token", masked(cfg.get("bot_token"))),
                ("user", "Owner ID", code(cfg.get("owner_id") or "—")),
                ("tag", "API ID", code(cfg.get("api_id") or "—")),
                ("lock", "API Hash", masked(cfg.get("api_hash"))),
                ("key", "Tailscale Key", masked(cfg.get("tailscale_key"))),
            ],
            ("Секрет", "Маска"),
        ),
    ]
    if notice:
        blocks.insert(0, f"<p>{status_chip(True, notice, icon='ok')}</p>")
    blocks.append(quote(muted("Значения настраиваются через инлайн-кнопки: нажмите кнопку, введите значение и выберите результат. Секреты хранятся только в защищённом файле окружения."), "как это работает"))
    blocks.append(quote(muted("Эмодзи-пак (tgiosicons из панели OBHOD) по умолчанию отключен: включите его, если клиент поддерживает кастомные эмодзи Telegram Premium."), "emoji"))
    buttons = [
        input_row("Bot Token", "bot_token", icon="bot"),
        input_row("Owner ID", "owner_id", icon="user"),
        input_row("Интервал уведомлений", "notify_step", icon="bell"),
        input_row("API ID", "api_id", icon="tag"),
        input_row("API Hash", "api_hash", icon="lock"),
        input_row("Tailscale Key", "tailscale_key", icon="key"),
        row(button("Эмодзи: " + ("ВКЛ" if cfg.get("emoji") else "ВЫКЛ"), "cfg:emoji",
                   icon="star", style=""), button("Обновить", "cfg:show", icon="refresh")),
        row(button("Назад", "home", icon="back")),
    ]
    return screen("Конфигурация стека", muted("параметры запуска " + SEP + "/etc/mse/mse.env"), blocks, buttons, icon="settings")


# ------------------------------------------------------------------ update
def update_screen(result: dict[str, Any] | None = None, notice: str = "", error: str = "") -> Rich:
    blocks: list[str] = []
    if result:
        ok = bool(result.get("ok"))
        blocks.append(f"<p>{status_chip(ok, 'Обновлено успешно' if ok else 'Ошибка обновления', 'ok' if ok else 'fail')}</p>")
        tail = str(result.get("tail") or "").strip()
        if tail:
            blocks.append(pre("\n".join(tail.splitlines()[-12:])))
    else:
        blocks.append(quote(muted("Подтягивает свежий код из репозитория, пересобирает зависимости и перезапускает службы. Студенты, ключи и база данных остаются нетронутыми."), "update"))
    if notice:
        blocks.insert(0, f"<p>{status_chip(True, notice, icon='ok')}</p>")
    if error:
        blocks.append(quote(esc(error), "the update did not go through"))
    buttons = [
        row(button("Обновить сейчас", "upd:run", icon="update"), button("Проверить", "upd:check", icon="refresh")),
        row(button("Службы", "svc:show", icon="restart"), button("Назад", "home", icon="back")),
    ]
    return screen("Обновление MSE", muted("синхронизация кода и перезапуск компонентов"), blocks, buttons, icon="update")


# ------------------------------------------------------------------ help
def help_screen() -> Rich:
    commands = [
        "/start " + muted("— главное меню панели управления"),
        "/state " + muted("— сводка состояния шлюза и туннеля"),
        "/people, /pending " + muted("— список студентов и активных заявок"),
        "/allow <moodleId>, /revoke <moodleId> " + muted("— одобрить или отозвать доступ"),
        "/quota <N>, /model <id> " + muted("— изменить дневной лимит или AI модель"),
        "/tunnel, /services, /log " + muted("— Tailscale, systemd службы, журнал"),
        "/config " + muted("— настройки стека (секреты скрыты)"),
        "/dumps " + muted("— список диагностических отчётов и дампов"),
        "/update " + muted("— обновить код из репозитория"),
    ]
    blocks = [bullet_list(commands)]
    buttons = [row(button("В меню", "home", icon="home"))]
    return screen("Команды бота", muted("все функции панели доступны через текстовые команды"), blocks, buttons, icon="docs")
