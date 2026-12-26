import os
import signal
import subprocess
import sys
import tempfile
import termios
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server" / "stack"))
sys.path.insert(0, str(ROOT / "tests"))
import mse_setup as ui
import tui_smoke as smoke


class Input(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        (self.root / "prefix").mkdir()
        self.config = self.root / "mse.env"
        self.original = "MSE_OWNER_ID=111\nMSE_API_ID=22222\nMSE_BOT_TOKEN=123456:" + "b" * 36 + "\n"
        self.config.write_text(self.original)

    def test_redirected_real_entry_with_tty_stdin_and_closed_output_never_opens_menu(self):
        env = {
            "PATH": str(self.root / "no-executables"), "HOME": str(self.root), "TERM":"xterm-256color",
            "LANG":"C.UTF-8", "PYTHONDONTWRITEBYTECODE":"1", "MSE_PREFIX":str(self.root / "prefix"),
            "MSE_ENV_FILE": str(self.config), "MSE_STATE_DIR":str(self.root / "state"),
            "MSE_TUNNEL_SCRIPT":str(self.root / "absent-tunnel"), "MSE_PORT":"invalid", "MSE_UPSTREAM_PORT":"invalid",
        }
        argv = [sys.executable, str(ROOT / "Server/stack/mse_setup.py")]
        for closed in (False, True):
            with self.subTest(closed=closed):
                master, slave = os.openpty()
                try:
                    proc = subprocess.Popen(argv, stdin=slave, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                            env=env, cwd=self.root, start_new_session=True)
                    try:
                        if closed:
                            proc.stdout.close()
                            proc.stdout = None
                        data, diagnostics = proc.communicate(timeout=6)
                    finally:
                        if proc.poll() is None:
                            proc.kill()
                            proc.communicate()
                finally:
                    os.close(slave)
                    os.close(master)
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(diagnostics, b"")
                if not closed:
                    self.assertIn(b"stack health", data)
                    self.assertNotIn(b"Enter for default", data)
                    self.assertNotIn(b"b" * 36, data)
                self.assertEqual(self.config.read_text(), self.original)

    def test_outer_interactive_session_restores_echo_only_after_leaving_all_views(self):
        master, slave = os.openpty()
        try:
            original = termios.tcgetattr(slave)
            app = ui.Setup(env={"MSE_ENV_FILE": str(self.config)})
            def between_views():
                self.assertFalse(termios.tcgetattr(slave)[3] & (termios.ECHO | termios.ECHONL))
                with patch.object(ui, "hide_cursor"), patch.object(ui, "show_cursor"), ui.CbreakSession(slave):
                    self.assertFalse(termios.tcgetattr(slave)[3] & termios.ICANON)
                self.assertFalse(termios.tcgetattr(slave)[3] & termios.ECHO)
                self.assertEqual(termios.tcgetattr(slave)[3] & termios.ICANON, original[3] & termios.ICANON)
                return 0
            with patch.object(ui.sys.stdout, "isatty", return_value=True), patch.object(ui, "has_tty", return_value=True), \
                    patch.object(ui, "COLOR", True), patch.object(ui, "open_tty_fd", return_value=(slave, False)), \
                    patch.object(app, "run_interactive", side_effect=between_views):
                self.assertEqual(app.run(), 0)
            self.assertEqual(termios.tcgetattr(slave), original)
        finally:
            os.close(slave)
            os.close(master)

    def test_no_color_edits_secret_without_echo_or_cursor_sequences(self):
        t = smoke.Terminal(self.root, 48, 23, plain=True)
        self.addCleanup(t.close)
        token = b"654321:" + b"h" * 38
        t.expect("Number, Enter for default")
        t.send(b"2\n"); t.expect("Field number, Enter to save")
        t.send(b"1\n"); t.expect("hidden; Enter keeps current")
        self.assertFalse(termios.tcgetattr(t.fd)[3] & termios.ECHO)
        t.send(token + b"\n"); t.expect("Field number, Enter to save")
        self.assertTrue(termios.tcgetattr(t.fd)[3] & termios.ECHO)
        t.send(b"\n"); t.expect("Number, Enter for default")
        t.send(b"q\n"); t.proc.wait(timeout=2)
        self.assertEqual(t.proc.returncode, 0)
        self.assertNotIn(token, t.raw)
        self.assertNotIn(b"b" * 36, t.raw)
        self.assertNotIn(b"\x1b", t.raw)
        self.assertEqual(ui.env_read(self.config)["MSE_BOT_TOKEN"], token.decode())

    def test_no_color_invalid_input_and_eof_never_commit(self):
        t = smoke.Terminal(self.root, 40, 20, plain=True)
        self.addCleanup(t.close)
        t.expect("Number, Enter for default"); t.send(b"2\n"); t.expect("Field number, Enter to save")
        t.send(b"7\n"); t.expect("Choose a listed field")
        t.send(b"1\n"); t.expect("hidden; Enter keeps current")
        t.send(b"short-fake-secret\n"); t.expect("must look like")
        t.send(b"\n"); t.expect("must look like")
        t.send(b"q\n"); t.expect("Number, Enter for default")
        t.send(b"q\n"); t.proc.wait(timeout=2)
        self.assertEqual(self.config.read_text(), self.original)
        self.assertNotIn(b"short-fake-secret", t.raw)
        self.assertNotIn(b"\x1b", t.raw)

    def test_hidden_mode_fails_closed_before_prompting(self):
        master, slave = os.openpty()
        try:
            old = termios.tcgetattr(slave)
            with patch.object(termios, "tcsetattr", side_effect=termios.error(5, "unavailable")), patch.object(ui, "flush") as out:
                with self.assertRaises(ui.TerminalInputError):
                    ui.prompt_line(slave, "Secret", hidden=True)
                out.assert_not_called()
                with self.assertRaises(ui.TerminalInputError):
                    with ui.CbreakSession(slave):
                        self.fail("Entered an editor without suppressing terminal echo")
            self.assertEqual(old, termios.tcgetattr(slave))
            self.assertFalse(any(fd == slave for fd, _ in ui._SAVED_ATTRS))
        finally:
            os.close(master)
            os.close(slave)

    def test_bracketed_paste_is_a_single_draft_not_menu_actions(self):
        def paste(data):
            return b"\x1b[200~" + data + b"\x1b[201~"
        t = smoke.Terminal(self.root, 64, 24)
        self.addCleanup(t.close)
        token = b"654321:" + b"h" * 36
        t.expect("1. Full setup")
        self.assertIn(b"\x1b[?2004h",t.raw)
        t.send(paste(b"5\n3\n")); t.expect("1. Full setup")
        t.selection(2, "Replace the token");t.send(paste(token));t.expect("Press Space to edit")
        self.assertEqual(self.config.read_text(), self.original)
        t.send(b" ");t.expect("Ctrl+U")
        for value in (b"partial\nanother", b"x" * 3000):
            t.send(paste(value));t.expect("Draft unchanged")
            self.assertEqual(self.config.read_text(), self.original)
        t.send(paste(token + b"\n"));t.expect("Ctrl+U")
        self.assertEqual(self.config.read_text(), self.original)
        t.send(smoke.ENTER);t.expect("Replace the token");t.send(smoke.ENTER);t.expect("return to the menu")
        self.assertEqual(ui.env_read(self.config)["MSE_BOT_TOKEN"], token.decode())
        self.assertNotIn(token, t.raw)
        t.send(paste(b"\n"));t.send(smoke.ENTER);t.expect("1. Full setup");t.leave()
        t.read(.05)
        self.assertIn(b"\x1b[?2004l", t.raw)

    def test_split_utf8_paste_and_end_marker_at_every_byte_boundary(self):
        begin, end = b"\x1b[200~", b"\x1b[201~"
        for value, expected in (("модель-№17".encode(), "paste"), (b"a\tb","invalid_paste"),
                                (b"\xff", "invalid_paste"), (b"z" * 2048 + b"\r\n", "paste"),
                                (b"z" * 2049, "invalid_paste")):
            for size in (1, 2, 5, 6, 9, 64):
                data = begin + value + end + b"j"
                chunks = [data[i:i+size] for i in range(0,len(data),size)]
                gen = iter(chunks)
                reader = ui.KeyReader(-1, read_fn=lambda n:next(gen,b""), wait_fn=lambda t:True)
                with self.subTest(length=len(value), chunk=size):
                    self.assertEqual(reader.read(), expected)
                    if expected == "paste":
                        self.assertEqual(reader.pasted, value.rstrip(b"\r\n").decode())
                    else:
                        self.assertEqual(reader.pasted, "")
                    self.assertEqual(reader.read(), "j")

    def test_plain_values_above_terminal_line_limit_are_rejected_without_saving(self):
        t = smoke.Terminal(self.root, 64, 23, plain=True)
        self.addCleanup(t.close)
        t.expect("Number, Enter for default");t.send(b"2\n");t.expect("Field number, Enter to save")
        t.send(b"1\n");t.expect("hidden; Enter keeps current")
        t.send(b"654321:" + b"h"*4200 + b"\n");t.expect("Value is too long")
        self.assertNotIn(b"h"*32,t.raw)
        t.send(b"q\n");t.expect("Number, Enter for default");t.send(b"q\n");t.proc.wait(timeout=2)
        self.assertEqual(self.config.read_text(),self.original)

    def test_own_controlling_tty_is_closed_even_when_a_view_is_interrupted(self):
        master, slave = os.openpty()
        try:
            owned = os.dup(slave)
            with patch.object(ui, "open_tty_fd", return_value=(owned, True)):
                with self.assertRaises(RuntimeError), ui.input_stream() as stream:
                    self.assertTrue(stream.isatty())
                    raise RuntimeError("cancel fixture")
            with self.assertRaises(OSError):
                os.fstat(owned)
            borrowed = os.fdopen(slave, "rb", closefd=False)
            try:
                with patch.object(sys, "stdin", borrowed), ui.input_stream() as stream:
                    self.assertIs(stream, borrowed)
                self.assertFalse(borrowed.closed)
            finally:
                borrowed.close()
        finally:
            os.close(master);os.close(slave)

    def test_spinner_exception_is_not_represented_as_success(self):
        from unittest.mock import Mock
        spin = ui.Spinner("fixture")
        spin.thread = Mock()
        with patch.object(spin, "close") as close:
            spin.__exit__(ValueError, None, None)
        close.assert_called_once_with(ui.BAD)

    def test_termination_and_hangup_restore_termios_for_both_input_modes(self):
        for sig in (signal.SIGTERM, signal.SIGHUP):
            for plain in (False, True):
                with self.subTest(signal=sig.name, plain=plain):
                    t = smoke.Terminal(self.root, 64, 24, plain=plain)
                    try:
                        if plain:
                            t.expect("Number, Enter for default");t.send(b"2\n");t.expect("Field number, Enter to save")
                            t.send(b"1\n");t.expect("hidden; Enter keeps current")
                        else:
                            t.expect("1. Full setup");t.selection(2, "Replace the token");t.send(b" ");t.expect("Ctrl+U")
                        self.assertFalse(termios.tcgetattr(t.fd)[3] & termios.ECHO)
                        os.kill(t.proc.pid, sig)
                        self.assertEqual(t.proc.wait(timeout=2), 128 + sig)
                        for _ in range(3): t.read(.02)
                        modes = termios.tcgetattr(t.fd)[3]
                        self.assertTrue(modes & termios.ECHO)
                        self.assertTrue(modes & termios.ICANON)
                        for sequence in (b"1049", b"2004"):
                            self.assertEqual(t.raw.count(b"\x1b[?" + sequence + b"h"),
                                             t.raw.count(b"\x1b[?" + sequence + b"l"))
                        self.assertEqual(self.config.read_text(), self.original)
                    finally:
                        t.close()

    def test_external_interrupt_restores_prompt_echo_and_original_screen(self):
        t = smoke.Terminal(self.root, 55, 24)
        self.addCleanup(t.close)
        t.expect("1. Full setup")
        t.selection(2, "Replace the token")
        t.send(b" "); t.expect("Ctrl+U")
        os.kill(t.proc.pid, signal.SIGINT)
        t.expect("the terminal state is restored")
        self.assertEqual(t.proc.wait(timeout=2), 130)
        self.assertEqual(t.raw.count(b"\x1b[?1049h"), t.raw.count(b"\x1b[?1049l"))
        self.assertTrue(termios.tcgetattr(t.fd)[3] & termios.ECHO)
        self.assertTrue(termios.tcgetattr(t.fd)[3] & termios.ICANON)
        self.assertEqual(self.config.read_text(), self.original)

    def test_review_waits_for_dismissal_in_original_terminal_buffer(self):
        t = smoke.Terminal(self.root, 60, 24)
        self.addCleanup(t.close)
        t.expect("1. Full setup"); t.selection(6, "1. Stack status")
        t.selection(1, "Press Enter to return to the menu.")
        self.assertTrue(t.raw.rfind(b"\x1b[?1049l") > t.raw.rfind(b"\x1b[?1049h"))
        self.assertIn(b"stack health", smoke.ANSI.sub(b"", t.raw))
        t.send(smoke.ENTER); t.expect("1. Stack status")
        self.assertTrue(t.raw.rfind(b"\x1b[?1049h") > t.raw.rfind(b"\x1b[?1049l"))
        t.send(smoke.ESC); t.expect("1. Full setup")
        t.leave()


if __name__ == "__main__":
    unittest.main()
