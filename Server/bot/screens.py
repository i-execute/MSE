"""The MSE screens: home, people (allow list), model, quota, tunnel, services, log, config, update, help.

Every screen is a GoyGram Rich message with real buttons, designed after `BOT/screens.py` in i-execute/obhod:
styled headings, summary and facts tables, details accordions, accented chips, copy rows, and danger styles.
Nothing here talks to the network — screens only format a snapshot, so the tests can render them without a gateway.
"""
from __future__ import annotations

from typing import Any, Iterable

try:
    from goygram.rich import Rich
except ImportError:  # pragma: no cover
    from .ui import Rich  # type: ignore[no-redef]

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
        blocks.append(f"<p>{status_chip(True, 'Gateway active · system ready', icon='ok')}</p>")
    else:
        blocks.append(f"<p>{status_chip(False, 'Gateway offline · router not responding', icon='fail')}</p>")

    # Primary summary table (OBHOD style)
    summary_rows = [
        ("world", "Gateway", status_chip(router_ok, "online" if router_ok else "offline", "ok" if router_ok else "fail")),
        ("cpu", "AI Model", chip(health.get("model") or "—")),
        ("chart", "Quota", code(str(health.get("quota") or "—")) + " " + muted("req/day")),
        ("users", "Students", code(str(len(devices))) + muted(SEP) + status_chip(True, f"{active} active", icon="ok")),
        ("bell", "Requests", status_chip(False, f"{pending} new", icon="bell") if pending else muted("no requests")),
    ]
    blocks.append(table(summary_rows, ("Component", "Status")))

    # Secondary technical details in accordion (OBHOD details pattern)
    tech_facts = [
        ("world", "Public URL", code(url) if url else chip("not published")),
        ("server", "Internal port", code(str(health.get("port") or "8787"))),
        ("bot", "Stack version", code(str(health.get("version") or "2.18.0"))),
        ("shield", "Security", code("Tailscale + Auth")),
    ]
    blocks.append(details("Gateway technical details", table(tech_facts, ("Parameter", "Value"))))

    if url:
        blocks.append(copy_row("Copy gateway address", url, icon="copy"))

    if snap.get("error") and not health:
        blocks.append(quote(esc(snap.get("error")), "the router does not answer"))
    problems = [str(p) for p in (snap.get("problems") or []) if str(p).strip()]
    if problems:
        blocks.append(quote(bullet_list([esc(p) for p in problems[:6]]), "check these first"))
    if pending:
        blocks.append(heading("Waiting for approval", 3, icon="bell"))
        blocks.append(_pending_list(devices))

    buttons = [
        row(button("Students", "dev:list", icon="users"), button(f"Requests ({pending})" if pending else "Requests", "dev:pending", icon="bell")),
        row(button("Tailscale", "tunnel:show", icon="tunnel"), button("Services", "svc:show", icon="restart")),
        row(button("AI Model", "model:show", icon="cpu"), button("Quota", "quota:show", icon="chart")),
        row(button("Settings", "cfg:show", icon="settings"), button("Journal", "log:show", icon="logs")),
        row(button("dumps/logs", "dump:all")),
        row(button("Update", "upd:check", icon="update"), button("Refresh", "home", icon="refresh")),
    ]
    subtitle = muted("Moodle answer panel " + SEP + " router, AI backend, tailscale, telegram")
    if not router_ok:
        subtitle = status_chip(False, "router is not answering") + " " + muted(SEP + " everything below may be stale")
    return screen("MSE · Control Center", subtitle, blocks, buttons, footer=muted(f"version {health.get('version') or '2.18.0'} · MSE Control Center"), icon="bot")


def _pending_list(devices: list[dict[str, Any]]) -> str:
    items = []
    for device in devices:
        if device.get("status") not in ("pending", "waiting"):
            continue
        name = device.get("name") or "New device"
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
    blocks.append(quote(muted("Diagnostic dumps contain question text and answers for debugging."), "confidential"))
    for item in items[:8]:
        dump_id = str(item.get("id") or "")
        at = str(item.get("at") or "?")
        tp = str(item.get("type") or "dump")
        m_id = str(item.get("moodleId") or "?")
        dev_id = str(item.get("deviceId") or "?")
        blocks.append(quote(f"{code(at)} {chip(tp)} {muted('ID')} {code(m_id)} {muted('dev')} {code(dev_id[:16])}"))
        buttons.append(row(button("get dump", "dump:get:" + dump_id, icon="logs")))
    if not items:
        blocks.append(quote(muted("no saved dumps"), "empty"))
    buttons.append(row(button("dumps/logs", "dump:all", icon="logs")))
    buttons.append(row(button("Back", "home", icon="back")))
    return screen("Diagnostic Dumps", muted("recent MSE question reports and dumps"), blocks, buttons, icon="logs")


