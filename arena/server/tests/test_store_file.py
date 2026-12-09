import json
import shutil
import tempfile
import threading
import unittest
import uuid
from pathlib import Path

from arena.server import ranking
from arena.server.store import FileStore, StoreConflict, StoreUnavailable, entries_to_csv

EVENT = "yildiz-holding-2026-12"


def make_entry(game="_test", score=1, player_id=None, entry_id=None, **extra):
    entry = {"id": entry_id or str(uuid.uuid4()), "eventId": EVENT, "gameId": game,
             "playerId": player_id or str(uuid.uuid4()), "name": "MİRSAT", "mascotId": "gunes", "score": score,
             "tieBreaker": 0, "durationMs": 10000, "stats": {"combo": 2}, "moderation": "full", "hidden": False,
             "startedAt": "2026-12-02T10:00:00.000Z", "finishedAt": "2026-12-02T10:00:10.000Z", "kioskId": "kiosk-1",
             "offline": False}
    entry.update(extra)
    return entry


class FileStoreTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="arena-store-"))
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_concurrent_writes_lose_nothing_and_reload(self):
        store = FileStore(self.dir, EVENT)
        errors = []

        def writer(game):
            try:
                for index in range(50):
                    store.insert(make_entry(game=game, score=index))
            except Exception as error:  # noqa: BLE001
                errors.append(error)
        threads = [threading.Thread(target=writer, args=(g,)) for g in ("_test", "lezzet-kesici")]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        self.assertEqual(len(store.list_entries()), 100)
        reloaded = FileStore(self.dir, EVENT)
        self.assertEqual(len(reloaded.list_entries()), 100)
        self.assertEqual(len(reloaded.list_entries("_test")), 50)
        self.assertEqual({e["id"] for e in reloaded.list_entries()}, {e["id"] for e in store.list_entries()})
        self.assertEqual([p.name for p in self.dir.iterdir()], [f"runs-{EVENT}.json"])

    def test_round_trip_preserves_fields(self):
        store = FileStore(self.dir, EVENT)
        original = make_entry(tieBreaker=12.5, clientRunId="local-run-0001", offline=True)
        store.insert(original)
        self.assertEqual(FileStore(self.dir, EVENT).get_entry(original["id"]), original)

    def test_hide_and_reset_persist(self):
        store = FileStore(self.dir, EVENT)
        keep = [store.insert(make_entry(game="lezzet-kesici")) for _ in range(3)]
        gone = [store.insert(make_entry(game="_test")) for _ in range(2)]
        hidden = store.set_hidden(keep[0]["id"], True)
        self.assertTrue(hidden["hidden"])
        self.assertIsNone(store.set_hidden("yok", True))
        self.assertEqual(store.reset("_test"), 2)
        reloaded = FileStore(self.dir, EVENT)
        self.assertEqual({e["id"] for e in reloaded.list_entries()}, {e["id"] for e in keep})
        self.assertTrue(reloaded.get_entry(keep[0]["id"])["hidden"])
        self.assertIsNone(reloaded.get_entry(gone[0]["id"]))
        self.assertEqual(reloaded.reset("all"), 3)
        self.assertEqual(FileStore(self.dir, EVENT).list_entries(), [])

    def test_duplicate_id(self):
        store = FileStore(self.dir, EVENT)
        entry = store.insert(make_entry())
        with self.assertRaises(StoreConflict):
            store.insert(dict(entry))

    def test_corrupt_file_is_moved_aside(self):
        (self.dir / f"runs-{EVENT}.json").write_text("{bozuk", encoding="utf-8")
        with self.assertLogs("arena.server", level="WARNING"):
            store = FileStore(self.dir, EVENT)
        self.assertEqual(store.list_entries(), [])
        self.assertEqual(len(list(self.dir.glob(f"runs-{EVENT}.bozuk-*.json"))), 1)

    def test_invalid_rows_are_skipped(self):
        good = make_entry()
        rows = [good, {"id": "x"}, make_entry(eventId="baska-etkinlik"), make_entry(score="10")]
        (self.dir / f"runs-{EVENT}.json").write_text(json.dumps({"version": 1, "entries": rows}), encoding="utf-8")
        with self.assertLogs("arena.server", level="WARNING"):
            store = FileStore(self.dir, EVENT)
        self.assertEqual([e["id"] for e in store.list_entries()], [good["id"]])

    def test_write_failure_rolls_back(self):
        (self.dir / f"runs-{EVENT}.json").mkdir()
        store = FileStore.__new__(FileStore)
        store.data_dir, store.event_id, store.path = self.dir, EVENT, self.dir / f"runs-{EVENT}.json"
        store._lock, store._entries = threading.Lock(), {}
        with self.assertLogs("arena.server", level="WARNING"), self.assertRaises(StoreUnavailable):
            store.insert(make_entry())
        self.assertEqual(store.list_entries(), [])
        self.assertEqual([p.name for p in self.dir.iterdir()], [f"runs-{EVENT}.json"])

    def test_spec_interface_helpers(self):
        store = FileStore(self.dir, EVENT)
        me = str(uuid.uuid4())
        store.insert(make_entry(score=5, player_id=me))
        store.insert(make_entry(score=9))
        now = ranking.parse_iso_ms("2026-12-02T12:00:00.000Z")
        self.assertEqual([e["score"] for e in store.top("_test", "today", 10, now, 180)], [9, 5])
        self.assertEqual(store.rank_of("_test", "event", me, now, 180)["rank"], 2)
        self.assertIsNone(store.rank_of("_test", "event", str(uuid.uuid4()), now, 180))
        self.assertTrue(store.export_csv().startswith(b"\xef\xbb\xbf"))


class CsvTests(unittest.TestCase):
    def test_bom_separator_quoting_and_turkish(self):
        data = entries_to_csv([make_entry(name="ÇAĞLA GÜL", tieBreaker=2.5), make_entry(kioskId="-kiosk")])
        self.assertTrue(data.startswith(b"\xef\xbb\xbf"))
        text = data.decode("utf-8-sig")
        lines = text.split("\r\n")
        self.assertTrue(lines[0].startswith("id;eventId;gameId;playerId;name;"))
        self.assertIn("ÇAĞLA GÜL", text)
        self.assertIn('"{""combo"":2}"', text)
        self.assertIn(";2,5;", text)
        self.assertIn(";'-kiosk;", text)


if __name__ == "__main__":
    unittest.main()
