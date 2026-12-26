import json
import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TUNNEL_SCRIPT = ROOT / "Server" / "stack" / "mse-tunnel.sh"


def fixture_env(root):
    return {**{k:v for k,v in os.environ.items() if not k.startswith("MSE_")},
            "MSE_STATE_DIR":str(root), "MSE_ENV_FILE":str(root / "absent.env"),
            "MSE_TAILSCALE_BIN":"missing-test-binary"}


def test_tunnel_status_json():
    with tempfile.TemporaryDirectory(prefix="mse-tunnel-fixture-") as temp:
        proc = subprocess.run(["bash", str(TUNNEL_SCRIPT), "status", "--json"], capture_output=True, text=True, env=fixture_env(Path(temp)))
        assert proc.returncode == 0, proc.stderr
        data = json.loads(proc.stdout)
        assert data["installed"] is False and data["running"] is False
        assert data["backend"] == "tailscale"
        assert data["gateway_port"] is None


def test_tunnel_help_and_commands():
    with tempfile.TemporaryDirectory(prefix="mse-tunnel-fixture-") as temp:
        proc = subprocess.run(["bash", str(TUNNEL_SCRIPT), "invalidcmd"], capture_output=True, text=True, env=fixture_env(Path(temp)))
        assert proc.returncode != 0
        assert "cloudflared" not in proc.stderr


if __name__ == "__main__":
    test_tunnel_status_json()
    test_tunnel_help_and_commands()
    print("PASS: Gateway domain tunnel tests passed")
