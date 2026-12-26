import io
import json
import sys
from contextlib import ExitStack, nullcontext
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'Server/stack'))
import mse_setup as ui


def test_model_form():
    saved = {'MSE_MODEL': 'retired'}
    calls = []
    accepted = {'value': True}
    def opener(req, timeout):
        path = req.full_url.split('/')[-1]
        assert req.get_header('X-admin-token') == 'fixture-only'
        calls.append((req.get_method(), path))
        if path == 'models':
            assert req.get_method() == 'GET'
            data = {'ok': True, 'models': ['one','two'], 'model':'one'}
        else:
            assert path == 'model' and req.get_method() == 'POST'
            assert json.loads(req.data) == {'model':'two'}
            data = {'ok': accepted['value'], 'model': 'two'}
        return io.BytesIO(json.dumps(data).encode())
    def save(path, values, expected):
        assert values == {'MSE_MODEL':'two'}
        assert expected == {'MSE_MODEL':saved['MSE_MODEL']}
        saved.update(values)
    with ExitStack() as st:
        def mock(obj, name, **kwargs):
            return st.enter_context(patch.object(obj,name,**kwargs))
        mock(ui,'width',return_value=64)
        mock(ui,'panel'); mock(ui,'write')
        mock(ui.subprocess,'run',side_effect=AssertionError('unexpected command'))
        mock(ui.Path,'is_file',return_value=True)
        mock(ui,'env_read',side_effect=lambda path:dict(saved))
        write = mock(ui,'env_write',side_effect=save)
        mock(ui,'open_admin',side_effect=opener)
        app = ui.Setup(env={'MSE_ADMIN_URL':'https://example.net','MSE_ADMIN_TOKEN':'fixture-only','MSE_ENV_FILE':'/fixture/mse.env','MSE_MODEL':'retired'})
        _, _, fields, _ = app.config_form('model')
        model = fields[0]
        assert model.choices == ['one','two'] and model.value == 'one'
        model.value = 'retired'
        assert model.check()
        model.value = ''
        with ExitStack() as keyboard:
            term=MagicMock(); term.fileno.return_value=0
            keyboard.enter_context(patch.object(ui,"COLOR",True))
            for name,value in [('has_tty',True),('tty_stream',term),('fd_is_tty',True),('CbreakSession',nullcontext()),('LiveBox',MagicMock())]:
                keyboard.enter_context(patch.object(ui,name,return_value=value))
            keyboard.enter_context(patch.object(ui,'read_key',return_value='never'))
            keyboard.enter_context(patch.object(ui,'next_interactive_key',side_effect=['space','tab','tab','enter','enter']))
            keyboard.enter_context(patch.object(ui,'hide_cursor'));keyboard.enter_context(patch.object(ui,'show_cursor'))
            assert ui.FieldEditor('Model',fields).ask() and model.value=='two'
        def choose(editor):
            editor.fields[0].value='two'
            return True
        with patch.object(ui.FieldEditor,'ask',choose):
            accepted['value']=False
            assert not app.ask_settings('model') and saved['MSE_MODEL']=='retired'
            write.assert_not_called()
            accepted['value']=True
            assert app.ask_settings('model') and saved['MSE_MODEL']=='two'
            write.assert_called_once()
        assert calls == [('GET','models'),('GET','models'),('POST','model'),('GET','models'),('POST','model')]


if __name__=='__main__':
    test_model_form()
    print('PASS: offline model choices, keyboard, exact scoped POST and rejection')
