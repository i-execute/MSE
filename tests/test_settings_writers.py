import os
import shutil
import stat
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server"))
from bot import credentials
from stack import mse_setup

STACK = ROOT / "Server" / "stack"
EDITOR = STACK / "edit-env.js"
NODE = shutil.which("node")


def edit(path, action, key="", value=b"", env=None, check=True):
    return subprocess.run([NODE, str(EDITOR), str(path), action] + ([key] if key else []),
                          input=value, capture_output=True, check=check, timeout=30, env=env)


def shell_function(file, name):
    text = file.read_text()
    start = text.index(name + "() {")
    return text[start:text.index("\n}\n", start) + 2]


def test_atomic_create_then_set_unset_preserves_unedited_bytes(tmp_path):
    p = tmp_path / "mse.env"
    source = b'# unchanged\r\nFIELD = one\r\nSTAY="two"\nFIELD=extra\nFINAL=three'
    edit(p, "create", value=source)
    assert stat.S_IMODE(p.stat().st_mode) == 0o600
    edit(p, "create", value=b"do not replace")
    assert p.read_bytes() == source
    old = p.stat()
    edit(p, "set", "FIELD", b"bounded value=not printed")
    assert p.read_bytes() == b'# unchanged\r\nFIELD=bounded value=not printed\r\nSTAY="two"\nFINAL=three'
    edit(p, "unset", "FIELD")
    expected = b'# unchanged\r\nSTAY="two"\nFINAL=three'
    assert p.read_bytes() == expected
    edit(p, "set", "NEW", b"value")
    assert p.read_bytes() == expected + b"\nNEW=value\n"
    assert (old.st_uid, old.st_gid, 0o600) == (p.stat().st_uid, p.stat().st_gid, stat.S_IMODE(p.stat().st_mode))
    assert list(tmp_path.iterdir()) == [p]


def test_concurrent_creates_keep_one_whole_document(tmp_path):
    p = tmp_path / "mse.env"
    options = [f"FIELD=value{i}\n".encode() for i in range(10)]
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(lambda value: edit(p, "create", value=value), options))
    assert p.read_bytes() in options
    assert list(tmp_path.iterdir()) == [p]


def test_settings_edit_fails_closed_and_never_echoes_value(tmp_path):
    p = tmp_path / "mse.env"
    secret = b"private-test-value"
    original = b"ONE=one\n"
    edit(p, "create", value=original)
    sym = tmp_path / "link"
    sym.symlink_to(p)
    for target, key, value in [(sym, "ONE", secret), (p, "ONE", secret+b"\nTWO=x"),
                                (p, "ONE", secret+b"\x00"), (p, "bad key", secret),
                                (tmp_path/"absent", "ONE", secret)]:
        result = edit(target, "set", key, value, check=False)
        assert result.returncode and secret not in result.stderr+result.stdout
        assert p.read_bytes() == original
    assert sym.is_symlink() and not (tmp_path/"absent").exists()


def test_directory_lock_python_fallback_uses_same_lock(tmp_path):
    bindir = tmp_path / "bin"
    bindir.mkdir()
    (bindir / "python3").symlink_to(sys.executable)
    p = tmp_path / "mse.env"
    env = {**os.environ, "PATH":str(bindir)}
    edit(p, "create", value=b"ORIGINAL=kept\n", env=env)
    edit(p, "set", "TWO", b"two", env=env)
    assert p.read_bytes() == b"ORIGINAL=kept\nTWO=two\n"


def safe_shell_fixture(tmp_path, source, name):
    root = tmp_path / name
    stack = root / "stack"
    stack.mkdir(parents=True)
    shutil.copyfile(EDITOR, stack / EDITOR.name)
    shutil.copyfile(STACK / "write-tunnel-state.js", stack / "write-tunnel-state.js")
    shutil.copyfile(STACK.parent / "private-files.js", root / "private-files.js")
    script = stack / source
    return root, stack, script


