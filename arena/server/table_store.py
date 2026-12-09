"""Azure Table Storage deposu — REST, yalnız standart kütüphane (karar K-07, K-08).

Kimlik: tablo kapsamlı SAS URL'si (`ARENA_TABLE_SAS_URL`) ya da bağlantı dizesinden SharedKeyLite.
PartitionKey = f"{eventId}|{gameId}", RowKey = runId; `stats` JSON metni olarak saklanır.
Okumalar ≈2 sn bellekte önbelleklenir, yazınca geçersiz olur. Günlüğe URL, anahtar ya da SAS yazılmaz.
"""

import base64
import binascii
import hashlib
import hmac
import json
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from email.utils import formatdate
from urllib.parse import parse_qs, quote, unquote, urlsplit

from .config import TABLE_NAME
from .store import LeaderboardStore, StoreConflict, StoreUnavailable, clean_entry
from .transport import lower_headers, urllib_transport

log = logging.getLogger("arena.server")

API_VERSION = "2019-02-02"
REQUEST_TIMEOUT_SEC = 8.0
MAX_PAGES = 1000


class TableConfigError(ValueError):
    pass


def _odata_key(value):
    return quote(value.replace("'", "''"), safe="")


def _odata_literal(value):
    return "'" + value.replace("'", "''") + "'"


