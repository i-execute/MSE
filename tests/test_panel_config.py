import stat
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import pytest

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "Server"))
from bot import credentials
from stack import mse_setup


def fixture(tmp_path, monkeypatch, content):
    path = tmp_path / "mse.env"
    path.write_bytes(content)
    path.chmod(0o600)
    monkeypatch.setattr(credentials, "ENV_FILE", path)
    return path


def test_panel_preserves_unedited_lines_comments_mode_and_file_shape(tmp_path, monkeypatch):
    path = fixture(tmp_path, monkeypatch, b'# header\r\nOPTION = "old"\r\nEXTRA="kept"\nOPTION=other\nLAST=last')
    assert credentials.settings() == {"OPTION": "other", "EXTRA": "kept", "LAST": "last"}
    credentials.save("OPTION", "new")
    assert path.read_bytes() == b'# header\r\nOPTION=new\r\nEXTRA="kept"\nLAST=last'
    credentials.save("NEW", "value")
    assert path.read_bytes().endswith(b'LAST=last\nNEW=value\n')
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert list(tmp_path.iterdir()) == [path]


def test_simultaneous_panel_and_tui_edits_keep_distinct_values(tmp_path, monkeypatch):
    path = fixture(tmp_path, monkeypatch, b"ACTIVE=1\n")

    def change(n):
        if n % 2:
            credentials.save("FIELD_" + str(n), str(n))
        else:
            mse_setup.env_write(path, {"FIELD_" + str(n): str(n)})

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(change, range(40)))
    assert credentials.settings() == {"ACTIVE": "1", **{f"FIELD_{n}": str(n) for n in range(40)}}
    assert list(tmp_path.iterdir()) == [path]


def test_failed_panel_replace_keeps_old_settings_and_no_staging_file(tmp_path, monkeypatch):
    path = fixture(tmp_path, monkeypatch, b"ORIGINAL=1\n")
    with patch.object(credentials.os, "replace", side_effect=OSError("interrupted")):
        with pytest.raises(OSError):
            credentials.save("OPTION", "new")
    assert path.read_bytes() == b"ORIGINAL=1\n" and list(tmp_path.iterdir()) == [path]


@pytest.mark.parametrize(("key", "value"), [("x", "a"), ("A", "line\nnext"), ("A", None)])
def test_invalid_single_line_parameters_leave_config_unchanged(tmp_path, monkeypatch, key, value):
    path = fixture(tmp_path, monkeypatch, b"ORIGINAL=1\n")
    with pytest.raises(ValueError):
        credentials.save(key, value)
    assert path.read_bytes() == b"ORIGINAL=1\n"


def test_invalid_settings_target_is_rejected_without_writing(tmp_path, monkeypatch):
    data = fixture(tmp_path, monkeypatch, b"ORIGINAL=1\n")
    link = tmp_path / "alternate"
    link.symlink_to(data)
    monkeypatch.setattr(credentials, "ENV_FILE", link)
    with pytest.raises(OSError):
        credentials.settings()
    with pytest.raises(OSError):
        credentials.save("OPTION", "new")
    assert data.read_bytes() == b"ORIGINAL=1\n" and link.is_symlink()
    oversized = tmp_path / "large"
    with oversized.open("wb") as f:
        f.truncate((1 << 20) + 1)
    monkeypatch.setattr(credentials, "ENV_FILE", oversized)
    with pytest.raises(OSError):
        credentials.settings()


@pytest.mark.parametrize("config", [None, {}, {"MSE_PUBLIC_URL":"https://mse-gateway.example.ts.net"},
                                    {"MSE_PUBLIC_URL":None, "MSE_ADMIN_TOKEN":"fixture"},
                                    {"MSE_PUBLIC_URL":"https://mse-gateway.example.ts.net", "MSE_ADMIN_TOKEN":""}])
def test_unlinked_or_partial_panel_config_has_no_broken_button(config):
    assert credentials.panel_url(config) == ""


def test_saved_settings_cannot_make_next_read_exceed_the_bound(tmp_path, monkeypatch):
    path = fixture(tmp_path, monkeypatch, b"ACTIVE=1\n")
    with pytest.raises(ValueError):
        credentials.save("OPTION", "я" * (1 << 19))
    assert credentials.settings() == {"ACTIVE": "1"}
    assert list(tmp_path.iterdir()) == [path]