# ------------------------------------------------------------------ people
def people(snap: dict[str, Any], notice: str = "", only: str = "") -> Rich:
    health = _health(snap)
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
                ("users", "Total devices", code(str(len(devices)))),
                ("ok", "Active students", status_chip(True, f"{active} active")),
                ("bell", "Pending requests", status_chip(False, f"{pending} new") if pending else muted("0")),
            ],
            ("Metric", "Value"),
        )
    )

    if not shown:
        blocks.append(quote(muted("list is empty: devices will appear automatically on first Moodle request"), "no devices"))
    else:
        for device in shown[:10]:
            state = device_state(device)
            icon = {"active": "ok", "pending": "bell", "revoked": "fail"}.get(state, "info")
            name = device.get("name") or "Device"
            dev_id = str(device.get("deviceId") or "?")
            m_id = str(device.get("moodleId") or "?")
            seen = str(device.get("seen") or "—")
            quota_val = str(device.get("quota") or 0)
            lines = [
                f"{ico(icon)}{bold(name)} {muted('· Moodle ID')} {code(m_id)}",
                f"{muted('Device:')} {code(dev_id[:18])} {muted(str(device.get('deviceName') or ''))}",
                f"Status: {status_chip(state == 'active', state)} {SEP} Online: {muted(seen)} {SEP} Requests: {code(quota_val)}",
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
                            acc_btns.append(button(f"Revoke {sub_id}", f"dev:revoke:{dev_id}:{sub_id}", icon="stop"))
                        else:
                            acc_btns.append(button(f"Approve {sub_id}", f"dev:approve:{dev_id}:{sub_id}", icon="ok"))
                lines.append("<br>".join(acc_lines))
            blocks.append(quote("<br>".join(lines)))
            if acc_btns:
                blocks.append(row(*acc_btns[:4], align="left"))
            elif state == "pending":
                blocks.append(
                    row(
                        button("Approve", "dev:approve:" + dev_id, icon="ok"),
                        button("Decline", "dev:revoke:" + dev_id, style="danger", icon="fail"),
                        align="left",
                    )
                )
            elif state == "active":
                blocks.append(row(button("Revoke", "dev:revoke:" + dev_id, style="danger", icon="stop")))

    if allow:
        ids = ", ".join(code(a.get("moodleId") if isinstance(a, dict) else a) for a in allow[:20]
                       if (a.get("moodleId") if isinstance(a, dict) else a))
        blocks.append(details(f"Allowed Moodle IDs ({len(allow)})", f"<p>{ids}</p>"))

    buttons = [
        row(button("Pending", "dev:pending", icon="bell"), button("All devices", "dev:list", icon="users")),
        input_row("Allow by ID", "allow_id", icon="add"),
        input_row("Revoke by ID", "revoke_id", icon="stop"),
        row(button("Back", "home", icon="back")),
    ]
    title = "Access Requests" if only == "pending" else "Students & Devices"
    return screen(title, muted("manage access to MSE answer database"), blocks, buttons, footer=muted(f"version {health.get('version') or '2.18.0'} · MSE Control Center"), icon="users")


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
        blocks.append(quote(muted("backend provided no models"), "nothing to pick"))
        return screen(
            "AI Model", muted("local backend is not responding"),
            blocks,
            [row(button("Query backend", "model:refresh", icon="refresh"),
                 input_row("Enter manually", "model", icon="tag")),
             row(button("Back", "home", icon="back"))],
            icon="cpu",
        )

    # Active model card
    blocks.append(
        table(
            [
                ("cpu", "Active model", chip(current or "not selected")),
                ("server", "Source", code(source or "local backend")),
                ("info", "Available choices", code(str(len(offered)))),
            ],
            ("Parameter", "Status"),
        )
    )

    rows_data: list[tuple[str, str, str]] = []
    for idx, name in enumerate(offered[:10], start=1):
        is_curr = (name == current)
        st_label = chip("ACTIVE") if is_curr else muted("ready")
        rows_data.append(("ok" if is_curr else "cpu", f"{idx} · {name}", st_label))
    blocks.append(table(rows_data, ("Neural model", "Status")))

    numbers = [button(str(idx), "model:set:" + name, icon="ok" if name == current else "cpu")
               for idx, name in enumerate(offered[:10], start=1)]
    buttons = [row(*numbers[:5])]
    if len(numbers) > 5:
        buttons.append(row(*numbers[5:10]))
    buttons.append(
        row(
            button("Query backend", "model:refresh", icon="refresh"),
            input_row("Enter manually", "model", icon="tag"),
        )
    )
    buttons.append(row(button("Back", "home", icon="back")))
    return screen("AI Model", muted("select language model for test solving"), blocks, buttons, icon="cpu")


# ------------------------------------------------------------------ quota
def quota_screen(snap: dict[str, Any], notice: str = "") -> Rich:
    health = _health(snap)
    now = health.get("quota")
    blocks = [
        table(
            [
                ("chart", "Current limit", code(str(now) if now is not None else "—") + " " + muted("requests/day")),
                ("shield", "Policy", code("daily reset at 00:00")),
                ("target", "Limitation", code("by device identifier")),
            ],
            ("Parameter", "Setting"),
        )
    ]
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    steps = [str(v) for v in (50, 100, 200, 500, 1000, 2000)]
    buttons = [row(*[button(v, "quota:set:" + v, icon="chart") for v in steps])]
    buttons.append(input_row("Set custom value", "quota", icon="tag"))
    buttons.append(row(button("Back", "home", icon="back")))
    return screen("Daily Quota", muted("daily AI request limit per device"), blocks, buttons, icon="chart")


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
                ("tunnel", "Tailscale daemon", status_chip(installed, "installed" if installed else "not installed", "ok" if installed else "fail")),
                ("server", "Tunnel node", status_chip(running, "online" if running else "stopped", "ok" if running else "fail")),
                ("route", "Gateway mode", code(mode)),
                ("plug", "Tailnet IP", code(ip or "—")),
                ("world", "Public URL", code(url) if url else chip("not published")),
            ],
            ("Component", "Status"),
        )
    ]
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    if error:
        blocks.append(quote(esc(error), "the tunnel did not comply"))
    valid_url = bool(url and (url.startswith("http://") or url.startswith("https://")) and len(url.split("://", 1)[-1].strip("/")))
    if valid_url:
        blocks.append(copy_row("Copy gateway address", url, icon="copy"))
        blocks.append(row(link_button("Check /health", url.rstrip("/") + "/health", icon="world")))
    else:
        blocks.append(f"<p>{muted('Public URL is offline or not provisioned')}</p>")

    buttons = [
        row(button("Diagnostics", "tunnel:doctor", icon="health"), button("Reset Funnel", "tunnel:funnel-reset", icon="refresh")),
        row(button("Tailscale up", "tunnel:up", icon="plug"), button("Funnel", "tunnel:funnel", icon="world")),
        row(button("Serve mode", "tunnel:serve", icon="route"), button("Turn off", "tunnel:off", style="danger", icon="stop")),
        row(button("Refresh", "tunnel:show", icon="refresh"), button("Back", "home", icon="back")),
    ]
    return screen("Tailscale & Funnel", muted("secure tunnel and permanent HTTPS address " + SEP + "internet ingress"),
                  blocks, buttons, icon="tunnel")