def test_installer_tunnel_tui_dashboard_share_directory_lock(tmp_path, monkeypatch):
    cfg = tmp_path / "config"
    cfg.mkdir()
    envfile = cfg / "mse.env"
    envfile.write_bytes(b"# keep this comment\nACTIVE=one\n")
    monkeypatch.setattr(credentials, "ENV_FILE", envfile)
    prefix, _, installer = safe_shell_fixture(tmp_path, "install.sh", "installer")
    _, _, tunnel = safe_shell_fixture(tmp_path, "mse-tunnel.sh", "tunnel")
    state = tmp_path / "tunnel-state"
    installer.write_text("set -euo pipefail\n" + shell_function(STACK / "install.sh", "env_set")
                         + '\nval=$(cat); env_set "$1" "$val"\n')
    tunnel.write_text("set -euo pipefail\nnote(){ :; }\n"+shell_function(STACK/"mse-tunnel.sh","write_state")
                      + '\nwrite_state serve 3456 "$1"\n')
    env = {**os.environ, "ENV_FILE":str(envfile), "PREFIX":str(prefix), "NODE_BIN":NODE,
           "STATE_DIR":str(state), "TUNNEL_BACKEND_FILE":str(state/"tunnel.json")}
    url = "https://mse-gateway.example.ts.net"
    def change(n):
        k, v = f"FIELD_{n}", str(n)
        if n == 0:
            subprocess.run(["bash", tunnel, url], check=True, capture_output=True, timeout=30, env=env)
        elif n % 3 == 0:
            subprocess.run(["bash", installer, k], input=v.encode(), check=True, capture_output=True, timeout=30, env=env)
        elif n % 3 == 1: credentials.save(k, v)
        else: mse_setup.env_write(envfile, {k:v})
    with ThreadPoolExecutor(max_workers=10) as pool: list(pool.map(change, range(40)))
    assert credentials.settings() == {"ACTIVE":"one","MSE_PUBLIC_URL":url,
                                      **{f"FIELD_{n}":str(n) for n in range(1,40)}}
    assert "# keep this comment" in envfile.read_text()
    assert list(cfg.iterdir()) == [envfile]


def test_invalid_or_oversized_text_is_not_silently_normalized(tmp_path):
    p = tmp_path / "mse.env"
    old = b"ORIGINAL=kept\n"
    edit(p, "create", value=old)
    for value in (b"\xff", b"v" * (1 << 20), b"v" * ((1 << 20) + 1)):
        assert edit(p, "set", "NEW", value, check=False).returncode
        assert p.read_bytes() == old
    p.write_bytes(b"ORIGINAL=\xff\n")
    assert edit(p, "set", "NEW", b"value", check=False).returncode
    assert p.read_bytes() == b"ORIGINAL=\xff\n"


def test_tunnel_persistence_updates_real_record_or_signals_failure(tmp_path):
    import json
    editor = STACK / "write-tunnel-state.js"
    envfile = tmp_path / "mse.env"
    edit(envfile, "create", value=b"ACTIVE=old\n")
    state = tmp_path / "tunnel.json"
    url = "https://mse-gateway.example.ts.net"
    def change(mode="serve", port="3456", address=url):
        return subprocess.run([NODE, editor, state, envfile, mode, port, address],capture_output=True,timeout=10)
    assert change().returncode == 0
    data = json.loads(state.read_text())
    assert (data["backend"],data["mode"],data["port"],data["url"]) == ("tailscale","serve",3456,url)
    assert stat.S_IMODE(state.stat().st_mode)==0o600 and url in envfile.read_text()
    assert change("off","3456","").returncode==0
    off = state.read_bytes()
    assert json.loads(off)["mode"]=="off"
    assert change("serve","bad",url).returncode and state.read_bytes()==off
    actual = tmp_path / "actual"
    envfile.rename(actual);envfile.symlink_to(actual)
    assert change().returncode and state.read_bytes()==off
    envfile.unlink();actual.rename(envfile)
    state.write_bytes(b'{"private-fixture')
    err=change()
    assert err.returncode and b"private-fixture" not in err.stderr and state.read_bytes()==b'{"private-fixture'


@pytest.mark.parametrize("separator", ["\x0b","\x0c","\x1c","\x1d","\x1e","\x85","\u2028","\u2029"])
def test_writers_agree_about_single_line_unicode_settings(tmp_path, monkeypatch, separator):
    p=tmp_path/"mse.env"
    old=b"ORIGINAL=kept\n"
    edit(p,"create",value=old)
    monkeypatch.setattr(credentials,"ENV_FILE",p)
    value="left"+separator+"right"
    with pytest.raises(ValueError):
        credentials.save("NEW", value)
    assert edit(p,"set","NEW",value.encode(),check=False).returncode
    assert p.read_bytes()==old and list(tmp_path.iterdir())==[p]
