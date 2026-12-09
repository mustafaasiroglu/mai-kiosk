import json
import unittest
import uuid

from arena.server import ranking
from arena.server.store import StoreUnavailable
from arena.server.tests.helpers import ArenaCase, player
from arena.server.tokens import make_token


class ConfigEndpointTests(ArenaCase):
    def test_config_shape_and_headers(self):
        self.make_app()
        status, headers, data = self.get("config")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(data["store"], "file")
        self.assertTrue(data["ok"] and data["enabled"])
        self.assertEqual(data["eventId"], "yildiz-holding-2026-12")
        self.assertEqual(data["games"]["_test"], {"enabled": True, "dev": True})
        self.assertEqual(data["games"]["lezzet-kesici"], {"enabled": True})
        self.assertEqual(data["settings"], {"audio": True, "perfMode": "auto"})
        self.assertEqual(data["moderation"], {"contentSafety": "missing", "foundry": "missing"})
        self.assertEqual(data["admin"], {"pinConfigured": True})
        self.assertEqual(data["serverTime"], ranking.iso_ms(self.clock.time() * 1000))
        self.assertNotIn(self.environ["ARENA_NAME_TOKEN_SECRET"], json.dumps(data))

    def test_head_has_no_body(self):
        self.make_app()
        get_status, get_headers, get_body = self.app.dispatch("GET", "/api/arena/config", "", {}, b"")
        status, headers, body = self.app.dispatch("HEAD", "/api/arena/config", "", {}, b"")
        self.assertEqual((status, body), (200, b""))
        self.assertEqual(headers["Content-Length"], str(len(get_body)))

    def test_env_overrides(self):
        self.make_app(env={"ARENA_ENABLED": "false", "ARENA_EVENT_ID": "deneme-1", "ARENA_KIOSK_ID": "kiosk-7"})
        data = self.get("config")[2]
        self.assertFalse(data["enabled"])
        self.assertEqual((data["eventId"], data["kioskId"]), ("deneme-1", "kiosk-7"))

    def test_local_store_only_reports_mode(self):
        self.make_app(env={"ARENA_STORE": "local"})
        self.assertEqual(self.get("config")[2]["store"], "local")
        self.assertEqual(self.post("moderate-name", {"name": "KEMAL"})[0], 404)
        self.assertEqual(self.get("leaderboard/_test")[0], 404)

    def test_errors_have_contract_shape_and_headers(self):
        self.make_app()
        cases = [("GET", "/api/arena/nope", None, 404, "not_found"),
                 ("POST", "/api/arena/config", {}, 405, "method_not_allowed"),
                 ("GET", "/api/arena/runs/start", None, 405, "method_not_allowed"),
                 ("GET", "/api/arena/leaderboard/yok", None, 404, "unknown_game"),
                 ("POST", "/api/arena/admin/unknown", {}, 404, "not_found")]
        for method, path, body, status, code in cases:
            with self.subTest(path=path, method=method):
                result_status, headers, data = self.call(method, path, body)
                self.assertEqual((result_status, data["error"]), (status, code))
                self.assertTrue(data["message"])
                self.assertEqual(headers["Cache-Control"], "no-store")
                self.assertEqual(headers["X-Content-Type-Options"], "nosniff")

    def test_body_limits_and_json_validation(self):
        self.make_app()
        too_big = json.dumps({"name": "A" * 20000}).encode()
        self.assertEqual(self.post("moderate-name", raw=too_big)[2]["error"], "too_large")
        self.assertEqual(self.post("moderate-name", raw=b"{nope")[0], 400)
        self.assertEqual(self.post("moderate-name", raw=b"[1]")[0], 400)
        self.assertEqual(self.post("moderate-name", raw=b'{"name": NaN}')[0], 400)
        self.assertEqual(self.post("moderate-name", {"name": "KEMAL"}, headers={"Content-Type": "text/plain"})[0], 400)
        self.assertEqual(self.post("moderate-name", {"name": "A" * 65})[0], 400)
        self.assertEqual(self.post("moderate-name", {"name": 7})[0], 400)
        self.assertEqual(self.post("moderate-name", raw=b'{"name": "\\ud800"}')[0], 200)

    def test_store_outage_is_503(self):
        self.make_app()

        def broken(*args, **kwargs):
            raise StoreUnavailable("test")
        self.app.store.list_entries = broken
        status, _, data = self.get("leaderboard/_test")
        self.assertEqual((status, data["error"]), (503, "unavailable"))


