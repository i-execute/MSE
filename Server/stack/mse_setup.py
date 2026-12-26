from __future__ import annotations

import atexit
import fcntl
import http.client
import ipaddress
import io
import json
import math
import os
import re
import select
import shlex
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import unicodedata
from contextlib import contextmanager, redirect_stdout
from pathlib import Path

OK = "ok"
BAD = "bad"
WARN = "warn"
INFO = "info"
DEFAULT_PREFIX = "/opt/mse"
DEFAULT_STATE = "/var/lib/mse"
DEFAULT_ENV = "/etc/mse/mse.env"
MAX_WIDTH = 90
MAX_CONFIG_BYTES = 1 << 20
MAX_FIELD_BYTES = 2048
ESC_TIMEOUT = 0.15
SEQ_TIMEOUT = 0.25
CRLF_TIMEOUT = 0.015
SECRET_ENV = ("BOT_TOKEN", "API_HASH", "TAILSCALE_KEY")
TOKEN_RE = re.compile(r"^[0-9]{5,}:[A-Za-z0-9_-]{30,}$")
HASH_RE = re.compile(r"^[0-9a-fA-F]{32}$")
TSKEY_RE = re.compile(r"^tskey-auth-[A-Za-z0-9_-]{10,}$")
ANSI_RE = re.compile("\033\\[[0-9;?]*[A-Za-z]")
SGR_PART_RE = re.compile("(\033\\[[0-9;?]*[A-Za-z])")


def glyph(code: str) -> str:
    return chr(int(code, 16))


class g:
    tl = glyph("256d")
    tr = glyph("256e")
    bl = glyph("2570")
    br = glyph("256f")
    ml = glyph("251c")
    mr = glyph("2524")
    h = glyph("2500")
    v = glyph("2502")
    rail = glyph("2503")
    dash = glyph("2504")
    dot_on = glyph("25c6")
    radio_on = glyph("25c9")
    check = glyph("2714")
    cross = glyph("2716")
    tri = glyph("25b2")
    arrow = glyph("276f")
    ring = glyph("25cb")
    fill = glyph("25cf")
    up = glyph("2191")
    down = glyph("2193")
    half = glyph("00b7")
    dots = glyph("2026")


class theme:
    reset = "\033[0m"
    bold = "1"
    frame = "38;5;244"
    frame_active = "38;5;246"
    frame_dim = "38;5;241"
    title = "1;39"
    subtitle = "39"
    accent = "1;39"
    good = "1;39"
    warn = "1;39"
    bad = "1;39"
    muted = "39"
    subtle = "38;5;245"
    text = "39"
    bright = "1;39"
    chip = "48;5;236;38;5;253"
    keycap = "1;48;5;237;38;5;255"
    badge_ok = "1;48;5;238;38;5;255"
    badge_warn = "1;48;5;250;38;5;232"
    badge_bad = "1;48;5;255;38;5;232"
    badge_info = "48;5;236;38;5;253"
    row_focus = "48;5;236;38;5;255"
    key = "39"
    cursor = "1;38;5;255"


def color_enabled() -> bool:
    if os.environ.get("NO_COLOR"):
        return False
    if os.environ.get("MSE_NO_UI") == "1":
        return False
    if os.environ.get("MSE_FORCE_COLOR", "") == "1":
        return True
    if os.environ.get("TERM", "") in {"dumb", ""} and not os.environ.get("COLORTERM"):
        return False
    try:
        return sys.stdout.isatty()
    except Exception:
        return False


COLOR = color_enabled()
_SAVED_ATTRS: list[tuple[int, list]] = []
_CURSOR_HIDDEN = False
_RESIZED = False
_RESIZE_SERIAL = 0
_SCREEN_UI = False
_ALT_SCREEN = False
_BRAND_LINES: list[str] = []
_OUTPUT_EPOCH = 0
_REVIEWED_EPOCH = 0


def restore_control(seq: str) -> None:
    try:
        flush(seq)
    except (OSError, ValueError):
        pass


class TerminalClosed(BaseException):
    def __init__(self, signum: int) -> None:
        self.code = 128 + signum


def _on_termination(signum: int, _frame: object) -> None:
    raise TerminalClosed(signum)


def leave_screen() -> None:
    global _ALT_SCREEN
    if _ALT_SCREEN:
        _ALT_SCREEN = False
        restore_control("\033[?1049l")


def _on_winch(_signum: int, _frame: object) -> None:
    global _RESIZED, _RESIZE_SERIAL
    _RESIZED = True
    _RESIZE_SERIAL += 1


def restore_terminal() -> None:
    global _CURSOR_HIDDEN
    leave_screen()
    try:
        import termios

        while _SAVED_ATTRS:
            fd, attrs = _SAVED_ATTRS.pop()
            try:
                termios.tcsetattr(fd, termios.TCSADRAIN, attrs)
            except (OSError, termios.error):
                pass
    except ImportError:
        _SAVED_ATTRS.clear()
    if _CURSOR_HIDDEN:
        try:
            sys.stdout.write("\033[?25h")
            sys.stdout.flush()
        except Exception:
            pass
        _CURSOR_HIDDEN = False


atexit.register(restore_terminal)


def hide_cursor() -> None:
    global _CURSOR_HIDDEN
    if COLOR and not _CURSOR_HIDDEN:
        _CURSOR_HIDDEN = True
        flush("\033[?25l")


def show_cursor() -> None:
    global _CURSOR_HIDDEN
    if _CURSOR_HIDDEN:
        _CURSOR_HIDDEN = False
        restore_control("\033[?25h")


def paint(text: str, *codes: str) -> str:
    if not COLOR or not codes:
        return str(text)
    return "".join("\033[%sm" % code for code in codes if code) + str(text) + theme.reset


def keycap(label: str, action: str) -> str:
    if not COLOR:
        return "[%s] %s" % (label, action)
    return paint(" " + label + " ", theme.keycap) + " " + paint(action, theme.muted)


def pill(label: str, style: str = theme.badge_info) -> str:
    if not COLOR:
        return "[%s]" % label
    return paint(" " + label + " ", style)


def glyph_width(char: str) -> int:
    if unicodedata.category(char) in ("Mn", "Me", "Cf"):
        return 0
    return 2 if unicodedata.east_asian_width(char) in ("W", "F") else 1


def vlen(text: str) -> int:
    return sum(glyph_width(ch) for ch in ANSI_RE.sub("", str(text)))


def term_size() -> tuple[int, int]:
    for candidate in (sys.stdout, sys.stderr, sys.stdin):
        try:
            fd = candidate.fileno()
            if os.isatty(fd):
                sz = os.get_terminal_size(fd)
                if sz.columns > 0 and sz.lines > 0:
                    return int(sz.columns), int(sz.lines)
        except Exception:
            continue
    try:
        tty_fd = os.open("/dev/tty", os.O_RDONLY | getattr(os, "O_NOCTTY", 0))
        try:
            sz = os.get_terminal_size(tty_fd)
            if sz.columns > 0 and sz.lines > 0:
                return int(sz.columns), int(sz.lines)
        finally:
            os.close(tty_fd)
    except Exception:
        pass
    try:
        size = shutil.get_terminal_size(fallback=(88, 28))
        return int(size.columns), int(size.lines)
    except Exception:
        return 88, 28


def width() -> int:
    columns, _rows = term_size()
    return max(1, min(columns - 2, MAX_WIDTH))


def clip(text: str, limit: int) -> str:
    raw = str(text)
    if limit <= 0:
        return ""
    if vlen(raw) <= limit:
        return raw
    parts = SGR_PART_RE.split(raw)
    out = []
    used = 0
    for part in parts:
        if SGR_PART_RE.fullmatch(part):
            out.append(part)
            continue
        for char in part:
            cells = glyph_width(char)
            if used + cells > limit - 1:
                return "".join(out) + g.dots + (theme.reset if "\033" in raw else "")
            out.append(char)
            used += cells
    return "".join(out)


def wrap(text: str, limit: int) -> list[str]:
    limit = max(8, limit)
    words = str(text).split(" ")
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = word if not current else current + " " + word
        if vlen(candidate) <= limit:
            current = candidate
            continue
        if current:
            lines.append(current)
        plain = ANSI_RE.sub("", word)
        if vlen(plain) <= limit:
            current = word
            continue
        chunk = ""
        cells = 0
        for char in plain:
            amount = glyph_width(char)
            if cells + amount > limit:
                lines.append(chunk)
                chunk, cells = "", 0
            chunk += char
            cells += amount
        current = chunk
    if current:
        lines.append(current)
    return lines or [""]


def pad(text: str, limit: int) -> str:
    extra = limit - vlen(text)
    return text + " " * max(0, extra)


def mask_secret(name: str, value: str) -> str:
    return "******" if value else ""


ASCII_UI = str.maketrans({
    g.tl: "+", g.tr: "+", g.bl: "+", g.br: "+", g.ml: "+", g.mr: "+",
    g.h: "-", g.v: "|", g.rail: "|", g.dash: "-", g.dot_on: "*", g.radio_on: "*",
    g.check: "+", g.cross: "x", g.tri: "!", g.arrow: ">", g.ring: "o", g.fill: "*",
    g.up: "^", g.down: "v", g.half: ".", g.dots: ".",
})


def emit_terminal(text: str) -> None:
    try:
        sys.stdout.write(text)
    except UnicodeEncodeError:
        charset = sys.stdout.encoding or "ascii"
        rendered = text.translate(ASCII_UI)
        try:
            sys.stdout.write(rendered)
        except UnicodeEncodeError:
            parts = []
            for ch in rendered:
                try:
                    ch.encode(charset)
                    parts.append(ch)
                except UnicodeEncodeError:
                    parts.append("?" * glyph_width(ch))
            sys.stdout.write("".join(parts))


def write(text: str = "") -> None:
    global _OUTPUT_EPOCH
    if _SCREEN_UI and text.strip() and not _ALT_SCREEN:
        _OUTPUT_EPOCH += 1
    emit_terminal(text + "\n")
    sys.stdout.flush()


def flush(text: str) -> None:
    emit_terminal(text)
    sys.stdout.flush()


def frame_top(title: str, limit: int, tone: str = theme.frame, right_note: str = "") -> str:
    if limit < 6:
        return clip(title, limit)
    title_width = limit - 5
    right_part = ""
    if right_note:
        available = title_width - min(title_width, vlen(title)) - 3
        if available >= vlen(right_note):
            right_part = " " + right_note + " " + paint(g.h, tone)
    label = clip(title, max(1, title_width - vlen(right_part)))
    shown = label if "\033[" in label else paint(label, theme.title)
    body = paint(g.h, tone) + " " + shown + " "
    rest = limit - 2 - vlen(body) - vlen(right_part)
    return paint(g.tl, tone) + body + paint(g.h * max(0, rest), tone) + right_part + paint(g.tr, tone)


def frame_rule(limit: int, tone: str = theme.frame, dashed: bool = True) -> str:
    if limit < 2:
        return clip(g.h, limit)
    fill = g.dash if dashed else g.h
    mid_tone = theme.frame_dim if dashed else tone
    return paint(g.ml, tone) + paint(fill * max(0, limit - 2), mid_tone) + paint(g.mr, tone)


def frame_bottom(limit: int, tone: str = theme.frame) -> str:
    return paint(clip(g.bl + g.h * max(0, limit - 2) + g.br, limit), tone)


def frame_line(body: str, limit: int, tone: str = theme.frame, bg: str = "") -> str:
    if limit < 6:
        return clip(body, limit)
    inner = limit - 4
    clipped = clip(body, inner)
    spaces = " " * max(0, inner - vlen(clipped))
    cell = clipped + spaces
    if bg and COLOR:
        cell = "\033[%sm" % bg + cell.replace(theme.reset, theme.reset + "\033[%sm" % bg) + theme.reset
    return paint(g.v, tone) + " " + cell + " " + paint(g.v, tone)


def frame_lines(body: str, limit: int, tone: str = theme.frame) -> list[str]:
    available = max(1, limit - 4)
    if vlen(body) <= available:
        return [frame_line(body, limit, tone)]
    leading = len(body) - len(body.lstrip(" "))
    leading = min(leading, max(0, available - 8))
    return [frame_line(" " * leading + item, limit, tone)
            for item in wrap(body[leading:], available - leading)]


def panel(title: str, rows: list[str], limit: int = 0, tone: str = theme.frame, right_note: str = "") -> None:
    limit = limit or width()
    out = ["", frame_top(title, limit, tone, right_note), frame_line("", limit, tone)]
    for row in rows:
        out.extend(frame_lines(row, limit, tone))
    out.append(frame_line("", limit, tone))
    out.append(frame_bottom(limit, tone))
    write("\n".join(out))


def fact(label: str, value: str, note: str = "") -> str:
    tail = paint("  " + note, theme.muted) if note else ""
    return paint(pad(label.strip(), 13), theme.key) + " " + paint(value, theme.text) + tail


def mark(kind: str) -> str:
    if kind == OK:
        return paint(g.check, theme.good, theme.bold)
    if kind == WARN:
        return paint(g.tri, theme.warn, theme.bold)
    if kind == BAD:
        return paint(g.cross, theme.bad, theme.bold)
    return paint(g.ring, theme.muted)


def section(number: int, title: str, rows: list[str], tone: str = theme.frame, note: str = "") -> None:
    limit = width()
    head = paint("%d" % number, theme.accent, theme.bold) + paint(" " + g.half + " ", theme.muted) + paint(title, theme.title)
    right_note = paint(note, theme.muted) if note else ""
    panel(head, rows, limit, tone, right_note)


def fd_is_tty(fd: int) -> bool:
    try:
        return os.isatty(fd)
    except OSError:
        return False


def has_tty() -> bool:
    if sys.stdin.isatty():
        return True
    try:
        fd = os.open("/dev/tty", os.O_RDONLY | getattr(os, "O_NOCTTY", 0))
        os.close(fd)
        return True
    except OSError:
        return False


def open_tty_fd() -> tuple[int | None, bool]:
    try:
        if sys.stdin.isatty():
            return sys.stdin.fileno(), False
    except (OSError, ValueError, AttributeError):
        pass
    try:
        fd = os.open("/dev/tty", os.O_RDONLY | getattr(os, "O_NOCTTY", 0))
        if os.isatty(fd):
            return fd, True
        os.close(fd)
    except OSError:
        pass
    return None, False


def tty_stream():
    fd, owned = open_tty_fd()
    if fd is None:
        return None
    return os.fdopen(fd, "rb", buffering=0) if owned else sys.stdin


@contextmanager
def input_stream():
    stream = tty_stream()
    try:
        yield stream
    finally:
        if stream is not None and stream is not sys.stdin:
            stream.close()


class TerminalInputError(Exception):
    pass


