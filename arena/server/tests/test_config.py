import json
import secrets
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from arena.server import load_arena
from arena.server.config import ENV_NAMES, build_settings, read_env_file, resolve_env
from arena.server.tests.helpers import ArenaCase


class EnvReaderTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="arena-env-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.env = self.dir / ".env"

    def test_reads_valid_lines_and_skips_bad_ones(self):
        self.env.write_text("\ufeff# yorum\n\nARENA_STORE=table\nBOZUK SATIR\nARENA_KIOSK_ID=\"kiosk 2\"\n"
                            "ARENA_EVENT_ID='etkinlik-1'\nARENA_TABLE_NAME=\"kapanmamış\nBILINMEYEN=1\n"
                            "1ARENA=x\n", encoding="utf-8")
        with self.assertLogs("arena.server", level="WARNING") as logs:
            values = read_env_file(self.env)
        self.assertEqual(values, {"ARENA_STORE": "table", "ARENA_KIOSK_ID": "kiosk 2", "ARENA_EVENT_ID": "etkinlik-1"})
        self.assertEqual(len(logs.output), 3)
        self.assertTrue(all("satır" in line for line in logs.output))

    def test_never_raises(self):
        self.assertEqual(read_env_file(self.dir / "yok.env"), {})
        self.env.write_bytes(b"\xff\xfe\x00bad")
        with self.assertLogs("arena.server", level="WARNING"):
            self.assertEqual(read_env_file(self.env), {})
        with self.assertLogs("arena.server", level="WARNING"):
            self.assertEqual(read_env_file(self.dir), {})

    def test_environment_wins_and_placeholders_are_unset(self):
        self.env.write_text("ARENA_STORE=table\nCONTENT_SAFETY_KEY=<anahtar>\n",
                            encoding="utf-8")
        with self.assertLogs("arena.server", level="WARNING") as logs:
            values = resolve_env(self.env, {"ARENA_STORE": "local", "PATH": "/bin"})
        self.assertEqual(values["ARENA_STORE"], "local")
        self.assertEqual(values["CONTENT_SAFETY_KEY"], "")
        self.assertEqual(set(values), set(ENV_NAMES))
        self.assertIn("CONTENT_SAFETY_KEY", logs.output[0])


class SettingsTests(ArenaCase):
    def build(self, env, config=None):
        root = self.make_root(config)
        return build_settings(root, {"ARENA_NAME_TOKEN_SECRET": "s" * 40, **env})

    def test_defaults(self):
        settings = self.build({})
        self.assertTrue(settings.enabled_env)
        self.assertEqual(settings.store_kind, "file")
        self.assertEqual(settings.data_dir, settings.root / ".arena-data")
        self.assertEqual(settings.game_order, ("lezzet-kesici", "yildiz-kosusu", "gofret-kulesi"))
        self.assertEqual(settings.games["gofret-kulesi"].max_plausible_score(30000), 100)
        self.assertEqual(settings.games["lezzet-kesici"].max_plausible_score(60001), 61 * 250)
        self.assertEqual(settings.games["yildiz-kosusu"].max_plausible_score(1000), 400)
        self.assertEqual(settings.name_limits, {"min": 2, "max": 12, "maxSpaces": 2})
        self.assertEqual(settings.token_ttl_sec, 3600)

    def test_invalid_values_fall_back_with_warnings(self):
        with self.assertLogs("arena.server", level="WARNING") as logs:
            settings = self.build({"ARENA_STORE": "redis", "ARENA_EVENT_ID": "../x",
                                   "CONTENT_SAFETY_ENDPOINT": "http://cs.example.test", "ARENA_ENABLED": "belki",
                                   "ARENA_TABLE_NAME": "1-bad"}, {"admin": {"localModePin": "12ab"}})
        self.assertEqual((settings.store_kind, settings.admin_pin, settings.event_id), ("file", "", "yildiz-holding-2026-12"))
        self.assertEqual((settings.cs_endpoint, settings.table_name), ("", "arenaruns"))
        self.assertTrue(settings.enabled_env)
        self.assertGreaterEqual(len(logs.output), 6)

    def test_flags(self):
        self.assertFalse(self.build({"ARENA_ENABLED": "false"}).enabled_env)
        self.assertEqual(self.build({"ARENA_DATA_DIR": "veri"}).data_dir.name, "veri")

    def test_static_pin_ignores_legacy_env_file_and_process_overrides(self):
        with mock.patch("arena.server.config.read_env_file", return_value={"ARENA_ADMIN_PIN": "1111"}):
            for overrides in ({}, {"ARENA_ADMIN_PIN": "2222"}):
                with self.subTest(overrides=bool(overrides)):
                    self.make_app(env=overrides)
                    self.assertEqual(self.admin("verify", pin="2760")[0], 200)
                    self.assertEqual(self.admin("verify", pin="1111")[0], 401)
                    self.assertEqual(self.admin("verify", pin="2222")[0], 401)

    def test_secret_generated_when_missing_and_never_logged(self):
        root = self.make_root()
        key = secrets.token_hex(16)
        with self.assertLogs("arena.server", level="WARNING") as logs:
            settings = build_settings(root, {"CONTENT_SAFETY_KEY": key,
                                             "CONTENT_SAFETY_ENDPOINT": "nope"})
        self.assertEqual(len(settings.token_secret), 32)
        text = "\n".join(logs.output)
        self.assertNotIn(key, text)
        self.assertIn("ARENA_NAME_TOKEN_SECRET", text)


class LoadArenaTests(ArenaCase):
    def test_load_arena_never_raises(self):
        root = self.make_root()
        (root / "arena" / "arena.config.json").write_text("{bozuk", encoding="utf-8")
        with self.assertLogs("arena.server", level="WARNING"):
            self.assertIsNone(load_arena(root, {}))
        root = self.make_root()
        (root / "arena" / "moderation" / "name-blocklist.tr-en.json").unlink()
        with self.assertLogs("arena.server", level="WARNING"):
            self.assertIsNone(load_arena(root, {}))
        with self.assertLogs("arena.server", level="WARNING"):
            self.assertIsNone(load_arena(Path(tempfile.gettempdir()) / "arena-yok-boyle-klasor", {}))

    def test_load_arena_returns_app_even_when_disabled(self):
        root = self.make_root()
        app = load_arena(root, {"ARENA_ENABLED": "false", "ARENA_DATA_DIR": str(root / "d"),
                                "ARENA_NAME_TOKEN_SECRET": "z" * 40})
        self.assertIsNotNone(app)
        self.assertFalse(json.loads(app.dispatch("GET", "/api/arena/config", None, {}, b"")[2])["enabled"])

    def test_unreadable_data_falls_back_to_local(self):
        root = self.make_root()
        (root / "d" / "runs-yildiz-holding-2026-12.json").mkdir(parents=True)
        with self.assertLogs("arena.server", level="WARNING"):
            app = load_arena(root, {"ARENA_DATA_DIR": str(root / "d"), "ARENA_NAME_TOKEN_SECRET": "z" * 40})
        self.assertEqual(json.loads(app.dispatch("GET", "/api/arena/config", None, {}, b"")[2])["store"], "local")


if __name__ == "__main__":
    unittest.main()