class StartTests(ArenaCase):
    def setUp(self):
        self.make_app()

    def test_valid_start(self):
        data = self.start()
        self.assertTrue(uuid.UUID(data["runId"]))
        self.assertEqual(data["startedAt"], ranking.iso_ms(self.clock.time() * 1000))

    def test_missing_token(self):
        status, _, data = self.post("runs/start", {"gameId": "_test", "playerId": player(), "name": "MİRSAT",
                                                   "mascotId": "gunes"})
        self.assertEqual((status, data["error"]), (403, "name_token"))

    def test_forged_expired_and_foreign_tokens(self):
        forged, _ = make_token(b"x" * 32, "MİRSAT", "full", self.clock.time(), 3600)
        self.start(token=forged, expect=403)
        kemal = self.token_for("KEMAL")
        self.start(name="MİRSAT", token=kemal, expect=403)
        token = self.token_for("MİRSAT")
        self.clock.advance(61 * 60)
        self.start(token=token, expect=403)

    def test_name_rules(self):
        token = self.token_for("MİRSAT")
        base = {"gameId": "_test", "playerId": player(), "mascotId": "gunes", "nameToken": token}
        self.assertEqual(self.post("runs/start", {**base, "name": "mirsat"})[0], 400)
        status, _, data = self.post("runs/start", {**base, "name": "SİKTİR"})
        self.assertEqual((status, data["error"]), (422, "name_blocked"))
        self.assertEqual(self.post("runs/start", {**base, "name": "ADMIN"})[2]["message"],
                         "Bu isim ayrılmış. Lütfen kendi ismini yaz.")

    def test_field_validation(self):
        token = self.token_for("MİRSAT")
        base = {"gameId": "_test", "playerId": player(), "name": "MİRSAT", "mascotId": "gunes", "nameToken": token}
        for change in ({"playerId": "123"}, {"mascotId": "ejderha"}, {"gameId": 5}):
            with self.subTest(change=change):
                self.assertEqual(self.post("runs/start", {**base, **change})[0], 400)
        self.assertEqual(self.post("runs/start", {**base, "kioskId": "kiosk-2"})[0], 201)
        self.assertEqual(self.post("runs/start", {**base, "kioskId": "../x"})[0], 201)

    def test_unknown_and_closed_games(self):
        status, _, data = self.post("runs/start", {"gameId": "pacman", "playerId": player(), "name": "MİRSAT",
                                                   "mascotId": "gunes", "nameToken": self.token_for("MİRSAT")})
        self.assertEqual((status, data["error"]), (404, "unknown_game"))
        self.assertEqual(self.admin("settings", {"games": {"_test": False}})[0], 200)
        status, _, data = self.post("runs/start", {"gameId": "_test", "playerId": player(), "name": "MİRSAT",
                                                   "mascotId": "gunes", "nameToken": self.token_for("MİRSAT")})
        self.assertEqual((status, data["error"]), (409, "game_disabled"))
        self.assertTrue(self.start(game="lezzet-kesici")["runId"])

    def test_arena_disabled(self):
        token = self.token_for("MİRSAT")
        self.admin("settings", {"enabled": False})
        status, _, data = self.post("runs/start", {"gameId": "_test", "playerId": player(), "name": "MİRSAT",
                                                   "mascotId": "gunes", "nameToken": token})
        self.assertEqual((status, data["error"]), (409, "arena_disabled"))
        self.assertEqual(self.post("moderate-name", {"name": "KEMAL"})[2]["error"], "arena_disabled")

    def test_rate_limit_six_per_sliding_minute(self):
        player_id, token = player(), self.token_for("MİRSAT")
        for _ in range(6):
            self.start(player_id=player_id, token=token)
            self.clock.advance(5)
        status, headers, data = self.post("runs/start", {"gameId": "_test", "playerId": player_id, "name": "MİRSAT",
                                                         "mascotId": "gunes", "nameToken": token})
        self.assertEqual((status, data["error"]), (429, "rate_limited"))
        self.assertEqual(data["retryAfterSec"], 30)
        self.assertEqual(headers["Retry-After"], "30")
        self.start(token=token)  # başka oyuncu etkilenmez
        self.clock.advance(31)
        self.start(player_id=player_id, token=token)