class TableClient:
    """Tek tabloya REST çağrıları. `transport` sahte taşıyıcıyla değiştirilebilir."""

    def __init__(self, base_url, table, transport=None, sas_query="", account="", key=b"", clock=time.time,
                 can_create=False):
        self.base_url = base_url.rstrip("/")
        self.table = table
        self.transport = transport or urllib_transport
        self.sas_query = sas_query
        self.account = account
        self.key = key
        self.clock = clock
        self.can_create = can_create

    @classmethod
    def from_sas_url(cls, url, transport=None, clock=time.time):
        parts = urlsplit(url.strip())
        segments = [s for s in parts.path.split("/") if s]
        if (parts.scheme != "https" or not parts.hostname or parts.fragment or "@" in parts.netloc
                or len(segments) != 1 or not parts.query):
            raise TableConfigError("ARENA_TABLE_SAS_URL must be https://<account>.table.../<table>?<sas>")
        table = unquote(segments[0])
        params = parse_qs(parts.query, keep_blank_values=True)
        if not TABLE_NAME.fullmatch(table) or "sig" not in params or "sv" not in params:
            raise TableConfigError("ARENA_TABLE_SAS_URL is not a table SAS URL")
        return cls(f"https://{parts.netloc}", table, transport, sas_query=parts.query, clock=clock)

    @classmethod
    def from_connection_string(cls, connection_string, table, transport=None, clock=time.time):
        fields = {}
        for part in connection_string.split(";"):
            if not part.strip():
                continue
            name, separator, value = part.partition("=")
            if not separator:
                raise TableConfigError("Malformed connection string")
            fields[name.strip().lower()] = value.strip()
        account, key = fields.get("accountname", ""), fields.get("accountkey", "")
        if not re.fullmatch(r"[a-z0-9]{3,24}", account) or not key:
            raise TableConfigError("Connection string needs AccountName and AccountKey")
        try:
            key_bytes = base64.b64decode(key, validate=True)
        except (binascii.Error, ValueError):
            raise TableConfigError("AccountKey is not base64") from None
        protocol = fields.get("defaultendpointsprotocol", "https").lower()
        suffix = fields.get("endpointsuffix", "core.windows.net")
        endpoint = fields.get("tableendpoint") or f"{protocol}://{account}.table.{suffix}"
        parts = urlsplit(endpoint)
        if (parts.scheme != "https" or not parts.hostname or parts.query or parts.fragment
                or parts.path not in ("", "/") or "@" in parts.netloc):
            raise TableConfigError("Table endpoint must be an HTTPS origin")
        if not TABLE_NAME.fullmatch(table):
            raise TableConfigError("Invalid table name")
        return cls(f"https://{parts.netloc}", table, transport, account=account, key=key_bytes, clock=clock,
                   can_create=True)

    def sign(self, date, path):
        """SharedKeyLite (Table): StringToSign = Date + "\\n" + "/" + account + kodlanmış URI yolu."""
        string_to_sign = f"{date}\n/{self.account}{path}"
        digest = hmac.new(self.key, string_to_sign.encode("utf-8"), hashlib.sha256).digest()
        return f"SharedKeyLite {self.account}:{base64.b64encode(digest).decode('ascii')}"

    def request(self, method, resource, query=(), body=None, headers=None):
        path = "/" + resource
        parts = [self.sas_query] if self.sas_query else []
        parts += [f"{quote(name, safe='$')}={quote(value, safe='')}" for name, value in query]
        url = self.base_url + path + ("?" + "&".join(parts) if parts else "")
        date = formatdate(self.clock(), usegmt=True)
        request_headers = {"Accept": "application/json;odata=nometadata", "x-ms-version": API_VERSION,
                           "x-ms-date": date, "Date": date, "DataServiceVersion": "3.0;NetFx",
                           "MaxDataServiceVersion": "3.0;NetFx"}
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        if self.key:
            request_headers["Authorization"] = self.sign(date, path)
        try:
            status, response_headers, payload = self.transport(method, url, request_headers, data,
                                                               REQUEST_TIMEOUT_SEC)
        except Exception as error:  # noqa: BLE001 - ağ hatası → 503
            log.warning("Yıldız Arena: Table isteği başarısız (%s)", type(error).__name__)
            raise StoreUnavailable("network") from None
        return status, lower_headers(response_headers), payload or b""

    @staticmethod
    def error_code(headers, payload):
        code = headers.get("x-ms-error-code")
        if code:
            return code
        try:
            return json.loads(payload.decode("utf-8"))["odata.error"]["code"]
        except (ValueError, KeyError, TypeError, UnicodeError):
            return ""

    def _fail(self, operation, status):
        log.warning("Yıldız Arena: Table %s yanıtı %s", operation, status)
        raise StoreUnavailable(operation)

    def create_table(self):
        status, headers, payload = self.request("POST", "Tables", body={"TableName": self.table},
                                                headers={"Prefer": "return-no-content"})
        if status not in (201, 204) and not (status == 409 and self.error_code(headers, payload) ==
                                             "TableAlreadyExists"):
            self._fail("create", status)

    def insert(self, entity, _retry=True):
        status, headers, payload = self.request("POST", self.table, body=entity,
                                                headers={"Prefer": "return-no-content"})
        if status in (201, 204):
            return
        code = self.error_code(headers, payload)
        if status == 409:
            raise StoreConflict(entity.get("RowKey"))
        if status == 404 and code == "TableNotFound" and self.can_create and _retry:
            self.create_table()
            self.insert(entity, _retry=False)
            return
        self._fail("insert", status)

    def query(self, filter_expression):
        entities, continuation = [], {}
        for _ in range(MAX_PAGES):
            query = [("$filter", filter_expression)] + list(continuation.items())
            status, headers, payload = self.request("GET", f"{self.table}()", query)
            if status == 404 and self.error_code(headers, payload) == "TableNotFound":
                return []
            if status != 200:
                self._fail("query", status)
            try:
                values = json.loads(payload.decode("utf-8"))["value"]
                if not isinstance(values, list):
                    raise ValueError("value")
            except (ValueError, KeyError, TypeError, UnicodeError):
                self._fail("query", "geçersiz JSON")
            entities.extend(values)
            continuation = {name: headers[header] for name, header in (
                ("NextPartitionKey", "x-ms-continuation-nextpartitionkey"),
                ("NextRowKey", "x-ms-continuation-nextrowkey")) if headers.get(header)}
            if not continuation:
                return entities
        self._fail("query", "çok fazla sayfa")

    def entity_resource(self, partition_key, row_key):
        return f"{self.table}(PartitionKey='{_odata_key(partition_key)}',RowKey='{_odata_key(row_key)}')"

    def merge(self, partition_key, row_key, properties):
        status, _, _ = self.request("MERGE", self.entity_resource(partition_key, row_key), body=properties,
                                    headers={"If-Match": "*"})
        if status == 404:
            return False
        if status not in (200, 204):
            self._fail("merge", status)
        return True

    def delete(self, partition_key, row_key):
        status, _, _ = self.request("DELETE", self.entity_resource(partition_key, row_key),
                                    headers={"If-Match": "*"})
        if status not in (200, 204, 404):
            self._fail("delete", status)


