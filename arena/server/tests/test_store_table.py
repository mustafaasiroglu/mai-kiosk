import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import unittest
from email.utils import formatdate
from urllib.parse import parse_qs, unquote, urlsplit

from arena.server.store import StoreConflict, StoreUnavailable
from arena.server.table_store import TableClient, TableConfigError, TableStore, from_entity, to_entity
from arena.server.tests.helpers import ArenaCase, FakeClock
from arena.server.tests.test_store_file import EVENT, make_entry

ACCOUNT = "devacct"
HOST = f"https://{ACCOUNT}.table.core.windows.net"


def connection_string(key):
    return ";".join(["DefaultEndpointsProtocol=https", f"AccountName={ACCOUNT}", "Account" + "Key=" + key,
                     "EndpointSuffix=core.windows.net"])


def sas_url(table="arenaruns"):
    return f"{HOST}/{table}?sv=2019-02-02&tn={table}&sp=raud&" + "s" + "ig=" + secrets.token_urlsafe(8)


def lite_signature(key, date, path):
    digest = hmac.new(key, f"{date}\n/{ACCOUNT}{path}".encode("utf-8"), hashlib.sha256).digest()
    return f"SharedKeyLite {ACCOUNT}:{base64.b64encode(digest).decode()}"


class FakeTableService:
    """Azure Table REST'inin küçük bir taklidi: imza/SAS denetimi, sayfalama, MERGE/DELETE."""

    def __init__(self, key=None, page_size=2, table="arenaruns", exists=True):
        self.key, self.page_size, self.table, self.exists = key, page_size, table, exists
        self.entities, self.requests = {}, []
        self.fail_with = None

    def __call__(self, method, url, headers, body, timeout):
        self.requests.append((method, url, dict(headers), body))
        if self.fail_with is not None:
            if isinstance(self.fail_with, BaseException):
                raise self.fail_with
            return self.fail_with, {}, b""
        parts = urlsplit(url)
        query = parse_qs(parts.query, keep_blank_values=True)
        if self.key is not None:
            assert headers["Authorization"] == lite_signature(self.key, headers["x-ms-date"], parts.path)
        else:
            assert "Authorization" not in headers and query.get("sig") and query.get("tn") == [self.table]
        assert headers["x-ms-version"] and headers["Accept"] == "application/json;odata=nometadata"
        path = unquote(parts.path)
        if path == "/Tables" and method == "POST":
            self.exists = True
            return 201, {}, b""
        if not self.exists:
            return 404, {"x-ms-error-code": "TableNotFound"}, b""
        if path == f"/{self.table}" and method == "POST":
            entity = json.loads(body)
            key = (entity["PartitionKey"], entity["RowKey"])
            if key in self.entities:
                return 409, {"x-ms-error-code": "EntityAlreadyExists"}, b""
            self.entities[key] = {k: v for k, v in entity.items() if not k.endswith("@odata.type")}
            return 204, {}, b""
        if path == f"/{self.table}()" and method == "GET":
            return self.query(query)
        match = re.fullmatch(rf"/{self.table}\(PartitionKey='(.*)',RowKey='(.*)'\)", path)
        assert match, path
        key = (match[1].replace("''", "'"), match[2].replace("''", "'"))
        assert headers.get("If-Match") == "*"
        if key not in self.entities:
            return 404, {"x-ms-error-code": "ResourceNotFound"}, b""
        if method == "MERGE":
            self.entities[key].update(json.loads(body))
        elif method == "DELETE":
            del self.entities[key]
        else:
            raise AssertionError(method)
        return 204, {}, b""

    def query(self, query):
        expression = query["$filter"][0]
        eq = re.fullmatch(r"PartitionKey eq '(.*)'", expression)
        rng = re.fullmatch(r"PartitionKey ge '(.*)' and PartitionKey lt '(.*)'", expression)
        keys = sorted(k for k in self.entities if (eq and k[0] == eq[1]) or (rng and rng[1] <= k[0] < rng[2]))
        if "NextPartitionKey" in query:
            marker = (query["NextPartitionKey"][0], query["NextRowKey"][0])
            keys = [k for k in keys if k >= marker]
        page, rest = keys[:self.page_size], keys[self.page_size:]
        headers = {}
        if rest:
            headers = {"x-ms-continuation-NextPartitionKey": rest[0][0], "x-ms-continuation-NextRowKey": rest[0][1]}
        body = json.dumps({"value": [self.entities[k] for k in page]}).encode("utf-8")
        return 200, headers, body

    def of(self, method):
        return [r for r in self.requests if r[0] == method]


