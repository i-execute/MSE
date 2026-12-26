import io
import os
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Server" / "stack"))
import mse_setup as ui


class Layout(unittest.TestCase):
    def setUp(self):
        self.app = ui.Setup(env={})
        self.plain = lambda value: ui.ANSI_RE.sub("", value)

    def test_plain_menu_keeps_option_numbers_aligned_even_when_a_label_wraps(self):
        for limit in (18, 30, 60, 90):
            with self.subTest(width=limit), patch.object(ui, "COLOR", False):
                active = ui.frame_lines("* 1. AI model", limit)
                other = ui.frame_lines("  2. Daily limits per device", limit)
                self.assertEqual(active[0].index("1."), other[0].index("2."))
                self.assertTrue(all(ui.vlen(line) == limit for line in active + other))
                self.assertTrue(all(line.startswith("│   ") for line in other))

    def test_ascii_only_display_preserves_frame_width_and_never_mutates_user_text(self):
        buffer = io.BytesIO()
        tty = io.TextIOWrapper(buffer, encoding="ascii", errors="strict", write_through=True)
        try:
            value = "Модель 模型"
            frame = ui.frame_line(value, 38)
            with patch.object(sys, "stdout", tty):
                ui.write(frame)
            line = buffer.getvalue().decode("ascii").rstrip("\n")
            self.assertEqual(len(line), 38)
            self.assertTrue(line.startswith("|") and line.endswith("|"))
            self.assertEqual(value, "Модель 模型")
            self.assertIn("?????? ????", line)
        finally:
            tty.detach()

    def test_explicit_foregrounds_and_backgrounds_are_greys(self):
        colors = set()
        for value in vars(ui.theme).values():
            if isinstance(value, str):
                colors.update(map(int, re.findall(r"(?:38|48);5;(\d+)", value)))
        self.assertTrue(colors)
        self.assertTrue(all(232 <= code <= 255 for code in colors))

    def test_color_overrides_never_override_opt_out(self):
        for optout in ("NO_COLOR", "MSE_NO_UI"):
            with self.subTest(optout=optout), patch.dict(os.environ, {"MSE_FORCE_COLOR": "1", optout: "1"}, clear=True):
                self.assertFalse(ui.color_enabled())

    def test_incremental_repaint_updates_only_changed_rows_and_invalidates_on_any_resize(self):
        with patch.object(ui,"_SCREEN_UI",True), patch.object(ui,"_ALT_SCREEN",False), \
                patch.object(ui,"_BRAND_LINES",[]), patch.object(ui,"_RESIZE_SERIAL",0), \
                patch.object(ui,"_RESIZED",False), patch.object(ui,"term_size",return_value=(40,9)), \
                patch.object(ui,"flush") as output:
            box=ui.LiveBox()
            box.render(["first","second","third"])
            self.assertIn("first",output.call_args.args[0])
            output.reset_mock()
            box.render(["first","changed","third"],incremental=True)
            edit=output.call_args.args[0]
            self.assertIn("changed",edit)
            self.assertNotIn("first",edit)
            self.assertNotIn("third",edit)
            output.reset_mock();box.render(["first","changed","third"],incremental=True)
            output.assert_not_called()
            box.render(["first","changed"],incremental=True)
            self.assertIn("\033[J",output.call_args.args[0])
            ui._on_winch(0,None)
            box.render(["first","changed"],incremental=True)
            self.assertIn("first",output.call_args.args[0])
            self.assertIn("changed",output.call_args.args[0])

    def test_interactive_menu_never_loses_focused_row_or_crosses_window(self):
        menu = ui.Menu("Connections & limits", self.app.menus()["connections"][1], step_note="Esc: back")
        for cols in (24, 32, 40, 58, 80, 120):
            for rows in (5, 6, 9, 13, 20, 32):
                for i in range(len(menu.items)):
                    with self.subTest(cols=cols, rows=rows, index=i), patch.object(ui, "term_size", return_value=(cols, rows)):
                        menu.index = i
                        image = menu._draw_lines()
                        self.assertLessEqual(len(image), rows)
                        self.assertTrue(all(ui.vlen(line) == min(cols - 2, ui.MAX_WIDTH) for line in image))
                        focused = [self.plain(line) for line in image if ui.g.arrow in line]
                        self.assertEqual(len(focused), 1)
                        self.assertIn(str(i + 1) + ". ", focused[0])

    def test_footers_and_full_validation_text_fit_short_phone(self):
        with patch.object(ui, "term_size", return_value=(40, 19)), patch.object(ui, "COLOR", True):
            menu = ui.Menu("Control Center", self.app.menus()[""][1])
            menu_lines = " ".join(self.plain(line).strip("│ ").strip() for line in menu._draw_lines())
            for key in ("↑↓ move", "Enter OK", "Esc back"):
                self.assertIn(key, menu_lines)
            field = ui.Field("BOT_TOKEN", "Bot token", True, "bad-private-value")
            editor = ui.FieldEditor("Bot token", [field])
            editor.banner_error = field.label + ": " + field.check()
            full = " ".join(self.plain(line).strip("│ ").strip() for line in editor._draw_lines())
            self.assertIn("123456:ABC-DEF", full)
            self.assertNotIn(field.value, full)

    def test_compact_footer_keeps_edit_meanings_on_a_short_keyboard_view(self):
        for cols in (28, 40, 64):
            with self.subTest(cols=cols), patch.object(ui,"term_size",return_value=(cols,5)):
                editor = ui.FieldEditor("Bot token",[ui.Field("BOT_TOKEN","Bot token",True)])
                editor.editing = True
                shown = " ".join(self.plain(line) for line in editor._draw_lines())
                self.assertIn("Enter save",shown)
                self.assertIn("Esc undo",shown)
                self.assertNotIn("back",shown)
                menu = ui.Menu("Control Center",self.app.menus()[""][1],cancel_label="exit")
                shown = " ".join(self.plain(line) for line in menu._draw_lines())
                self.assertIn("Esc exit",shown)

    def test_active_secret_preview_constant_width_and_nonsecret_shows_tail(self):
        editor = ui.FieldEditor("Edit", [])
        secret = ui.Field("BOT_TOKEN", "Bot token", True)
        ordinary = ui.Field("MODEL", "Model")
        with patch.object(ui, "COLOR", False):
            for draft in ("a", "a" * 1000):
                editor.draft = draft
                self.assertEqual(editor._edit_preview(secret, 16), "******_")
            editor.draft = "1234567890123456模型"
            preview = editor._edit_preview(ordinary, 9)
            self.assertLessEqual(ui.vlen(preview), 9)
            self.assertTrue(preview.startswith("…") and preview.endswith("模型_"))

    def test_frame_title_and_note_do_not_displace_or_exceed_narrow_frame(self):
        with patch.object(ui, "COLOR", True):
            for width in range(1, 100):
                with self.subTest(width=width):
                    top = ui.frame_top("Full setup · credentials", width, right_note="Esc: back")
                    self.assertLessEqual(ui.vlen(top), width)
                    if width >= 29:
                        self.assertIn("Full setup · credentials", top)


if __name__ == "__main__":
    unittest.main()
