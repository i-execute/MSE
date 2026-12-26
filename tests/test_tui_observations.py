import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Server" / "stack"))
import mse_setup as ui


class Observations(unittest.TestCase):
    def test_gateway_preflight_uses_configured_origin_and_response_headers(self):
        origin = "https://example.edu"
        headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST",
                   "Access-Control-Allow-Headers": "content-type, authorization"}
        for status, change, expected in ((204, {}, True), (200, {"Access-Control-Allow-Origin": "*"}, True),
                                       (204, {"Access-Control-Allow-Origin": "https://example.org"}, False),
                                       (204, {"Access-Control-Allow-Methods": "GET"}, False),
                                       (204, {"Access-Control-Allow-Headers": ""}, False), (405, {}, False)):
            with self.subTest(status=status, headers=change):
                app = ui.Stack({"MSE_ALLOW_ORIGINS": "not-an-origin, " + origin})
                resp = Mock(status=status, headers={**headers, **change})
                with patch.object(ui, "http_json", return_value={"ok": True}), patch.object(ui.urllib.request, "urlopen") as opener:
                    opener.return_value.__enter__.return_value = resp
                    result = app.diagnose_gateway()
                req = opener.call_args.args[0]
                self.assertEqual(req.full_url, "http://127.0.0.1:8787/v1/chat/completions")
                self.assertEqual(req.get_method(), "OPTIONS")
                self.assertEqual(req.get_header("Origin"), origin)
                self.assertFalse(req.data)
                self.assertEqual(result["cors_ok"], expected)

    def test_no_matching_origin_causes_no_preflight_request(self):
        with patch.object(ui, "http_json", return_value={"ok": True}), patch.object(ui.urllib.request, "urlopen") as request:
            record = ui.Stack({"MSE_ALLOW_ORIGINS": "unsupported"}).diagnose_gateway()
        request.assert_not_called()
        self.assertFalse(record["cors_ok"])
        self.assertIn("No eligible origin", record["cors_note"])

    def test_display_urls_omit_private_components_without_rewriting_settings(self):
        value = "https://user:fixture-private@example.edu:7443/course/private?label=secret#note"
        self.assertEqual(ui.public_address(value), "https://example.edu:7443/…")
        self.assertEqual(ui.public_address("https://[::1]:444"), "https://[::1]:444")
        self.assertEqual(ui.public_address("https://example.edu:bad"), "Not observed")
        screen = ui.Setup(env={"MSE_PUBLIC_URL": value})
        out = io.StringIO()
        with redirect_stdout(out):
            screen.show_health([])
        self.assertIn("https://example.edu:7443/…", out.getvalue())
        for s in ("fixture-private", "course/private", "label=secret"):
            self.assertNotIn(s, out.getvalue())
        self.assertEqual(screen.env["MSE_PUBLIC_URL"], value)

    def test_health_metrics_do_not_report_invalid_measurements(self):
        for value in (float("nan"), float("inf"), -1, True):
            self.assertEqual(ui.measurement(value), "Not observed")
        for status in ("degraded", "initializing", "warning"):
            self.assertEqual(ui.gateway_status({"ok": True, "status": status}), "warn")

    def test_version_screen_local_metadata_is_one_bounded_line(self):
        with tempfile.TemporaryDirectory() as work:
            app = ui.Stack({"MSE_PREFIX": work})
            f = Path(work) / "VERSION"
            for value, expected in (("1.0.0\n", "1.0.0"), ("a\nb", "unknown"), ("x" * 160, "unknown")):
                f.write_text(value)
                self.assertEqual(app.version(), expected)

    def test_format_controls_do_not_enter_labels_or_choice_text(self):
        value = "prefix\u202esuffix"
        self.assertFalse(ui.models_from([value]))
        self.assertTrue(ui.Field("MODEL", "Model", False, value).check())
        self.assertNotIn("\u202e", ui.Field("MODEL", "Model", False, value).shown())

    def test_exact_origin_transport_and_finite_bounded_objects(self):
        stack = ui.Stack({"MSE_ADMIN_URL": "https://mse.example.net/root/", "MSE_ADMIN_TOKEN": "fixture-only"})
        with patch.object(ui, "open_admin", return_value=io.BytesIO(b'{"ok":true,"models":["one"]}')) as opener:
            self.assertEqual(stack.admin_models()["models"], ["one"])
        req = opener.call_args.args[0]
        self.assertEqual(req.full_url, "https://mse.example.net/root/admin/models")
        self.assertEqual(req.get_method(), "GET")
        self.assertNotIn("X-admin-token", req.headers)
        self.assertEqual(req.unredirected_hdrs.get("X-admin-token"), "fixture-only")
        for raw in (b"[]", b"{}", b'{"value":1e9999}', b'{"value":NaN}', b""):
            with self.subTest(raw=raw):
                if raw == b"{}":
                    self.assertEqual(ui.bounded_object(io.BytesIO(raw), 16), {})
                else:
                    with self.assertRaises((ValueError, UnicodeError)):
                        ui.bounded_object(io.BytesIO(raw), 16)
        with self.assertRaises(ValueError):
            ui.bounded_object(io.BytesIO(b" " * 18 + b"{}"), 16)

    def test_actual_router_response_shape_and_saved_address_are_distinct(self):
        stack = ui.Stack({"MSE_PUBLIC_URL": "https://example.net", "MSE_DAILY_QUOTA": "50"})
        health = {"ok": True, "publicUrl": "https://example.org", "quota": 75}
        with patch.object(ui, "http_json", return_value=health), patch.object(ui.urllib.request, "urlopen", side_effect=OSError):
            result = stack.diagnose_gateway()
        self.assertEqual(result["public_url"], "https://example.org")
        self.assertEqual(result["quota"], "75")
        self.assertEqual(stack.env["MSE_PUBLIC_URL"], "https://example.net")

    def test_diagnostics_verdict_checks_actual_browser_access_and_separates_saved_from_live(self):
        env = {"MSE_PUBLIC_URL": "https://example.net", "MSE_DAILY_QUOTA": "9", "MSE_DUMP_QUOTA": "3"}
        app = ui.Setup(env=env)
        payload = {"name":"MSE","version":"2.0","publicUrl":None,"quota":0,"dumpQuota":4}
        with patch.object(ui, "http_json", return_value=payload), patch.object(ui.urllib.request, "urlopen", side_effect=OSError):
            gateway = app.stack.diagnose_gateway()
        self.assertEqual((gateway["public_url"], gateway["url_source"]), ("", "gateway"))
        self.assertEqual((gateway["quota"], gateway["quota_source"]), ("0", "gateway"))
        self.assertEqual((gateway["dump_quota"], gateway["dump_source"]), ("4", "gateway"))
        with patch.object(ui, "http_json", return_value={"name":"MSE"}), patch.object(ui.urllib.request, "urlopen", side_effect=OSError):
            saved = app.stack.diagnose_gateway()
        self.assertEqual((saved["public_url"],saved["quota"],saved["dump_quota"]),("https://example.net","9","3"))
        self.assertEqual((saved["url_source"],saved["quota_source"],saved["dump_source"]),("saved","saved","saved"))
        router = dict(endpoint="http://127.0.0.1:7011", status="up", latency_ms=1, type="fixture", models=[],
                      error="", total_providers=None, active_providers=None, test_completion="Not run")
        for allowed, code in ((False, 1), (True, 0)):
            text = io.StringIO()
            with patch.object(app.stack, "diagnose_gateway", return_value=dict(gateway, cors_ok=allowed)), \
                    patch.object(app.stack, "diagnose_router", return_value=router), redirect_stdout(text):
                self.assertEqual(app.show_diagnostics(), code)
            self.assertEqual("Browser access was not confirmed" in text.getvalue(), not allowed)
            self.assertIn("Not published", text.getvalue())
            self.assertIn("0/day (gateway)", text.getvalue())
            self.assertIn("4/day (gateway)", text.getvalue())
            self.assertNotIn("unknown/day", text.getvalue())
        self.assertEqual(ui.daily_limit("0", zero_unlimited=True), "Unlimited")
        self.assertEqual(ui.daily_limit("0"), "0/day")
        for invalid in ("-1","bad","",True,9007199254740992):
            self.assertEqual(ui.saved_count(invalid), "unknown")

    def test_stack_summary_uses_saved_limits_and_checks_local_endpoint_before_probing(self):
        app = ui.Setup(env={"MSE_DAILY_QUOTA":"0", "MSE_DUMP_QUOTA":"12", "MSE_PORT":"not a port"})
        stream = io.StringIO()
        with patch.object(ui, "COLOR", False), redirect_stdout(stream):
            app.show_health([])
        text = stream.getvalue()
        self.assertIn("0/day", text)
        self.assertIn("12/day", text)
        self.assertNotIn("not a port", text)
        self.assertIn("Invalid configured gateway port", text)
        with patch.object(ui, "http_json", side_effect=AssertionError("unexpected network request")):
            self.assertEqual(app.stack.probe_router()[0], "warn")
            record = app.stack.diagnose_gateway()
        self.assertEqual((record["status"],record["endpoint"],record["port"]), ("warn","Not configured",None))
        for env, expected in (({"DUMP_QUOTA":"0", "MSE_DUMP_QUOTA":"12"}, "Unlimited"),
                              ({"MSE_DAILY_QUOTA":"not a limit"}, "Not observed")):
            stream = io.StringIO()
            with patch.object(ui, "COLOR", False), redirect_stdout(stream):
                ui.Setup(env=env).show_health([])
            self.assertIn(expected, stream.getvalue())
            self.assertNotIn("not a limit", stream.getvalue())

    def test_upstream_scheme_ipv6_and_invalid_addresses(self):
        stack = ui.Stack({"MSE_UPSTREAM_HOST": "::1", "MSE_UPSTREAM_PORT": "443", "MSE_UPSTREAM_TLS": "1"})
        calls = []
        def check(url, timeout):
            calls.append(url)
            return {"ok": True} if url.endswith("/health") else {"data": []}
        with patch.object(ui, "http_json", side_effect=check):
            observed = stack.diagnose_router()
        self.assertEqual(calls, ["https://[::1]:443/health", "https://[::1]:443/v1/models"])
        self.assertEqual(observed["status"], "up")
        for host, port in (("bad/host", "50"), ("host", "70000"), ("::bad::", "80"), ("", "80")):
            with self.subTest(host=host, port=port), patch.object(ui, "http_json") as called:
                result = ui.Stack({"MSE_UPSTREAM_HOST": host, "MSE_UPSTREAM_PORT": port}).diagnose_router()
                self.assertEqual(result["status"], "warn")
                called.assert_not_called()

    def test_tunnel_process_running_does_not_imply_gateway_public(self):
        stack = ui.Stack({})
        state = {"installed": True, "running": True, "url": "https://example.com"}
        import json
        for mode, status, label in ((None, "warn", "not reported"), ("off", "off", "sharing is off"),
                                    ("serve", "up", "Tailnet-only"), ("funnel", "up", "Public Funnel")):
            completed = Mock(returncode=0, stdout=json.dumps({**state, "mode": mode}))
            with patch.object(ui.Path, "exists", return_value=True), patch.object(ui.subprocess, "run", return_value=completed):
                outcome, note = stack.probe_tunnel()
            self.assertEqual(outcome, status)
            self.assertIn(label, note)

    def test_node_preflight_distinguishes_absent_too_old_and_current(self):
        for version, accepted in (("v16.20.2", False), ("v18.0.0", True), ("v22.1.0", True), ("invalid", False)):
            with self.subTest(version=version), patch.object(ui.os, "geteuid", return_value=0), patch.object(ui.shutil, "which", return_value="/usr/bin/test"), patch.object(ui.subprocess, "run", return_value=Mock(returncode=0, stdout=version)), patch.object(ui.os.path, "isdir", return_value=True), patch.object(ui, "panel"):
                self.assertEqual(ui.Setup(env={}).run_checks(), accepted)

    def test_failed_service_log_query_is_not_rendered_as_empty_success(self):
        app = ui.Setup(env={})
        app.service_cmd = "logs"
        with patch.object(ui.subprocess, "run", return_value=Mock(returncode=1, stdout="")), patch.object(ui, "panel") as output:
            self.assertFalse(app.do_service())
        rows = " ".join(output.call_args.args[1])
        self.assertIn("Journal unavailable", rows)
        self.assertNotIn("empty", rows)


if __name__ == "__main__":
    unittest.main()
