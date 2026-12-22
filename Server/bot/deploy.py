import json
import os
import subprocess
import tempfile
from pathlib import Path


from .credentials import origin
from .i18n import text


def publish(token, owner):
    url = origin(token) + "/MSE/index.html"
    if int(owner) <= 0:
        raise ValueError(text("owner"))
    with tempfile.TemporaryDirectory(prefix="mse-cloud-") as tmp:
        root = Path(tmp)
        dist = root / "dist" / "MSE"
        dist.mkdir(parents=True)
        for name in ("index.html", "app.js", "i18n.js", "style.css"):
            (dist / name).write_bytes((Path(__file__).parent / "web" / name).read_bytes())
        endpoint = Path("tgcloud/endpoints/mseAccess.js")
        (root / endpoint).parent.mkdir(parents=True)
        source = Path(__file__).with_name("endpoint.js").read_text()
        (root / endpoint).write_text(source.replace("OWNER_ID", str(int(owner))))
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
        snapshot = root / ".tgcloud/static.json"
        if snapshot.exists():
            remote = json.loads(snapshot.read_text())
            if set(remote["manifest"]) - {"MSE/" + p.name for p in dist.iterdir()}:
                raise ValueError(text("dedicated"))
            config = remote.get("config") or {}
            (root / "tgcloud.jsonc").write_text(json.dumps({"static": {**config, "source": "dist"}}))
        cli("push", str(endpoint), "dist")
    return url