class FinishTests(ArenaCase):
    def setUp(self):
        self.make_app()

    def finish(self, run_id, score, duration_ms=10000, tie=0, stats=None):
        return self.post("runs/finish", {"runId": run_id, "score": score, "tieBreaker": tie,
                                         "durationMs": duration_ms, "stats": stats or {}})

    def test_summary_flags(self):
        first_player = player()
        first = self.play(120, player_id=first_player, stats={"taps": 120})
        self.assertEqual((first["rank"], first["rankToday"], first["personalBest"]), (1, 1, 120))
        self.assertTrue(first["isPersonalBest"] and first["isTopTen"] and first["isNewRecord"])
        self.assertEqual(first["entry"]["name"], "MİRSAT")
        self.assertNotIn("stats", first["entry"])
        worse = self.play(80, player_id=first_player)
        self.assertFalse(worse["isPersonalBest"] or worse["isTopTen"] or worse["isNewRecord"])
        self.assertEqual((worse["personalBest"], worse["rank"]), (120, 1))
        rival = self.play(200, name="KEMAL")
        self.assertTrue(rival["isNewRecord"])
        self.assertEqual(self.play(90, name="AYŞE")["rankToday"], 3)

    def test_implausible_score(self):
        run = self.start()
        self.clock.advance(10)
        status, _, data = self.finish(run["runId"], 301)
        self.assertEqual((status, data["error"]), (422, "implausible_score"))
        self.assertEqual(self.finish(run["runId"], -1)[2]["error"], "implausible_score")
        self.assertEqual(self.finish(run["runId"], 1.5)[2]["error"], "implausible_score")
        self.assertEqual(self.finish(run["runId"], 300)[0], 200)

    def test_plausibility_uses_game_formula(self):
        run = self.start(game="gofret-kulesi")
        self.clock.advance(30)
        self.assertEqual(self.finish(run["runId"], 101, duration_ms=30000)[0], 422)
        self.assertEqual(self.finish(run["runId"], 100, duration_ms=30000)[0], 200)

    def test_duration_mismatch(self):
        run = self.start()
        self.clock.advance(10)
        status, _, data = self.finish(run["runId"], 10, duration_ms=16000)
        self.assertEqual((status, data["error"]), (422, "duration_mismatch"))
        self.assertEqual(self.finish(run["runId"], 10, duration_ms=14500)[0], 200)

    def test_idempotent_and_conflicting_finish(self):
        run = self.start()
        self.clock.advance(10)
        first = self.finish(run["runId"], 42, stats={"combo": 3})
        self.clock.advance(3)
        self.play(100, name="KEMAL")
        again = self.finish(run["runId"], 42, stats={"combo": 3})
        self.assertEqual((first[0], again[0]), (200, 200))
        self.assertEqual(first[2], again[2])
        status, _, data = self.finish(run["runId"], 43, stats={"combo": 3})
        self.assertEqual((status, data["error"]), (409, "already_finished"))
        self.assertEqual(len(self.app.store.list_entries("_test")), 2)

    def test_unknown_run_and_bad_fields(self):
        self.assertEqual(self.finish(str(uuid.uuid4()), 1)[2]["error"], "run_not_found")
        run = self.start()
        for change in ({"durationMs": 999}, {"durationMs": 2_000_000}, {"tieBreaker": -1}, {"tieBreaker": "x"},
                       {"stats": {"bad key": 1}}, {"stats": {f"k{i}": i for i in range(17)}},
                       {"stats": {"x": True}}, {"score": "10"}, {"runId": 5}):
            with self.subTest(change=change):
                body = {"runId": run["runId"], "score": 1, "tieBreaker": 0, "durationMs": 10000, "stats": {}}
                self.assertEqual(self.post("runs/finish", {**body, **change})[0], 400)

    def test_entry_records_token_level_and_kiosk(self):
        data = self.play(10)
        stored = self.app.store.get_entry(data["entry"]["id"])
        self.assertEqual((stored["moderation"], stored["kioskId"], stored["offline"]), ("local", "kiosk-1", False))
        self.assertEqual(stored["eventId"], "yildiz-holding-2026-12")


