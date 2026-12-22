import json
import os
import re
import subprocess
import tempfile
from pathlib import Path


def origin(token):
    if not re.fullmatch(r"app[0-9]+:[A-Za-z0-9_-]+", token):
        raise ValueError("Invalid Telegram Serverless CLI token")
    return "https://" + token.split(":")[0] + ".tgcloud.ai"


def publish(token, owner, gateway, *, endpoint_only=False):
    url = origin(token) + "/MSE/index.html"
    gateway = gateway.rstrip("/")
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]{1,5})?", gateway) or int(owner) <= 0:
        raise ValueError("Configure a public HTTPS gateway and a positive Telegram ID")
    with tempfile.TemporaryDirectory(prefix="mse-cloud-") as tmp:
        root = Path(tmp)
        dist = root / "dist" / "MSE"
        dist.mkdir(parents=True)
        for name in ("index.html", "app.js", "style.css"):
            (dist / name).write_bytes((Path(__file__).parent / "web" / name).read_bytes())
        endpoint = Path("tgcloud/endpoints/mseAccess.js")
        (root / endpoint).parent.mkdir(parents=True)
        (root / endpoint).write_text(
            "export default function(input, ctx) {\n"
            f"  if (ctx.initData?.user?.id !== {int(owner)}) return null;\n"
            f"  return {{gateway: {json.dumps(gateway)}}};\n"
            "}\n"
        )
        (root / "tgcloud.jsonc").write_text(json.dumps({"static": {"source": "dist"}}))
        env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG") if k in os.environ}
        env.update(TGCLOUD_TOKEN=token, CI="1")

        def cli(*args):
            subprocess.run(
                ["npx", "--yes", "--ignore-scripts", "@tgcloud/cli@0.3.0", *args],
                cwd=root,
                env=env,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=150,
                check=True,
            )

        cli("fetch")
        if endpoint_only:
            cli("push", str(endpoint))
            return url
        snapshot = root / ".tgcloud/static.json"
        if snapshot.exists():
            remote = json.loads(snapshot.read_text())
            if set(remote["manifest"]) - {"MSE/" + p.name for p in dist.iterdir()}:
                raise ValueError("Use a dedicated Serverless app. Existing pages were preserved.")
            config = remote.get("config") or {}
            (root / "tgcloud.jsonc").write_text(json.dumps({"static": {**config, "source": "dist"}}))
        cli("push", str(endpoint), "dist")
    return url
