import concurrent.futures
import io
import json
import os
import stat
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server" / "stack"))
import mse_setup as ui


class Operations(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.base = Path(work.name)
        self.file = self.base / "etc" / "mse.env"
        self.file.parent.mkdir()
        self.original = (b"# keep this comment\r\nUNRELATED='preserve spacing'\r\n"
                         b"MSE_OWNER_ID=111\r\nMSE_MODEL=previous\r\nMSE_DAILY_QUOTA=50\r\n"
                         b"MSE_UPSTREAM_PORT=40001\r\nDUMP_QUOTA=7\r\n")
        self.file.write_bytes(self.original)
        self.out = io.StringIO()
        self.enterContext(redirect_stdout(self.out))
        self.enterContext(patch.object(ui, "COLOR", False))
        self.enterContext(patch.object(ui, "width", return_value=68))
        self.command = self.enterContext(patch.object(ui.subprocess, "run", side_effect=AssertionError("unexpected command")))
        self.enterContext(patch.object(ui.urllib.request, "urlopen", side_effect=AssertionError("unexpected public request")))
        self.network = self.enterContext(patch.object(ui, "open_admin", side_effect=AssertionError("unexpected admin request")))
        env = {**ui.env_read(self.file), "MSE_ENV_FILE": str(self.file), "MSE_STATE_DIR": str(self.base / "state"),
               "MSE_PREFIX": str(self.base / "prefix"), "MSE_UNIT_DIR": str(self.base / "units"),
               "MSE_BIN_DIR": str(self.base / "bin")}
        self.app = ui.Setup(env=env)
        self.installed = self.enterContext(patch.object(self.app.stack, "installed", return_value=False))
        self.models = self.enterContext(patch.object(self.app.stack, "admin_models", side_effect=AssertionError("unexpected model probe")))

    def form(self, action, changes=None, accept=True, before_save=None):
        seen = []
        def edit(editor):
            seen.extend(f.name for f in editor.fields)
            for field in editor.fields:
                if field.name in (changes or {}):
                    field.value = changes[field.name]
            if before_save is not None:
                before_save()
            return accept
        with patch.object(ui.FieldEditor, "ask", edit):
            ok = self.app.ask_settings(action)
        return ok, seen

    def test_custom_removal_refused_without_commands(self):
        for target in ("/", "/etc", "/var", str(self.base)):
            self.app.prefix = target
            self.assertEqual(self.app.do_uninstall(False), 2)
            self.assertEqual(self.app.do_uninstall(True), 2)
        self.command.assert_not_called()
        self.assertEqual(self.file.read_bytes(), self.original)

    def test_diagnostics_observe_typed_shapes_only(self):
        stack = ui.Stack({})
        for health, payload, expected, models in (
            ({}, {}, 'warn', None), (None, {}, 'warn', None),
            ({'ok':False}, {'data':[{'id':'one'}]}, 'warn', ['one']),
            ({}, {'data':[]}, 'warn', []), ({}, {'data':['one']}, 'warn', None),
            ({}, {'data':[{'id':1}]}, 'warn', None), ({'ok':True}, None, 'up', None),
            (OSError(), OSError(), 'down', None), ({}, {'data':[{'id':'sample'}]}, 'up', ['sample']),
        ):
            with self.subTest(health=health,payload=payload),patch.object(ui,'http_json',side_effect=[health,payload]):
                report=stack.diagnose_router()
                self.assertEqual((report['status'],report['models']),(expected,models))
                if expected=='down':self.assertIsNone(report['latency_ms'])
        for payload in (None, [], {'providerBase':123}, {'providerBase':'https://example.net:bad'}, {'providerBase':'https://user:pass@example.net'}):
            stack=ui.Stack({'MSE_ADMIN_TOKEN':'fixture'})
            with self.subTest(payload=payload),patch.object(stack,'admin_models',return_value=payload) as query,patch.object(ui,'http_json',side_effect=AssertionError('unexpected provider call')):
                self.assertEqual(stack.diagnose_router()['status'],'warn');query.assert_called_once_with()
        stack=ui.Stack({'MSE_ADMIN_TOKEN':'fixture'})
        for models in (None,['one'],'abc',{'one': True}):
            with self.subTest(models=models),patch.object(stack,'admin_models',return_value={'providerBase':'https://example.net','ok':True,'models':models}) as query:
                report=stack.diagnose_router();self.assertEqual(report['status'],'warn');query.assert_called_once_with();self.assertIsNone(report['latency_ms'])
                self.assertEqual(report['models'],['one'] if models==['one'] else None)
        stack=ui.Stack({})
        for rc,payload,status in ((1,{'installed':False},'warn'),(0,{},'warn'),(0,None,'warn'),(0,{'installed':'false','running':'false'},'warn'),(0,{'installed':False},'off'),(0,{'installed':True,'running':False},'warn'),(0,{'installed':True,'running':True,'url':None},'warn'),(0,{'installed':True,'running':True,'url':'https://example.net','mode':'funnel'},'up')):
            with self.subTest(rc=rc,payload=payload),patch.object(ui.Path,'exists',return_value=True):
                self.command.side_effect=None;self.command.return_value=Mock(returncode=rc,stdout=json.dumps(payload));self.assertEqual(stack.probe_tunnel()[0],status)
        self.network.assert_not_called()

    def test_config_writer_rejects_unreadable_values_and_is_atomic_at_shared_size_limit(self):
        for name, value in (("bad key","ok"), ("MSE_OK","line1\rline2"), ("MSE_OK","trailing\n"),
                            ("MSE_OK","a\0b"), ("MSE_OK","line1\u2028line2"), ("MSE_OK",b"bytes")):
            with self.subTest(name=name), patch.object(ui.tempfile, "mkstemp") as create:
                with self.assertRaises(OSError):
                    ui.env_write(self.file, {name:value})
                create.assert_not_called()
                self.assertEqual(self.file.read_bytes(), self.original)
        remaining = ui.MAX_CONFIG_BYTES - len(self.original) - len(b"NEW=\n")
        for value in ("x" * (remaining + 1), "ё" * (remaining // 2 + 1)):
            with self.subTest(length=len(value)), patch.object(ui.tempfile, "mkstemp") as create:
                with self.assertRaises(OSError):
                    ui.env_write(self.file, {"NEW":value}, expected={"NEW":None})
                create.assert_not_called()
                self.assertEqual(self.file.read_bytes(), self.original)
        ui.env_write(self.file, {"NEW":"x" * remaining}, expected={"NEW":None})
        self.assertEqual(self.file.stat().st_size, ui.MAX_CONFIG_BYTES)
        self.assertEqual(len(ui.env_read(self.file)["NEW"]), remaining)

    def test_removal_does_not_delete_files_unless_requested_services_are_stopped(self):
        target = self.base / "fixture-code"
        for fail in ("stop", "disable", "missing-tool", "timeout"):
            self.out.seek(0);self.out.truncate()
            def cmd(argv, **kwargs):
                if argv[1] == "show":
                    return Mock(returncode=1, stdout="unknown")
                if fail == "missing-tool":
                    raise FileNotFoundError()
                if fail == "timeout":
                    raise ui.subprocess.TimeoutExpired("systemctl", 60)
                return Mock(returncode=11 if argv[1]==fail else 0)
            self.command.side_effect=cmd
            with self.subTest(fail=fail), patch.object(self.app,"uninstall_paths",return_value=(target,)), \
                    patch.object(ui.shutil,"rmtree") as directories, patch.object(ui.Path,"unlink") as units:
                self.assertEqual(self.app.do_uninstall(False),2)
                directories.assert_not_called();units.assert_not_called()
                self.assertIn("MSE files were left in place",self.out.getvalue())
                self.assertNotIn("Removal finished",self.out.getvalue())

    def test_removal_accounts_for_absent_units_reloads_and_partial_cleanup(self):
        target = self.base / "fixture-code"
        for failed, expected in (("",0), ("unlink",2), ("daemon-reload",2)):
            self.out.seek(0); self.out.truncate()
            def cmd(argv, **kwargs):
                if argv[1] == "show":
                    return Mock(returncode=4,stdout="not-found\n")
                if argv[1] == "stop" and argv[-1] == "mse-watchdog.timer":
                    return Mock(returncode=4)
                return Mock(returncode=1 if argv[1]==failed else 0)
            self.command.side_effect=cmd
            with self.subTest(error=failed), patch.object(self.app,"uninstall_paths",return_value=(target,)) as paths, \
                    patch.object(ui.shutil,"rmtree") as dirs, patch.object(ui.Path,"unlink",side_effect=PermissionError() if failed=="unlink" else FileNotFoundError()):
                self.app.purge_all=True
                self.assertEqual(self.app.do_uninstall(False),expected)
                paths.assert_called_once_with(False)
                dirs.assert_called_once_with(target)
                self.assertIn("Already absent: mse-watchdog.timer", self.out.getvalue())
                self.assertNotIn("timer.service", self.out.getvalue())
                self.assertIn("Removal incomplete" if failed else "Removal finished",self.out.getvalue())

    def test_wipe_keeps_all_files_when_tunnel_stop_is_unconfirmed(self):
        self.command.side_effect=lambda argv, **_: Mock(returncode=3 if argv[-1]=="off" else 0)
        with patch.object(self.app,"uninstall_paths",return_value=(self.base,)), patch.object(ui.Path,"exists",return_value=True), \
                patch.object(ui.shutil,"rmtree") as dirs, patch.object(ui.Path,"unlink") as units:
            self.assertEqual(self.app.do_uninstall(True),2)
            dirs.assert_not_called();units.assert_not_called()
            self.assertIn("Tunnel stop was not confirmed", self.out.getvalue())

    def test_open_terminal_drops_removed_settings_and_refreshes_listener_ports(self):
        startup = b"MSE_OWNER_ID=111\nMSE_MODEL=obsolete\nMSE_ADMIN_TOKEN=local-rotated\nMSE_PORT=55001\nMSE_UPSTREAM_PORT=55002\n"
        self.file.write_bytes(startup)
        with patch.dict(os.environ, {"MSE_ENV_FILE": str(self.file), "MSE_UPSTREAM_HOST":"::1"}, clear=True):
            running = ui.Setup()
            self.assertEqual(running.stack.port, "55001")
            self.file.write_bytes(b"MSE_OWNER_ID=222\nMSE_PORT=55101\n")
            captured = []
            def field(form):
                captured.extend((item.name,item.value) for item in form.fields)
                return False
            with patch.object(ui.FieldEditor, "ask", field):
                self.assertFalse(running.ask_settings("model"))
            self.assertEqual(captured, [("MODEL","")])
            self.assertNotIn("MSE_ADMIN_TOKEN", running.env)
            self.assertEqual(running.env["MSE_OWNER_ID"],"222")
            self.assertEqual((running.stack.port,running.stack.upstream_port,running.stack.upstream_host),("55101","40848","::1"))
            self.file.write_bytes(b"MSE_PORT=55105\nMSE_UPSTREAM_HOST=127.0.0.1\n")
            running.action="diag"
            with patch.object(running,"show_diagnostics",return_value=0):
                self.assertEqual(running.execute_action(),0)
            self.assertNotIn("MSE_OWNER_ID", running.env)
            self.assertEqual((running.stack.port,running.stack.upstream_host),("55105","127.0.0.1"))

    def test_diagnostics_do_not_use_stale_configuration_after_failed_read(self):
        for action in ("diag", "health", "install", "domain"):
            with self.subTest(action=action), patch.object(ui,"env_read",side_effect=PermissionError()):
                self.app.action=action
                self.assertEqual(self.app.execute_action(),1)
        self.command.assert_not_called();self.network.assert_not_called()

    def test_settings_exit_status_distinguishes_cancellation_and_failure(self):
        self.app.action = "owner_id"
        with patch.object(ui.FieldEditor, "ask", return_value=False):
            self.assertIsNone(self.app.execute_action())
        with patch.object(ui.FieldEditor, "ask", return_value=True):
            self.assertEqual(self.app.execute_action(), 0)
        self.file.unlink()
        self.assertEqual(self.app.execute_action(), 1)
        self.assertFalse(self.file.exists())

    def test_installer_reports_observed_summary_not_fabricated_per_stage_completion(self):
        self.command.side_effect=None
        summary="MSE fixture installed\nrouter: http://127.0.0.1:8787\nbot: disabled\ntunnel: disabled\n"
        self.command.return_value=Mock(returncode=0,stdout=summary,stderr="no systemctl: the router is not registered as a service")
        self.assertEqual(self.app.run_installer(),0)
        text=self.out.getvalue()
        self.assertIn("EXIT 0",text)
        self.assertIn("bot: disabled",text)
        self.assertIn("tunnel: disabled",text)
        self.assertIn("not registered as a service",text)
        self.assertNotIn("100%",text)
        self.assertNotIn("systemd and the tunnel",text)
        self.out.seek(0);self.out.truncate()
        self.command.return_value=Mock(returncode=3,stdout="",stderr="Authorization: Bearer retired-fixture\nsetup interrupted")
        self.assertEqual(self.app.run_installer(),3)
        text=self.out.getvalue()
        self.assertIn("exit code 3",text)
        self.assertNotIn("retired-fixture",text)

    def test_log_lines_with_retired_private_settings_and_signed_urls_stay_redacted(self):
        for line in ("Authorization: Bearer old-fixture-private", 'config {"api_hash":"old-fixture-private"}',
                     "MSE_ADMIN_TOKEN=old-fixture-private", "password = old-fixture-private",
                     "endpoint https://user:old-fixture-private@example.net/private?label=old-fixture-private"):
            with self.subTest(line=line):
                text=self.app.safe_line(line)
                self.assertNotIn("old-fixture-private",text)
                self.assertNotIn("/private?",text)
        self.assertEqual(self.app.safe_line("router: https://example.net"),"router: https://example.net")
        self.assertEqual(self.app.safe_line("service: healthy"),"service: healthy")

    def test_domain_uses_confirmed_file_after_multiline_helper_output(self):
        key = "tskey-" + "auth-synthetic0000"
        self.file.write_bytes(self.original + ("MSE_TAILSCALE_KEY=" + key + "\n").encode())
        def run(argv, **kwargs):
            if argv[1] == "funnel":
                ui.env_write(self.file, {"MSE_PUBLIC_URL": "https://example.net"})
                return Mock(returncode=0, stdout="tunnel: external https check ok\nhttps://example.net\n")
            return Mock(returncode=0, stdout="")
        self.command.side_effect = run
        with patch.object(ui.Menu, "ask", return_value=0):
            self.assertEqual(self.app.ask_domain(), 0)
            self.assertEqual(self.app.env["MSE_PUBLIC_URL"], "https://example.net")
            self.assertIn("External HTTPS check passed.", self.out.getvalue())
            self.assertNotIn(key, self.out.getvalue())
            self.assertEqual(self.command.call_args.args[0], ["systemctl", "restart", "mse-router"])
            self.command.reset_mock()
            self.assertEqual(self.app.ask_domain(), 0)
            self.assertEqual([x.args[0][1] for x in self.command.call_args_list], ["up", "funnel"])

    def test_domain_does_not_store_arbitrary_stdout_or_restart_on_uncertainty(self):
        self.app.env["MSE_TAILSCALE_KEY"] = "fixture"
        uri = "https://example.net"
        for stdout, rc, writes, expected in ((uri, 0, False, 1),
                (uri, 1, False, 1), ("https://user:fixture-private@example.net", 0, True, 1),
                ("complete\n" + uri, 0, True, 0), (uri + "\nnot an address", 0, True, 1)):
            with self.subTest(stdout=stdout, code=rc, writes=writes):
                self.command.reset_mock()
                self.file.write_bytes(self.original)
                def run(argv, **kwargs):
                    if argv[1] == "funnel":
                        if writes:
                            ui.env_write(self.file, {"MSE_PUBLIC_URL": uri})
                        return Mock(returncode=rc, stdout=stdout, stderr="")
                    return Mock(returncode=0, stdout="")
                self.command.side_effect=run
                with patch.object(ui.Menu, "ask", return_value=0):
                    self.assertEqual(self.app.ask_domain(), expected)
                if expected:
                    self.assertFalse(any(c.args[0][0] == "systemctl" for c in self.command.call_args_list))
                else:
                    self.assertIn("External reachability was not confirmed.", self.out.getvalue())
                self.assertNotIn("fixture-private", self.out.getvalue())
                if not writes:
                    self.assertEqual(self.file.read_bytes(), self.original)

    def test_domain_concurrent_key_change_cancel_preview_and_restart_failure(self):
        other = "tskey-" + "auth-fixtureother00"
        def edit(form):
            ui.env_write(self.file, {"MSE_TAILSCALE_KEY": other})
            form.fields[0].value = "tskey-" + "auth-fixturetyped00"
            return True
        with patch.object(ui.Menu, "ask", return_value=0), patch.object(ui.FieldEditor, "ask", edit):
            self.assertEqual(self.app.ask_domain(), 1)
        self.command.assert_not_called()
        self.assertEqual(ui.env_read(self.file)["MSE_TAILSCALE_KEY"], other)
        self.assertNotIn(other, self.out.getvalue())
        with patch.object(ui.Menu, "ask", return_value=-1):
            self.assertIsNone(self.app.ask_domain())
        self.app.dry_run=True
        for choice in (0, 2):
            with patch.object(ui.Menu, "ask", return_value=choice):
                self.assertEqual(self.app.ask_domain(), 0)
        self.command.assert_not_called()
        self.app.dry_run=False
        def fail_reload(argv, **kwargs):
            if argv[0] == "systemctl":
                raise OSError()
            if argv[1] == "funnel":
                ui.env_write(self.file, {"MSE_PUBLIC_URL": "https://example.net"})
            return Mock(returncode=0, stdout="https://example.net")
        self.command.side_effect=fail_reload
        with patch.object(ui.Menu, "ask", return_value=0):
            self.assertEqual(self.app.ask_domain(), 1)
        self.assertIn("Gateway reload was not confirmed", self.out.getvalue())

    def test_six_entries_and_distinct_leaf_routes(self):
        menus = self.app.menus()
        self.assertEqual([x.key for x in menus[""][1]], ["install", "bot_token", "owner_id", "connections", "operations", "diagnostics"])
        leaves = [x.key for _, items in menus.values() for x in items if x.key not in menus]
        self.assertEqual(len(leaves), len(set(leaves)))
        self.assertEqual(set(leaves), {"install","bot_token","owner_id","model","limits","port","domain","tunnel_key","telegram_app",
                                      "service","update","uninstall","health","diag","router","ping","version"})

    def test_navigation_back_preserves_parent(self):
        with patch.object(ui.Menu, "ask", side_effect=[3, -1, 4, 1, -1, 2]):
            self.assertTrue(self.app.ask_action())
            self.assertEqual(self.app.action, "update")
            self.assertTrue(self.app.ask_action())
            self.assertEqual(self.app.action, "owner_id")

    def test_redirected_output_is_read_only_even_with_controlling_input_terminal(self):
        with patch.object(ui, "has_tty", return_value=True), patch.object(self.app.stack,"probe_all",return_value=[("router","up","ready")]) as probe, \
                patch.object(self.app, "ask_action", side_effect=AssertionError("menu must not consume input")):
            self.assertEqual(self.app.run(), 0)
        probe.assert_called_once_with()
        self.assertIn("stack health", self.out.getvalue())
        self.assertEqual(self.file.read_bytes(), self.original)

    def test_empty_config_never_auto_installs(self):
        self.file.unlink()
        self.app.banner = Mock()
        self.app.execute_action = Mock(side_effect=AssertionError("implicit install"))
        with patch.object(self.out, "isatty", return_value=True), patch.object(ui, "has_tty", return_value=True), patch.object(ui.Menu, "ask", return_value=-1):
            self.assertEqual(self.app.run(), 0)
        self.app.execute_action.assert_not_called()
        ok, fields = self.form("owner_id", {"OWNER_ID":"222"})
        self.assertFalse(ok)
        self.assertFalse(fields)
        self.assertFalse(self.file.exists())

    def test_token_only_writes_token_and_reloads_running_consumers(self):
        token = "123456:" + "s" * 36
        self.installed.return_value = True
        self.command.side_effect = None
        self.command.return_value.returncode = 0
        ok, fields = self.form("bot_token", {"BOT_TOKEN":token})
        self.assertTrue(ok)
        self.assertEqual(fields, ["BOT_TOKEN"])
        self.assertEqual(self.file.read_bytes(), self.original + f"MSE_BOT_TOKEN={token}\n".encode())
        self.assertEqual(stat.S_IMODE(self.file.stat().st_mode), 0o600)
        self.assertNotIn(token, self.out.getvalue())
        self.assertEqual(self.command.call_args.args[0],["systemctl","try-restart","mse-dashboard.service","mse-bot.service"])
        self.network.assert_not_called()
        self.models.assert_not_called()

    def test_owner_only_and_cancellation(self):
        ok, fields = self.form("owner_id", {"OWNER_ID":"222"}, False)
        self.assertFalse(ok)
        self.assertEqual(self.file.read_bytes(), self.original)
        self.assertEqual(fields, ["OWNER_ID"])
        self.assertTrue(self.form("owner_id", {"OWNER_ID":"222"})[0])
        self.assertEqual(self.file.read_bytes(), self.original.replace(b"MSE_OWNER_ID=111", b"MSE_OWNER_ID=222"))
        self.command.assert_not_called()
        self.network.assert_not_called()

    def test_independent_api_and_tunnel_keys(self):
        h = "a" * 32
        self.assertEqual(self.form("telegram_app", {"API_HASH":h, "API_ID":"13579"}), (True, ["API_ID","API_HASH"]))
        self.assertEqual(self.form("tunnel_key", {"TAILSCALE_KEY":"tskey-"+"auth-synthetic0000"}), (True, ["TAILSCALE_KEY"]))
        saved = ui.env_read(self.file)
        self.assertEqual(saved["MSE_API_HASH"], h)
        self.assertEqual(saved["MSE_TAILSCALE_KEY"], "tskey-"+"auth-synthetic0000")
        self.assertNotIn("MSE_BOT_TOKEN", saved)
        self.assertEqual(saved["MSE_OWNER_ID"], "111")
        self.command.assert_not_called()
        self.network.assert_not_called()

    def test_noop_dry_run_and_failed_restart(self):
        with patch.object(ui, "env_write", side_effect=AssertionError("unexpected write")):
            self.assertTrue(self.form("owner_id", {"OWNER_ID":"111"})[0])
            self.app.dry_run = True
            self.assertTrue(self.form("owner_id", {"OWNER_ID":"999"})[0])
        self.assertEqual(self.file.read_bytes(), self.original)
        self.app.dry_run = False
        self.installed.return_value = True
        self.command.side_effect = OSError("fixture reload failed")
        self.assertTrue(self.form("owner_id", {"OWNER_ID":"999"})[0])
        self.assertEqual(ui.env_read(self.file)["MSE_OWNER_ID"], "999")
        self.assertIn("Service reload was not confirmed", self.out.getvalue())

    def test_router_changes_are_scoped(self):
        self.app.env["MSE_ADMIN_TOKEN"] = "fixture-only"
        self.network.side_effect = None
        def response(request, **_):
            mock = Mock()
            mock.__enter__ = Mock(return_value=mock)
            mock.__exit__ = Mock(return_value=False)
            mock.read.return_value = json.dumps({"ok":True,**json.loads(request.data)}).encode()
            return mock
        self.network.side_effect = response
        self.models.side_effect = None
        self.models.return_value = {"model":"previous", "models":["previous","next"]}
        self.assertTrue(self.form("model", {"MODEL":"next"})[0])
        self.assertTrue(self.form("limits", {"DUMP_QUOTA":"8"})[0])
        reqs = [x.args[0] for x in self.network.call_args_list]
        self.assertEqual([r.full_url.split("/")[-1] for r in reqs], ["model", "dump-quota"])
        self.assertEqual([json.loads(r.data) for r in reqs], [{"model":"next"}, {"dumpQuota":8}])
        self.assertEqual(ui.env_read(self.file)["MSE_DAILY_QUOTA"], "50")
        self.assertEqual(ui.env_read(self.file)["MSE_MODEL"], "next")
        self.command.assert_not_called()

    def test_rejected_live_model_does_not_change_file(self):
        self.app.env["MSE_ADMIN_TOKEN"] = "fixture-only"
        self.models.side_effect = None
        self.models.return_value = {"model":"previous","models":["previous","next"]}
        self.network.side_effect = OSError("fixture rejection")
        self.assertFalse(self.form("model", {"MODEL":"next"})[0])
        self.assertEqual(self.file.read_bytes(), self.original)
        self.assertIn("did not confirm the model", self.out.getvalue())

    def test_limit_live_failure_is_reported_without_claiming_applied(self):
        self.app.env["MSE_ADMIN_TOKEN"] = "fixture-only"
        self.network.side_effect = OSError("offline")
        self.assertTrue(self.form("limits", {"QUOTA":"101"})[0])
        self.assertEqual(ui.env_read(self.file)["MSE_DAILY_QUOTA"],"101")
        self.assertIn("did not confirm: MSE_DAILY_QUOTA", self.out.getvalue())
        self.assertNotIn("applied to the gateway", self.out.getvalue())
        self.assertEqual(self.network.call_count,1)

    def test_model_without_admin_does_not_post_or_restart(self):
        self.models.side_effect = OSError("offline")
        self.assertTrue(self.form("model", {"MODEL":"staged"})[0])
        self.assertIn("live model was not verified", self.out.getvalue())
        self.network.assert_not_called()
        self.command.assert_not_called()

    def test_port_validation_does_not_save_other_values(self):
        port = self.app.stack.port
        attempts = iter([port,"40003"])
        def edit(editor):
            editor.fields[0].value = next(attempts)
            return True
        with patch.object(ui.FieldEditor, "ask", edit):
            self.assertTrue(self.app.ask_settings("port"))
        self.assertEqual(ui.env_read(self.file)["MSE_UPSTREAM_PORT"], "40003")
        self.assertEqual(self.app.stack.upstream_port, "40003")
        self.command.assert_not_called()
        self.network.assert_not_called()

    def test_validation_rejects_bad_values_without_raising(self):
        for key, value in [("BOT_TOKEN","bad"),("API_HASH","z"*32),("OWNER_ID","-1"),("API_ID","0"),
                           ("TAILSCALE_KEY","not-a-key"),("QUOTA","9"*5000),("DUMP_QUOTA","-2"),
                           ("UPSTREAM_PORT","9"*5000),("MODEL","invisible\x1bcode")]:
            with self.subTest(key=key):
                self.assertTrue(ui.Field(key,key,False,value).check())
        self.assertFalse(ui.Field("DUMP_QUOTA","limit",False,"0").check())

    def test_secret_markers_never_echo_good_bad_or_unrecognized_values(self):
        for key,value in [("BOT_TOKEN","malformed-raw-secret"),("BOT_TOKEN","123456:"+"a"*40),
                          ("API_HASH","b"*32),("NEW_SECRET","future-raw-value"),("TAILSCALE_KEY","tskey-"+"auth-fictional000")]:
            f = ui.Field(key,"private",True,value)
            field = ui.FieldEditor("Synthetic", [f])
            field.editing = True
            field.draft = value
            text = "\n".join(field._draw_lines()+field._compact_summary(False))
            self.assertNotIn(value,text)
            self.assertNotIn(value[:5],text)
            self.assertEqual(f.shown(),"******")
        self.app.env["MSE_ADMIN_TOKEN"]="fixture-admin-canary"
        self.assertEqual(self.app.safe_line("failure fixture-admin-canary"), "failure [redacted]")

    def test_unrelated_lines_and_duplicate_selected_keys(self):
        self.file.write_bytes(b"# preserved\r\n T=kept \r\n X = 1\r\nX=2\nUNRELATED=last")
        ui.env_write(self.file, {"X":"3","Y":"4"})
        self.assertEqual(self.file.read_bytes(), b"# preserved\r\n T=kept \r\nX=3\r\nUNRELATED=last\nY=4\n")

    def test_failed_read_or_replace_preserves_original(self):
        with patch.object(ui,"read_config_target",side_effect=PermissionError("fixture")):
            with self.assertRaises(PermissionError):
                ui.env_write(self.file,{"X":"test"})
        with patch.object(ui.os,"replace",side_effect=OSError("fixture")):
            with self.assertRaises(OSError):
                ui.env_write(self.file,{"X":"test"})
        self.assertEqual(self.file.read_bytes(),self.original)
        self.assertEqual(list(self.file.parent.iterdir()),[self.file])

    def test_config_input_rejects_nonregular_targets(self):
        import os
        victim=self.base/"victim.txt";victim.write_text("harmless fixture")
        link=self.base/"config-link";link.symlink_to(victim)
        broken=self.base/"broken-link";broken.symlink_to(self.base/"absent")
        fifo=self.base/"test-fifo";os.mkfifo(fifo)
        for target in [link,broken,fifo]:
            with self.subTest(target=target.name):
                with self.assertRaises((OSError,ui.ConfigChanged)):
                    ui.env_read(target)
                with self.assertRaises((OSError,ui.ConfigChanged)):
                    ui.env_write(target,{"X":"new"})
        self.assertEqual(victim.read_text(),"harmless fixture")
        self.assertTrue(link.is_symlink() and broken.is_symlink() and fifo.exists())

    def test_router_receipt_is_explicit_and_matching(self):
        self.app.env["MSE_ADMIN_TOKEN"]="fixture-only"
        self.network.side_effect=None
        for raw,expected in [(b'{"ok":true,"model":"next"}',True),(b'{}',False),(b'<html>',False),(b'{"ok":true,"model":"other"}',False),(b'{"ok":false,"model":"next"}',False)]:
            mock=Mock();mock.read.return_value=raw
            self.network.return_value.__enter__.return_value=mock
            self.assertEqual(self.app.apply_router_value("MSE_MODEL","next"),expected)

    def test_update_does_not_restore_stale_settings_from_menu_or_environment(self):
        self.app.action="update"
        self.app.settings.update({"MODEL":"old", "QUOTA":"10", "UPSTREAM_PORT":"1234"})
        ui.env_write(self.file,{"MSE_MODEL":"new", "MSE_DAILY_QUOTA":"99", "MSE_UPSTREAM_PORT":"2345"})
        with patch.dict(ui.os.environ,{"MSE_MODEL":"old", "MSE_DAILY_QUOTA":"10", "MSE_UPSTREAM_PORT":"1234", "MSE_OWNER_ID":"1"}):
            out=self.app.installer_env()
        for key in ("MSE_MODEL","MSE_DAILY_QUOTA","MSE_UPSTREAM_PORT","MSE_OWNER_ID"):
            self.assertNotIn(key,out)
        self.assertEqual(out["MSE_ENV_FILE"],str(self.file))
        self.assertEqual(ui.env_read(self.file)["MSE_MODEL"],"new")

    def test_preflight_stops_on_multiple_failures(self):
        with patch.object(ui.os,"geteuid",return_value=1000),patch.object(ui.shutil,"which",return_value=None),patch.object(ui.os.path,"isdir",return_value=False):
            self.assertFalse(self.app.run_checks())
        self.command.assert_not_called()

    def test_simultaneous_scoped_edits_do_not_clobber_other_keys(self):
        def write(i):
            ui.env_write(self.file,{f"X_{i}":str(i)})
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(write,range(40)))
        content = ui.env_read(self.file)
        self.assertEqual([content[f"X_{i}"] for i in range(40)], [str(i) for i in range(40)])

    def test_stale_same_key_refuses_write(self):
        def external():
            ui.env_write(self.file, {"MSE_OWNER_ID":"333"})
        ok, _ = self.form("owner_id", {"OWNER_ID":"222"}, before_save=external)
        self.assertFalse(ok)
        self.assertEqual(ui.env_read(self.file)["MSE_OWNER_ID"],"333")
        with self.assertRaises(ui.ConfigChanged):
            ui.env_write(self.file,{"MSE_OWNER_ID":"222"},expected={"MSE_OWNER_ID":"111"})
        self.command.assert_not_called()

    def test_full_setup_requires_review_and_explicit_confirmation(self):
        self.app.action = "install"
        values = {"API_ID":"2222","API_HASH":"a"*32,"BOT_TOKEN":"123456:"+"b"*32,"OWNER_ID":"777",
                  "TAILSCALE_KEY":"tskey-"+"auth-fixture00000","MODEL":"sample","QUOTA":"42","UPSTREAM_PORT":"4488"}
        screens=[]
        def fill(editor):
            screens.append([f.name for f in editor.fields])
            for f in editor.fields:
                f.value=values[f.name]
            return True
        calls=[]
        def stub_install():
            cfg=self.app.installer_env()
            calls.append((self.app.installer_argv(), {k:cfg[k] for k in ("MSE_MODEL","MSE_DAILY_QUOTA","MSE_OWNER_ID","MSE_ENV_FILE")}))
            return 0
        with patch.object(ui.FieldEditor,"ask",fill),patch.object(self.app,"run_checks",return_value=True),patch.object(self.app,"run_installer",stub_install):
            with patch.object(ui.Menu,"ask",return_value=0):
                self.assertIsNone(self.app.execute_action())
            self.assertFalse(calls)
            self.assertFalse(any(self.app.credentials.values()))
            with patch.object(ui.Menu,"ask",return_value=1):
                self.assertEqual(self.app.execute_action(),0)
        self.assertEqual(screens[:2],[["API_ID","API_HASH","BOT_TOKEN","OWNER_ID","TAILSCALE_KEY"],["UPSTREAM_PORT","MODEL","QUOTA"]])
        self.assertEqual(len(calls),1)
        self.assertIn("--yes",calls[0][0])
        self.assertEqual(calls[0][1],{"MSE_MODEL":"sample","MSE_DAILY_QUOTA":"42","MSE_OWNER_ID":"777","MSE_ENV_FILE":str(self.file)})
        self.assertFalse(any(self.app.credentials.values()))
        self.assertEqual(self.file.read_bytes(),self.original)

    def test_update_and_remove_default_cancel(self):
        self.app.action="update"
        self.assertIsNone(self.app.execute_action())
        self.installed.return_value=True
        with patch.object(ui.Menu,"ask",return_value=0):
            self.assertIsNone(self.app.execute_action())
            self.app.action="uninstall"
            self.assertIsNone(self.app.execute_action())
        with patch.object(self.app,"ask_uninstall",return_value=True),patch.object(self.app,"confirm_wipe",return_value=False):
            self.app.purge_all=True
            with patch.object(self.app,"do_uninstall",side_effect=AssertionError("unexpected removal")):
                self.assertIsNone(self.app.execute_action())

    def test_narrow_cell_width(self):
        for cols in (32,40,44,58,80):
            with self.subTest(cols=cols),patch.object(ui,"width",return_value=cols-2),patch.object(ui,"COLOR",True):
                for title,items in self.app.menus().values():
                    lines=ui.Menu(title,items,step_note="Esc: back")._draw_lines()
                    self.assertLessEqual(max(map(ui.vlen,lines)),cols)
                for size in (1,2,3,7,cols-2):
                    self.assertLessEqual(ui.vlen(ui.clip("\033[31m模型 e\u0301 Русский\033[0m",size)),size)
                lines=ui.wrap("模型"*20,cols-2)
                self.assertTrue(all(ui.vlen(line)<=cols-2 for line in lines))
        self.assertEqual(ui.vlen("模型e\u0301"),5)


if __name__=="__main__":
    unittest.main()