class OfflineTests(ArenaCase):
    def setUp(self):
        self.make_app()

    def body(self, **change):
        now = self.clock.time() * 1000
        body = {"offline": True, "clientRunId": str(uuid.uuid4()), "gameId": "_test", "playerId": player(),
                "name": "MİRSAT", "mascotId": "kalp", "nameToken": self.token_for("MİRSAT"),
                "startedAt": ranking.iso_ms(now - 12000), "finishedAt": ranking.iso_ms(now - 2000),
                "score": 50, "tieBreaker": 1, "durationMs": 10000, "stats": {"taps": 50}}
        body.update(change)
        return body

    def test_offline_is_idempotent_by_client_run_id(self):
        body = self.body()
        first = self.post("runs/finish", body)
        second = self.post("runs/finish", body)
        self.assertEqual((first[0], second[0]), (200, 200))
        self.assertEqual(first[2], second[2])
        self.assertEqual(len(self.app.store.list_entries("_test")), 1)
        stored = self.app.store.list_entries("_test")[0]
        self.assertTrue(stored["offline"])
        self.assertEqual(stored["clientRunId"], body["clientRunId"])
        self.assertEqual(stored["finishedAt"], body["finishedAt"])
        self.assertEqual(self.post("runs/finish", {**body, "score": 51})[2]["error"], "already_finished")

    def test_offline_requires_valid_token(self):
        body = self.body()
        del body["nameToken"]
        self.assertEqual(self.post("runs/finish", body)[2]["error"], "name_token")
        self.assertEqual(self.post("runs/finish", self.body(nameToken="v1.1.full.x"))[0], 403)
        expired = self.body()
        self.clock.advance(3601)
        self.assertEqual(self.post("runs/finish", expired)[0], 403)

    def test_offline_relaxes_duration_but_keeps_plausibility(self):
        self.assertEqual(self.post("runs/finish", self.body(durationMs=60000, score=1800))[0], 200)
        self.assertEqual(self.post("runs/finish", self.body(durationMs=10000, score=301))[2]["error"],
                         "implausible_score")

    def test_offline_reruns_layer_one_and_validates(self):
        token = make_token(self.app.settings.token_secret, "SİKTİR", "local", self.clock.time(), 600)[0]
        status, _, data = self.post("runs/finish", self.body(name="SİKTİR", nameToken=token))
        self.assertEqual((status, data["error"]), (422, "name_blocked"))
        for change in ({"clientRunId": "x"}, {"finishedAt": "dün"}, {"playerId": "nope"}, {"mascotId": "yok"}):
            with self.subTest(change=change):
                self.assertEqual(self.post("runs/finish", self.body(**change))[0], 400)
        self.assertEqual(self.post("runs/finish", self.body(gameId="yok"))[2]["error"], "unknown_game")

    def test_offline_resend_of_online_run_is_not_duplicated(self):
        player_id = player()
        run = self.start(player_id=player_id)
        self.clock.advance(10)
        online = self.post("runs/finish", {"runId": run["runId"], "score": 50, "tieBreaker": 1, "durationMs": 10000,
                                           "stats": {"taps": 50}})
        self.assertEqual(online[0], 200)
        by_client_id = self.post("runs/finish", self.body(clientRunId=run["runId"], playerId=player_id))
        self.assertEqual((by_client_id[0], by_client_id[2]["entry"]["id"]), (200, run["runId"]))
        by_run_id = self.post("runs/finish", self.body(runId=run["runId"], playerId=player_id))
        self.assertEqual(by_run_id[2], online[2])
        self.assertEqual(self.post("runs/finish", self.body(runId=run["runId"], playerId=player_id, score=51))[0], 409)
        self.assertEqual(self.post("runs/finish", self.body(runId=run["runId"]))[0], 409)
        self.assertEqual(len(self.app.store.list_entries("_test")), 1)

    def test_offline_finish_of_started_run_uses_server_start(self):
        player_id = player()
        run = self.start(player_id=player_id)
        self.clock.advance(10)
        body = self.body(runId=run["runId"], playerId=player_id)
        status, _, data = self.post("runs/finish", body)
        self.assertEqual((status, data["entry"]["id"]), (200, run["runId"]))
        stored = self.app.store.get_entry(run["runId"])
        self.assertEqual((stored["startedAt"], stored["offline"]), (run["startedAt"], True))
        online_retry = self.post("runs/finish", {"runId": run["runId"], "score": 50, "tieBreaker": 1,
                                                 "durationMs": 10000, "stats": {"taps": 50}})
        self.assertEqual(online_retry[2], data)
        self.assertEqual(len(self.app.store.list_entries("_test")), 1)
        local_run = self.post("runs/finish", self.body(runId="local-" + str(uuid.uuid4())))
        self.assertEqual(local_run[0], 200)
        self.assertEqual(self.post("runs/finish", self.body(runId=7))[0], 400)


