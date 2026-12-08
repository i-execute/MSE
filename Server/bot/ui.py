"""Rich screens for the MSE bot — inspired by and ported from BOT/ui.py in i-execute/OBHOD.

A screen is a GoyGram `Rich` message that renders real HTML headings, styled tables,
accented chips, status lines, details accordions, copy buttons, and styled button grids.
"""
from __future__ import annotations

import re
from html import escape
from typing import Any, Iterable

try:
    from goygram.rich import Rich
except ImportError:  # pragma: no cover
    class Rich:  # type: ignore[no-redef]
        """Stand-in for goygram.rich.Rich when goygram is not installed."""
        def __init__(self) -> None:
            self._parts: list[str] = []

        def add(self, part: str) -> None:
            if part:
                self._parts.append(str(part))

        def build(self) -> str:
            return "\n".join(self._parts)

from . import icons

MAX_BUTTONS = 18
MAX_CALLBACK = 64
COPY_TEXT_LIMIT = 256
DEFAULT_REPO = "i-execute/MSE"
SHA_RE = re.compile(r"^[0-9a-fA-F]{7,40}$")
TAG_RE = re.compile(r"^v[0-9]+\.[0-9]+\.[0-9]+[-A-Za-z0-9.]*$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
PRE_BLOCK = re.compile(r"(<pre(?:\s[^>]*)?>.*?</pre>)", re.S)
INTER_BLOCK_NL = re.compile(r"(</(?:p|blockquote|details|table|ul|ol|h[1-6])>|<hr\s*/?>)\s*\n+\s*(?=<)")
SEP = " · "

# Complete palette matching OBHOD's premium design system
PALETTE = {
    "night": "#0C1230",
    "indigo": "#1C245C",
    "blue": "#344094",
    "violet": "#5862C4",
    "cornflower": "#7C92E0",
    "ice": "#A0C6EE",
    "lavender": "#D6E0FA",
    "white": "#F2F6FF",
    "steel": "#9698AA",
    "neon": "#60B0FF",
    "green": "#4ADE80",
    "red": "#F87171",
    "amber": "#FBBF24",
    "coral": "#FB7185",
    "metal": "#5A6686",
}


class ScreenRich(Rich):
    """A Rich that does not turn the newline after a block tag into an extra <br>."""

    def to_html(self) -> str:
        html = self.build()
        parts = PRE_BLOCK.split(html)
        out: list[str] = []
        for idx, chunk in enumerate(parts):
            if idx % 2 == 1:                     # inside <pre>: keep it exactly as it is
                out.append(chunk)
            else:
                cleaned = INTER_BLOCK_NL.sub(r"\1", chunk)
                out.append(re.sub(r"\n(?![^<]*>)", "<br>", cleaned))
        return "".join(out)

    def to_msg(self) -> dict[str, Any]:
        return {"html": self.to_html(), "buttons": getattr(self, "buttons", [])}


# ------------------------------------------------------------------ icons
ICONS = icons.ICONS
_ICONS_ON = False


def use_icons(value: bool) -> None:
    global _ICONS_ON
    _ICONS_ON = bool(value)


def icons_on() -> bool:
    return _ICONS_ON


def ico(name: object, tail: str = " ") -> str:
    """Return tg-emoji markup when icon pack is active, or plain unicode / empty."""
    if not _ICONS_ON:
        return ""
    mark = icons.markup(name)
    return mark + tail if mark else ""


def glyph(name: object, tail: str = " ") -> str:
    """Return custom emoji or unicode when icons on, empty when icons off."""
    if not _ICONS_ON:
        return ""
    mark = icons.markup(name)
    if mark:
        return mark + tail
    alt = icons.unicode(name)
    return alt + tail if alt else ""


# ------------------------------------------------------------------ primitives
def esc(value: Any) -> str:
    return escape(CONTROL.sub("", str(value)), quote=True)


def code(value: Any) -> str:
    return f"<code>{esc(value)}</code>"


def bold(value: Any) -> str:
    return f'<b><span style="color: {PALETTE["lavender"]}">{esc(value)}</span></b>'


def bold_html(body: str) -> str:
    return f'<b><span style="color: {PALETTE["lavender"]}">{body}</span></b>'


def muted(value: Any) -> str:
    return f'<span style="color: {PALETTE["ice"]}">{esc(value)}</span>'


def muted_html(body: str) -> str:
    return f'<span style="color: {PALETTE["ice"]}">{body}</span>'


def chip(value: Any) -> str:
    """Bright glowing badge/chip in neon blue."""
    return f'<span style="color: {PALETTE["neon"]}"><b>{esc(value)}</b></span>'


def chip_html(body: str) -> str:
    return f'<span style="color: {PALETTE["neon"]}"><b>{body}</b></span>'


def status_chip(ok: bool, text: str, icon: str = "") -> str:
    """Coloured status badge: emerald green for active/success, vivid red for errors/offline."""
    tag = icon or ("ok" if ok else "fail")
    tone = PALETTE["green"] if ok else PALETTE["red"]
    return f'<span style="color: {tone}"><b>{ico(tag, " ")}{esc(text)}</b></span>'


def link(label: Any, url: str) -> str:
    return f'<a href="{esc(url)}">{esc(label)}</a>'


def ref_link(ref: object, repo: object = DEFAULT_REPO) -> str:
    token = str(ref or "").strip()
    if not token:
        return ""
    slug = str(repo or DEFAULT_REPO).strip()
    if not REPO_RE.match(slug):
        slug = DEFAULT_REPO
    if SHA_RE.match(token):
        return link(token[:12], f"https://github.com/{slug}/commit/{token}")
    if TAG_RE.match(token):
        return link(token, f"https://github.com/{slug}/releases/tag/{token}")
    return esc(token)


def banner(notice: str = "", error: str = "", busy: str = "") -> list[str]:
    out: list[str] = []
    if notice:
        out.append(f"<p>{status_chip(True, notice, icon='ok')}</p>")
    if error:
        out.append(quote(bold(error), "error"))
    if busy:
        out.append(quote(muted(busy), "working"))
    return out


def pre(text: Any, lang: str = "") -> str:
    raw = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    if lang:
        return f'<pre><code class="language-{esc(lang)}">{esc(raw)}</code></pre>'
    return f"<pre>{esc(raw)}</pre>"


def heading(text: str, level: int = 3, icon: str = "") -> str:
    icon_part = ico(icon, " ") if icon else ""
    return f'<h{level}>{icon_part}<span style="color: {PALETTE["white"]}">{esc(text)}</span></h{level}>'


def divider() -> str:
    return "<hr/>"


def quote(body: str, cite: str = "") -> str:
    if cite:
        return f'<blockquote><strong style="color: {PALETTE["lavender"]}">{esc(cite)}</strong>\n{body}</blockquote>'
    return f"<blockquote>{body}</blockquote>"


def bullet_list(items: Iterable[str]) -> str:
    return "<ul>" + "".join(f"<li>{item}</li>" for item in items) + "</ul>"


def numbered(items: Iterable[str]) -> str:
    return "<ol>" + "".join(f"<li>{item}</li>" for item in items) + "</ol>"


def details(title: str, body: str, open_: bool = False) -> str:
    flag = " open" if open_ else ""
    return f'<details{flag}><summary><span style="color: {PALETTE["ice"]}">{esc(title)}</span></summary>{body}</details>'


def long_payload(text: str, limit: int = 3500) -> str:
    token = str(text or "")
    if not token:
        return ""
    return pre(token[:limit])


def long_block(title: str, text: str, limit: int = 3500) -> str:
    body = long_payload(text, limit)
    if not body:
        return ""
    return details(title, body)


def status_line(connected: bool, running: bool, installed: bool) -> str:
    if not connected:
        return chip_html(ico("fail", " ") + esc("disconnected"))
    if not installed:
        return chip_html(ico("warn", " ") + esc("not installed"))
    if running:
        return chip_html(ico("ok", " ") + esc("running"))
    return chip_html(ico("stop", " ") + esc("stopped"))


# ------------------------------------------------------------------ buttons
DANGER_CALLBACK_PARTS = frozenset(
    {
        "revoke",
        "decline",
        "ban",
        "del",
        "delete",
        "remove",
        "stop",
        "down",
        "off",
    }
)


def callback_style(data: object, style: str = "") -> str:
    requested = str(style or "").strip().lower()
    if requested:
        return requested
    parts = {part.casefold() for part in str(data or "").split(":") if part}
    return "danger" if parts & DANGER_CALLBACK_PARTS else ""


class Button:
    __slots__ = ("label", "data", "style", "icon")

    def __init__(self, label: str, data: str, style: str = "", icon: str = "") -> None:
        self.label = label
        self.data = data
        self.style = callback_style(data, style)
        self.icon = icon

    def html(self) -> str:
        if len(self.data.encode("utf-8")) > MAX_CALLBACK:
            raise ValueError("callback data is too long: " + self.data)
        style = f' style="{esc(self.style)}"' if self.style else ""
        icon_part = ico(self.icon, "") if self.icon else ""
        body = f"{icon_part}{esc(self.label)}"
        return f'<tg-button type="callback_data"{style} data="{esc(self.data)}">{body}</tg-button>'


def button(label: str, data: str, style: str = "", icon: str = "") -> Button:
    return Button(label, data, style, icon)


def link_button(label: str, url: str, icon: str = "link") -> str:
    cleaned = str(url or "").strip()
    if not cleaned or not (cleaned.startswith("http://") or cleaned.startswith("https://")) or not cleaned.split("://", 1)[-1].strip("/"):
        return ""
    icon_part = ico(icon, " ") if icon else ""
    return f'<tg-button type="url" url="{esc(cleaned)}">{icon_part}{esc(label)}</tg-button>'


def copy_button(label: str, text: str, icon: str = "copy") -> str:
    icon_part = ico(icon, " ") if icon else ""
    return f'<tg-button type="copy_text" text="{esc(text)}">{icon_part}{esc(label)}</tg-button>'


def copy_row(label: str, text: str, icon: str = "copy") -> str:
    token = str(text or "")
    if not token or len(token) > 256:
        return ""
    return row(copy_button(label, token, icon))


def inline_button(label: str, query: str, style: str = "", icon: str = "") -> str:
    """A button that opens the message field with `query` already in it — the OBHOD way to ask for a value.

    The owner types the value there, sees it as a live result and taps it; no /command, no stray reply to guess at.
    """
    attr = f' style="{esc(style)}"' if style else ""
    icon_part = ico(icon, " ") if icon else ""
    return f'<tg-button type="switch_inline_query_current_chat"{attr} query="{esc(query)}">{icon_part}{esc(label)}</tg-button>'


def input_row(label: str, ident: str, ctx: object = "-", icon: str = "tag") -> str:
    """One button for a field: the inline field, plus a list button when the field has a few usual values."""
    from . import inline

    buttons: list[str] = [inline_button(label, inline.prefill(ident, ctx), icon=icon)]
    if inline.has_options(ident):
        buttons.append(inline_button("select", inline.list_query(ident, ctx), icon="compass"))
    return row(*buttons)


def row(*buttons: "Button | str", align: str = "left") -> str:
    flat: list[Any] = []
    for item in buttons:
        if isinstance(item, (list, tuple)):
            flat.extend(item)
        else:
            flat.append(item)
    inner = "".join(b.html() if isinstance(b, Button) else b for b in flat if b)
    if not inner:
        return ""
    return f'<tg-button-row align="{esc(align)}">{inner}</tg-button-row>'


def rows(items: Iterable[str]) -> str:
    return "".join(item for item in items if item)


# ------------------------------------------------------------------ screen
def screen(
    title: str,
    subtitle: str = "",
    blocks: Iterable[str] = (),
    buttons: Iterable[str] = (),
    footer: str = "",
    icon: str = "",
) -> Rich:
    root = ScreenRich()
    icon_part = ico(icon, " ") if icon else ""
    root.add(f'<h2>{icon_part}<span style="color: {PALETTE["white"]}">{esc(title)}</span></h2>')
    if subtitle:
        root.add(f"<p>{subtitle}</p>")
    for block in blocks:
        if block:
            root.add(block)
    button_html = [item for item in buttons if item]
    if button_html:
        root.add(divider())
        for item in button_html:
            root.add(item)
    if footer:
        root.add(f"<footer>{footer}</footer>")
    return root


def table(pairs: Iterable[Any], headers: tuple[str, str] | None = None) -> str:
    lines: list[str] = []
    if headers:
        lines.append(f'<b><span style="color: {PALETTE["cornflower"]}">{esc(headers[0])} · {esc(headers[1])}</span></b>')
    for item in pairs:
        if isinstance(item, (list, tuple)):
            values = list(item)
            icon = str(values[0] or "") if len(values) >= 3 else ""
            key = str(values[1]) if len(values) >= 3 else str(values[0])
            value = values[2] if len(values) >= 3 else values[1]
        else:
            icon, key, value = "", str(item), ""
        icon_part = ico(icon, " ") if icon else ""
        if value is not None and str(value) != "":
            lines.append(f'{icon_part}<b><span style="color: {PALETTE["lavender"]}">{esc(key)}:</span></b> {value}')
        else:
            lines.append(f'{icon_part}<b><span style="color: {PALETTE["lavender"]}">{esc(key)}</span></b>')
    return f'<p>{"<br>".join(lines)}</p>'


def facts(pairs: Iterable[Any], icon: str = "") -> str:
    """Two-column facts: what it is, and what it says. The everyday building block of a MSE screen."""
    rows_data = []
    for item in pairs:
        if isinstance(item, (list, tuple)):
            vals = list(item)
            if len(vals) >= 3:
                rows_data.append((vals[0], vals[1], vals[2]))
            elif len(vals) == 2:
                rows_data.append((icon, vals[0], vals[1]))
            elif len(vals) == 1:
                rows_data.append((icon, vals[0], ""))
        else:
            rows_data.append((icon, str(item), ""))
    return table(rows_data)


def count_buttons(html: str) -> int:
    return html.count("<tg-button ")


def validate(html: str) -> None:
    total = count_buttons(html)
    if total > MAX_BUTTONS:
        raise ValueError(f"too many buttons: {total}")


def validate_buttons(html: str) -> None:
    validate(html)


def big(label: str, data: str, style: str = "", icon: str = "") -> str:
    return row(button(label, data, style, icon), align="left")
