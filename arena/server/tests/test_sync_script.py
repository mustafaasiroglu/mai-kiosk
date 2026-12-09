import importlib.util
import io
import json
import secrets
import shutil
import tempfile
import unittest
from pathlib import Path

from arena.server.tests.helpers import REPO, FakeTransport, json_response
from arena.server.transport import TransportError

SCRIPT = REPO / "scripts" / "arena" / "sync-content-safety-blocklist.py"
spec = importlib.util.spec_from_file_location("arena_blocklist_sync", SCRIPT)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

ENDPOINT = "https://cs.example.test"
BLOCKLIST = json.loads((REPO / "arena" / "moderation" / "name-blocklist.tr-en.json").read_text(encoding="utf-8"))
EXPECTED = BLOCKLIST["substring"]
EXPECTED_WITH_SHORT = BLOCKLIST["substring"] + BLOCKLIST["tokenExact"]


class SyncScriptTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="arena-sync-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.key = secrets.token_hex(16)
        self.environ = {"CONTENT_SAFETY_ENDPOINT": ENDPOINT, "CONTENT_SAFETY_KEY": self.key}
        self.existing = []

    def listing(self, call):
        return json_response({"value": [{"blocklistItemId": str(i), "text": t, "description": ""}
                                        for i, t in enumerate(self.existing)]})

    def transport(self, **overrides):
        routes = {":addOrUpdateBlocklistItems": json_response({"blocklistItems": []}),
                  "/blocklistItems?": self.listing,
                  "/contentsafety/text/blocklists/": json_response({"blocklistName": "arena-names"}, 201)}
        routes.update(overrides)
        return FakeTransport(routes)

    def run_script(self, *args, transport=None, environ=None, blocklist=None):
        out = io.StringIO()
        argv = ["--env-file", str(self.dir / "yok.env"), *args]
        if blocklist is not None:
            path = self.dir / "list.json"
            path.write_text(json.dumps(blocklist), encoding="utf-8")
            argv += ["--blocklist", str(path)]
        code = sync.main(argv, environ=self.environ if environ is None else environ, transport=transport, out=out)
        text = out.getvalue()
        self.assertNotIn(self.key, text)
        return code, text

    def test_dry_run_makes_no_requests(self):
        transport = self.transport()
        code, text = self.run_script("--dry-run", transport=transport)
        self.assertEqual(code, 0)
        self.assertEqual(transport.calls, [])
        self.assertIn(f"Toplam {len(EXPECTED)} öğe", text)
        self.assertIn("PATCH https://cs.example.test/contentsafety/text/blocklists/arena-names?api-version=2024-09-01",
                      text)
        self.assertIn("ARENA_CS_BLOCKLIST=arena-names", text)

    def test_creates_list_and_adds_items_in_batches(self):
        transport = self.transport()
        code, text = self.run_script(transport=transport)
        self.assertEqual(code, 0, text)
        patch = transport.calls[0]
        self.assertEqual((patch.method, patch.url),
                         ("PATCH", f"{ENDPOINT}/contentsafety/text/blocklists/arena-names?api-version=2024-09-01"))
        self.assertEqual(patch.headers["Ocp-Apim-Subscription-Key"], self.key)
        self.assertIn("description", patch.json())
        posts = [c for c in transport.calls if c.method == "POST"]
        self.assertTrue(all(c.url == f"{ENDPOINT}/contentsafety/text/blocklists/arena-names:"
                                     "addOrUpdateBlocklistItems?api-version=2024-09-01" for c in posts))
        sent = [item["text"] for c in posts for item in c.json()["blocklistItems"]]
        self.assertEqual(sent, EXPECTED)
        self.assertTrue(all(len(c.json()["blocklistItems"]) <= 100 for c in posts))
        self.assertIn("ARENA_CS_BLOCKLIST=arena-names", text)

    def test_second_run_is_idempotent(self):
        self.existing = [text.upper() for text in EXPECTED]
        transport = self.transport()
        code, text = self.run_script(transport=transport)
        self.assertEqual(code, 0)
        self.assertEqual([c.method for c in transport.calls], ["PATCH", "GET"])
        self.assertIn(f"{len(EXPECTED)} öğe zaten vardı, 0 öğe", text)

    def test_only_missing_items_are_sent(self):
        self.existing = EXPECTED[:10]
        transport = self.transport()
        self.assertEqual(self.run_script(transport=transport)[0], 0)
        sent = [item["text"] for c in transport.calls if c.method == "POST" for item in c.json()["blocklistItems"]]
        self.assertEqual(sent, EXPECTED[10:])

    def test_batches_of_one_hundred(self):
        words = [f"kelime{i:03d}" for i in range(250)]
        transport = self.transport()
        code, _ = self.run_script(transport=transport, blocklist={"substring": words[:200], "tokenExact": words[200:],
                                                                  "reserved": ["x"], "allowlist": []})
        self.assertEqual(code, 0)
        sizes = [len(c.json()["blocklistItems"]) for c in transport.calls if c.method == "POST"]
        self.assertEqual(sizes, [100, 100])
        transport = self.transport()
        code, _ = self.run_script("--include-short", transport=transport, blocklist={"substring": words[:200], "tokenExact": words[200:],
                                                                                    "reserved": ["x"], "allowlist": []})
        self.assertEqual(code, 0)
        sizes = [len(c.json()["blocklistItems"]) for c in transport.calls if c.method == "POST"]
        self.assertEqual(sizes, [100, 100, 50])

    def test_short_tokens_are_opt_in(self):
        transport = self.transport()
        self.assertEqual(self.run_script(transport=transport)[0], 0)
        sent = {item["text"] for c in transport.calls if c.method == "POST" for item in c.json()["blocklistItems"]}
        self.assertFalse(sent & set(BLOCKLIST["tokenExact"]), "kısa öğeler varsayılan olarak gönderilmez")
        transport = self.transport()
        self.assertEqual(self.run_script("--include-short", transport=transport)[0], 0)
        sent = [item["text"] for c in transport.calls if c.method == "POST" for item in c.json()["blocklistItems"]]
        self.assertEqual(len(sent), len({w.lower() for w in EXPECTED_WITH_SHORT}))

    def test_listing_failure_sends_everything(self):
        transport = self.transport(**{"/blocklistItems?": json_response({}, 500)})
        code, text = self.run_script(transport=transport)
        self.assertEqual(code, 0)
        self.assertEqual(sum(len(c.json()["blocklistItems"]) for c in transport.calls if c.method == "POST"),
                         len(EXPECTED))

    def test_custom_name(self):
        transport = self.transport()
        code, text = self.run_script("--name", "arena-test", transport=transport)
        self.assertEqual(code, 0)
        self.assertTrue(all("/blocklists/arena-test" in c.url for c in transport.calls))
        self.assertIn("ARENA_CS_BLOCKLIST=arena-test", text)
        self.assertEqual(self.run_script("--name", "kötü ad", transport=transport)[0], 2)

    def test_missing_configuration_and_errors(self):
        transport = self.transport()
        code, text = self.run_script(transport=transport, environ={})
        self.assertEqual(code, 1)
        self.assertIn("CONTENT_SAFETY_ENDPOINT", text)
        self.assertEqual(transport.calls, [])
        failing = self.transport(**{"/contentsafety/text/blocklists/": json_response({}, 401)})
        self.assertEqual(self.run_script(transport=failing)[0], 1)
        broken = self.transport(**{"/contentsafety/text/blocklists/": TransportError("x")})
        code, text = self.run_script(transport=broken)
        self.assertEqual(code, 1)
        self.assertIn("ağ hatası", text)

    def test_next_link_to_other_host_is_not_followed(self):
        pages = {"count": 0}

        def listing(call):
            pages["count"] += 1
            return json_response({"value": [{"text": EXPECTED[0]}], "nextLink": "https://evil.example/next"})
        transport = self.transport(**{"/blocklistItems?": listing})
        self.assertEqual(self.run_script(transport=transport)[0], 0)
        self.assertEqual(pages["count"], 1)
        self.assertFalse(any("evil.example" in c.url for c in transport.calls))


if __name__ == "__main__":
    unittest.main()