class LeaderboardTests(ArenaCase):
    def setUp(self):
        self.make_app()
        self.me = player()
        for score, name in ((30, "AYŞE"), (50, "KEMAL"), (40, "NAZİF")):
            self.play(score, name=name)
        self.play(20, name="MİRSAT", player_id=self.me)
        self.play(45, name="MİRSAT", player_id=self.me)

    def test_game_board(self):
        status, _, data = self.get("leaderboard/_test", "scope=event&limit=2&playerId=" + self.me)
        self.assertEqual(status, 200)
        self.assertEqual((data["gameId"], data["scope"], data["total"]), ("_test", "event", 4))
        self.assertEqual([(e["rank"], e["name"], e["score"]) for e in data["entries"]], [(1, "KEMAL", 50),
                                                                                         (2, "MİRSAT", 45)])
        self.assertEqual(data["player"]["rank"], 2)
        self.assertEqual(set(data["entries"][0]), {"id", "rank", "playerId", "name", "mascotId", "score",
                                                   "tieBreaker", "durationMs", "finishedAt", "kioskId"})
        self.assertIsNone(self.get("leaderboard/_test", {"playerId": player()})[2]["player"])

    def test_defaults_and_validation(self):
        data = self.get("leaderboard/_test")[2]
        self.assertEqual((data["scope"], len(data["entries"]), data["player"]), ("today", 4, None))
        for query in ("limit=0", "limit=51", "limit=abc", "scope=week", "playerId=123"):
            with self.subTest(query=query):
                self.assertEqual(self.get("leaderboard/_test", query)[0], 400)
        self.assertEqual(self.get("leaderboard/_test", "limit=50")[0], 200)

    def test_today_scope_uses_istanbul_midnight(self):
        clock_now = self.clock.time()
        midnight_utc = (int(clock_now) // 86400) * 86400 + 86400 - 3 * 3600
        self.clock.advance(midnight_utc - clock_now + 1)
        self.assertEqual(self.get("leaderboard/_test", "scope=today")[2]["total"], 0)
        self.assertEqual(self.get("leaderboard/_test", "scope=event")[2]["total"], 4)

    def test_summary_board(self):
        data = self.get("leaderboard")[2]
        self.assertEqual(set(data["games"]), {"lezzet-kesici", "yildiz-kosusu", "gofret-kulesi"})
        self.assertEqual(data["scope"], "today")
        with_test = self.get("leaderboard", "games=_test,lezzet-kesici&limit=2")[2]
        self.assertEqual(list(with_test["games"]), ["_test", "lezzet-kesici"])
        self.assertEqual(len(with_test["games"]["_test"]["entries"]), 2)
        self.assertEqual(len(self.get("leaderboard", "games=_test")[2]["games"]["_test"]["entries"]), 3)
        self.assertEqual(self.get("leaderboard", "games=pacman")[2]["error"], "unknown_game")


if __name__ == "__main__":
    unittest.main()