def to_entity(entry):
    entity = {
        "PartitionKey": f"{entry['eventId']}|{entry['gameId']}", "RowKey": entry["id"],
        "eventId": entry["eventId"], "gameId": entry["gameId"], "playerId": entry["playerId"],
        "name": entry["name"], "mascotId": entry["mascotId"], "score": entry["score"],
        "tieBreaker@odata.type": "Edm.Double", "tieBreaker": float(entry["tieBreaker"]),
        "durationMs": entry["durationMs"],
        "stats": json.dumps(entry.get("stats") or {}, sort_keys=True, separators=(",", ":")),
        "moderation": entry["moderation"], "hidden": bool(entry.get("hidden")),
        "startedAt": entry["startedAt"], "finishedAt": entry["finishedAt"], "offline": bool(entry.get("offline")),
    }
    for optional in ("kioskId", "clientRunId"):
        if entry.get(optional):
            entity[optional] = entry[optional]
    return entity


def from_entity(entity):
    if not isinstance(entity, dict):
        return None
    try:
        stats = json.loads(entity.get("stats") or "{}")
    except (TypeError, ValueError):
        stats = {}
    item = {name: entity.get(name) for name in (
        "eventId", "gameId", "playerId", "name", "mascotId", "score", "tieBreaker", "durationMs", "moderation",
        "hidden", "startedAt", "finishedAt", "kioskId", "clientRunId", "offline")}
    for name in ("score", "durationMs"):
        if isinstance(item[name], str) and re.fullmatch(r"-?[0-9]{1,18}", item[name]):
            item[name] = int(item[name])
    item["id"] = entity.get("RowKey")
    item["stats"] = stats if isinstance(stats, dict) else {}
    return clean_entry(item)


class TableStore(LeaderboardStore):
    kind = "table"

    def __init__(self, client, event_id, game_ids, cache_ttl_sec=2.0, monotonic=time.monotonic):
        self.client = client
        self.event_id = event_id
        self.game_ids = tuple(game_ids)
        self.cache_ttl_sec = cache_ttl_sec
        self.monotonic = monotonic
        self._cache = {}
        self._lock = threading.Lock()

    def _partition(self, game_id):
        return f"{self.event_id}|{game_id}"

    def _invalidate(self, game_id=None):
        with self._lock:
            if game_id is None:
                self._cache.clear()
            else:
                self._cache.pop(game_id, None)

    def list_entries(self, game_id=None):
        if game_id is None:
            return [entry for gid in self.game_ids for entry in self.list_entries(gid)]
        with self._lock:
            cached = self._cache.get(game_id)
            if cached and cached[0] > self.monotonic():
                return cached[1]
        entities = self.client.query(f"PartitionKey eq {_odata_literal(self._partition(game_id))}")
        entries = [e for e in map(from_entity, entities) if e is not None and e["eventId"] == self.event_id]
        with self._lock:
            self._cache[game_id] = (self.monotonic() + self.cache_ttl_sec, entries)
        return entries

    def insert(self, entry):
        try:
            self.client.insert(to_entity(entry))
        finally:
            self._invalidate(entry["gameId"])
        return entry

    def set_hidden(self, entry_id, hidden):
        current = self.get_entry(entry_id)
        if current is None:
            return None
        try:
            found = self.client.merge(self._partition(current["gameId"]), entry_id, {"hidden": bool(hidden)})
        finally:
            self._invalidate(current["gameId"])
        return {**current, "hidden": bool(hidden)} if found else None

    def reset(self, game_id):
        if game_id == "all":
            prefix = self.event_id + "|"
            expression = (f"PartitionKey ge {_odata_literal(prefix)} and "
                          f"PartitionKey lt {_odata_literal(self.event_id + '}')}")
        else:
            expression = f"PartitionKey eq {_odata_literal(self._partition(game_id))}"
        try:
            entities = [e for e in self.client.query(expression)
                        if isinstance(e, dict) and e.get("PartitionKey") and e.get("RowKey")]
            with ThreadPoolExecutor(max_workers=8, thread_name_prefix="arena-table") as pool:
                list(pool.map(lambda e: self.client.delete(e["PartitionKey"], e["RowKey"]), entities))
        finally:
            self._invalidate()
        return len(entities)
