"""Command registry for the MSE Telegram bot — modeled after BOT/commands.py in i-execute/obhod.

Centralizes command definitions, canonical alias mapping, validation, and menu generation.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

MAX_COMMAND = 32
MAX_NAME = 64
NAME_RE = re.compile(r"^[a-z0-9_]{1,64}$")
MENU_RE = re.compile(r"^[a-z0-9_]{1,32}$")


@dataclass(frozen=True)
class Command:
    name: str
    desc: str
    menu: str = ""

    def menu_name(self) -> str:
        return self.menu or self.name[:MAX_COMMAND]

    def valid(self) -> bool:
        return bool(NAME_RE.match(self.name))

    def valid_menu(self) -> bool:
        return bool(MENU_RE.match(self.menu_name()))


COMMANDS: tuple[Command, ...] = (
    Command("start", "Главное меню панели управления (Control Center)", menu="start"),
    Command("help", "Справка по всем командам и кнопкам", menu="help"),
    Command("state", "Текстовая сводка состояния шлюза и туннеля", menu="state"),
    Command("people", "Список студентов и подключенных устройств", menu="people"),
    Command("pending", "Ожидающие заявки на доступ к MSE", menu="pending"),
    Command("allow", "Одобрить студента: /allow <moodleId>", menu="allow"),
    Command("revoke", "Отозвать доступ: /revoke <moodleId|deviceId>", menu="revoke"),
    Command("quota", "Дневной лимит запросов: /quota <число>", menu="quota"),
    Command("model", "Выбор AI модели: /model <имя>", menu="model"),
    Command("tunnel", "Статус и параметры туннеля Tailscale", menu="tunnel"),
    Command("doctor", "Диагностика туннеля и сетевых эндпоинтов", menu="doctor"),
    Command("services", "Состояние системных служб systemd", menu="services"),
    Command("log", "Журнал последних событий шлюза", menu="log"),
    Command("config", "Параметры и секреты /etc/mse/mse.env", menu="config"),
    Command("dumps", "Диагностические дампы и логи", menu="dumps"),
    Command("update", "Обновление стека из репозитория", menu="update"),
)

ALIASES: dict[str, str] = {
    "menu": "start",
    "home": "start",
    "main": "start",
    "commands": "help",
    "?": "help",
    "devices": "people",
    "users": "people",
    "students": "people",
    "requests": "pending",
    "waiting": "pending",
    "disallow": "revoke",
    "del": "revoke",
    "ban": "revoke",
    "cfg": "config",
    "settings": "config",
    "dump": "dumps",
    "upd": "update",
}


def canonical(raw: object) -> str:
    """Normalize a raw command string: remove leading slash, strip bot mention, and map aliases."""
    text = str(raw or "").strip().lower().lstrip("/")
    text = text.split("@", 1)[0]
    return ALIASES.get(text, text)


def known(raw: object) -> Command | None:
    """Find the Command object for a raw command string, or None if unknown."""
    name = canonical(raw)
    for item in COMMANDS:
        if item.name == name:
            return item
    return None


def menu_commands() -> list[dict[str, str]]:
    """Return bot command objects formatted for Telegram setMyCommands API."""
    out: list[dict[str, str]] = []
    for item in COMMANDS:
        name = item.menu_name()
        if not MENU_RE.match(name):
            continue
        out.append({"command": name, "description": item.desc[:256]})
    return out
