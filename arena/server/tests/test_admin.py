import hmac
import json
import unittest
from unittest import mock

from arena.server.adapter import create_app
from arena.server.tests.helpers import ArenaCase, FakeTransport, cs_response, foundry_response, moderation_env


class PinTests(ArenaCase):
    def setUp(self):
        self.make_app()

    def test_verify_uses_constant_time_compare(self):
        with mock.patch("arena.server.api.hmac.compare_digest", wraps=hmac.compare_digest) as compare:
            status, _, data = self.admin("verify")
        self.assertEqual((status, data), (200, {"ok": True}))
        compare.assert_called()

    def test_wrong_and_missing_pin(self):
        status, _, data = self.admin("verify", pin="000000")
        self.assertEqual((status, data["error"]), (401, "pin"))
        status, _, data = self.post("admin/verify", {})
        self.assertEqual((status, data["error"]), (401, "pin"))

    def test_lockout_after_five_wrong_in_five_minutes(self):
        for _ in range(4):
            self.assertEqual(self.admin("verify", pin="000000")[0], 401)
        status, headers, data = self.admin("verify", pin="000000")
        self.assertEqual((status, data["error"], data["retryAfterSec"]), (429, "pin_locked", 60))
        self.assertEqual(headers["Retry-After"], "60")
        self.assertEqual(self.admin("verify")[0], 429)
        self.clock.advance(30)
        self.assertEqual(self.admin("verify")[2]["retryAfterSec"], 30)
        self.clock.advance(31)
        self.assertEqual(self.admin("verify")[0], 200)

    def test_old_failures_expire(self):
        for _ in range(4):
            self.admin("verify", pin="000000")
        self.clock.advance(301)
        self.assertEqual(self.admin("verify", pin="000000")[0], 401)
        self.assertEqual(self.admin("verify")[0], 200)

    def test_pin_not_configured(self):
        root = self.make_root({"admin": {"localModePin": None}})
        app = create_app(root, {"ARENA_DATA_DIR": str(root / "data"), "ARENA_NAME_TOKEN_SECRET": "x" * 40})
        status, _, body = app.dispatch("POST", "/api/arena/admin/verify", None,
                                       {"x-arena-admin-pin": "1234", "content-type": "application/json"}, b"{}")
        self.assertEqual((status, json.loads(body)["error"]), (403, "pin_not_configured"))
        self.assertFalse(json.loads(app.dispatch("GET", "/api/arena/config", None, {}, b"")[2])["admin"]
                         ["pinConfigured"])

    def test_pin_checked_before_body(self):
        status, _, data = self.post("admin/reset", raw=b"{bozuk", headers={"x-arena-admin-pin": "000000"})
        self.assertEqual((status, data["error"]), (401, "pin"))


