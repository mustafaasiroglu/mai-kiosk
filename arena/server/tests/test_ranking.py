import unittest

from arena.server import ranking

OFFSET = 180


def entry(entry_id, player_id, score, tie=0, finished="2026-12-02T10:00:00.000Z", hidden=False):
    return {"id": entry_id, "playerId": player_id, "name": "OYUNCU", "mascotId": "gunes", "score": score,
            "tieBreaker": tie, "durationMs": 10000, "finishedAt": finished, "hidden": hidden, "gameId": "_test",
            "moderation": "full", "stats": {}, "offline": False}


NOON = ranking.parse_iso_ms("2026-12-02T12:00:00.000Z")


class OrderingTests(unittest.TestCase):
    def test_score_then_tiebreaker_then_earlier_then_id(self):
        entries = [
            entry("e1", "p1", 100, 1, "2026-12-02T10:00:05.000Z"),
            entry("e2", "p2", 200, 0),
            entry("e3", "p3", 100, 5),
            entry("e4", "p4", 100, 1, "2026-12-02T10:00:01.000Z"),
            entry("e6", "p6", 100, 1, "2026-12-02T10:00:01.000Z"),
            entry("e5", "p5", 100, 1, "2026-12-02T10:00:01.000Z"),
        ]
        board = ranking.ranked(entries, "event", NOON, OFFSET)
        self.assertEqual([e["id"] for e in board], ["e2", "e3", "e4", "e5", "e6", "e1"])

    def test_best_entry_per_player_and_unique_ranks(self):
        entries = [entry("a1", "A", 50), entry("a2", "A", 90), entry("b1", "B", 90, 0, "2026-12-02T09:00:00.000Z"),
                   entry("c1", "C", 10)]
        board = ranking.ranked(entries, "event", NOON, OFFSET)
        self.assertEqual([e["id"] for e in board], ["b1", "a2", "c1"])
        self.assertEqual(ranking.position_of(board, "A")[0], 2)
        self.assertEqual(ranking.position_of(board, "nobody"), (None, None))
        public = [ranking.public_entry(e, i + 1) for i, e in enumerate(board)]
        self.assertEqual([p["rank"] for p in public], [1, 2, 3])

    def test_hidden_entries_are_excluded(self):
        entries = [entry("a1", "A", 500, hidden=True), entry("a2", "A", 10), entry("b1", "B", 20)]
        board = ranking.ranked(entries, "event", NOON, OFFSET)
        self.assertEqual([e["id"] for e in board], ["b1", "a2"])

    def test_istanbul_midnight_boundary(self):
        late = entry("late", "A", 10, finished="2026-12-01T20:59:59.000Z")   # İstanbul 01.12 23:59:59
        early = entry("early", "B", 5, finished="2026-12-01T21:00:00.000Z")  # İstanbul 02.12 00:00:00
        after_midnight = ranking.parse_iso_ms("2026-12-01T21:30:00.000Z")
        before_midnight = ranking.parse_iso_ms("2026-12-01T20:59:59.500Z")
        self.assertEqual([e["id"] for e in ranking.ranked([late, early], "today", after_midnight, OFFSET)], ["early"])
        self.assertEqual([e["id"] for e in ranking.ranked([late, early], "today", before_midnight, OFFSET)], ["late"])
        self.assertEqual(len(ranking.ranked([late, early], "event", after_midnight, OFFSET)), 2)

    def test_iso_round_trip_and_offsets(self):
        self.assertEqual(ranking.iso_ms(ranking.parse_iso_ms("2026-12-02T13:12:25.5+03:00")),
                         "2026-12-02T10:12:25.500Z")
        self.assertEqual(ranking.iso_ms(0), "1970-01-01T00:00:00.000Z")
        for bad in ("2026-12-02", "2026-13-02T00:00:00Z", "yesterday", None, "2026-12-02T10:00:00"):
            self.assertIsNone(ranking.parse_iso_ms(bad))

    def test_admin_entry_shape(self):
        item = ranking.admin_entry({**entry("x", "A", 3), "kioskId": "kiosk-1"})
        self.assertNotIn("rank", item)
        for key in ("gameId", "moderation", "hidden", "stats", "offline", "kioskId"):
            self.assertIn(key, item)


class SummaryTests(unittest.TestCase):
    def summary(self, entries, new):
        return ranking.finish_summary(entries + [new], new, NOON, OFFSET, 10)

    def test_first_entry(self):
        new = entry("n", "A", 100)
        result = self.summary([], new)
        self.assertEqual((result["rank"], result["rankToday"], result["personalBest"]), (1, 1, 100))
        self.assertTrue(result["isPersonalBest"] and result["isTopTen"] and result["isNewRecord"])
        self.assertEqual(result["entry"]["rank"], 1)

    def test_worse_than_own_best(self):
        old = entry("o", "A", 100, finished="2026-12-02T09:00:00.000Z")
        result = self.summary([old], entry("n", "A", 50))
        self.assertFalse(result["isPersonalBest"])
        self.assertFalse(result["isTopTen"])
        self.assertFalse(result["isNewRecord"])
        self.assertEqual(result["personalBest"], 100)

    def test_better_than_own_best_but_not_record(self):
        others = [entry(f"x{i}", f"P{i}", 1000 - i) for i in range(10)]
        old = entry("o", "A", 10)
        result = self.summary(others + [old], entry("n", "A", 20))
        self.assertTrue(result["isPersonalBest"])
        self.assertEqual(result["rankToday"], 11)
        self.assertFalse(result["isTopTen"])
        self.assertFalse(result["isNewRecord"])

    def test_new_record_today_only(self):
        yesterday = entry("y", "B", 999, finished="2026-12-01T10:00:00.000Z")
        result = self.summary([yesterday], entry("n", "A", 50))
        self.assertEqual((result["rank"], result["rankToday"]), (2, 1))
        self.assertTrue(result["isNewRecord"])
        self.assertTrue(result["isTopTen"])

    def test_equal_score_is_not_personal_best(self):
        old = entry("o", "A", 100, finished="2026-12-02T09:00:00.000Z")
        self.assertFalse(self.summary([old], entry("n", "A", 100))["isPersonalBest"])


if __name__ == "__main__":
    unittest.main()
