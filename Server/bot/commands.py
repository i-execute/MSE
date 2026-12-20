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
    Command("start", "Control Center main menu", menu="start"),
    Command("help", "Help on all commands and buttons", menu="help"),
    Command("diag", "Comprehensive Gateway & AI Router diagnostics", menu="diag"),
    Command("router", "AI Router health, keys, models & cooldowns", menu="router"),
    Command("ping", "Benchmark roundtrip latency to Gateway & Router", menu="ping"),
    Command("state", "Text status summary of gateway and tunnel", menu="state"),
    Command("people", "List students and connected devices", menu="people"),
    Command("pending", "Pending access requests to MSE", menu="pending"),
    Command("allow", "Approve student: /allow <moodleId>", menu="allow"),
    Command("revoke", "Revoke access: /revoke <moodleId|deviceId>", menu="revoke"),
    Command("quota", "Daily request limit: /quota <number>", menu="quota"),
    Command("model", "Select AI model: /model <name>", menu="model"),
    Command("tunnel", "Status and parameters of tunnel", menu="tunnel"),
    Command("doctor", "Tunnel and network endpoint diagnostics", menu="doctor"),
    Command("services", "Systemd system services status", menu="services"),
    Command("log", "Recent gateway events journal", menu="log"),
    Command("config", "Parameters and secrets /etc/mse/mse.env", menu="config"),
    Command("dumps", "Diagnostic question dumps and logs", menu="dumps"),
    Command("update", "Update stack from repository", menu="update"),
)

ALIASES: dict[str, str] = {
    "menu": "start",
    "home": "start",
    "main": "start",
    "commands": "help",
    "?": "help",
    "diagnostics": "diag",
    "diagnose": "diag",
    "check": "diag",
    "health": "diag",
    "upstream": "router",
    "rotator": "router",
    "ai": "router",
    "backends": "router",
    "test": "ping",
    "latency": "ping",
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