class CbreakSession:
    def __init__(self, fd: int, cursor_visible: bool = False) -> None:
        self.fd = fd
        self.cursor_visible = cursor_visible
        self.old: list | None = None

    def __enter__(self) -> "CbreakSession":
        if not fd_is_tty(self.fd):
            return self
        try:
            import termios

            self.old = termios.tcgetattr(self.fd)
            attrs = termios.tcgetattr(self.fd)
            attrs[0] = attrs[0] & ~(termios.IXON | termios.IXOFF)
            attrs[0] = attrs[0] | termios.ICRNL
            attrs[3] = attrs[3] & ~(termios.ICANON | termios.ECHO | termios.IEXTEN)
            attrs[3] = attrs[3] | termios.ISIG
            attrs[6][termios.VMIN] = 1
            attrs[6][termios.VTIME] = 0
            termios.tcsetattr(self.fd, termios.TCSANOW, attrs)
            _SAVED_ATTRS.append((self.fd, self.old))
        except Exception as exc:
            self.old = None
            raise TerminalInputError from exc
        if self.cursor_visible:
            show_cursor()
        else:
            hide_cursor()
        return self

    def __exit__(self, *args) -> None:
        leave_screen()
        if self.old is not None:
            try:
                import termios

                termios.tcsetattr(self.fd, termios.TCSADRAIN, self.old)
            except Exception:
                pass
            if _SAVED_ATTRS and _SAVED_ATTRS[-1][0] == self.fd:
                _SAVED_ATTRS.pop()
            self.old = None
        show_cursor()


@contextmanager
def echo_guard(fd: int, enabled: bool = True):
    if not enabled:
        yield
        return
    import termios
    try:
        old = termios.tcgetattr(fd)
        masked = termios.tcgetattr(fd)
        masked[3] &= ~(termios.ECHO | termios.ECHONL)
        termios.tcsetattr(fd, termios.TCSANOW, masked)
        _SAVED_ATTRS.append((fd, old))
    except (OSError, termios.error) as exc:
        raise TerminalInputError from exc
    try:
        yield
    finally:
        try:
            termios.tcsetattr(fd, termios.TCSADRAIN, old)
        except (OSError, termios.error):
            pass
        if _SAVED_ATTRS and _SAVED_ATTRS[-1][0] == fd:
            _SAVED_ATTRS.pop()


def prompt_line(fd: int, prompt: str, *, hidden: bool = False, limit: int = MAX_FIELD_BYTES) -> str | None:
    with echo_guard(fd, hidden):
        try:
            flush(prompt)
            data = bytearray()
            overflow = False
            while True:
                char = os.read(fd, 1)
                if not char or char == b"\x04":
                    return None
                if char in (b"\r", b"\n"):
                    if overflow:
                        raise ValueError("Value is too long.")
                    try:
                        return data.decode("utf-8").strip()
                    except UnicodeDecodeError as exc:
                        raise ValueError("Text must be valid UTF-8.") from exc
                if len(data) < limit:
                    data.extend(char)
                else:
                    overflow = True
        finally:
            if hidden:
                restore_control("\n")


class KeyReader:
    def __init__(self, fd: int, read_fn=None, wait_fn=None) -> None:
        self.fd = fd
        self.buf = bytearray()
        self.pasted = ""
        self._custom_io = read_fn is not None or wait_fn is not None
        self._read = read_fn or (lambda n: os.read(self.fd, n))
        self._wait = wait_fn or self._default_wait

    def _default_wait(self, timeout: float) -> bool:
        try:
            ready, _, _ = select.select([self.fd], [], [], max(0.0, timeout))
            return bool(ready)
        except Exception:
            return False

    def _fill(self, timeout: float | None = None) -> bool:
        if timeout is None and not self._custom_io:
            while True:
                if _RESIZED:
                    return False
                if self._wait(0.25):
                    break
        elif timeout is not None and not self._wait(timeout):
            return False
        try:
            chunk = self._read(64)
        except InterruptedError:
            return False
        except OSError:
            return False
        if not chunk:
            return False
        self.buf.extend(chunk)
        return True

    def has_buffered(self) -> bool:
        if self.buf:
            return True
        return self._fill(0.0)

    def _parse_csi(self) -> str:
        idx = 2
        while True:
            while idx < len(self.buf):
                byte = self.buf[idx]
                if 0x40 <= byte <= 7 * 16 + 14:
                    seq = bytes(self.buf[2 : idx + 1])
                    del self.buf[: idx + 1]
                    return self._map_csi(seq)
                if byte < 0x20 or byte > 0x3F:
                    del self.buf[:idx]
                    return "noop"
                idx += 1
            if len(self.buf) > 20 or not self._fill(SEQ_TIMEOUT):
                del self.buf[: min(len(self.buf), max(2, idx))]
                return "noop"

    def _map_csi(self, seq: bytes) -> str:
        if not seq:
            return "noop"
        final = chr(seq[-1])
        params = seq[:-1].decode("ascii", errors="ignore")
        if final == "A":
            return "up"
        if final == "B":
            return "down"
        if final == "C":
            return "right"
        if final == "D":
            return "left"
        if final == "H":
            return "home"
        if final == "F":
            return "end"
        if final == "Z":
            return "shift_tab"
        if final == "~":
            if params == "200":
                return self._paste()
            first_num = params.split(";", 1)[0]
            if first_num in ("1", "7"):
                return "home"
            if first_num in ("4", "8"):
                return "end"
            if first_num == "3":
                return "delete"
            if first_num == "5":
                return "pgup"
            if first_num == "6":
                return "pgdn"
        return "noop"

    def _paste(self) -> str:
        global _RESIZED
        end = b"\x1b[201~"
        data = bytearray()
        self.pasted = ""
        oversized = False
        while True:
            pos = self.buf.find(end)
            take = pos if pos >= 0 else max(0, len(self.buf) - len(end) + 1)
            if not oversized:
                if len(data) + take > MAX_FIELD_BYTES + 2:
                    oversized = True
                    data.clear()
                else:
                    data.extend(self.buf[:take])
            del self.buf[:take]
            if pos >= 0:
                del self.buf[:len(end)]
                break
            if not self._fill(None):
                if _RESIZED:
                    _RESIZED = False
                    continue
                self.buf.clear()
                return "eof"
        if oversized:
            return "invalid_paste"
        raw = bytes(data)
        raw = raw[:-2] if raw.endswith(b"\r\n") else raw[:-1] if raw.endswith((b"\n", b"\r")) else raw
        try:
            value = raw.decode("utf-8")
        except UnicodeDecodeError:
            return "invalid_paste"
        if len(raw) > MAX_FIELD_BYTES or visible_text(value) != value:
            return "invalid_paste"
        self.pasted = value
        return "paste"

    def _parse_ss3(self) -> str:
        if len(self.buf) < 3 and not self._fill(SEQ_TIMEOUT):
            del self.buf[:2]
            return "noop"
        if len(self.buf) < 3:
            del self.buf[:]
            return "noop"
        final = chr(self.buf[2])
        del self.buf[:3]
        mapping = {"A": "up", "B": "down", "C": "right", "D": "left", "H": "home", "F": "end", "M": "enter"}
        return mapping.get(final, "noop")

    def _parse_utf8(self, first: int) -> str:
        needed = 1
        if (first & 0xE0) == 0xC0:
            needed = 2
        elif (first & 0xF0) == 0xE0:
            needed = 3
        elif (first & 0xF8) == 0xF0:
            needed = 4
        while len(self.buf) < needed:
            if not self._fill(0.05):
                break
        take = min(len(self.buf), needed)
        raw = bytes(self.buf[:take])
        del self.buf[:take]
        return raw.decode("utf-8", errors="ignore") or "noop"

    def read(self) -> str:
        global _RESIZED
        if not self.buf:
            if _RESIZED:
                _RESIZED = False
                return "resize"
            if not self._fill(None):
                if _RESIZED:
                    _RESIZED = False
                    return "resize"
                return "eof"
        first = self.buf[0]
        if first == 0x03:
            del self.buf[:1]
            raise KeyboardInterrupt
        if first == 0x04:
            del self.buf[:1]
            return "eof"
        if first in (0x0D, 0x0A):
            del self.buf[:1]
            if first == 0x0D:
                if self.buf and self.buf[0] == 0x0A:
                    del self.buf[:1]
                elif not self.buf and self._fill(CRLF_TIMEOUT) and self.buf and self.buf[0] == 0x0A:
                    del self.buf[:1]
            return "enter"
        if first == 0x20:
            del self.buf[:1]
            return "space"
        if first == 0x09:
            del self.buf[:1]
            return "tab"
        if first in (0x7F, 0x08):
            del self.buf[:1]
            return "backspace"
        if first == 0x15:
            del self.buf[:1]
            return "ctrl_u"
        if first == 0x17:
            del self.buf[:1]
            return "ctrl_w"
        if first == 0x1B:
            if len(self.buf) == 1:
                self._fill(ESC_TIMEOUT)
            if len(self.buf) == 1:
                del self.buf[:1]
                return "esc"
            if self.buf[1] == 0x1B:
                if len(self.buf) == 2:
                    self._fill(ESC_TIMEOUT)
                if len(self.buf) > 2 and self.buf[2] in (0x5B, 0x4F):
                    del self.buf[:1]
                else:
                    del self.buf[:2]
                    return "esc"
            nxt = self.buf[1]
            if nxt == 0x5B:
                return self._parse_csi()
            if nxt == 0x4F:
                return self._parse_ss3()
            del self.buf[:2]
            return "esc"
        if first < 0x20:
            del self.buf[:1]
            return "noop"
        if first >= 0x80:
            return self._parse_utf8(first)
        del self.buf[:1]
        return chr(first)


def read_key(stream) -> str:
    fd = stream.fileno()
    with CbreakSession(fd, cursor_visible=False):
        return KeyReader(fd).read()


class LiveBox:
    def __init__(self) -> None:
        self.lines_drawn = 0
        self.last_frame: tuple[str, ...] = ()
        self.last_geometry = None

    def render(self, lines: list[str], *, incremental: bool = False) -> None:
        global _ALT_SCREEN
        if _SCREEN_UI:
            if not _ALT_SCREEN:
                flush("\033[?1049h\033[?25l")
                _ALT_SCREEN = True
                self.last_geometry = None
            cols, rows = term_size()
            brand = _BRAND_LINES if all(vlen(line) < cols for line in _BRAND_LINES) else []
            if not brand or len(brand) + len(lines) + 1 > rows:
                brand = [paint("MSE", theme.title) + "  " + paint("Server setup", theme.muted)] if cols >= 18 else []
            if brand and len(brand) + len(lines) + 1 <= rows:
                lines = [*brand, "", *lines]
            frame = tuple(lines[:max(1, rows)])
            geometry = cols, rows, _RESIZE_SERIAL
            if incremental and self.last_geometry == geometry:
                repaint = [f"\033[{idx + 1};1H\033[2K" + line for idx, line in enumerate(frame)
                           if idx >= len(self.last_frame) or line != self.last_frame[idx]]
                if len(frame) < len(self.last_frame):
                    repaint.append(f"\033[{len(frame) + 1};1H\033[J")
                if repaint:
                    flush("".join(repaint))
            else:
                body = "\r\n".join("\033[2K" + line for line in frame)
                flush("\033[H" + body + "\033[J")
            self.last_frame, self.last_geometry = frame, geometry
            return
        buf: list[str] = []
        if self.lines_drawn:
            buf.append("\r" + ("\033[%dA" % (self.lines_drawn - 1) if self.lines_drawn > 1 else "") + "\033[J")
        for idx, line in enumerate(lines):
            if idx > 0:
                buf.append("\n")
            buf.append("\r\033[2K" + line)
        flush("".join(buf))
        self.lines_drawn = len(lines)

    def finalize(self, lines: list[str] | None = None) -> None:
        if _SCREEN_UI:
            leave_screen()
            return
        if lines is not None:
            self.render(lines)
        write("")
        self.lines_drawn = 0


def review_output(*, confirm: bool = False) -> bool:
    global _REVIEWED_EPOCH
    if not _SCREEN_UI:
        return True
    fd, owned = open_tty_fd()
    if fd is None:
        return False
    try:
        prompt = "Enter to review removal options; Esc cancels." if confirm else "Press Enter to return to the menu."
        flush("\r\n" + paint(prompt, theme.title) + " ")
        with CbreakSession(fd):
            reader = KeyReader(fd)
            while True:
                key = reader.read()
                if key in ("paste", "invalid_paste"):
                    reader.pasted = ""
                    continue
                if key == "enter":
                    return True
                if key in ("esc", "q", "eof"):
                    return False
    finally:
        if owned:
            os.close(fd)
        write("")
        _REVIEWED_EPOCH = _OUTPUT_EPOCH


class Spinner:
    def __init__(self, message: str) -> None:
        self.message = message
        self.stop = threading.Event()
        self.thread: threading.Thread | None = None
        self.result: tuple[str, str] = (INFO, "")
        self.frames = [
            glyph("280b"),
            glyph("2819"),
            glyph("2839"),
            glyph("2838"),
            glyph("283c"),
            glyph("2834"),
            glyph("2826"),
            glyph("2827"),
        ]
        self.plain = not COLOR or not has_tty()

    def __enter__(self) -> "Spinner":
        if self.plain:
            return self
        hide_cursor()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()
        return self

    def run(self) -> None:
        index = 0
        while not self.stop.is_set():
            frame = self.frames[index % len(self.frames)]
            flush("\r  " + paint(frame, theme.accent, theme.bold) + " " + paint(self.message, theme.text) + "   ")
            index += 1
            time.sleep(0.08)

    def close(self, kind: str, note: str = "", quiet: bool = False) -> None:
        self.result = (kind, note)
        if self.thread is not None:
            self.stop.set()
            self.thread.join(timeout=0.4)
            self.thread = None
            flush("\r\033[2K")
        show_cursor()
        if quiet:
            return
        write("  " + mark(kind) + " " + pad(paint(self.message, theme.text), 26) + " " + paint(note, theme.muted))

    def __exit__(self, *args) -> None:
        if self.thread is not None:
            self.close(BAD if args and args[0] is not None else OK)


def next_interactive_key(reader: KeyReader | None, stream) -> str:
    if reader is not None:
        return reader.read()
    return read_key(stream)


class RadioOption:
    def __init__(self, key: str, label: str, description: str = "", tag: str = "") -> None:
        self.key = key
        self.label = label
        self.description = description
        self.tag = tag


def shortcut_lines(items: list[tuple[str, str]], limit: int) -> list[str]:
    groups = [keycap(key, action) if limit >= 52 else paint(key, theme.bold) + " " + action
              for key, action in items]
    lines: list[str] = []
    line = ""
    for group in groups:
        if line and vlen(line + "  " + group) > limit:
            lines.append(line)
            line = ""
        line = line + "  " + group if line else group
    return lines + ([line] if line else [])