class TableStoreTests(unittest.TestCase):
    def setUp(self):
        self.key = os.urandom(32)
        self.service = FakeTableService(key=self.key)
        self.clock = FakeClock()
        client = TableClient.from_connection_string(connection_string(base64.b64encode(self.key).decode()),
                                                    "arenaruns", self.service, clock=self.clock.time)
        self.store = TableStore(client, EVENT, ["_test", "lezzet-kesici"], monotonic=self.clock.monotonic)

    def test_insert_request_and_shared_key_lite_signature(self):
        entry = make_entry(tieBreaker=3, stats={"combo": 4})
        self.store.insert(entry)
        method, url, headers, body = self.service.requests[0]
        date = formatdate(self.clock.time(), usegmt=True)
        self.assertEqual((method, url), ("POST", f"{HOST}/arenaruns"))
        self.assertEqual((headers["x-ms-date"], headers["Date"], headers["x-ms-version"]), (date, date, "2019-02-02"))
        self.assertEqual(headers["Authorization"], lite_signature(self.key, date, "/arenaruns"))
        self.assertEqual(headers["Prefer"], "return-no-content")
        self.assertEqual(headers["Content-Type"], "application/json")
        entity = json.loads(body)
        self.assertEqual(entity["PartitionKey"], f"{EVENT}|_test")
        self.assertEqual(entity["RowKey"], entry["id"])
        self.assertEqual(entity["stats"], '{"combo":4}')
        self.assertEqual(entity["tieBreaker@odata.type"], "Edm.Double")
        self.assertEqual(from_entity(entity), entry)

    def test_signature_covers_encoded_entity_path(self):
        entry = self.store.insert(make_entry())
        self.store.set_hidden(entry["id"], True)
        method, url, headers, _ = self.service.of("MERGE")[0]
        path = urlsplit(url).path
        self.assertIn("%7C", path)
        self.assertEqual(headers["Authorization"], lite_signature(self.key, headers["x-ms-date"], path))

    def test_query_follows_continuation_and_caches(self):
        for score in range(5):
            self.store.insert(make_entry(score=score))
        self.service.requests.clear()
        entries = self.store.list_entries("_test")
        self.assertEqual(sorted(e["score"] for e in entries), [0, 1, 2, 3, 4])
        gets = self.service.of("GET")
        self.assertEqual(len(gets), 3)
        self.assertNotIn("NextPartitionKey", gets[0][1])
        self.assertIn("NextPartitionKey=", gets[1][1])
        self.assertIn("NextRowKey=", gets[1][1])
        self.assertIn("filter=PartitionKey%20eq%20%27", gets[0][1])
        self.store.list_entries("_test")
        self.assertEqual(len(self.service.of("GET")), 3)
        self.clock.advance(2.5)
        self.store.list_entries("_test")
        self.assertEqual(len(self.service.of("GET")), 6)

    def test_write_invalidates_cache(self):
        self.store.list_entries("_test")
        self.store.insert(make_entry())
        self.assertEqual(len(self.store.list_entries("_test")), 1)

    def test_hide_and_reset(self):
        a = self.store.insert(make_entry(game="_test"))
        self.store.insert(make_entry(game="_test"))
        b = self.store.insert(make_entry(game="lezzet-kesici"))
        hidden = self.store.set_hidden(a["id"], True)
        self.assertTrue(hidden["hidden"])
        self.assertEqual(self.service.of("MERGE")[0][3], b'{"hidden":true}')
        self.assertTrue(next(e for e in self.store.list_entries("_test") if e["id"] == a["id"])["hidden"])
        self.assertIsNone(self.store.set_hidden("yok", True))
        self.assertEqual(self.store.reset("_test"), 2)
        self.assertEqual([e["id"] for e in self.store.list_entries()], [b["id"]])
        self.store.insert(make_entry(game="gofret-kulesi"))
        self.assertEqual(self.store.reset("all"), 2)
        self.assertEqual(self.service.entities, {})
        self.assertIn("PartitionKey ge", unquote(self.service.of("GET")[-1][1]))

    def test_conflict_and_failures(self):
        entry = self.store.insert(make_entry())
        with self.assertRaises(StoreConflict):
            self.store.insert(dict(entry))
        with self.assertLogs("arena.server", level="WARNING") as logs:
            self.service.fail_with = 500
            with self.assertRaises(StoreUnavailable):
                self.store.insert(make_entry())
            self.service.fail_with = ConnectionResetError()
            with self.assertRaises(StoreUnavailable):
                self.store.list_entries("lezzet-kesici")
        self.assertNotIn(HOST, "\n".join(logs.output))

    def test_missing_table_is_created_with_connection_string(self):
        self.service.exists = False
        self.assertEqual(self.store.list_entries("_test"), [])
        self.store.insert(make_entry())
        self.assertEqual([r[0] for r in self.service.requests[-3:]], ["POST", "POST", "POST"])
        self.assertTrue(self.service.requests[-2][1].endswith("/Tables"))
        self.assertEqual(len(self.service.entities), 1)


