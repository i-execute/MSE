import importlib.util
from pathlib import Path

import pytest

tool = Path(__file__).resolve().parents[1] / "Extensions" / "tools" / "sync-question-controls.py"
spec = importlib.util.spec_from_file_location("question_shell_sync", tool)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


@pytest.mark.parametrize(("left", "right", "same"), [
    ("function f(){\n  return 3;\n}", "function f(){\n\n      return 3;\n}", True),
    ("const notes = ['A', 'B'];", "const notes=['A', 'B'];", True),
    ("const message=`first\n  next`;", "const message=`first\nnext`;", False),
    ("function f(){return 3;}", "function f(){return\n3;}", False),
    ("// keep attribution\nconst a=1;", "// remove attribution\nconst a=1;", False),
    ("const pattern=/a b/;", "const pattern=/ab/;", False),
    ("const a=3;", "const a=4;", False),
])
def test_layout_normalization_preserves_tokens_comments_and_line_terminators(left, right, same):
    assert sync.equal_js_layout(left, right) is same


def test_source_projection_preserves_platform_only_lines():
    source = "function f(){\n  const shared = 1;\n  return shared;\n}\n"
    revised = source.replace("shared = 1", "shared = 2")
    platform = source.replace("  return shared;", "  return platformAdapter(shared);")
    actual, changes = sync.transfer(source, revised, platform, "local")
    assert changes == 1
    assert actual == platform.replace("shared = 1", "shared = 2")
    with pytest.raises(ValueError, match="platform conflict"):
        sync.transfer(source, revised, source.replace("shared = 1", "shared = 9"), "conflict")


def test_release_lock_without_history_detects_source_and_package_drift(tmp_path):
    import shutil
    import subprocess
    import sys

    extensions = tmp_path / "Extensions"
    for subdir in ("tools", "src", "Desktop", "Android", "iOS"):
        shutil.copytree(sync.ROOT / "Extensions" / subdir, extensions / subdir)
    script = extensions / "tools" / tool.name

    def check():
        return subprocess.run([sys.executable, str(script), "--check"], cwd=tmp_path, capture_output=True, text=True)

    assert not (tmp_path / ".git").exists()
    result = check()
    assert result.returncode == 0, result.stderr
    source = tmp_path / sync.SOURCE
    before = source.read_bytes()
    source.write_bytes(before + b"\n")
    result = check()
    assert result.returncode != 0
    assert "shell lock is stale" in result.stderr and sync.SOURCE in result.stderr
    source.write_bytes(before)
    package = tmp_path / sync.PLATFORMS[0]
    package.write_bytes(package.read_bytes() + b"\n")
    result = check()
    assert result.returncode != 0
    assert "shell lock is stale" in result.stderr and sync.PLATFORMS[0] in result.stderr