def interactive_frame(title: str, step_note: str, options: list[str], index: int, subtitle: str,
                      detail: str, shortcuts: list[tuple[str, str]], tone: str, error: bool = False) -> list[str]:
    limit = width()
    height = max(1, term_size()[1])
    top = frame_top(title, limit, tone, step_note)
    if not options:
        return [top]
    selected = max(0, min(index, len(options) - 1))
    if height < 4:
        return ([options[selected]] if height == 1 else [top, options[selected]]) + ([frame_bottom(limit, tone)] if height == 3 else [])
    inner = max(1, limit - 4)
    keys = [frame_line(line, limit, tone) for line in shortcut_lines(shortcuts, inner)]
    intro = [frame_line(paint(line, theme.subtitle), limit, tone) for line in wrap(subtitle, inner)] if subtitle else []
    desc = []
    if detail:
        prefix = g.cross if error else g.rail
        for pos, line in enumerate(wrap(detail, max(1, inner - 2))):
            desc.append(frame_line((paint(prefix, theme.bad if error else theme.subtle) if pos == 0 else " ") +
                                   " " + paint(line, theme.text), limit, tone))
    def assemble(intro_lines, choice_lines, desc_lines, key_lines):
        out = [top]
        if intro_lines:
            out.extend(intro_lines)
            out.append(frame_rule(limit, tone))
        out.extend(choice_lines)
        if desc_lines:
            out.append(frame_rule(limit, tone))
            out.extend(desc_lines)
        if key_lines:
            out.append(frame_rule(limit, tone, dashed=False))
            out.extend(key_lines)
        out.append(frame_bottom(limit, tone))
        return out
    full = assemble(intro, options, desc, keys)
    if len(full) <= height:
        return full
    if len(assemble([], options, desc, keys)) <= height:
        return assemble([], options, desc, keys)
    available = height - 2
    if len(keys) + 2 >= available:
        compact = "  ".join(f"{key} {action}" for key, action in shortcuts if key in ("Enter", "Esc"))
        keys = [frame_line(compact, limit, tone)] if compact and available >= 3 else []
    available -= 1 + len(keys) if keys else 0
    desc_count = min(len(desc), max(0, available - (2 if error else len(options) + 1)))
    available -= 1 + desc_count if desc_count else 0
    count = min(len(options), max(1, available))
    start = max(0, min(selected - count // 2, len(options) - count))
    return assemble([], options[start:start + count], desc[:desc_count], keys)


class Menu:
    def __init__(self, title: str, options: list[str] | list[RadioOption], hint: str = "", subtitle: str = "", step_note: str = "", cancel_label: str = "back") -> None:
        self.title = title
        self.items: list[RadioOption] = [
            opt if isinstance(opt, RadioOption) else RadioOption(str(i), str(opt))
            for i, opt in enumerate(options)
        ]
        self.options = [item.label for item in self.items]
        self.index = 0
        self.selected = 0
        self.subtitle = subtitle
        self.step_note = step_note
        self.hint = hint or "Type a number and press Enter."
        self.cancel_label = cancel_label

    def fallback(self, default: int = 0) -> int:
        rows = []
        if self.subtitle:
            rows.append(paint(self.subtitle, theme.muted))
        rows.append(paint(self.hint, theme.muted))
        rows.append("")
        for number, item in enumerate(self.items):
            prefix = "*" if number == default else " "
            rows.append(paint("%s %d. %s" % (prefix, number + 1, item.label), theme.text))
        panel(self.title, rows)
        fd, owned = open_tty_fd()
        if fd is None:
            return -1
        try:
            while True:
                try:
                    raw = prompt_line(fd, "  Number, Enter for default, or q to go back: ", limit=64)
                except ValueError:
                    write("Choose a listed number or q.")
                    continue
                except OSError:
                    return -1
                if raw is None:
                    return -1
                raw = raw.lower()
                if not raw:
                    return default
                if raw in ("q", "b", "back", "exit", "0", "\x1b"):
                    return -1
                if raw.isascii() and raw.isdigit() and 1 <= int(raw) <= len(self.items):
                    return int(raw) - 1
                write("Choose a listed number or q.")
        finally:
            if owned:
                os.close(fd)

    def _draw_lines(self) -> list[str]:
        limit = width()
        options = []
        for number, item in enumerate(self.items):
            focused = number == self.index
            pointer = paint(g.arrow, theme.cursor) if focused else " "
            label = str(number + 1) + ". " + item.label
            row = pointer + " " + (paint(label, theme.bold) if focused else paint(label, theme.text))
            if item.tag:
                row += "  " + pill(item.tag, theme.badge_bad if item.tag in ("danger", "destructive") else theme.chip)
            options.append(frame_line(row, limit, theme.frame_active, bg=theme.row_focus if focused else ""))
        current = self.items[self.index] if self.items else None
        return interactive_frame(self.title, self.step_note, options, self.index, self.subtitle,
                                 current.description if current else "", [(g.up + g.down, "move"), ("Enter", "OK"), ("Esc", self.cancel_label)],
                                 theme.frame_active)

    def _compact_summary(self, cancelled: bool) -> list[str]:
        limit = width()
        if cancelled:
            tone = theme.warn
            body = mark(WARN) + " " + paint("cancelled by user", theme.warn)
            return [frame_top(self.title, limit, tone, self.step_note), frame_line(body, limit, tone), frame_bottom(limit, tone)]
        chosen = self.items[self.selected]
        tone = theme.frame
        body = mark(OK) + " " + paint(chosen.label, theme.bright)
        if chosen.description:
            body += paint("  " + g.half + "  " + chosen.description, theme.muted)
        return [frame_top(self.title, limit, tone, self.step_note), frame_line(body, limit, tone), frame_bottom(limit, tone)]

    def ask(self, default: int = 0) -> int:
        self.index = max(0, min(default, len(self.items) - 1))
        self.selected = self.index
        with input_stream() as stream:
            return self._ask_stream(stream, default)

    def _ask_stream(self, stream, default: int) -> int:
        if stream is None or not COLOR or not has_tty():
            return self.fallback(default)
        fd = stream.fileno()
        if not fd_is_tty(fd):
            return self.fallback(default)
        custom_read = read_key is not _DEFAULT_READ_KEY
        box = LiveBox()
        with CbreakSession(fd, cursor_visible=False):
            reader = None if custom_read else KeyReader(fd)
            if not _SCREEN_UI:
                write("")
            box.render(self._draw_lines())
            while True:
                key = next_interactive_key(reader, stream)
                while True:
                    if key in ("paste", "invalid_paste") and reader is not None:
                        reader.pasted = ""
                    elif key in ("up", "k"):
                        self.index = (self.index - 1) % len(self.items)
                    elif key in ("down", "j", "tab"):
                        self.index = (self.index + 1) % len(self.items)
                    elif key == "shift_tab":
                        self.index = (self.index - 1) % len(self.items)
                    elif key in ("home", "pgup"):
                        self.index = 0
                    elif key in ("end", "pgdn"):
                        self.index = len(self.items) - 1
                    elif key == "space":
                        self.selected = self.index
                    elif key == "enter":
                        self.selected = self.index
                        box.finalize(self._compact_summary(False))
                        return self.selected
                    elif key in ("q", "esc", "eof"):
                        box.finalize(self._compact_summary(True))
                        return -1
                    elif key.isascii() and len(key) == 1 and key.isdigit() and 1 <= int(key) <= len(self.items):
                        self.index = int(key) - 1
                        self.selected = self.index
                    if reader is not None and reader.buf:
                        peek = reader.buf[0]
                        if peek == 0x1B or peek in (ord("j"), ord("k")):
                            key = reader.read()
                            continue
                    break
                moved = key in ("up", "k", "down", "j", "tab", "shift_tab", "home", "end", "pgup", "pgdn") or key.isdigit()
                box.render(self._draw_lines(), incremental=moved)


class Field:
    def __init__(self, name: str, label: str, secret: bool = False, default: str = "", hint: str = "", choices: list[str] | None = None) -> None:
        self.name = name
        self.label = label
        self.secret = secret
        self.value = default
        self.default = default
        self.hint = hint
        self.choices = list(choices or [])
        self.error = ""

    def shown(self) -> str:
        if not self.value:
            return paint("not set", theme.muted)
        return paint(mask_secret(self.name, self.value) if self.secret else visible_text(self.value), theme.text)

    def check(self) -> str:
        if len(self.value) > MAX_FIELD_BYTES or len(self.value.encode("utf-8", errors="replace")) > MAX_FIELD_BYTES:
            return f"must fit in {MAX_FIELD_BYTES} UTF-8 bytes"
        if self.name == "MODEL" and self.choices and self.value and self.value not in self.choices:
            return "select an available model with Tab"
        if self.name == "BOT_TOKEN" and self.value and not TOKEN_RE.match(self.value):
            return "must look like 123456:ABC-DEF"
        if self.name == "API_HASH" and self.value and not HASH_RE.fullmatch(self.value):
            return "expected 32 hexadecimal characters"
        if self.name in ("OWNER_ID", "API_ID") and self.value and not re.fullmatch(r"[1-9][0-9]{0,18}", self.value):
            return "must be a numeric Telegram user id"
        if self.name == "TAILSCALE_KEY" and self.value and not TSKEY_RE.match(self.value):
            return "must look like tskey-auth-..."
        if self.name in ("QUOTA", "DUMP_QUOTA") and self.value and not (re.fullmatch(r"[0-9]{1,16}", self.value) and int(self.value) <= 9007199254740991):
            return "must be a nonnegative whole number no larger than 9007199254740991"
        if self.name in ("UPSTREAM_PORT", "PORT") and self.value:
            if not (re.fullmatch(r"[0-9]{1,5}", self.value) and 1 <= int(self.value) <= 65535):
                return "must be a port between 1 and 65535"
        if self.name in ("PREFIX", "STATE_DIR", "ENV_FILE") and not self.value.strip().startswith("/"):
            return "must be an absolute path starting with /"
        if self.name == "PYTHON" and not self.value.strip():
            return "cannot be empty"
        if "=" in self.value or self.value != visible_text(self.value):
            return "contains a forbidden character"
        return ""


class FieldEditor:
    def __init__(self, title: str, fields: list[Field], subtitle: str = "", step_note: str = "", validate_all: bool = True) -> None:
        self.title = title
        self.fields = list(fields)
        self.subtitle = subtitle
        self.step_note = step_note
        self.validate_all = validate_all
        self.index = 0
        self.editing = False
        self.draft = ""
        self.banner_error = ""

    def _edit_preview(self, field: Field, limit: int) -> str:
        value = mask_secret(field.name, self.draft) if field.secret else visible_text(self.draft)
        if vlen(value) + 1 > limit:
            tail = []
            cells = 0
            for char in reversed(value):
                amount = glyph_width(char)
                if cells + amount > limit - 2:
                    break
                cells += amount
                tail.append(char)
            value = (g.dots if limit > 1 else "") + "".join(reversed(tail))
        return paint(value, theme.bold) + paint("_", theme.bold)

    def _draw_lines(self) -> list[str]:
        limit = width()
        tone = theme.bad if self.banner_error else theme.frame_active
        options = []
        label_width = min(max((vlen(f.label) for f in self.fields), default=0), max(7, (limit - 7) // 2))
        for idx, field in enumerate(self.fields):
            focused = idx == self.index
            pointer = paint(g.arrow, theme.cursor) if focused else " "
            err = field.check() if field.value else ""
            if self.editing and focused:
                status = g.dot_on
            elif err or field.error:
                status = g.cross
            elif field.value:
                status = g.check
            else:
                status = g.ring
            prefix = pointer + " " + status + " " + pad(clip(field.label, label_width), label_width) + " "
            room = max(1, limit - 4 - vlen(prefix))
            if self.editing and focused:
                value = self._edit_preview(field, room)
            elif focused:
                value = mask_secret(field.name, field.value) if field.secret else visible_text(field.value)
                value = paint(value or "not set", theme.bold)
            else:
                value = field.shown()
            options.append(frame_line(prefix + value, limit, tone, bg=theme.row_focus if focused else ""))
        cur = self.fields[self.index]
        if self.editing:
            detail = "Type or paste a value." if not cur.choices else "Type a model or use Tab to cycle choices."
            shortcuts = ([("Tab", "cycle")] if cur.choices else []) + [("Enter", "save"), ("Ctrl+U", "clear"), ("Esc", "undo")]
        else:
            detail = cur.hint
            shortcuts = ([(g.up + g.down, "move")] if len(self.fields) > 1 else []) + [("Space", "edit"), ("Enter", "OK"), ("Esc", "back")]
        return interactive_frame(self.title, self.step_note, options, self.index, self.subtitle,
                                 self.banner_error or detail, shortcuts, tone, bool(self.banner_error))

    def _compact_summary(self, cancelled: bool) -> list[str]:
        limit = width()
        if cancelled:
            return [
                frame_top(self.title, limit, theme.warn, self.step_note),
                frame_line(mark(WARN) + " " + paint("cancelled", theme.warn), limit, theme.warn),
                frame_bottom(limit, theme.warn),
            ]
        rows = [frame_top(self.title, limit, theme.frame, self.step_note)]
        for field in self.fields:
            rows.append(frame_line(mark(OK) + " " + fact(field.label, ANSI_RE.sub("", field.shown())), limit, theme.frame))
        rows.append(frame_bottom(limit, theme.frame))
        return rows

    def _plain(self, fd: int) -> bool:
        while True:
            rows = ([self.subtitle] if self.subtitle else []) + [
                f"{i}. {field.label}: {field.shown()}" for i, field in enumerate(self.fields, 1)
            ]
            if self.banner_error:
                rows.append("Error: " + self.banner_error)
            panel(self.title, rows)
            try:
                raw = prompt_line(fd, "  Field number, Enter to save, or q to go back: ", limit=64)
                if raw is None or raw.lower() in ("q", "back", "exit", "0"):
                    return False
                if not raw:
                    bad = next((f for f in self.fields if self.validate_all and f.check()), None)
                    if bad is None:
                        return True
                    self.index = self.fields.index(bad)
                    self.banner_error = bad.label + ": " + bad.check()
                    continue
                if not raw.isascii() or not raw.isdigit() or not 1 <= int(raw) <= len(self.fields):
                    self.banner_error = "Choose a listed field number."
                    continue
                self.index = int(raw) - 1
                field = self.fields[self.index]
                if field.hint:
                    write("  " + field.hint)
                if field.choices:
                    for choice in field.choices:
                        write("  " + visible_text(choice))
                prompt = "hidden; Enter keeps current" if field.secret else "Enter clears"
                value = prompt_line(fd, f"  {field.label} ({prompt}): ", hidden=field.secret)
                if value is None:
                    return False
                if value or not field.secret:
                    field.value = value
                field.error = field.check() if self.validate_all else ""
                self.banner_error = field.label + ": " + field.error if field.error else ""
            except ValueError as exc:
                self.banner_error = str(exc)
            except OSError:
                return False

    def ask(self) -> bool:
        with input_stream() as stream:
            return self._ask_stream(stream)

    def _ask_stream(self, stream) -> bool:
        if stream is None or not has_tty() or not fd_is_tty(stream.fileno()):
            return False
        fd = stream.fileno()
        custom_read = read_key is not _DEFAULT_READ_KEY
        if not COLOR:
            return self._plain(fd)
        box = LiveBox()
        with CbreakSession(fd, cursor_visible=False):
            reader = None if custom_read else KeyReader(fd)
            if not _SCREEN_UI:
                write("")
            box.render(self._draw_lines())
            while True:
                key = next_interactive_key(reader, stream)
                cur = self.fields[self.index]
                if key == "eof":
                    box.finalize(self._compact_summary(True))
                    return False
                if self.editing:
                    if key in ("paste", "invalid_paste") and reader is not None:
                        pasted, reader.pasted = reader.pasted, ""
                        if key == "invalid_paste" or len((self.draft + pasted).encode("utf-8")) > MAX_FIELD_BYTES:
                            self.banner_error = f"Paste one line, up to {MAX_FIELD_BYTES} UTF-8 bytes. Draft unchanged."
                        else:
                            self.draft += pasted
                            self.banner_error = ""
                        box.render(self._draw_lines())
                        continue
                    if key == "enter":
                        if not cur.secret or self.draft.strip():
                            cur.value = self.draft.strip()
                        cur.error = cur.check() if self.validate_all else ""
                        self.banner_error = ("%s: %s" % (cur.label, cur.error)) if cur.error else ""
                        self.editing = False
                        hide_cursor()
                    elif key in ("esc", "eof"):
                        self.editing = False
                        self.banner_error = ""
                        hide_cursor()
                    elif key == "backspace":
                        self.draft = self.draft[:-1]
                    elif key == "ctrl_u":
                        self.draft = ""
                    elif key == "ctrl_w":
                        self.draft = self.draft.rstrip()
                        pos = self.draft.rfind(" ")
                        self.draft = self.draft[: pos + 1] if pos >= 0 else ""
                    elif key == "tab" and cur.choices:
                        if self.draft in cur.choices:
                            nxt = (cur.choices.index(self.draft) + 1) % len(cur.choices)
                            self.draft = cur.choices[nxt]
                        else:
                            self.draft = cur.choices[0]
                    elif key == "space":
                        self.draft += " "
                    elif len(key) == 1 and key.isprintable():
                        self.draft += key
                        while reader is not None and reader.buf:
                            nxt_byte = reader.buf[0]
                            if 0x20 <= nxt_byte <= 0x7E:
                                ch = reader.read()
                                if ch == "space":
                                    self.draft += " "
                                elif len(ch) == 1 and ch.isprintable():
                                    self.draft += ch
                                continue
                            break
                    typed = self.editing and (len(key) == 1 or key in ("space", "backspace", "ctrl_u", "ctrl_w", "tab"))
                    box.render(self._draw_lines(), incremental=typed)
                    continue
                if key in ("paste", "invalid_paste") and reader is not None:
                    reader.pasted = ""
                    self.banner_error = "Press Space to edit a field before pasting."
                elif key in ("up", "k"):
                    self.index = (self.index - 1) % len(self.fields)
                    self.banner_error = ""
                elif key in ("down", "j", "tab"):
                    self.index = (self.index + 1) % len(self.fields)
                    self.banner_error = ""
                elif key == "shift_tab":
                    self.index = (self.index - 1) % len(self.fields)
                    self.banner_error = ""
                elif key in ("home", "pgup"):
                    self.index = 0
                elif key in ("end", "pgdn"):
                    self.index = len(self.fields) - 1
                elif key == "space":
                    self.editing = True
                    self.draft = "" if cur.secret else cur.value
                    self.banner_error = ""
                    hide_cursor()
                elif key == "enter":
                    bad_idx = -1
                    for i, field in enumerate(self.fields):
                        field.error = field.check() if self.validate_all else ""
                        if field.error and bad_idx < 0:
                            bad_idx = i
                    if bad_idx >= 0:
                        self.index = bad_idx
                        target = self.fields[bad_idx]
                        if not target.value:
                            self.editing = True
                            self.draft = ""
                            self.banner_error = "%s is required, type it and press Enter" % target.label
                            hide_cursor()
                        else:
                            self.banner_error = "%s: %s" % (target.label, target.error)
                        box.render(self._draw_lines())
                        continue
                    box.finalize(self._compact_summary(False))
                    return True
                elif key in ("q", "esc", "eof"):
                    box.finalize(self._compact_summary(True))
                    return False
                box.render(self._draw_lines())


_DEFAULT_READ_KEY = read_key


def read_config_target(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_CONFIG_BYTES:
            raise OSError("Invalid configuration file")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            content = stream.read(MAX_CONFIG_BYTES + 1)
        if len(content) > MAX_CONFIG_BYTES:
            raise OSError("Configuration file too large")
        return content.decode("utf-8"), info
    finally:
        os.close(fd)


def env_read(path: Path | None = None) -> dict[str, str]:
    data: dict[str, str] = {}
    target = path or Path(os.environ.get("MSE_ENV_FILE", DEFAULT_ENV))
    try:
        text, _ = read_config_target(target)
    except FileNotFoundError:
        if target.is_symlink():
            raise OSError("Invalid configuration file") from None
        text = ""
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        data[key.strip()] = value.strip().strip('"').strip("'")
    return data


class ConfigChanged(Exception):
    pass


def env_write(path: Path, updates: dict[str, str], expected=None) -> None:
    if not updates:
        return
    for name, value in updates.items():
        if (not isinstance(name, str) or not re.fullmatch(r"[A-Z][A-Z0-9_]*", name) or not isinstance(value, str)
                or len(value) > MAX_CONFIG_BYTES or "\x00" in value or (value and value.splitlines() != [value])):
            raise OSError("Invalid setting name or value")
    if expected is None:
        path.parent.mkdir(parents=True, exist_ok=True)
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(directory, fcntl.LOCK_EX)
        try:
            text, info = read_config_target(path)
            lines = text.splitlines(keepends=True)
        except FileNotFoundError:
            if expected is not None or path.is_symlink():
                raise ConfigChanged()
            lines, info = [], None
        if expected is not None:
            current = {}
            for line in lines:
                key, sep, value = line.partition("=")
                if sep and key.strip() in expected:
                    current[key.strip()] = value.strip().strip('"').strip("'")
            if any(current.get(key) != value for key, value in expected.items()):
                raise ConfigChanged()
        write_config_lines(path, lines, updates, info)
    finally:
        os.close(directory)


def write_config_lines(path, lines, updates, info=None):
    rest = dict(updates)
    body = []
    for line in lines:
        key, sep, _ = line.partition("=")
        key = key.strip()
        if not sep or key not in updates:
            body.append(line)
        elif key in rest:
            body.append(key + "=" + rest.pop(key) + ("\r\n" if line.endswith("\r\n") else "\n"))
    if rest and body and not body[-1].endswith(("\n", "\r")):
        body.append("\n")
    body.extend(key + "=" + value + "\n" for key, value in rest.items())
    encoded = "".join(body).encode("utf-8")
    if len(encoded) > MAX_CONFIG_BYTES:
        raise OSError("Configuration file too large")
    handle, staging = tempfile.mkstemp(prefix="." + path.name + "-", dir=path.parent)
    try:
        with os.fdopen(handle, "wb") as stream:
            if info is not None:
                staged = os.fstat(stream.fileno())
                if (staged.st_uid, staged.st_gid) != (info.st_uid, info.st_gid):
                    os.fchown(stream.fileno(), info.st_uid, info.st_gid)
                os.fchmod(stream.fileno(), stat.S_IMODE(info.st_mode) & 0o600)
            stream.write(encoded)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(staging, path)
    finally:
        try:
            os.unlink(staging)
        except FileNotFoundError:
            pass


def bounded_object(response, limit: int):
    raw = response.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("JSON response too large")
    def finite(value):
        number = float(value)
        if not math.isfinite(number):
            raise ValueError("Non-finite JSON number")
        return number
    try:
        result = json.loads(raw.decode("utf-8"), parse_constant=finite, parse_float=finite)
    except RecursionError as exc:
        raise ValueError("Invalid JSON depth") from exc
    if not isinstance(result, dict):
        raise ValueError("Expected a JSON object")
    return result


class NoAdminRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def open_admin(request, timeout):
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoAdminRedirect()).open(request, timeout=timeout)


def http_json(url: str, timeout: float = 3.0) -> dict:
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return bounded_object(resp, 1 << 20)


def systemd_state(unit: str) -> str:
    if not shutil.which("systemctl"):
        return "no systemd"
    try:
        out = subprocess.run(["systemctl", "is-active", unit], capture_output=True, text=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return "unknown"
    state = (out.stdout or "").strip()
    return state if state in ("active", "inactive", "failed", "activating", "deactivating", "reloading", "maintenance") else "not observed"


def visible_text(value: str) -> str:
    return "".join(ch for ch in str(value) if unicodedata.category(ch) not in ("Cc", "Cf", "Cs", "Zl", "Zp"))


def text_or(value, fallback="unknown"):
    if not isinstance(value, str) or not value.strip() or visible_text(value) != value:
        return fallback
    return value.strip()


def count_or(value):
    return value if type(value) is int and value >= 0 else "unknown"


def saved_count(value):
    text = str(value) if type(value) is int or isinstance(value, str) else ""
    if not re.fullmatch(r"[0-9]{1,16}", text) or int(text) > 9007199254740991:
        return "unknown"
    return str(int(text))


def daily_limit(value, *, zero_unlimited=False):
    return "Not observed" if value == "unknown" else "Unlimited" if value == "0" and zero_unlimited else value + "/day"


def models_from(value, *, objects=False):
    if not isinstance(value, list):
        return None
    if objects:
        value = [item.get("id") if isinstance(item, dict) else None for item in value]
    if any(not text_or(item, "") for item in value):
        return None
    return list(dict.fromkeys(item.strip() for item in value))


def provider_endpoint(value):
    if not text_or(value, ""):
        return None
    try:
        url = urllib.parse.urlsplit(value)
        if url.scheme not in ("http", "https") or not url.hostname or url.username is not None or url.password is not None or url.query or url.fragment:
            return None
        port = url.port if url.port is not None else (443 if url.scheme == "https" else 80)
        return (url.hostname, port) if 1 <= port <= 65535 else None
    except (ValueError, TypeError):
        return None


def public_address(value, fallback="Not observed"):
    if not text_or(value, ""):
        return fallback
    try:
        url = urllib.parse.urlsplit(value.strip())
        if url.scheme not in ("http", "https") or not url.hostname:
            return fallback
        port = url.port
        host = url.hostname
        if not host or any(ch.isspace() for ch in host) or "\\" in host or len(host) > 253:
            return fallback
        if ":" in host:
            host = "[" + host + "]"
        origin = f"{url.scheme}://{host}" + (f":{port}" if port is not None else "")
        return origin + ("/…" if url.path.strip("/") or url.query or url.fragment else "")
    except (ValueError, TypeError):
        return fallback


def backend_origin(host, port, tls=False):
    if not isinstance(host, str) or not re.fullmatch(r"[0-9]{1,5}", str(port)) or not 1 <= int(port) <= 65535:
        return None
    if ":" in host:
        literal = host[1:-1] if host.startswith("[") and host.endswith("]") else host
        try:
            if "%" in literal:
                return None
            name = "[" + str(ipaddress.IPv6Address(literal)) + "]"
        except ValueError:
            return None
    else:
        try:
            name = host.encode("idna").decode("ascii")
        except UnicodeError:
            return None
        if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,252}", name):
            return None
    return ("https" if tls else "http") + f"://{name}:{port}"


def diagnostic_origin(configured: str) -> str:
    for value in (configured or "*").split(","):
        origin = value.strip()
        if origin == "*":
            return "https://example.com"
        if provider_endpoint(origin):
            url = urllib.parse.urlsplit(origin)
            if not url.path or url.path == "/":
                return url.scheme + "://" + url.netloc
    return ""


def cors_observation(response, origin: str) -> bool:
    headers = response.headers
    allowed = str(headers.get("Access-Control-Allow-Origin", "")).strip()
    methods = {v.strip().upper() for v in str(headers.get("Access-Control-Allow-Methods", "")).split(",")}
    request_headers = {v.strip().lower() for v in str(headers.get("Access-Control-Allow-Headers", "")).split(",")}
    return (200 <= response.status < 300 and allowed in (origin, "*")
            and bool(methods.intersection(("POST", "*")))
            and bool(request_headers.intersection(("content-type", "*"))))


def gateway_status(health):
    if not isinstance(health, dict):
        return "warn"
    reported = text_or(health.get("status"), "").lower()
    if health.get("ok") is False or reported in ("down", "unhealthy", "offline", "error"):
        return "down"
    if reported in ("warn", "warning", "degraded", "starting", "initializing"):
        return "warn"
    if health.get("ok") is True or (health.get("ok") is None and text_or(health.get("name"), "").lower() in ("mse", "mse gateway", "mse router")):
        return "up"
    return "warn"


def measurement(value):
    return f"{value} ms" if (type(value) is int or (type(value) is float and math.isfinite(value))) and value >= 0 else "Not observed"


def model_summary(value, sample=3):
    if value is None:
        return "Not observed"
    names = ", ".join(value[:sample])
    return f"{len(value)} available" + (f" ({names}{'…' if len(value)>sample else ''})" if names else "")


class Stack:
    """Everything the panel knows about the machine: where things are and what of it is alive."""

    def __init__(self, env: dict[str, str]) -> None:
        self.env = env
        self.prefix = Path(env.get("MSE_PREFIX", DEFAULT_PREFIX))
        self.env_file = Path(env.get("MSE_ENV_FILE") or os.environ.get("MSE_ENV_FILE", DEFAULT_ENV))
        self.state_dir = Path(env.get("MSE_STATE_DIR", DEFAULT_STATE))
        self.port = env.get("MSE_PORT") or "8787"
        self.upstream_port = env.get("MSE_UPSTREAM_PORT") or "40848"
        self.upstream_host = env.get("MSE_UPSTREAM_HOST", "127.0.0.1")
        self.tunnel = env.get("MSE_TUNNEL_SCRIPT", "/usr/local/bin/mse-tunnel.sh")

    def installed(self) -> bool:
        return (self.prefix / "mse-router.js").is_file()

    def version(self) -> str:
        ver_file = self.prefix / "VERSION"
        if ver_file.is_file():
            try:
                with ver_file.open(encoding="utf-8") as handle:
                    v = handle.read(129)
                if len(v) <= 128:
                    return text_or(v.rstrip("\r\n"))
            except Exception:
                pass
        return "unknown"

    def gateway_origin(self):
        return backend_origin("127.0.0.1", self.port)

    def probe_router(self) -> tuple[str, str]:
        endpoint = self.gateway_origin()
        if not endpoint:
            return "warn", "Invalid configured gateway port"
        try:
            health = http_json(endpoint + "/health")
        except Exception as exc:
            return "down", f"{endpoint} · {type(exc).__name__}"
        status = gateway_status(health)
        if status != "up":
            return status, "Endpoint reachable; gateway health not confirmed" if status == "warn" else "Gateway reported offline"
        return "up", "v%s · model %s · registered devices %s · saved IDs %s" % (
            text_or(health.get("version")), text_or(health.get("model"), "N/A"),
            count_or(health.get("devices")), count_or(health.get("allow")),
        )

    def admin_json(self, path, *, payload=None, timeout, limit):
        base = self.env.get("MSE_ADMIN_URL") or f"http://127.0.0.1:{self.port}"
        if not provider_endpoint(base) or path not in ("models", "model", "quota", "dump-quota"):
            raise ValueError("Invalid admin endpoint")
        token = self.env.get("MSE_ADMIN_TOKEN", "")
        if not text_or(token, "") or token != token.strip():
            raise ValueError("Admin token unavailable")
        body = json.dumps(payload, allow_nan=False).encode() if payload is not None else None
        request = urllib.request.Request(base.rstrip("/") + "/admin/" + path, data=body,
                                         headers={"Accept": "application/json", "Content-Type": "application/json"})
        request.add_unredirected_header("X-admin-token", token)
        try:
            with open_admin(request, timeout=timeout) as response:
                return bounded_object(response, limit)
        except urllib.error.HTTPError as error:
            with error:
                raise OSError("Gateway declined the request") from None
        except http.client.HTTPException as error:
            raise OSError("Gateway reply was incomplete") from error

    def admin_models(self, refresh=False):
        return self.admin_json("models", payload={} if refresh else None, timeout=10 if refresh else 2, limit=1 << 20)

    def external_provider(self):
        if not self.env.get("MSE_ADMIN_TOKEN"):
            return None
        try:
            status = self.admin_models()
        except (OSError, ValueError, TypeError):
            return {"providerUnknown": True}
        if not isinstance(status, dict):
            return {"providerUnknown": True}
        if status.get("providerBase") in (None, ""):
            return None
        if not provider_endpoint(status.get("providerBase")):
            return {"providerUnknown": True}
        return status

    def probe_backend(self) -> tuple[str, str]:
        report = self.diagnose_router()
        status = report["status"]
        endpoint = report.get("endpoint") or "Unknown endpoint"
        if report["type"] == "OpenAI compatible (configured)":
            return status, f"{endpoint} · configured; live health not tested"
        models = model_summary(report["models"])
        pool = (f"{report['active_providers']}/{report['total_providers']} active" if report["active_providers"] is not None and report["total_providers"] is not None else "provider count not observed")
        if status == "down":
            return status, f"{endpoint} · unreachable"
        return status, f"{endpoint} · {pool}, {models}"

    def probe_tunnel(self) -> tuple[str, str]:
        if not Path(self.tunnel).exists() and not shutil.which(self.tunnel):
            return "off", "mse-tunnel.sh is not installed"
        try:
            out = subprocess.run([self.tunnel, "status", "--json"], capture_output=True, text=True, timeout=20)
            if out.returncode != 0:
                return "warn", "Tunnel status command failed"
            info = json.loads(out.stdout or "{}")
        except (OSError, subprocess.SubprocessError, ValueError) as exc:
            return "warn", "mse-tunnel.sh: %s" % type(exc).__name__
        if not isinstance(info, dict) or type(info.get("installed")) is not bool:
            return "warn", "Tunnel status not reported"
        if info["installed"] is False:
            return "off", "tailscale is not installed"
        if info.get("running") is not True:
            return "warn", "tailscale is not up" if info.get("running") is False else "Tailscale running state not reported"
        mode = text_or(info.get("mode"), "").lower()
        if mode == "off":
            return "off", "Tailscale is running; gateway sharing is off"
        if mode not in ("funnel", "serve"):
            return "warn", "Tailscale is running; gateway sharing mode not reported"
        url = text_or(info.get("url"), "")
        if not provider_endpoint(url):
            return "warn", "Tailscale is up; public address unavailable"
        scope = "Public Funnel configured" if mode == "funnel" else "Tailnet-only Serve configured"
        return "up", scope + " · " + public_address(url)

    def probe_bot(self) -> tuple[str, str]:
        token = self.env.get("MSE_BOT_TOKEN", "")
        if not token:
            return "off", "MSE_BOT_TOKEN is empty"
        state = systemd_state("mse-bot")
        return ("up" if state == "active" else "warn"), "mse-bot.service · " + state

    def probe_all(self) -> list[tuple[str, str, str]]:
        return [
            ("router", *self.probe_router()),
            ("backend", *self.probe_backend()),
            ("tunnel", *self.probe_tunnel()),
            ("bot", *self.probe_bot()),
        ]

    def diagnose_gateway(self) -> dict:
        t0 = time.monotonic()
        origin = diagnostic_origin(self.env.get("MSE_ALLOW_ORIGINS", "*"))
        endpoint = self.gateway_origin()
        res = {
            "name": "Gateway",
            "endpoint": endpoint or "Not configured",
            "host": "127.0.0.1",
            "port": self.port,
            "status": "down",
            "latency_ms": None,
            "version": "unknown",
            "public_url": public_address(self.env.get("MSE_PUBLIC_URL"), ""),
            "url_source": "saved",
            "devices": "unknown",
            "allow": "unknown",
            "quota": saved_count(self.env.get("MSE_DAILY_QUOTA")),
            "quota_source": "saved",
            "dump_quota": saved_count(self.env.get("DUMP_QUOTA", self.env.get("MSE_DUMP_QUOTA"))),
            "dump_source": "saved",
            "cors_ok": False,
            "cors_origin": origin,
            "cors_note": "No eligible origin configured" if not origin else "Preflight not observed",
            "error": "",
        }
        if not endpoint:
            return dict(res, status="warn", port=None, error="Invalid configured gateway port")
        try:
            health = http_json(endpoint + "/health", timeout=2)
            res["latency_ms"] = round((time.monotonic() - t0) * 1000, 1)
            res["status"] = gateway_status(health)
            if not isinstance(health, dict):
                res["error"] = "Invalid gateway health response"
                return res
            res["version"] = text_or(health.get("version"))
            res["devices"] = count_or(health.get("devices"))
            res["allow"] = count_or(health.get("allow"))
            address = health.get("publicUrl") if "publicUrl" in health else health.get("url")
            if "publicUrl" in health or "url" in health:
                res["public_url"] = public_address(address, "")
                res["url_source"] = "gateway"
            for field, key, source in (("quota", "quota", "quota_source"), ("dumpQuota", "dump_quota", "dump_source")):
                if type(health.get(field)) is int and 0 <= health[field] <= 9007199254740991:
                    res[key], res[source] = str(health[field]), "gateway"
            if not origin:
                return res
            try:
                req = urllib.request.Request(
                    endpoint + "/v1/chat/completions",
                    method="OPTIONS",
                    headers={"Origin": origin, "Access-Control-Request-Method": "POST",
                             "Access-Control-Request-Headers": "content-type"},
                )
                with urllib.request.urlopen(req, timeout=1) as resp:
                    res["cors_ok"] = cors_observation(resp, origin)
                    res["cors_note"] = "Preflight allows this origin and JSON POST" if res["cors_ok"] else "Response did not allow this origin and JSON POST"
            except Exception:
                res["cors_ok"] = False
        except Exception as exc:
            res["error"] = type(exc).__name__
        return res

    def diagnose_router(self) -> dict:
        t0 = time.monotonic()
        endpoint = backend_origin(self.upstream_host, self.upstream_port, self.env.get("MSE_UPSTREAM_TLS") == "1")
        res = {
            "name": "AI Router", "host": self.upstream_host, "port": self.upstream_port,
            "endpoint": endpoint or "Not configured",
            "status": "down", "latency_ms": None, "type": "unknown", "version": "unknown",
            "active_providers": None, "total_providers": None, "models": None,
            "test_completion": "Not run (read-only diagnostics)", "error": "",
        }
        provider = self.external_provider()
        if provider is not None:
            if provider.get("providerUnknown"):
                return dict(res, endpoint="Not observed", status="warn", error="Configured provider status not observed")
            host, port = provider_endpoint(provider["providerBase"])
            return dict(res, host=host, port=port, endpoint=public_address(provider["providerBase"]),
                        type="OpenAI compatible (configured)", status="warn", models=models_from(provider.get("models")),
                        error="Live provider health not tested")
        if not endpoint:
            return dict(res, status="warn", error="Invalid configured backend address")
        health = None
        health_seen = models_seen = False
        try:
            health = http_json(res["endpoint"] + "/health", timeout=2)
            health_seen = True
            res["latency_ms"] = round((time.monotonic() - t0) * 1000, 1)
        except Exception as exc:
            res["error"] = type(exc).__name__
        if isinstance(health, dict):
            res["version"] = text_or(health.get("version"))
            active, total = health.get("active_providers"), health.get("total_providers")
            if type(active) is int and type(total) is int and 0 <= active <= total:
                res["active_providers"], res["total_providers"] = active, total
            if health.get("is_repo_router") is True or "active_providers" in health:
                res["type"] = "Repo Multi-Backend Router (Routers/rotator.py)"
            elif isinstance(health.get("provider"), str) and health["provider"].strip():
                res["type"] = f"Modular Router ({text_or(health['provider'])})"
            else:
                res["type"] = "Upstream Service"
        try:
            started = time.monotonic()
            body = http_json(res["endpoint"] + "/v1/models", timeout=2)
            models_seen = True
            res["models"] = models_from(body.get("data"), objects=True) if isinstance(body, dict) else None
            if res["latency_ms"] is None:
                res["latency_ms"] = round((time.monotonic() - started) * 1000, 1)
        except Exception:
            pass
        reported = text_or(health.get("status"), "").lower() if isinstance(health, dict) else ""
        explicitly_down = isinstance(health, dict) and (health.get("ok") is False or reported in ("down", "unhealthy", "offline", "error"))
        healthy = isinstance(health, dict) and (health.get("ok") is True or (health.get("ok") is None and reported in ("up", "healthy", "ok")))
        res["status"] = "warn" if explicitly_down or reported == "degraded" else "up" if healthy or res["models"] else "warn" if health_seen or models_seen else "down"
        if res["type"] == "unknown" and res["models"] is not None:
            res["type"] = "Upstream OpenAI-compatible"
        if res["status"] == "up":
            res["error"] = ""
        return res


class Setup:
    """Interactive setup screens for the MSE stack."""

    def __init__(self, argv: list[str] | None = None, env: dict[str, str] | None = None) -> None:
        if env is None:
            loaded = env_read()
            self._saved_keys = set(loaded)
            self._runtime_env = {key: value for key, value in os.environ.items() if key.startswith("MSE_") or key == "DUMP_QUOTA"}
            self.env = {**self._runtime_env, **loaded}
        else:
            self._saved_keys = set()
            self._runtime_env = dict(env)
            self.env = dict(env)
        self.menu_group = ""
        self.menu_positions = {}
        self.stack = Stack(self.env)
        self.action = "menu"
        self.service_cmd = "restart"
        self.dry_run = False
        self.dev = False
        self.prefix = str(self.stack.prefix)
        self.state_dir = str(self.stack.state_dir)
        self.env_file = str(self.stack.env_file)
        self.credentials = {"BOT_TOKEN": "", "OWNER_ID": "", "API_ID": "", "API_HASH": "", "TAILSCALE_KEY": ""}
        self.settings = {"MODEL": self.env.get("MSE_MODEL", ""), "QUOTA": self.env.get("MSE_DAILY_QUOTA", "200"),
                         "DUMP_QUOTA": self.env.get("DUMP_QUOTA", "0"),
                         "UPSTREAM_PORT": self.env.get("MSE_UPSTREAM_PORT", "")}
        self.notes: list[str] = []
        self.limit = width()

    def sync_config(self, values: dict[str, str]) -> None:
        for key in self._saved_keys - values.keys():
            if key in self._runtime_env:
                self.env[key] = self._runtime_env[key]
            else:
                self.env.pop(key, None)
        self.env.update(values)
        self._saved_keys = set(values)
        self.stack.port = self.env.get("MSE_PORT") or "8787"
        self.stack.upstream_port = self.env.get("MSE_UPSTREAM_PORT") or "40848"
        self.stack.upstream_host = self.env.get("MSE_UPSTREAM_HOST", "127.0.0.1")

    def safe_line(self, text):
        value = visible_text(ANSI_RE.sub("", str(text)))
        fields = r"authorization|(?:[A-Za-z0-9_-]+[-_])?(?:token|password|secret|api[-_]?(?:key|hash)|auth[-_]?key|private[-_]?key)"
        if re.search(r"\b(?:" + fields + r""")["']?\s*[:=]""", value, re.I):
            return "[redacted: credential-bearing line]"
        values = [str(v) for key, v in self.env.items() if v and any(tag in key for tag in ("TOKEN", "KEY", "HASH", "PASSWORD", "SECRET"))]
        values.extend(str(self.credentials[k]) for k in SECRET_ENV if self.credentials.get(k))
        for secret in sorted(set(values), key=len, reverse=True):
            value = value.replace(secret, "[redacted]")
        value = re.sub(r"(?:[0-9]{5,}:[A-Za-z0-9_-]{30,}|tskey-(?:auth|client)-[A-Za-z0-9_-]+|\bsk-[A-Za-z0-9_-]{16,})", "[redacted]", value)
        return re.sub(r"""https?://[^\s"'<>]+""", lambda match: public_address(match[0], "[address omitted]"), value, flags=re.I)

    def host_label(self) -> str:
        user = "root" if os.geteuid() == 0 else (os.environ.get("USER") or "user")
        try:
            host = socket.gethostname().split(".")[0] or "server"
        except Exception:
            host = "server"
        return paint(self.safe_line(user + "@" + host + " · v" + self.stack.version()), theme.muted)

    def pill_for(self, kind: str) -> str:
        return {"up": pill("up", theme.badge_ok), "warn": pill("warn", theme.badge_warn),
                "down": pill("down", theme.badge_bad), "off": pill("off", theme.chip)}.get(kind, pill(kind, theme.chip))


    def banner(self) -> None:
        self.limit = width()
        if self.limit < 42 or term_size()[1] < 22:
            write(paint("MSE", theme.title) + "  " + paint("Server setup", theme.muted))
            return
        mark = (
            g.tl + g.h * 5 + g.tr,
            g.v + " MSE " + g.v,
            g.bl + g.h * 5 + g.br,
        )
        lines = ("Gateway", "MSE " + g.half + " Control Center", "Server setup and diagnostics")
        rows = [paint(icon, theme.bold) + "   " + paint(line, style)
                for icon, line, style in zip(mark, lines, (theme.muted, theme.title, theme.muted))]
        panel("Server", rows, self.limit, theme.frame, self.host_label())


    def step_bar(self, current: int, total: int, label: str) -> str:
        dots = []
        for idx in range(1, total + 1):
            if idx < current:
                dots.append(paint(g.fill, theme.good))
            elif idx == current:
                dots.append(paint(g.radio_on, theme.accent, theme.bold))
            else:
                dots.append(paint(g.ring, theme.subtle))
        return paint(g.h, theme.subtle).join(dots) + "  " + paint("step %d/%d" % (current, total), theme.muted) + paint(" " + g.half + " " + label, theme.accent)

    def menus(self):
        return {
            "": ("Control Center", [
                RadioOption("install", "Full setup", "Review all required keys, then install or repair the stack"),
                RadioOption("bot_token", "Bot token", "Change only the Telegram bot token"),
                RadioOption("owner_id", "Owner ID", "Change only the numeric Telegram owner"),
                RadioOption("connections", "Connections & limits", "Telegram API, gateway, model, limits and tunnel"),
                RadioOption("operations", "Services & maintenance", "Control services, read logs, update or uninstall"),
                RadioOption("diagnostics", "Diagnostics", "Health, connectivity, model router and version"),
            ]),
            "connections": ("Connections & limits", [
                RadioOption("model", "AI model", "Select the gateway model"),
                RadioOption("limits", "Daily limits", "Request and dump limits per device"),
                RadioOption("port", "Upstream port", "Local port of the AI backend"),
                RadioOption("domain", "Gateway domain", "Inspect or manage the public Tailscale tunnel"),
                RadioOption("tunnel_key", "Tailscale auth key", "Store a key without reconnecting the tunnel"),
                RadioOption("telegram_app", "Telegram API app", "Change the API ID and hash used by the bot"),
            ]),
            "operations": ("Services & maintenance", [
                RadioOption("service", "Service control & logs", "Start, stop or restart a service; read its journal"),
                RadioOption("update", "Update MSE", "Keep current data and settings"),
                RadioOption("uninstall", "Uninstall MSE", "Choose what to remove; cancellation is the default"),
            ]),
            "diagnostics": ("Diagnostics", [
                RadioOption("health", "Stack status", "Check the gateway, backend, tunnel and bot"),
                RadioOption("diag", "Gateway diagnostics", "Inspect endpoint, connection and model router"),
                RadioOption("router", "Router diagnostics", "Inspect backend and available models"),
                RadioOption("ping", "Ping", "Measure gateway and router latency"),
                RadioOption("version", "Installed version", "Read the local version"),
            ]),
        }

    def ask_action(self) -> bool:
        menus = self.menus()
        while True:
            group = self.menu_group
            title, items = menus[group]
            choices = list(items)
            if group:
                choices.append(RadioOption("back", "Back", "Return to the main menu"))
            menu = Menu(title, choices, cancel_label="back" if group else "exit")
            index = menu.ask(self.menu_positions.get(group, 0))
            if index < 0 or choices[index].key == "back":
                if not group:
                    return False
                self.menu_group = ""
                continue
            self.menu_positions[group] = index
            key = choices[index].key
            if key in menus:
                self.menu_group = key
            else:
                self.action = key
                return True

    def show_health(self, snapshot=None) -> None:
        self.limit = width()
        rows = []
        for name, kind, note in self.stack.probe_all() if snapshot is None else snapshot:
            rows.append(self.pill_for(kind) + " " + paint(pad(name, 9), theme.key) + paint(note, theme.text))
        rows.append("")
        rows.extend((
            fact("saved model", text_or(self.env.get("MSE_MODEL"), "Not configured")),
            fact("saved quota", daily_limit(saved_count(self.env.get("MSE_DAILY_QUOTA")))),
            fact("saved dumps", daily_limit(saved_count(self.env.get("DUMP_QUOTA", self.env.get("MSE_DUMP_QUOTA"))), zero_unlimited=True)),
            fact("saved address", public_address(self.env.get("MSE_PUBLIC_URL"), "Not configured")),
            fact("local probe", self.stack.gateway_origin() or "Invalid configured gateway port"),
        ))
        panel("stack health", rows, self.limit, theme.frame, pill("read-only", theme.badge_info))

    def show_diagnostics(self) -> int:
        self.limit = width()
        gw = self.stack.diagnose_gateway()
        rt = self.stack.diagnose_router()

        seen_counts = []
        if gw["devices"] != "unknown":
            seen_counts.append(f"{gw['devices']} registered")
        if gw["allow"] != "unknown":
            seen_counts.append(f"{gw['allow']} saved IDs")
        quota = daily_limit(gw["quota"])
        dump = daily_limit(gw["dump_quota"], zero_unlimited=True)
        if gw["quota"] != "unknown":
            quota += f" ({gw['quota_source']})"
        if gw["dump_quota"] != "unknown":
            dump += f" ({gw['dump_source']})"
        url_label = "Gateway URL" if gw["url_source"] == "gateway" else "Saved URL"
        url_value = gw["public_url"] or ("Not published" if gw["url_source"] == "gateway" else "Not configured")
        gw_rows = [
            fact("Endpoint", gw["endpoint"]),
            fact("Latency", measurement(gw["latency_ms"])),
            fact("Version", "v" + gw["version"] if gw["version"] != "unknown" else "Not observed"),
            fact(url_label, url_value),
            fact("Access", " / ".join(seen_counts) if seen_counts else "Counts not reported"),
            fact("Requests", quota),
            fact("Dumps", dump),
            fact("CORS", gw["cors_note"] + (": " + gw["cors_origin"] if gw["cors_origin"] else "")),
        ]
        if gw["error"]:
            gw_rows.append(paint("  Error:      ", theme.key) + paint(gw["error"], theme.bad))
        panel("gateway diagnostics", gw_rows, self.limit, theme.frame, pill(gw["status"].upper(), theme.badge_ok if gw["status"] == "up" else theme.badge_bad))

        rt_rows = self.router_rows(rt)
        if rt["error"]:
            rt_rows.append(paint("  Error:      ", theme.key) + paint(rt["error"], theme.bad))
        panel("ai router diagnostics", rt_rows, self.limit, theme.frame, pill(rt["status"].upper(), theme.badge_ok if rt["status"] == "up" else theme.badge_bad))

        summary_rows = []
        if gw["status"] == "up" and rt["status"] == "up":
            summary_rows.append(paint(g.check + " Gateway and backend endpoints are responding. Model execution was not tested.", theme.good))
        elif gw["status"] == "up":
            summary_rows.append(paint("Gateway is responding; backend health was not confirmed.", theme.warn))
        else:
            summary_rows.append(paint("Gateway health was not confirmed. Inspect service status and configuration.", theme.warn))
        if gw["status"] == "up" and not gw["cors_ok"]:
            summary_rows.append(paint("Browser access was not confirmed. Check the allowed origins.", theme.warn))
        if rt["status"] != "up":
            summary_rows.append(paint(g.cross + f" Backend health not confirmed on {rt['endpoint']}.", theme.warn))
            if rt["type"] != "OpenAI compatible (configured)" and rt["status"] == "down":
                summary_rows.append(paint("Inspect the configured router and service logs.", theme.muted))
        panel("diagnostic verdict", summary_rows, self.limit, theme.frame, pill("VERDICT", theme.badge_info))
        return 0 if gw["status"] == rt["status"] == "up" and gw["cors_ok"] else 1

    def router_rows(self, rt, sample=3) -> list[str]:
        providers = (f"{rt['active_providers']}/{rt['total_providers']} active"
                     if rt["active_providers"] is not None and rt["total_providers"] is not None else "Not observed")
        return [fact("Endpoint", rt["endpoint"]), fact("Latency", measurement(rt["latency_ms"])),
                fact("Type", rt["type"] if rt["type"] != "unknown" else "Not observed"), fact("Providers", providers),
                fact("Models", model_summary(rt["models"], sample=sample)), fact("Completion", rt["test_completion"])]

    def show_router_diagnostics(self) -> int:
        self.limit = width()
        rt = self.stack.diagnose_router()
        rt_rows = self.router_rows(rt, sample=12)
        if rt["error"]:
            rt_rows.append(paint("  Error:      ", theme.key) + paint(rt["error"], theme.bad))
        panel("ai router diagnostics", rt_rows, self.limit, theme.frame, pill(rt["status"].upper(), theme.badge_ok if rt["status"] == "up" else theme.badge_bad))
        return 0 if rt["status"] == "up" else 1

    def show_ping(self) -> int:
        gw = self.stack.diagnose_gateway()
        rt = self.stack.diagnose_router()
        write(paint("MSE Latency Ping:", theme.title))
        write("  " + (self.pill_for(gw["status"])) + " " + paint(f"Gateway ({gw['endpoint']}):", theme.key) + " " + paint(measurement(gw["latency_ms"]), theme.good if gw["status"] == "up" else theme.bad))
        write("  " + (self.pill_for(rt["status"])) + " " + paint(f"AI Router ({rt['endpoint']}):", theme.key) + " " + paint(measurement(rt["latency_ms"]), theme.good if rt["status"] == "up" else theme.bad))
        return 0 if (gw["status"] == "up" and rt["status"] == "up") else 1

    def installer_env(self) -> dict[str, str]:
        """Everything the installer needs, from the settings screen and the env file, never from thin air."""
        out = dict(os.environ)
        managed = {"MSE_BOT_TOKEN", "MSE_OWNER_ID", "MSE_OWNER_USERNAME", "MSE_API_ID", "MSE_API_HASH", "MSE_TAILSCALE_KEY", "MSE_MODEL", "MSE_DAILY_QUOTA", "MSE_UPSTREAM_PORT", "MSE_PORT", "MSE_EMOJI", "AI_PROXY", "MSE_ADMIN_TOKEN", "DUMP_QUOTA", "MSE_DUMP_QUOTA"}
        if self.action == "update":
            for key in managed:
                out.pop(key, None)
            out.update({"MSE_PREFIX": self.prefix, "MSE_ENV_FILE": str(self.stack.env_file), "MSE_ENV_DIR": str(self.stack.env_file.parent), "MSE_STATE_DIR": self.state_dir})
            for key in ("MSE_BIN_DIR", "MSE_UNIT_DIR", "MSE_TUNNEL_SCRIPT"):
                if key in self.env:
                    out[key] = self.env[key]
            return out
        pairs = {
            "MSE_BOT_TOKEN": self.credentials.get("BOT_TOKEN") or self.env.get("MSE_BOT_TOKEN", ""),
            "MSE_OWNER_ID": self.credentials.get("OWNER_ID") or self.env.get("MSE_OWNER_ID", ""),
            "MSE_TAILSCALE_KEY": self.credentials.get("TAILSCALE_KEY") or self.env.get("MSE_TAILSCALE_KEY", ""),
            "MSE_API_ID": self.credentials.get("API_ID") or self.env.get("MSE_API_ID", ""),
            "MSE_API_HASH": self.credentials.get("API_HASH") or self.env.get("MSE_API_HASH", ""),
            "MSE_MODEL": self.settings.get("MODEL") or self.env.get("MSE_MODEL", ""),
            "MSE_DAILY_QUOTA": self.settings.get("QUOTA") or self.env.get("MSE_DAILY_QUOTA", ""),
            "MSE_UPSTREAM_PORT": self.settings.get("UPSTREAM_PORT") or self.env.get("MSE_UPSTREAM_PORT", ""),
            "MSE_PREFIX": self.prefix,
            "MSE_ENV_FILE": str(self.stack.env_file),
            "MSE_ENV_DIR": str(self.stack.env_file.parent),
            "MSE_STATE_DIR": self.state_dir,
        }
        for key in ("MSE_BIN_DIR", "MSE_UNIT_DIR", "MSE_TUNNEL_SCRIPT"):
            if key in self.env:
                pairs[key] = self.env[key]
        for key, value in pairs.items():
            if str(value or "").strip():
                out[key] = str(value).strip()
        return out


    def initial_fields(self):
        return [
            Field("API_ID", "api id", False, self.contrib_or("API_ID"), "my.telegram.org"),
            Field("API_HASH", "api hash", True, self.contrib_or("API_HASH"), "my.telegram.org"),
            Field("BOT_TOKEN", "bot token", True, self.contrib_or("BOT_TOKEN"), "BotFather"),
            Field("OWNER_ID", "user id", False, self.contrib_or("OWNER_ID"), "Telegram user ID"),
            Field("TAILSCALE_KEY", "tailscale key", True, self.contrib_or("TAILSCALE_KEY"), "Tailscale auth key"),
        ]

    def missing_keys(self):
        return [f.label for f in self.initial_fields() if not f.value or f.check()]

    def first_setup(self):
        fields = self.initial_fields()
        editor = FieldEditor("Full setup · credentials", fields, subtitle="Space: edit · Enter: review · Esc: back. Nothing is installed here.")
        while editor.ask():
            missing = next((f for f in fields if not f.value.strip() or f.check()), None)
            if missing is None:
                self.credentials.update({f.name: f.value.strip() for f in fields})
                return True
            editor.index = fields.index(missing)
            editor.banner_error = missing.label + " is required"
        return False

    def prepare_full_setup(self):
        defaults = [
            Field("UPSTREAM_PORT", "Backend port", False, self.env.get("MSE_UPSTREAM_PORT", ""), "Optional: leave unset for installer discovery"),
            Field("MODEL", "AI model", False, self.env.get("MSE_MODEL", ""), "Optional: exact model name; no provider request is made here"),
            Field("QUOTA", "Request quota", False, self.env.get("MSE_DAILY_QUOTA", "200"), "Requests per device per day"),
        ]
        options = FieldEditor("Full setup · gateway", defaults, subtitle="Review the gateway defaults. Enter: review installation · Esc: credentials.")
        while self.first_setup():
            while options.ask():
                port = defaults[0].value.strip()
                reserved = {int(v) for v in (self.stack.port, self.env.get("MSE_ADMIN_PORT")) if v and str(v).isascii() and str(v).isdigit()}
                if port and int(port) in reserved:
                    options.banner_error = "The backend and gateway need different ports."
                    continue
                self.settings.update({f.name: f.value.strip() for f in defaults})
                return True
        return False

    def installer_argv(self) -> list[str]:
        script = Path(self.prefix) / "stack" / "install.sh"
        if not script.is_file():
            script = Path(__file__).resolve().parent / "install.sh"
        args = ["bash", str(script)]
        args.append("--yes" if self.action in ("install", "update") else "")
        args = [a for a in args if a]
        if self.action == "update":
            args.append("--update")
        if self.dry_run:
            args.append("--dry-run")
        return args

    def run_checks(self) -> bool:
        self.limit = width()
        checks = []
        ok_root = os.geteuid() == 0 or self.dev
        checks.append(("root", ok_root, "root (or dev mode)" if ok_root else "root is needed: sudo mse"))
        node = shutil.which("node")
        node_version = ""
        if node:
            try:
                result = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=3)
                match = re.fullmatch(r"v?(\d{1,3})\.\d{1,4}\.\d{1,4}(?:[-+][A-Za-z0-9.-]+)?", (result.stdout or "").strip())
                if result.returncode == 0 and match:
                    node_version = match[0]
            except (OSError, subprocess.SubprocessError):
                pass
        ok_node = bool(node_version and int(node_version.lstrip("v").split(".", 1)[0]) >= 18)
        checks.append(("node 18+", ok_node, node_version or ("version not observed" if node else "node is missing")))
        python = shutil.which("python3")
        checks.append(("python3", bool(python), python or "python3 is missing"))
        ok_disk = os.path.isdir(os.path.dirname(self.prefix) or "/")
        checks.append(("target", ok_disk, self.prefix))
        rows = [self.pill_for("up" if ok else "down") + " " + paint(pad(name, 10), theme.key) + paint(note, theme.text if ok else theme.warn)
                for name, ok, note in checks]
        panel("preflight", rows, self.limit, theme.good if all(c[1] for c in checks) else theme.warn,
              self.step_bar(2, 4, "checks"))
        failed = [name for name, ok, _ in checks if not ok]
        if failed:
            self.notes.append("preflight: " + ", ".join(failed))
            return False
        return True

    def run_installer(self) -> int:
        self.limit = width()
        argv = self.installer_argv()
        if self.dry_run:
            section(3, "Preview Command", [fact("would run", " ".join(shlex.quote(part) for part in argv)),
                                           paint("dry run: nothing on disk is changed", theme.muted)], theme.accent, "dry run")
            return 0
        rows = []
        with Spinner("installing") as spin:
            try:
                proc = subprocess.run(argv, capture_output=True, text=True, env=self.installer_env(), timeout=1800)
            except (OSError, subprocess.SubprocessError) as exc:
                spin.close(BAD, "installation not confirmed")
                panel("Installation interrupted", [type(exc).__name__ + ". Check Diagnostics and the service logs before retrying."], self.limit, theme.warn)
                return 2
            ok = proc.returncode == 0
            spin.close(OK if ok else BAD, "install.sh")
        if ok:
            rows.append(paint("Installer exited successfully. This does not verify live services.", theme.text))
        else:
            rows.append(paint("Installer stopped (exit code %d)." % proc.returncode, theme.warn))
        summary = [line.strip() for line in (proc.stdout or "").splitlines()
                   if line.strip().lower().startswith(("router:", "bot:", "tunnel:", "keys:", "public address:"))]
        for line in summary[-6:]:
            rows.append(paint(self.safe_line(line), theme.muted))
        detail = (proc.stderr or proc.stdout or "").splitlines()
        if ok:
            warnings = ("did not start", "did not restart", "did not answer", "not registered as a service", "skipping the tunnel")
            detail = [line for line in detail if any(word in line.lower() for word in warnings)]
        for line in detail[-6:]:
            rows.append(paint(clip(self.safe_line(line), self.limit * 2), theme.warn))
        panel("installation", rows, self.limit, theme.good if ok else theme.bad,
              pill("EXIT 0", theme.badge_info) if ok else pill("STOPPED", theme.badge_bad))
        return proc.returncode

    def ask_service(self) -> bool:
        sub = Menu(
            paint("2", theme.accent, theme.bold) + paint(" " + g.half + " ", theme.muted) + paint("Service Control", theme.title),
            [
                RadioOption("logs", "Show recent logs", "Last 8 entries for the router, bot and dashboard"),
                RadioOption("restart", "Restart mse-router", "systemctl restart mse-router.service"),
                RadioOption("start", "Start mse-router", "systemctl start mse-router.service"),
                RadioOption("stop", "Stop mse-router", "systemctl stop mse-router.service"),
                RadioOption("restart-bot", "Restart mse-bot", "systemctl restart mse-bot.service (needs a bot token)"),
                RadioOption("restart-dashboard", "Restart Mini App", "Restart mse-dashboard"),
            ],
            subtitle="What to do with the service.",
            step_note=paint("service", theme.muted),
        )
        idx = sub.ask(0)
        if idx < 0:
            return False
        self.service_cmd = sub.items[idx].key
        return True

    def do_service(self) -> bool:
        self.limit = width()
        cmd = self.service_cmd
        rows = []
        ok = True
        if cmd == "logs":
            for unit in ("mse-router", "mse-bot", "mse-dashboard"):
                rows.append(paint(unit + ".service", theme.key))
                try:
                    out = subprocess.run(["journalctl", "-u", unit, "-n", "8", "--no-pager", "-q"], capture_output=True, text=True, timeout=10)
                    if out.returncode:
                        ok = False
                        lines = ["Journal unavailable (exit %d)." % out.returncode]
                    else:
                        lines = [l for l in (out.stdout or "").splitlines() if l.strip()][-8:]
                except (OSError, subprocess.SubprocessError) as exc:
                    ok = False
                    lines = ["Journal unavailable: " + type(exc).__name__]
                rows.extend(paint(clip(self.safe_line(line), self.limit - 6), theme.muted) for line in (lines or ["empty"]))
                rows.append("")
        else:
            unit = "mse-dashboard" if cmd.endswith("-dashboard") else "mse-bot" if cmd.endswith("-bot") else "mse-router"
            verb = cmd.split("-")[0]
            try:
                change = subprocess.run(["systemctl", verb, unit], capture_output=True, text=True, timeout=60)
                state = systemd_state(unit)
                ok = change.returncode == 0 and (state == "active" if verb != "stop" else state == "inactive")
            except (OSError, subprocess.SubprocessError) as exc:
                state, ok = str(exc), False
            rows.append(self.pill_for("up" if ok else "down") + " " + paint("%s %s" % (unit, verb), theme.text) + "  " + paint(state, theme.muted))
        panel("service", rows, self.limit, theme.frame)
        return ok

    def domain_screen(self) -> None:
        self.limit = width()
        kind, note = self.stack.probe_tunnel()
        rows = [self.pill_for(kind) + " " + paint(note, theme.text), ""]
        rows.append(fact("saved address", public_address(self.env.get("MSE_PUBLIC_URL"), "N/A")))
        rows.append(fact("port", self.stack.port))
        panel("gateway domain", rows, self.limit, theme.frame, pill("tunnel", theme.badge_info))

    def ask_domain(self) -> int | None:
        sub = Menu(
            paint("2", theme.accent, theme.bold) + paint(" " + g.half + " ", theme.muted) + paint("Gateway Domain", theme.title),
            [
                RadioOption("ts", "Tailscale Funnel", "Persistent HTTPS *.ts.net address (prompts for auth key on demand)", "stable"),
                RadioOption("doctor", "Tunnel Doctor & Diagnostics", "Verify DNS, 443 latency, port match, edge cache drop logs", "doctor"),
                RadioOption("off", "Turn off Tunnel", "Stop the active tunnel process or funnel", "safe"),
                RadioOption("status", "Status", "Show active tunnel backend, mode, and public address", "info"),
            ],
            subtitle="Manage Tailscale Funnel.",
            step_note=paint("gateway domain", theme.muted),
        )
        idx = sub.ask(0)
        if idx < 0:
            return None
        cmd = sub.items[idx].key
        if cmd == "status":
            self.domain_screen()
            return 0
        if cmd in ("ts", "off") and not self.stack.env_file.is_file():
            panel("Configuration not created", ["Use Full setup before changing the tunnel."], width(), theme.warn)
            return 1
        if self.dry_run and cmd in ("ts", "off"):
            panel("Gateway domain", ["Preview only. The tunnel and its settings were not changed."], width(), theme.frame)
            return 0
        script = self.stack.tunnel
        self.limit = width()
        ok = False
        text = ""
        if cmd == "doctor":
            with Spinner("running tunnel doctor") as spin:
                try:
                    out = subprocess.run([script, "doctor"], capture_output=True, text=True, timeout=30)
                    ok = (out.returncode == 0)
                    text = (out.stdout or "").strip() or (out.stderr or "").strip()
                except (OSError, subprocess.SubprocessError) as exc:
                    ok, text = False, str(exc)
                spin.close(OK if ok else BAD, "tunnel doctor")
        elif cmd == "ts":
            try:
                before = env_read(self.stack.env_file)
            except (OSError, UnicodeError):
                panel("Gateway domain", ["Could not read the settings. The tunnel was not started."], self.limit, theme.warn)
                return 1
            self.sync_config(before)
            current_key = self.env.get("MSE_TAILSCALE_KEY", "")
            if not current_key:
                field = Field("TAILSCALE_KEY", "tailscale key", True, "", "tskey-auth-... from login.tailscale.com/admin/settings/keys")
                editor = FieldEditor(
                    paint("TS", theme.accent, theme.bold) + paint(" " + g.half + " ", theme.muted) + paint("Tailscale Auth Key", theme.title),
                    [field],
                    subtitle="Enter your Tailscale auth key (or press Esc to cancel).",
                )
                if not editor.ask() or not field.value.strip():
                    return None
                current_key = field.value.strip()
                try:
                    env_write(self.stack.env_file, {"MSE_TAILSCALE_KEY": current_key},
                              expected={"MSE_TAILSCALE_KEY": before.get("MSE_TAILSCALE_KEY")})
                except (ConfigChanged, OSError, UnicodeError):
                    panel("Gateway domain", ["The key was not saved. Reopen this item; the tunnel was not started."], self.limit, theme.warn)
                    return 1
                self.env["MSE_TAILSCALE_KEY"] = current_key
                self._saved_keys.add("MSE_TAILSCALE_KEY")
            with Spinner("tailscale up & funnel") as spin:
                try:
                    out = subprocess.run([script, "up"], capture_output=True, text=True, timeout=180)
                    if out.returncode == 0:
                        out = subprocess.run([script, "funnel", self.stack.port], capture_output=True, text=True, timeout=180)
                    ok = out.returncode == 0
                    text = (out.stdout or "").strip() or (out.stderr or "").strip()
                except (OSError, subprocess.SubprocessError) as exc:
                    ok, text = False, str(exc)
                spin.close(OK if ok else BAD, "tailscale")
        elif cmd == "off":
            with Spinner("stopping tunnel") as spin:
                try:
                    out = subprocess.run([script, "off"], capture_output=True, text=True, timeout=30)
                    ok = out.returncode == 0
                    text = "tunnel turned off" if ok else ((out.stderr or out.stdout or "").strip() or "Tunnel stop was not confirmed")
                except (OSError, subprocess.SubprocessError) as exc:
                    ok, text = False, str(exc)
                spin.close(OK if ok else BAD, "off")
        if cmd == "ts":
            lines = text.splitlines()
            candidate = lines[-1].strip() if lines and ok else ""
            clean_origin = public_address(candidate, "")
            if not candidate.startswith("https://") or candidate != clean_origin:
                ok = False
            try:
                current = env_read(self.stack.env_file)
                self.sync_config(current)
                saved = current.get("MSE_PUBLIC_URL")
            except (OSError, UnicodeError):
                saved = None
            if not ok or candidate != saved:
                ok = False
                rows = [paint("Tunnel address was not confirmed in settings. Check Tunnel Doctor.", theme.warn)]
            else:
                rows = [fact("saved address", clean_origin)]
                external_ok = "tunnel: external https check ok" in lines
                rows.append(paint("External HTTPS check passed." if external_ok else "External reachability was not confirmed.", theme.text if external_ok else theme.warn))
                if saved != before.get("MSE_PUBLIC_URL"):
                    try:
                        reloaded = subprocess.run(["systemctl", "restart", "mse-router"], capture_output=True, text=True, timeout=60)
                        ok = reloaded.returncode == 0
                    except (OSError, subprocess.SubprocessError):
                        ok = False
                    if not ok:
                        rows.append(paint("Address saved. Gateway reload was not confirmed. Check Services.", theme.warn))
        else:
            rows = [paint(clip(self.safe_line(line), self.limit - 6), theme.text if ok else theme.warn)
                    for line in (text.splitlines() or ["N/A"])[-6:]]
        panel("gateway domain · " + cmd, rows, self.limit, theme.good if ok else theme.bad)
        return 0 if ok else 1

    def config_form(self, action):
        descriptions = {
            "bot_token": ("Bot token", "Only the bot token changes. Running bot and dashboard services reload."),
            "owner_id": ("Owner ID", "Only the numeric owner changes. Running bot and dashboard services reload."),
            "telegram_app": ("Telegram API app", "Save the API credentials. Running bot and dashboard services reload."),
            "tunnel_key": ("Tailscale auth key", "Store this key for the next tunnel setup. The current connection stays up."),
            "model": ("AI model", "Apply only the model. Tab cycles through the gateway's reported choices."),
            "limits": ("Daily limits", "Apply only the limits you change. Other settings and services stay untouched."),
            "port": ("Upstream port", "Save the local backend port. Restart the gateway in Services when ready."),
        }
        definitions = {
            "bot_token": [("BOT_TOKEN", "Bot token", "MSE_BOT_TOKEN", True, "", "Replace the token from BotFather")],
            "owner_id": [("OWNER_ID", "Telegram owner ID", "MSE_OWNER_ID", False, "", "Positive numeric Telegram user ID")],
            "telegram_app": [
                ("API_ID", "API ID", "MSE_API_ID", False, "", "Telegram application ID"),
                ("API_HASH", "API hash", "MSE_API_HASH", True, "", "32 hexadecimal characters"),
            ],
            "tunnel_key": [("TAILSCALE_KEY", "Auth key", "MSE_TAILSCALE_KEY", True, "", "Tailscale tskey-auth key")],
            "model": [("MODEL", "Model", "MSE_MODEL", False, "", "Exact backend model name")],
            "limits": [
                ("QUOTA", "Request quota", "MSE_DAILY_QUOTA", False, "200", "Requests per device per day"),
                ("DUMP_QUOTA", "Dump quota", "DUMP_QUOTA", False, self.env.get("MSE_DUMP_QUOTA", "0"), "Dumps per day; 0 means unlimited"),
            ],
            "port": [("UPSTREAM_PORT", "Backend port", "MSE_UPSTREAM_PORT", False, "40848", "1-65535; different from the gateway port")],
        }
        title, note = descriptions[action]
        fields = []
        keys = {}
        for name, label, key, secret, fallback, hint in definitions[action]:
            fields.append(Field(name, label, secret, self.env.get(key, fallback), hint))
            keys[name] = key
        if action == "model" and self.env.get("MSE_ADMIN_TOKEN"):
            try:
                reply = self.stack.admin_models()
                fields[0].choices = models_from(reply.get("models")) or [] if isinstance(reply, dict) else []
                current = reply.get("model") if isinstance(reply, dict) else None
                if text_or(current, ""):
                    fields[0].value = current.strip()
            except (OSError, ValueError, TypeError, AttributeError):
                pass
        return title, note, fields, keys

    def apply_router_value(self, key, value):
        target, payload = {
            "MSE_MODEL": ("model", "model"),
            "MSE_DAILY_QUOTA": ("quota", "quota"),
            "DUMP_QUOTA": ("dump-quota", "dumpQuota"),
        }[key]
        try:
            expected = value if key == "MSE_MODEL" else int(value)
            reply = self.stack.admin_json(target, payload={payload: expected}, timeout=8, limit=65536)
            return reply.get("ok") is True and type(reply.get(payload)) is type(expected) and reply[payload] == expected
        except (OSError, ValueError, TypeError):
            return False

    def ask_settings(self, action="model") -> bool | None:
        if not self.stack.env_file.is_file():
            panel("Configuration not created", ["Use Full setup first. No settings file was created."], width(), theme.warn)
            return False
        try:
            before = env_read(self.stack.env_file)
        except (OSError, UnicodeError):
            panel("Configuration unavailable", ["Could not read the settings file. Nothing was changed."], width(), theme.warn)
            return False
        self.sync_config(before)
        title, note, fields, keys = self.config_form(action)
        original = {f.name: f.value for f in fields}
        editor = FieldEditor(title, fields, subtitle=note)
        while editor.ask():
            changed = {keys[f.name]: f.value.strip() for f in fields if f.value.strip() != original[f.name]}
            if not changed:
                panel(title, ["No changes."], width(), theme.frame)
                return True
            invalid = next((f for f in fields if not f.value.strip() or f.check()), None)
            if invalid is not None:
                editor.index = fields.index(invalid)
                editor.banner_error = invalid.check() or (invalid.label + " is required")
                continue
            reserved = {int(v) for v in (self.stack.port, self.env.get("MSE_ADMIN_PORT")) if v and str(v).isascii() and str(v).isdigit()}
            if action == "port" and int(fields[0].value) in reserved:
                editor.banner_error = "The backend and gateway need different ports."
                continue
            if self.dry_run:
                panel(title, ["Preview only. Nothing was saved or restarted."], width(), theme.frame)
                return True
            try:
                current = env_read(self.stack.env_file)
                if any(current.get(k) != before.get(k) for k in changed):
                    for key in changed:
                        if key in current:
                            self.env[key] = current[key]
                        else:
                            self.env.pop(key, None)
                    panel(title, ["Configuration changed elsewhere. Reopen this item before saving."], width(), theme.warn)
                    return False
                verified_model = action == "model" and self.env.get("MSE_ADMIN_TOKEN")
                if verified_model and not self.apply_router_value("MSE_MODEL", changed["MSE_MODEL"]):
                    panel(title, ["Gateway did not confirm the model. The settings file was not changed."], width(), theme.warn)
                    return False
                try:
                    env_write(self.stack.env_file, changed, expected={k: before.get(k) for k in changed})
                except ConfigChanged:
                    note = "Gateway accepted the model; the settings file changed before saving." if verified_model else "Configuration changed elsewhere; nothing was saved."
                    panel(title, [note + " Reopen this item."], width(), theme.warn)
                    return False
                except (OSError, UnicodeError):
                    text = "The gateway accepted the model, but the settings file was not updated." if verified_model else "Could not write the settings file. Nothing was restarted."
                    panel(title, [text], width(), theme.warn)
                    return False
                self.env.update(changed)
                self._saved_keys.update(changed)
                for name, env_key in (("MODEL", "MSE_MODEL"), ("QUOTA", "MSE_DAILY_QUOTA"), ("DUMP_QUOTA", "DUMP_QUOTA"), ("UPSTREAM_PORT", "MSE_UPSTREAM_PORT")):
                    if env_key in changed:
                        self.settings[name] = changed[env_key]
                if action == "limits":
                    failed = []
                    if self.env.get("MSE_ADMIN_TOKEN"):
                        failed = [key for key, value in changed.items() if not self.apply_router_value(key, value)]
                    if failed:
                        note = "Saved. The gateway did not confirm: " + ", ".join(failed) + "."
                    else:
                        note = "Saved and applied to the gateway." if self.env.get("MSE_ADMIN_TOKEN") else "Saved. Live limits were not verified."
                elif action in ("bot_token", "owner_id", "telegram_app") and self.stack.installed():
                    try:
                        result = subprocess.run(["systemctl", "try-restart", "mse-dashboard.service", "mse-bot.service"],
                                                capture_output=True, timeout=60)
                        note = "Saved. Reload requested for running dashboard and bot services." if result.returncode == 0 else "Saved. Service reload was not confirmed. Check Services."
                    except (OSError, subprocess.SubprocessError):
                        note = "Saved. Service reload was not confirmed. Check Services."
                elif action == "port":
                    self.stack.upstream_port = changed["MSE_UPSTREAM_PORT"]
                    note = "Saved. Restart the gateway in Services to use the new port."
                elif action == "model":
                    note = "Saved and accepted by the gateway." if verified_model else "Saved. The live model was not verified."
                elif action == "tunnel_key":
                    note = "Key saved. The current tunnel was not changed."
                else:
                    note = "Saved. Use Full setup when ready to install the services."
                panel(title, [note], width(), theme.frame)
                return True
            except (OSError, UnicodeError):
                panel(title, ["Could not read the configuration. Reopen this item to check it."], width(), theme.warn)
                return False
        return None

    def contrib_or(self, name: str) -> str:
        return self.credentials.get(name, "") or self.env.get("MSE_" + name, "")

    def confirm_install(self, update=False):
        title = "Update MSE" if update else "Confirm full setup"
        action = "Update now" if update else "Install or repair now"
        menu = Menu(title, [
            RadioOption("back", "Cancel", "Leave the system unchanged"),
            RadioOption("apply", action, "Run the installer; service units and dependencies may change"),
        ], subtitle="Existing data is kept. Running services may restart.")
        return menu.ask(0) == 1

    def uninstall_paths(self, wipe: bool) -> tuple[Path, ...]:
        configured = (Path(self.prefix), Path(self.env_file), Path(self.state_dir))
        defaults = (Path(DEFAULT_PREFIX), Path(DEFAULT_ENV), Path(DEFAULT_STATE))
        if configured != defaults:
            raise ValueError("Automatic removal requires the standard MSE install paths. Remove custom installs manually.")
        targets = (configured[0],) + ((configured[1].parent, configured[2]) if wipe else ())
        for target in (*configured, *targets):
            if any(part.is_symlink() for part in (target, *target.parents)):
                raise ValueError("Automatic removal cannot follow symlinked paths.")
        if any(target.exists() and not target.is_dir() for target in targets):
            raise ValueError("An MSE removal directory is not a directory.")
        if self.stack.tunnel != "/usr/local/bin/mse-tunnel.sh":
            raise ValueError("Automatic removal requires the standard MSE tunnel script path.")
        return targets

    def ask_uninstall(self) -> bool:
        sub = Menu(
            paint("2", theme.accent, theme.bold) + paint(" " + g.half + " ", theme.muted) + paint("Uninstall MSE", theme.title),
            [
                RadioOption("cancel", "Cancel", "Change nothing"),
                RadioOption("keep", "Remove services & code (keep state & keys)", "Remove the units and /opt/mse; /etc/mse and /var/lib/mse stay", "safe"),
                RadioOption("purge", "Remove everything: code, config, state", "Plus /etc/mse (tokens) and /var/lib/mse (devices, log)"),
            ],
            subtitle="How deep the removal goes.",
            step_note=paint("uninstall", theme.muted),
        )
        idx = sub.ask(0)
        if idx < 0 or sub.items[idx].key == "cancel":
            return False
        self.purge_all = sub.items[idx].key == "purge"
        return True

    def confirm_wipe(self) -> bool:
        self.limit = width()
        targets = [
            mark(BAD) + " " + paint("services: mse-router, mse-bot, mse-dashboard, mse-watchdog", theme.text),
            mark(BAD) + " " + paint("code: %s, /usr/local/bin/mse, /usr/local/bin/mse-tunnel.sh" % self.prefix, theme.text),
            mark(BAD) + " " + paint("settings and state: %s, %s" % (self.env_file, self.state_dir), theme.text),
            mark(BAD) + " " + paint("tunnel: tailscale funnel/serve is turned off (the node stays in the tailnet)", theme.text),
        ]
        panel("full wipe targets", targets, self.limit, theme.bad, pill("DESTRUCTIVE", theme.badge_bad))
        if not has_tty() or not review_output(confirm=True):
            return False
        sub = Menu(
            paint("!", theme.bad, theme.bold) + paint(" " + g.half + " ", theme.muted) + paint("Confirm Full Wipe", theme.title),
            [
                RadioOption("cancel", "Cancel, keep everything", "Exit without deleting anything", "safe default"),
                RadioOption("wipe", "Yes, delete MSE completely", "Stop the services and delete everything listed above", "destructive"),
            ],
            subtitle="Choose the removal action and press Enter. Cancel keeps everything.",
            step_note=paint("danger", theme.bad),
        )
        idx = sub.ask(0)
        return idx >= 0 and sub.items[idx].key == "wipe"

    def do_uninstall(self, wipe: bool) -> int:
        self.limit = width()
        try:
            targets = self.uninstall_paths(wipe)
        except (OSError, ValueError) as exc:
            panel("Removal blocked", [str(exc)], self.limit, theme.warn)
            return 2
        rows = []
        failed = False

        def run_command(argv, timeout):
            try:
                return subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
            except (OSError, subprocess.SubprocessError):
                return None

        for unit in ("mse-watchdog.timer", "mse-dashboard.service", "mse-bot.service", "mse-router.service"):
            for action in ("stop", "disable"):
                result = run_command(["systemctl", action, unit], 60)
                if result is None or result.returncode:
                    observed = run_command(["systemctl", "show", "--property=LoadState", "--value", unit], 10)
                    if observed is not None and observed.returncode in (0, 4) and observed.stdout.strip() == "not-found":
                        rows.append(paint("Already absent: " + unit, theme.muted))
                        break
                    rows.extend([paint(f"Could not confirm {action} for {unit}.", theme.bad),
                                 paint("MSE files were left in place.", theme.text)])
                    panel("Removal stopped", rows, self.limit, theme.warn)
                    return 2
            else:
                rows.append(paint("Stopped and disabled: " + unit, theme.text))
        if wipe and Path(self.stack.tunnel).exists():
            result = run_command([self.stack.tunnel, "off"], 120)
            if result is None or result.returncode:
                rows.extend([paint("Tunnel stop was not confirmed.", theme.warn), paint("MSE files were left in place.", theme.text)])
                panel("Removal stopped", rows, self.limit, theme.warn)
                return 2
            rows.append(paint("Tunnel stop command completed.", theme.text))
        for target in targets:
            try:
                shutil.rmtree(target)
                rows.append(paint(g.cross + " " + str(target), theme.text))
            except FileNotFoundError:
                rows.append(paint("Already absent: " + str(target), theme.muted))
            except OSError as exc:
                failed = True
                rows.append(paint(g.cross + " " + str(target) + ": " + str(exc), theme.bad))
        for unit_file in ("/etc/systemd/system/mse-router.service", "/etc/systemd/system/mse-bot.service", "/etc/systemd/system/mse-dashboard.service", "/etc/systemd/system/mse-watchdog.timer", "/etc/systemd/system/mse-watchdog.service", "/usr/local/bin/mse"):
            try:
                Path(unit_file).unlink()
            except FileNotFoundError:
                pass
            except OSError:
                failed = True
                rows.append(paint("Could not remove " + unit_file, theme.bad))
        reload = run_command(["systemctl", "daemon-reload"], 60)
        if reload is None or reload.returncode:
            failed = True
            rows.append(paint("Systemd did not confirm reloading its unit list.", theme.warn))
        panel("Removal incomplete" if failed else "Removal finished", rows or [paint("there was nothing to remove", theme.muted)], self.limit, theme.warn)
        return 2 if failed else 0

    def execute_action(self):
        action = self.action
        if action in ("health", "diag", "router", "ping", "domain", "install", "update"):
            try:
                self.sync_config(env_read(self.stack.env_file))
            except (OSError, UnicodeError):
                panel("Configuration unavailable", ["Could not read the current settings. No action was started."], width(), theme.warn)
                return 1
        if action in ("bot_token", "owner_id", "telegram_app", "model", "limits", "port", "tunnel_key"):
            saved = self.ask_settings(action)
            return None if saved is None else 0 if saved else 1
        if action == "diag":
            return self.show_diagnostics()
        if action == "router":
            return self.show_router_diagnostics()
        if action == "ping":
            return self.show_ping()
        if action == "version":
            write(self.stack.version())
            return 0
        if action == "health":
            snapshot = self.stack.probe_all()
            self.show_health(snapshot)
            return 0 if all(kind == "up" for _, kind, _ in snapshot) else 1
        if action == "domain":
            return self.ask_domain()
        if action == "service":
            if self.ask_service():
                return 0 if self.do_service() else 1
            return None
        if action == "uninstall":
            if not self.ask_uninstall() or (self.purge_all and not self.confirm_wipe()):
                return None
            return self.do_uninstall(wipe=self.purge_all)
        if action not in ("install", "update"):
            return None
        if action == "update" and (not self.stack.installed() or not self.stack.env_file.is_file()):
            panel("Update MSE", ["No complete installed stack was found. Choose Full setup."], width(), theme.warn)
            return None
        prior = dict(self.credentials)
        prior_settings = dict(self.settings)
        try:
            if action == "install" and not self.prepare_full_setup():
                return None
            if not self.confirm_install(update=action == "update"):
                return None
            if not self.run_checks():
                panel("Stopped", ["Preflight did not pass. " + "; ".join(self.notes[-2:])], width(), theme.warn)
                return 2
            code = self.run_installer()
            if code == 0 and not self.dry_run:
                self.sync_config(env_read(self.stack.env_file))
                panel("Next steps", ["Use Diagnostics to verify running services or Services & maintenance to read logs."], width(), theme.frame)
            return code
        finally:
            self.credentials = prior
            self.settings = prior_settings

    def run(self) -> int:
        if not sys.stdout.isatty() or not has_tty():
            snapshot = self.stack.probe_all()
            self.show_health(snapshot)
            return 0 if all(kind == "up" for _, kind, _ in snapshot) else 1
        if not COLOR:
            return self.run_interactive()
        fd, owned = open_tty_fd()
        if fd is None:
            raise TerminalInputError
        try:
            with echo_guard(fd):
                return self.run_interactive()
        finally:
            if owned:
                os.close(fd)

    def run_interactive(self) -> int:
        global _SCREEN_UI, _BRAND_LINES
        previous = _SCREEN_UI, _BRAND_LINES
        _SCREEN_UI = bool(COLOR and sys.stdout.isatty())
        try:
            if _SCREEN_UI:
                flush("\033[?2004h")
                banner = io.StringIO()
                with redirect_stdout(banner):
                    self.banner()
                _BRAND_LINES = banner.getvalue().strip("\n").splitlines()
            else:
                self.banner()
            result = 0
            while self.ask_action():
                before = _OUTPUT_EPOCH
                code = self.execute_action()
                if code is not None:
                    result = code
                if _SCREEN_UI and _OUTPUT_EPOCH > max(before, _REVIEWED_EPOCH):
                    review_output()
            return result
        finally:
            leave_screen()
            if _SCREEN_UI:
                restore_control("\033[?2004l")
            _SCREEN_UI, _BRAND_LINES = previous


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if args:
        write("Run mse without arguments to open the menu.")
        return 2
    handlers = {}
    try:
        setup = Setup(args)
        if threading.current_thread() is threading.main_thread():
            for name, handler in (("SIGWINCH", _on_winch), ("SIGTERM", _on_termination), ("SIGHUP", _on_termination)):
                sig = getattr(signal, name, None)
                if sig is not None:
                    previous = signal.getsignal(sig)
                    if previous != signal.SIG_IGN or name == "SIGWINCH":
                        handlers[sig] = signal.signal(sig, handler)
        return setup.run()
    except BrokenPipeError:
        raise
    except TerminalClosed as event:
        return event.code
    except TerminalInputError:
        restore_terminal()
        write("Interactive input is unavailable; the current form was not saved.")
        return 2
    except KeyboardInterrupt:
        restore_terminal()
        write("")
        panel("cancelled", [paint("interrupted, the terminal state is restored", theme.warn)], width(), theme.warn)
        return 130
    except Exception as exc:
        restore_terminal()
        write("")
        write(paint("  setup failed (%s). No credential values are shown." % type(exc).__name__, theme.bad))
        return 2
    finally:
        restore_terminal()
        for sig, previous in handlers.items():
            try:
                signal.signal(sig, previous)
            except (OSError, ValueError):
                pass


if __name__ == "__main__":
    try:
        exit_code = main(sys.argv[1:])
    except BrokenPipeError:
        with open(os.devnull, "wb") as sink:
            os.dup2(sink.fileno(), sys.stdout.fileno())
        exit_code = 1
    raise SystemExit(exit_code)
