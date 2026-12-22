"""Test for Gateway Domain options: Tailscale only."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TUNNEL_SCRIPT = ROOT / "Server" / "stack" / "mse-tunnel.sh"
SETUP_PY = ROOT / "Server" / "stack" / "mse_setup.py"

def test_tunnel_script_capabilities():
    script_content = TUNNEL_SCRIPT.read_text(encoding="utf-8")
    assert "cmd_funnel" in script_content
    assert "cmd_serve" in script_content
    assert "cloudflared" not in script_content

def test_tui_domain_integration():
    setup_content = SETUP_PY.read_text(encoding="utf-8")
    assert "def ask_domain(self)" in setup_content
    assert "cloudflared" not in setup_content
    assert "RadioOption(\"cf\"" not in setup_content
    assert "RadioOption(\"ts\"" in setup_content

if __name__ == "__main__":
    test_tunnel_script_capabilities()
    test_tui_domain_integration()
    print("PASS: tunnel_setup passed")