# ------------------------------------------------------------------ services
def services_screen(snap: dict[str, Any], notice: str = "") -> Rich:
    services = snap.get("services") or {}
    rows_data = []
    for name in ("mse-router", "mse-bot"):
        state = str(services.get(name) or "unknown")
        is_act = (state == "active")
        rows_data.append(("ok" if is_act else "fail", name, status_chip(is_act, state)))
    blocks = [table(rows_data, ("systemd service", "Status"))]
    if notice:
        blocks.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    buttons = [
        row(button("Restart router", "svc:restart:mse-router", icon="restart"),
            button("Restart bot", "svc:restart:mse-bot", icon="restart")),
        row(button("Stop router", "svc:stop:mse-router", style="danger", icon="stop"),
            button("Start router", "svc:start:mse-router", icon="play")),
        row(button("Journal", "log:show", icon="logs"), button("Back", "home", icon="back")),
    ]
    return screen("Stack Services", muted("manage systemd system units"), blocks, buttons, icon="restart")


# ------------------------------------------------------------------ log
def log_screen(snap: dict[str, Any]) -> Rich:
    records = list(snap.get("log") or [])[-20:]
    if not records:
        blocks: list[str] = [quote(muted("no events yet"), "log")]
    else:
        lines = []
        for record in records:
            when = str(record.get("t") or record.get("at") or "")
            when = when[11:19] if len(when) > 19 else when
            text = str(record.get("what") or record.get("text") or record.get("line") or "")
            lines.append(f"{muted(when)}  {esc(text)}")
        blocks = [pre("\n".join(lines))]
    buttons = [row(button("Refresh", "log:show", icon="refresh"), button("Back", "home", icon="back"))]
    return screen("Router Journal", muted("last 20 MSE gateway events"), blocks, buttons, icon="logs")


