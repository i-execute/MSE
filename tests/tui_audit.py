import ast
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'Server/stack/mse_setup.py'
sys.path.insert(0, str(SCRIPT.parent))
import mse_setup as ui


def test_tui_audit():
    tree = ast.parse(SCRIPT.read_text(encoding='utf-8'))
    functions = [node.name for node in tree.body if isinstance(node, ast.FunctionDef)]
    assert len(functions) == len(set(functions))
    used = {node.id for node in ast.walk(tree) if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)}
    for node in tree.body:
        if isinstance(node, (ast.Import, ast.ImportFrom)) and getattr(node, 'module', None) != '__future__':
            assert all((name.asname or name.name.split('.')[0]) in used for name in node.names)
    menus = ui.Setup.__new__(ui.Setup).menus()
    keys = lambda route: [opt.key for opt in menus[route][1]]
    assert keys('') == ['install','bot_token','owner_id','connections','operations','diagnostics']
    assert set(menus) == {'','connections','operations','diagnostics'}
    assert 'domain' in keys('connections') and 'health' in keys('diagnostics')
    assert set(keys('operations')) == {'service','update','uninstall'}
    all_keys = [key for group in menus for key in keys(group)]
    assert len(all_keys)==len(set(all_keys))
    assert all(1<=len(keys(group))<=6 for group in menus)


if __name__=='__main__':
    test_tui_audit()
    print('PASS: six top-level entries and unique leaf routes')