class AdminActionTests(ArenaCase):
    def setUp(self):
        self.make_app()

    def test_reset_only_selected_game(self):
        self.play(10, game="_test")
        self.play(10, game="_test", name="KEMAL")
        self.play(50, game="lezzet-kesici", duration_ms=10000)
        self.assertEqual(self.admin("reset", {"gameId": "_test"})[0], 400)
        self.assertEqual(self.admin("reset", {"gameId": "_test", "confirm": "sifirla"})[0], 400)
        self.assertEqual(self.admin("reset", {"gameId": "pacman", "confirm": "SIFIRLA"})[2]["error"], "unknown_game")
        self.assertEqual(self.admin("reset", {"gameId": "_test", "confirm": "SIFIRLA"})[2], {"removed": 2})
        self.assertEqual(self.get("leaderboard/_test")[2]["total"], 0)
        self.assertEqual(self.get("leaderboard/lezzet-kesici")[2]["total"], 1)
        self.assertEqual(self.admin("reset", {"gameId": "all", "confirm": "SIFIRLA"})[2], {"removed": 1})

    def test_hide_removes_from_boards_immediately(self):
        top = self.play(90, name="KEMAL")
        self.play(40)
        entry_id = top["entry"]["id"]
        status, _, data = self.admin("hide", {"entryId": entry_id, "hidden": True})
        self.assertEqual(status, 200)
        self.assertTrue(data["entry"]["hidden"])
        self.assertNotIn("rank", data["entry"])
        self.assertEqual([e["name"] for e in self.get("leaderboard/_test")[2]["entries"]], ["MİRSAT"])
        self.assertEqual(len(self.get("leaderboard", "games=_test")[2]["games"]["_test"]["entries"]), 1)
        self.admin("hide", {"entryId": entry_id, "hidden": False})
        self.assertEqual(self.get("leaderboard/_test")[2]["entries"][0]["name"], "KEMAL")
        self.assertEqual(self.admin("hide", {"entryId": "yok", "hidden": True})[2]["error"], "not_found")
        self.assertEqual(self.admin("hide", {"entryId": entry_id})[0], 400)

    def test_recent_lists_newest_first_with_hidden(self):
        first = self.play(10)
        second = self.play(20, name="KEMAL")
        self.admin("hide", {"entryId": first["entry"]["id"], "hidden": True})
        data = self.admin("recent", {"limit": 50})[2]
        self.assertEqual([e["id"] for e in data["entries"]], [second["entry"]["id"], first["entry"]["id"]])
        item = data["entries"][1]
        self.assertTrue(item["hidden"])
        for key in ("gameId", "moderation", "stats", "offline", "playerId", "score"):
            self.assertIn(key, item)
        self.assertEqual(len(self.admin("recent", {"limit": 1})[2]["entries"]), 1)
        self.assertEqual(len(self.admin("recent")[2]["entries"]), 2)
        self.assertEqual(self.admin("recent", {"limit": 0})[0], 400)

    def test_export_csv(self):
        self.play(10, name="ÇAĞLA GÜL", stats={"combo": 3})
        status, headers, body = self.admin("export")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "text/csv; charset=utf-8")
        self.assertEqual(headers["Content-Disposition"],
                         'attachment; filename="yildiz-arena-yildiz-holding-2026-12.csv"')
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertTrue(body.startswith(b"\xef\xbb\xbf"))
        text = body.decode("utf-8-sig")
        header, row = text.split("\r\n")[:2]
        self.assertEqual(header.split(";")[:5], ["id", "eventId", "gameId", "playerId", "name"])
        self.assertIn("ÇAĞLA GÜL", row)
        self.assertIn('"{""combo"":3}"', row)

    def test_settings_partial_update_and_persistence(self):
        status, _, data = self.admin("settings", {"games": {"lezzet-kesici": False}, "perfMode": "on"})
        self.assertEqual(status, 200)
        self.assertEqual(data["settings"]["games"]["lezzet-kesici"], False)
        self.assertEqual(data["settings"]["games"]["gofret-kulesi"], True)
        self.assertEqual((data["settings"]["perfMode"], data["settings"]["audio"]), ("on", True))
        self.admin("settings", {"audio": False})
        stored = json.loads((self.root / "data" / "settings.json").read_text(encoding="utf-8"))
        self.assertEqual((stored["audio"], stored["perfMode"], stored["games"]), (False, "on", {"lezzet-kesici": False}))
        reopened = create_app(self.root, self.environ, clock=self.clock)
        config = json.loads(reopened.dispatch("GET", "/api/arena/config", None, {}, b"")[2])
        self.assertEqual(config["settings"], {"audio": False, "perfMode": "on"})
        self.assertFalse(config["games"]["lezzet-kesici"]["enabled"])
        self.assertTrue(config["games"]["yildiz-kosusu"]["enabled"])
        self.admin("settings", {"enabled": False})
        self.assertFalse(self.get("config")[2]["enabled"])

    def test_settings_validation(self):
        for body in ({"perfMode": "turbo"}, {"audio": "yes"}, {"games": {"_test": 1}}, {"games": []}):
            with self.subTest(body=body):
                self.assertEqual(self.admin("settings", body)[0], 400)
        self.assertEqual(self.admin("settings", {"games": {"pacman": True}})[2]["error"], "unknown_game")

    def test_corrupt_settings_file_falls_back_to_defaults(self):
        (self.root / "data").mkdir(exist_ok=True)
        (self.root / "data" / "settings.json").write_text("{bozuk", encoding="utf-8")
        with self.assertLogs("arena.server", level="WARNING"):
            app = create_app(self.root, self.environ, clock=self.clock)
        config = json.loads(app.dispatch("GET", "/api/arena/config", None, {}, b"")[2])
        self.assertEqual(config["settings"], {"audio": True, "perfMode": "auto"})


class ModerationTestEndpointTests(ArenaCase):
    def test_reports_each_layer(self):
        transport = FakeTransport({"/contentsafety/": cs_response(2),
                                   "/chat/completions": foundry_response(False, "argo ifade")})
        self.make_app(env=moderation_env(), transport=transport)
        status, _, data = self.admin("moderation-test", {"name": "kemal"})
        self.assertEqual(status, 200)
        self.assertEqual(data["name"], "KEMAL")
        self.assertEqual(data["local"], {"status": "pass", "code": "ok"})
        self.assertEqual(data["contentSafety"]["status"], "block")
        self.assertEqual(data["contentSafety"]["severities"], {"Hate": 2, "Sexual": 2, "Violence": 2, "SelfHarm": 2})
        self.assertIs(data["contentSafety"]["blocklistHit"], False)
        self.assertIn("ms", data["contentSafety"])
        self.assertEqual((data["foundry"]["status"], data["foundry"]["reason"]), ("block", "argo ifade"))
        self.assertEqual(data["decision"], {"allowed": False, "code": "blocked", "moderation": None})

    def test_local_rejection_still_shows_remote_layers(self):
        transport = FakeTransport({"/contentsafety/": cs_response(0), "/chat/completions": foundry_response(True)})
        self.make_app(env=moderation_env(), transport=transport)
        data = self.admin("moderation-test", {"name": "ADMIN"})[2]
        self.assertEqual(data["local"], {"status": "reserved", "code": "reserved"})
        self.assertEqual((data["contentSafety"]["status"], data["foundry"]["status"]), ("pass", "pass"))
        self.assertEqual(data["decision"], {"allowed": False, "code": "reserved", "moderation": None})

    def test_unconfigured_layers_are_skipped(self):
        self.make_app()
        data = self.admin("moderation-test", {"name": "KEMAL"})[2]
        self.assertEqual((data["contentSafety"]["status"], data["foundry"]["status"]), ("skipped", "skipped"))
        self.assertEqual(data["decision"], {"allowed": True, "code": "ok", "moderation": "local"})
        self.assertEqual(self.admin("moderation-test", {})[0], 400)


if __name__ == "__main__":
    unittest.main()