# ------------------------------------------------------------------ config
def config_screen(cfg: dict[str, Any], notice: str = "") -> Rich:
    def masked(value: Any, keep: int = 4) -> str:
        text = str(value or "")
        if not text:
            return chip("not set")
        if len(text) <= keep + 2:
            return code("*" * len(text))
        return code(text[:keep] + "*" * 6 + text[-2:])

    blocks = [
        heading("Gateway parameters", 3, icon="server"),
        table(
            [
                ("cpu", "Model", code(cfg.get("model") or "—")),
                ("chart", "Quota", code(str(cfg.get("quota") or "—"))),
                ("plug", "Backend port", code(str(cfg.get("upstream_port") or "—"))),
                ("world", "Public URL", code(cfg.get("public_url") or "—")),
                ("bell", "Notification interval", code(str(cfg.get("notify_step") or "20") + " reqs")),
            ],
            ("Parameter", "Value"),
        ),
        heading("Secrets and tokens", 3, icon="lock"),
        table(
            [
                ("bot", "Bot Token", masked(cfg.get("bot_token"))),
                ("user", "Owner ID", code(cfg.get("owner_id") or "—")),
                ("tag", "API ID", code(cfg.get("api_id") or "—")),
                ("lock", "API Hash", masked(cfg.get("api_hash"))),
                ("key", "Tailscale Key", masked(cfg.get("tailscale_key"))),
            ],
            ("Secret", "Mask"),
        ),
    ]
    if notice:
        blocks.insert(0, f"<p>{status_chip(True, notice, icon='ok')}</p>")
    blocks.append(quote(muted("Values are configured via inline buttons: tap a button, enter a value and select the result. Secrets are stored only in the protected environment file."), "how it works"))
    blocks.append(quote(muted("Emoji pack (tgiosicons from OBHOD panel) is off by default: enable it if your Telegram client supports Telegram Premium custom emoji."), "emoji"))
    buttons = [
        input_row("Bot Token", "bot_token", icon="bot"),
        input_row("Owner ID", "owner_id", icon="user"),
        input_row("Notification interval", "notify_step", icon="bell"),
        input_row("API ID", "api_id", icon="tag"),
        input_row("API Hash", "api_hash", icon="lock"),
        input_row("Tailscale Key", "tailscale_key", icon="key"),
        row(button("Emoji: " + ("ON" if cfg.get("emoji") else "OFF"), "cfg:emoji",
                   icon="star", style=""), button("Refresh", "cfg:show", icon="refresh")),
        row(button("Back", "home", icon="back")),
    ]
    return screen("Stack Configuration", muted("launch parameters " + SEP + "/etc/mse/mse.env"), blocks, buttons, icon="settings")


# ------------------------------------------------------------------ update
def update_screen(result: dict[str, Any] | None = None, notice: str = "", error: str = "") -> Rich:
    blocks: list[str] = []
    if result:
        ok = bool(result.get("ok"))
        blocks.append(f"<p>{status_chip(ok, 'Updated successfully' if ok else 'Update failed', 'ok' if ok else 'fail')}</p>")
        tail = str(result.get("tail") or "").strip()
        if tail:
            blocks.append(pre("\n".join(tail.splitlines()[-12:])))
    else:
        blocks.append(quote(muted("Pulls fresh code from repository, rebuilds dependencies, and restarts services. Students, keys, and database remain untouched."), "update"))
    if notice:
        blocks.insert(0, f"<p>{status_chip(True, notice, icon='ok')}</p>")
    if error:
        blocks.append(quote(esc(error), "the update did not go through"))
    buttons = [
        row(button("Update now", "upd:run", icon="update"), button("Check", "upd:check", icon="refresh")),
        row(button("Services", "svc:show", icon="restart"), button("Back", "home", icon="back")),
    ]
    return screen("MSE Update", muted("code sync and component restart"), blocks, buttons, icon="update")


# ------------------------------------------------------------------ help
def help_screen() -> Rich:
    commands = [
        "/start " + muted("— Control Center main menu"),
        "/state " + muted("— gateway and tunnel status summary"),
        "/people, /pending " + muted("— list students and active requests"),
        "/allow <moodleId>, /revoke <moodleId> " + muted("— approve or revoke access"),
        "/quota <N>, /model <id> " + muted("— change daily limit or AI model"),
        "/tunnel, /services, /log " + muted("— Tailscale, systemd services, journal"),
        "/config " + muted("— stack settings (secrets masked)"),
        "/dumps " + muted("— list diagnostic reports and dumps"),
        "/update " + muted("— update code from repository"),
    ]
    blocks = [bullet_list(commands)]
    buttons = [row(button("Menu", "home", icon="home"))]
    return screen("Bot Commands", muted("all control panel features available via text commands"), blocks, buttons, icon="docs")
