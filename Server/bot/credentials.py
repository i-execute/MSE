import fcntl
import hmac
import os
import re
import stat
import tempfile
from pathlib import Path

from .i18n import text

ENV_FILE = Path(os.getenv("MSE_ENV_FILE", "/etc/mse/mse.env"))
FIELDS = {
    "MSE_REQUEST_NOTIFY_EVERY": r"[0-9]{1,8}",
    "MSE_TAILSCALE_KEY": r"tskey-auth-[a-zA-Z0-9_-]{10,}",
    "MSE_API_ID": r"[1-9][0-9]{0,9}",
    "MSE_API_HASH": r"[0-9a-fA-F]{32}",
    "MSE_BOT_TOKEN": r"[0-9]+:[a-zA-Z0-9_-]{30,}",
}


def panel_path(admin_token):
    return "/" + hmac.digest(admin_token.encode(), b"mse-dashboard-v1", "sha256").hex() + "/"


def panel_url(config):
    if not isinstance(config, dict):
        return ""
    base, token = config.get("MSE_PUBLIC_URL"), config.get("MSE_ADMIN_TOKEN")
    if not isinstance(base, str) or not isinstance(token, str) or not token.strip():
        return ""
    base = base.rstrip("/")
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+[.]ts[.]net", base):
        return ""
    return base + "/dashboard" + panel_path(token)


class Credentials:
    def __init__(self):
        self.owner = int(os.environ["MSE_OWNER_ID"])
        self.token = os.environ["MSE_BOT_TOKEN"]
        self.api_id = int(os.getenv("MSE_API_ID") or 0)
        self.api_hash = os.getenv("MSE_API_HASH")
        self.admin_url = os.environ["MSE_ADMIN_URL"].rstrip("/")
        self.admin_token = os.environ["MSE_ADMIN_TOKEN"]
        if self.owner <= 0 or not self.token or not self.admin_token or not re.fullmatch(
            r"http://127[.]0[.]0[.]1:[0-9]+", self.admin_url
        ):
            raise ValueError(text("credentials"))


def _source():
    fd = os.open(ENV_FILE, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > 1 << 20:
            raise OSError("Invalid settings file")
        data = stream.read((1 << 20) + 1)
        if len(data) > 1 << 20:
            raise OSError("Invalid settings file")
        return data.decode("utf-8"), info


def settings():
    source, _ = _source()
    config = {}
    for line in source.splitlines():
        key, sep, value = line.partition("=")
        key = key.strip()
        if sep and key and not key.startswith("#"):
            config[key] = value.strip().strip('"').strip("'")
    return config


def save(key, value):
    if (not isinstance(key, str) or not re.fullmatch(r"[A-Z][A-Z0-9_]*", key) or not isinstance(value, str)
            or len(value) > 1 << 20 or "\0" in value or (value and value.splitlines() != [value])):
        raise ValueError(text("parameters"))
    directory = os.open(ENV_FILE.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(directory, fcntl.LOCK_EX)
        source, info = _source()
        result = []
        found = False
        for line in source.splitlines(keepends=True):
            field, sep, _ = line.partition("=")
            if not sep or field.strip() != key:
                result.append(line)
            elif not found:
                result.append(key + "=" + value + ("\r\n" if line.endswith("\r\n") else "\n"))
                found = True
        if not found:
            if result and not result[-1].endswith(("\r", "\n")):
                result.append("\n")
            result.append(key + "=" + value + "\n")
        data = "".join(result).encode("utf-8")
        if len(data) > 1 << 20:
            raise ValueError(text("parameters"))
        fd, staging = tempfile.mkstemp(prefix=".mse-panel-", dir=ENV_FILE.parent)
        try:
            with os.fdopen(fd, "wb") as stream:
                fresh = os.fstat(fd)
                if (fresh.st_uid, fresh.st_gid) != (info.st_uid, info.st_gid):
                    os.fchown(fd, info.st_uid, info.st_gid)
                os.fchmod(fd, stat.S_IMODE(info.st_mode) & 0o600)
                stream.write(data)
                stream.flush()
                os.fsync(fd)
            os.replace(staging, ENV_FILE)
            try:
                os.fsync(directory)
            except OSError:
                pass
        finally:
            Path(staging).unlink(missing_ok=True)
    finally:
        os.close(directory)
