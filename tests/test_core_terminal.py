import io
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server" / "stack"))
import mse_setup as setup


class CoreTerminal(unittest.TestCase):
    def banner(self, width, color=False):
        screen = setup.Setup.__new__(setup.Setup)
        screen.host_label = lambda: "server"
        out = io.StringIO()
        with patch.object(setup, "width", return_value=width), patch.object(setup, "COLOR", color), redirect_stdout(out):
            screen.banner()
        return out.getvalue()

    def test_artwork_preserves_the_middle_row_in_plain_and_color_modes(self):
        for width in (44, 58, 90):
            for color in (False, True):
                with self.subTest(width=width, color=color):
                    output = self.banner(width, color)
                    if not color:
                        self.assertNotIn("\033", output)
                    lines = [line for line in setup.ANSI_RE.sub("", output).splitlines() if line]
                    self.assertTrue(all(len(line) == width for line in lines), lines)
                    start = next(i for i, line in enumerate(lines) if "╭─────╮" in line)
                    cols = [line.index(mark) for line, mark in zip(lines[start:], ("╭─────╮", "│ MSE │", "╰─────╯"))]
                    self.assertEqual(cols, [cols[0]] * 3)
                    self.assertIn("MSE · Control Center", lines[start + 1])

    def test_unsupported_cli_arguments_remain_noninteractive(self):
        for flag in ("-h", "--help"):
            out = io.StringIO()
            with patch.object(setup, "Setup") as construct, redirect_stdout(out):
                self.assertEqual(setup.main([flag]), 2)
            construct.assert_not_called()
            self.assertEqual("Run mse without arguments to open the menu.\n", out.getvalue())
            self.assertNotIn("\033", out.getvalue())

    def test_noninteractive_health_is_not_decorated(self):
        screen = setup.Setup.__new__(setup.Setup)
        screen.stack = Mock()
        screen.stack.probe_all.return_value = [("router", "up", "fixture")]
        screen.show_health = Mock()
        screen.banner = Mock()
        with patch.object(setup, "has_tty", return_value=False):
            self.assertEqual(screen.run(), 0)
        screen.show_health.assert_called_once_with(screen.stack.probe_all.return_value)
        screen.stack.probe_all.assert_called_once_with()
        screen.stack.probe_all.reset_mock(); screen.show_health.reset_mock()
        screen.stack.probe_all.return_value = [("router", "warn", "fixture")]
        with patch.object(setup, "has_tty", return_value=False):
            self.assertEqual(screen.run(), 1)
        screen.stack.probe_all.assert_called_once_with()
        screen.show_health.assert_called_once_with(screen.stack.probe_all.return_value)
        screen.banner.assert_not_called()


if __name__ == "__main__":
    unittest.main()