class SasModeTests(unittest.TestCase):
    def test_sas_requests(self):
        service = FakeTableService(key=None)
        url = sas_url()
        client = TableClient.from_sas_url(url, service)
        store = TableStore(client, EVENT, ["_test"])
        entry = store.insert(make_entry())
        self.assertEqual(store.list_entries("_test"), [entry])
        sas_query = urlsplit(url).query
        for method, request_url, headers, _ in service.requests:
            self.assertTrue(urlsplit(request_url).query.startswith(sas_query))
            self.assertNotIn("Authorization", headers)
        self.assertEqual(urlsplit(service.requests[1][1]).path, "/arenaruns()")

    def test_invalid_configuration(self):
        for url in ("http://x.table.core.windows.net/t1?sv=1&" + "s" + "ig=a", HOST + "/arenaruns",
                    HOST + "/a/b?sv=1&" + "s" + "ig=a", HOST + "/arenaruns?sv=1"):
            with self.subTest(url=url[:40]):
                with self.assertRaises(TableConfigError):
                    TableClient.from_sas_url(url)
        key = base64.b64encode(os.urandom(32)).decode()
        for conn in ("AccountName=devacct", connection_string("%%%"),
                     connection_string(key).replace("https", "http"), "garbage"):
            with self.subTest(conn=conn[:30]):
                with self.assertRaises(TableConfigError):
                    TableClient.from_connection_string(conn, "arenaruns")


class TableEndToEndTests(ArenaCase):
    def test_api_on_table_store(self):
        key = os.urandom(32)
        service = FakeTableService(key=key)
        self.make_app(env={"ARENA_STORE": "table",
                           "AZURE_STORAGE_CONNECTION_STRING": connection_string(base64.b64encode(key).decode())},
                      transport=service)
        self.assertEqual(self.get("config")[2]["store"], "table")
        result = self.play(77)
        self.assertEqual((result["rank"], result["isNewRecord"]), (1, True))
        board = self.get("leaderboard/_test")[2]
        self.assertEqual([e["score"] for e in board["entries"]], [77])
        self.assertEqual(self.admin("hide", {"entryId": result["entry"]["id"], "hidden": True})[0], 200)
        self.clock.advance(3)
        self.assertEqual(self.get("leaderboard/_test")[2]["entries"], [])
        self.assertEqual(self.admin("reset", {"gameId": "all", "confirm": "SIFIRLA"})[2], {"removed": 1})

    def test_table_without_credentials_falls_back_to_local(self):
        with self.assertLogs("arena.server", level="WARNING"):
            self.make_app(env={"ARENA_STORE": "table"})
        self.assertEqual(self.get("config")[2]["store"], "local")

    def test_table_entity_round_trip_with_string_numbers(self):
        entity = to_entity(make_entry(score=5))
        entity["score"] = "5"
        self.assertEqual(from_entity(entity)["score"], 5)


if __name__ == "__main__":
    unittest.main()
