import os
import re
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


def app_id(token):
    if not re.fullmatch(r"app[0-9]+:[A-Za-z0-9_-]+", token):
        raise ValueError(text("invalid_token"))
    return token.split(":")[0]


def origin(token):
    return "https://" + app_id(token) + ".tgcloud.ai"


class Credentials:
    def __init__(self):
        self.owner = int(os.environ["MSE_OWNER_ID"])
        self.token = os.environ["MSE_BOT_TOKEN"]
        self.cloud = os.getenv("MSE_TGCLOUD_TOKEN", "")
        self.api_id = int(os.getenv("MSE_API_ID") or 0)
        self.api_hash = os.getenv("MSE_API_HASH")
        self.admin_url = os.environ["MSE_ADMIN_URL"].rstrip("/")
        self.admin_token = os.environ["MSE_ADMIN_TOKEN"]
        if self.owner <= 0 or not self.token or not self.admin_token or not re.fullmatch(
            r"http://127[.]0[.]0[.]1:[0-9]+", self.admin_url
        ):
            raise ValueError(text("credentials"))


def settings():
    return dict(
        line.split("=", 1)
        for line in ENV_FILE.read_text().splitlines()
        if "=" in line and not line.startswith("#")
    )


def save(key, value):
    lines = [line for line in ENV_FILE.read_text().splitlines() if not line.startswith(key + "=")]
    tmp = ENV_FILE.with_suffix(".dashboard.tmp")
    with os.fdopen(os.open(tmp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_NOFOLLOW, 0o600), "w") as f:
        f.write("\n".join([*lines, f"{key}={value}", ""]))
    tmp.replace(ENV_FILE)
