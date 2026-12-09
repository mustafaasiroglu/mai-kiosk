"""Yıldız Arena HTTP API çekirdeği (API.md §6–§8).

`ArenaApp.dispatch(method, path, query, headers, body_bytes) -> (status, headers, body_bytes)` saf bir
çekirdektir: soket, handler ya da global durum kullanmaz; `local_server.py` bağdaştırıcısı ve testler
aynı yolu çağırır. Tüm durum (bekleyen koşular, hız sınırı, PIN kilidi) kilitlerle korunur.
"""

import collections
import hashlib
import hmac
import json
import logging
import math
import re
import threading
import time
import uuid
from urllib.parse import parse_qs

from . import ranking
from .moderation import LOCAL_STATUS
from .normalize import check_local, display_name, message_for
from .store import StoreConflict, StoreUnavailable, atomic_write_json, clean_number
from .tokens import make_token, verify_token

log = logging.getLogger("arena.server")

PREFIX = "/api/arena/"
MAX_BODY_BYTES = 16 * 1024
MAX_NAME_INPUT = 64
UUID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
CLIENT_RUN_RE = re.compile(r"[A-Za-z0-9_-]{8,64}")
KIOSK_RE = re.compile(r"\w[\w. -]{0,63}")
STAT_KEY_RE = re.compile(r"[A-Za-z0-9_]{1,32}")
ADMIN_ACTIONS = ("verify", "settings", "reset", "hide", "recent", "export", "moderation-test")
PERF_MODES = ("auto", "on", "off")
PENDING_TTL_SEC = 2 * 3600
RATE_WINDOW_SEC = 60.0
PIN_WINDOW_SEC = 300.0
MAX_PENDING = 10000
EARLIEST_MS = 1577836800000  # 2020-01-01T00:00:00Z
JSON_TYPE = "application/json; charset=utf-8"

ERROR_MESSAGES = {
    "bad_request": "İstek geçersiz.",
    "pin": "PIN hatalı.",
    "name_token": "İsim doğrulaması geçersiz ya da süresi dolmuş. İsmini yeniden doğrula.",
    "pin_not_configured": "Yönetici PIN'i sunucuda tanımlı değil.",
    "not_found": "Bulunamadı.",
    "unknown_game": "Oyun bulunamadı.",
    "run_not_found": "Oyun kaydı bulunamadı.",
    "arena_disabled": "Yıldız Arena şu anda kapalı.",
    "game_disabled": "Bu oyun şu anda kapalı.",
    "already_finished": "Bu oyun farklı bir sonuçla zaten kaydedildi.",
    "too_large": "İstek çok büyük.",
    "implausible_score": "Skor kaydedilemedi.",
    "duration_mismatch": "Skor kaydedilemedi: oyun süresi tutarsız.",
    "name_blocked": message_for("blocked"),
    "rate_limited": "Çok fazla deneme. Biraz bekleyip yeniden dene.",
    "pin_locked": "Çok fazla hatalı PIN denemesi. Biraz bekleyip yeniden dene.",
    "unavailable": "Liderlik tablosuna şu anda ulaşılamıyor.",
    "method_not_allowed": "Bu yöntem desteklenmiyor.",
    "internal": "Beklenmeyen bir sunucu hatası oluştu.",
}


class ApiError(Exception):
    def __init__(self, status, code, message=None, retry_after=None, headers=None):
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message or ERROR_MESSAGES.get(code, "")
        self.retry_after = retry_after
        self.headers = dict(headers or {})

    def payload(self):
        body = {"error": self.code, "message": self.message}
        if self.retry_after is not None:
            body["retryAfterSec"] = self.retry_after
        return body


class SystemClock:
    @staticmethod
    def time():
        return time.time()

    @staticmethod
    def monotonic():
        return time.monotonic()


def encode_json(payload):
    # Yalnız sahipsiz UTF-16 yarımları (geçersiz girdi yankısı) JSON kaçışı olarak yazılır.
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "backslashreplace")


def response_headers(content_type, length, extra=None):
    return {"Content-Type": content_type, "Content-Length": str(length), "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff", **(extra or {})}


def error_response(status, code):
    payload = encode_json(ApiError(status, code).payload())
    return status, response_headers(JSON_TYPE, len(payload)), payload


def _reject_constant(_):
    raise ValueError("non-finite number")


def _digest(text):
    return hashlib.sha256(str(text).encode("utf-8", "surrogatepass")).digest()


def _number(value):
    try:
        return clean_number(value)
    except ValueError:
        return None


class ArenaApp:
    def __init__(self, settings, store, moderator, clock=None):
        self.settings = settings
        self.store = store
        self.moderator = moderator
        self.clock = clock or SystemClock()
        self.settings_path = settings.data_dir / "settings.json"
        self._lock = threading.Lock()
        self._finish_lock = threading.Lock()
        self._pending = {}
        self._finished = {}
        self._offline = {}
        self._starts = {}
        self._pin_failures = collections.deque()
        self._pin_locked_until = 0.0
        self._last_sweep = 0.0
        self._admin = self._load_admin_settings()

    # --- çekirdek -------------------------------------------------------------------------------
    def dispatch(self, method, path, query=None, headers=None, body=b""):
        method = str(method or "").upper()
        if isinstance(body, str):
            body = body.encode("utf-8")
        content_type, extra = JSON_TYPE, {}
        try:
            status, payload, content_type, extra = self._route(
                method, path, query, {str(k).lower(): v for k, v in dict(headers or {}).items()}, body or b"")
        except ApiError as error:
            status, payload, extra = error.status, encode_json(error.payload()), error.headers
            if error.retry_after is not None:
                extra["Retry-After"] = str(error.retry_after)
        except StoreUnavailable:
            status, payload = 503, encode_json(ApiError(503, "unavailable").payload())
        except Exception as error:  # noqa: BLE001 - sunucu hiçbir istekte düşmez
            log.error("Yıldız Arena: beklenmeyen hata (%s)", type(error).__name__)
            status, payload = 500, encode_json(ApiError(500, "internal").payload())
        return status, response_headers(content_type, len(payload), extra), b"" if method == "HEAD" else payload

    def _route(self, method, path, query, headers, body):
        if not isinstance(path, str) or not path.startswith(PREFIX):
            raise ApiError(404, "not_found")
        route = path[len(PREFIX):]
        game_path = route[len("leaderboard/"):] if route.startswith("leaderboard/") else None
        action = route[len("admin/"):] if route.startswith("admin/") else None
        if route in ("config", "leaderboard") or (game_path and "/" not in game_path):
            if method not in ("GET", "HEAD"):
                raise ApiError(405, "method_not_allowed", headers={"Allow": "GET, HEAD"})
            if route != "config" and self.store is None:
                raise ApiError(404, "not_found")
            params = self._query(query)
            if route == "config":
                payload = self.config_payload()
            elif route == "leaderboard":
                payload = self._summary_board(params)
            else:
                payload = self._game_board(game_path, params)
            return 200, encode_json(payload), JSON_TYPE, {}
        if route not in ("moderate-name", "runs/start", "runs/finish") and action not in ADMIN_ACTIONS:
            raise ApiError(404, "not_found")
        if method != "POST":
            raise ApiError(405, "method_not_allowed", headers={"Allow": "POST"})
        if self.store is None:
            raise ApiError(404, "not_found")
        if len(body) > MAX_BODY_BYTES:
            raise ApiError(413, "too_large")
        if action is not None:
            self._check_pin(headers.get("x-arena-admin-pin"))
            return self._admin_action(action, self._json(headers, body))
        data = self._json(headers, body)
        if route == "moderate-name":
            return 200, encode_json(self._moderate_name(data)), JSON_TYPE, {}
        if route == "runs/start":
            return 201, encode_json(self._start(data)), JSON_TYPE, {}
        return 200, encode_json(self._finish(data)), JSON_TYPE, {}

    @staticmethod
    def _query(query):
        if query is None:
            return {}
        if isinstance(query, (str, bytes)):
            text = query.decode("latin-1") if isinstance(query, bytes) else query
            try:
                parsed = parse_qs(text, keep_blank_values=True, max_num_fields=32)
            except ValueError:
                raise ApiError(400, "bad_request") from None
            return {key: values[0] for key, values in parsed.items()}
        return {str(k): (v[0] if isinstance(v, (list, tuple)) and v else v) for k, v in dict(query).items()}

    @staticmethod
    def _json(headers, body):
        if not body.strip():
            return {}
        media_type = str(headers.get("content-type", "")).split(";", 1)[0].strip().lower()
        if media_type != "application/json":
            raise ApiError(400, "bad_request")
        try:
            data = json.loads(body.decode("utf-8"), parse_constant=_reject_constant)
        except (ValueError, UnicodeError, RecursionError):
            raise ApiError(400, "bad_request") from None
        if not isinstance(data, dict):
            raise ApiError(400, "bad_request")
        return data

    # --- yardımcılar ----------------------------------------------------------------------------
    def _now_ms(self):
        return int(self.clock.time() * 1000)

    def admin_settings(self):
        admin = self._admin
        return {"enabled": admin["enabled"],
                "games": {gid: admin["games"].get(gid, True) for gid in self.settings.games},
                "audio": admin["audio"], "perfMode": admin["perfMode"]}

    def _arena_enabled(self):
        return self.settings.enabled_env and self._admin["enabled"]

    def _game_enabled(self, game_id):
        game = self.settings.games[game_id]
        return game.enabled and self._admin["games"].get(game_id, True)

    def _game(self, game_id):
        if not isinstance(game_id, str):
            raise ApiError(400, "bad_request")
        game = self.settings.games.get(game_id)
        if game is None:
            raise ApiError(404, "unknown_game")
        return game

    @staticmethod
    def _uuid(value):
        if not isinstance(value, str) or not UUID_RE.fullmatch(value):
            raise ApiError(400, "bad_request")
        return value.lower()

    def _mascot(self, value):
        if not isinstance(value, str) or value not in self.settings.mascots:
            raise ApiError(400, "bad_request")
        return value

    def _kiosk(self, value):
        # Geçersiz kiosk kimliği skoru düşürmez; sunucunun kimliği kullanılır.
        if isinstance(value, str) and KIOSK_RE.fullmatch(value):
            return value
        return self.settings.kiosk_id

    def _checked_name(self, value):
        if not isinstance(value, str) or not value or len(value) > MAX_NAME_INPUT or display_name(value) != value:
            raise ApiError(400, "bad_request")
        local = check_local(value, self.moderator.compiled, self.settings.name_limits)
        if local["code"] in ("blocked", "reserved"):
            raise ApiError(422, "name_blocked", message_for(local["code"]))
        if local["code"] != "ok":
            raise ApiError(400, "bad_request")
        return value

    def _token_level(self, token, name):
        level = verify_token(self.settings.token_secret, token, name, self.clock.time())
        if level is None:
            raise ApiError(403, "name_token")
        return level

    def _result(self, data):
        score, tie, duration, stats = (data.get("score"), _number(data.get("tieBreaker")),
                                       _number(data.get("durationMs")), data.get("stats", {}))
        if isinstance(score, bool) or not isinstance(score, (int, float)):
            raise ApiError(400, "bad_request")
        if tie is None or tie < 0:
            raise ApiError(400, "bad_request")
        if not isinstance(duration, int) or not 1000 <= duration <= self.settings.max_duration_ms:
            raise ApiError(400, "bad_request")
        if stats is None:
            stats = {}
        if not isinstance(stats, dict) or len(stats) > 16:
            raise ApiError(400, "bad_request")
        clean_stats = {}
        for key, value in stats.items():
            number = _number(value)
            if not STAT_KEY_RE.fullmatch(key) or number is None:
                raise ApiError(400, "bad_request")
            clean_stats[key] = number
        score = _number(score)
        if not isinstance(score, int) or score < 0:
            raise ApiError(422, "implausible_score")
        return {"score": score, "tieBreaker": tie, "durationMs": duration, "stats": clean_stats}

    @staticmethod
    def _signature(result):
        return (result["score"], result["tieBreaker"], result["durationMs"],
                json.dumps(result.get("stats") or {}, sort_keys=True))

    @staticmethod
    def _check_plausible(game, result):
        if result["score"] > game.max_plausible_score(result["durationMs"]):
            raise ApiError(422, "implausible_score")

    def _sweep_locked(self, now):
        if now - self._last_sweep < 60:
            return
        self._last_sweep = now
        for table in (self._pending, self._finished, self._offline):
            for key in [k for k, v in table.items() if now - v["at"] > PENDING_TTL_SEC]:
                del table[key]
        for key in [k for k, v in self._starts.items() if not v or now - v[-1] >= RATE_WINDOW_SEC]:
            del self._starts[key]

    # --- uçlar ----------------------------------------------------------------------------------
    def config_payload(self):
        games = {}
        for game_id, game in self.settings.games.items():
            item = {"enabled": bool(self._game_enabled(game_id))}
            if game.dev:
                item["dev"] = True
            games[game_id] = item
        admin = self.admin_settings()
        timezone = self.settings.config.get("timezone")
        return {
            "ok": True,
            "enabled": bool(self._arena_enabled()),
            "enabledEnv": bool(self.settings.enabled_env),
            "store": self.store.kind if self.store is not None else "local",
            "eventId": self.settings.event_id,
            "kioskId": self.settings.kiosk_id,
            "timezone": timezone if isinstance(timezone, str) else "Europe/Istanbul",
            "serverTime": ranking.iso_ms(self._now_ms()),
            "games": games,
            "settings": {"audio": admin["audio"], "perfMode": admin["perfMode"]},
            "moderation": self.moderator.status(),
            "admin": {"pinConfigured": bool(self.settings.admin_pin)},
        }

    def _moderate_name(self, data):
        name = data.get("name")
        if not isinstance(name, str) or len(name) > MAX_NAME_INPUT:
            raise ApiError(400, "bad_request")
        if not self._arena_enabled():
            raise ApiError(409, "arena_disabled")
        outcome = self.moderator.moderate(name)
        if not outcome.allowed:
            body = {"allowed": False, "code": outcome.code}
            if outcome.reason:
                body["reason"] = outcome.reason
            body.update(message=outcome.message, name=outcome.name, checks=outcome.checks, ms=outcome.ms)
            return body
        token, expires_at = make_token(self.settings.token_secret, outcome.name, outcome.moderation,
                                       self.clock.time(), self.settings.token_ttl_sec)
        return {"allowed": True, "code": "ok", "name": outcome.name, "nameToken": token,
                "expiresAt": ranking.iso_ms(expires_at * 1000), "moderation": outcome.moderation,
                "checks": outcome.checks, "ms": outcome.ms}

    def _start(self, data):
        game = self._game(data.get("gameId"))
        if not self._arena_enabled():
            raise ApiError(409, "arena_disabled")
        if not self._game_enabled(game.id):
            raise ApiError(409, "game_disabled")
        player_id = self._uuid(data.get("playerId"))
        mascot_id = self._mascot(data.get("mascotId"))
        name = self._checked_name(data.get("name"))
        level = self._token_level(data.get("nameToken"), name)
        kiosk_id = self._kiosk(data.get("kioskId"))
        now, now_ms = self.clock.monotonic(), self._now_ms()
        with self._lock:
            self._sweep_locked(now)
            starts = self._starts.setdefault(player_id, collections.deque())
            while starts and now - starts[0] >= RATE_WINDOW_SEC:
                starts.popleft()
            if len(starts) >= self.settings.max_starts_per_minute:
                retry = max(1, math.ceil(RATE_WINDOW_SEC - (now - starts[0])))
                raise ApiError(429, "rate_limited", retry_after=retry)
            starts.append(now)
            if len(self._pending) >= MAX_PENDING:
                del self._pending[next(iter(self._pending))]
            run_id, started_at = str(uuid.uuid4()), ranking.iso_ms(now_ms)
            self._pending[run_id] = {"at": now, "gameId": game.id, "playerId": player_id, "name": name,
                                     "mascotId": mascot_id, "moderation": level, "kioskId": kiosk_id,
                                     "startedAt": started_at}
        return {"runId": run_id, "startedAt": started_at}

    def _entry(self, run_id, run, result, finished_at, offline=False, client_run_id=None):
        entry = {"id": run_id, "eventId": self.settings.event_id, "gameId": run["gameId"],
                 "playerId": run["playerId"], "name": run["name"], "mascotId": run["mascotId"],
                 "score": result["score"], "tieBreaker": result["tieBreaker"], "durationMs": result["durationMs"],
                 "stats": result["stats"], "moderation": run["moderation"], "hidden": False,
                 "startedAt": run["startedAt"], "finishedAt": finished_at}
        if run.get("kioskId"):
            entry["kioskId"] = run["kioskId"]
        if client_run_id:
            entry["clientRunId"] = client_run_id
        entry["offline"] = offline
        return entry

    def _summary(self, entry):
        entries = self.store.list_entries(entry["gameId"])
        if not any(e["id"] == entry["id"] for e in entries):
            entries = list(entries) + [entry]
        return ranking.finish_summary(entries, entry, self._now_ms(), self.settings.utc_offset_minutes,
                                      self.settings.leaderboard_limit)

    def _replay(self, record, result):
        if record["signature"] != self._signature(result):
            raise ApiError(409, "already_finished")
        if record.get("response") is None:
            record["response"] = self._summary(record["entry"])
        return record["response"]

    def _finish(self, data):
        result = self._result(data)
        if data.get("offline") is True:
            return self._finish_offline(data, result)
        run_id = data.get("runId")
        if not isinstance(run_id, str) or not 0 < len(run_id) <= 64:
            raise ApiError(400, "bad_request")
        with self._finish_lock:
            now = self.clock.monotonic()
            with self._lock:
                self._sweep_locked(now)
                record = self._finished.get(run_id)
                run = self._pending.get(run_id)
            if record is not None:
                return self._replay(record, result)
            if run is None:
                raise ApiError(404, "run_not_found")
            self._check_plausible(self.settings.games[run["gameId"]], result)
            elapsed_ms = (now - run["at"]) * 1000
            if abs(elapsed_ms - result["durationMs"]) > self.settings.duration_tolerance_ms:
                raise ApiError(422, "duration_mismatch")
            entry = self._entry(run_id, run, result, ranking.iso_ms(self._now_ms()))
            try:
                self.store.insert(entry)
            except StoreConflict:
                raise ApiError(409, "already_finished") from None
            record = {"at": now, "signature": self._signature(result), "entry": entry, "response": None}
            with self._lock:
                self._pending.pop(run_id, None)
                self._finished[run_id] = record
            return self._replay(record, result)

    def _client_time(self, value):
        moment = ranking.parse_iso_ms(value)
        if moment is None or not EARLIEST_MS <= moment <= self._now_ms() + 24 * 3600 * 1000:
            raise ApiError(400, "bad_request")
        return min(moment, self._now_ms())

    def _finish_offline(self, data, result):
        client_run_id, run_id = data.get("clientRunId"), data.get("runId")
        if not isinstance(client_run_id, str) or not CLIENT_RUN_RE.fullmatch(client_run_id):
            raise ApiError(400, "bad_request")
        if run_id is not None and (not isinstance(run_id, str) or not 0 < len(run_id) <= 64):
            raise ApiError(400, "bad_request")
        game = self._game(data.get("gameId"))
        player_id = self._uuid(data.get("playerId"))
        mascot_id = self._mascot(data.get("mascotId"))
        name = self._checked_name(data.get("name"))
        level = self._token_level(data.get("nameToken"), name)
        finished_ms = self._client_time(data.get("finishedAt"))
        started_ms = min(self._client_time(data.get("startedAt")), finished_ms)
        kiosk_id = self._kiosk(data.get("kioskId"))
        with self._finish_lock:
            now = self.clock.monotonic()
            with self._lock:
                self._sweep_locked(now)
                record = self._offline.get(client_run_id) or (self._finished.get(run_id) if run_id else None)
                pending = self._pending.get(run_id) if run_id else None
            if record is None:
                # Çevrimiçi `finish` sunucuya ulaşıp yanıtı kaybolduysa kayıt `runId` ile bulunur (çift kayıt olmaz).
                keys = {client_run_id, run_id} - {None}
                existing = next((e for e in self.store.list_entries(game.id)
                                 if e.get("clientRunId") in keys or e["id"] in keys), None)
                if existing is not None:
                    record = {"at": now, "signature": self._signature(existing), "entry": existing,
                              "response": None}
            if record is not None:
                if (record["entry"]["playerId"], record["entry"]["gameId"]) != (player_id, game.id):
                    raise ApiError(409, "already_finished")
            else:
                self._check_plausible(game, result)
                resume = pending is not None and (pending["playerId"], pending["gameId"], pending["name"]) == (
                    player_id, game.id, name)
                run = {"gameId": game.id, "playerId": player_id, "name": name, "mascotId": mascot_id,
                       "moderation": level, "kioskId": kiosk_id,
                       "startedAt": pending["startedAt"] if resume else ranking.iso_ms(started_ms)}
                entry = self._entry(run_id if resume else str(uuid.uuid4()), run, result,
                                    ranking.iso_ms(finished_ms), offline=True, client_run_id=client_run_id)
                self.store.insert(entry)
                record = {"at": now, "signature": self._signature(result), "entry": entry, "response": None}
                if resume:
                    with self._lock:
                        self._pending.pop(run_id, None)
                        self._finished[run_id] = record
            with self._lock:
                self._offline[client_run_id] = record
            return self._replay(record, result)

    def _scope_limit(self, params, default_limit):
        scope = params.get("scope") or self.settings.default_scope
        if scope not in ranking.SCOPES:
            raise ApiError(400, "bad_request")
        raw = params.get("limit")
        if raw in (None, ""):
            return scope, default_limit
        if not isinstance(raw, (str, int)) or isinstance(raw, bool) or not re.fullmatch(r"[0-9]{1,3}", str(raw)):
            raise ApiError(400, "bad_request")
        limit = int(raw)
        if not 1 <= limit <= 50:
            raise ApiError(400, "bad_request")
        return scope, limit

    def _game_board(self, game_id, params):
        game = self._game(game_id)
        scope, limit = self._scope_limit(params, self.settings.leaderboard_limit)
        player_id = params.get("playerId") or None
        if player_id is not None:
            player_id = self._uuid(player_id)
        board = ranking.ranked(self.store.list_entries(game.id), scope, self._now_ms(),
                               self.settings.utc_offset_minutes)
        rank, entry = ranking.position_of(board, player_id) if player_id else (None, None)
        return {"gameId": game.id, "scope": scope, "total": len(board),
                "entries": [ranking.public_entry(e, i + 1) for i, e in enumerate(board[:limit])],
                "player": {"rank": rank, "entry": ranking.public_entry(entry, rank)} if entry else None}

    def _summary_board(self, params):
        scope, limit = self._scope_limit(params, 3)
        requested = params.get("games")
        if requested:
            game_ids = []
            for game_id in str(requested).split(","):
                game_id = game_id.strip()
                if game_id and game_id not in game_ids:
                    game_ids.append(self._game(game_id).id)
        else:
            game_ids = list(self.settings.game_order)
        now_ms, offset = self._now_ms(), self.settings.utc_offset_minutes
        games = {}
        for game_id in game_ids:
            board = ranking.ranked(self.store.list_entries(game_id), scope, now_ms, offset)
            games[game_id] = {"entries": [ranking.public_entry(e, i + 1) for i, e in enumerate(board[:limit])]}
        return {"scope": scope, "games": games}

    # --- yönetim --------------------------------------------------------------------------------
    def _check_pin(self, given):
        expected = self.settings.admin_pin
        if not expected:
            raise ApiError(403, "pin_not_configured")
        now = self.clock.monotonic()
        with self._lock:
            if now < self._pin_locked_until:
                raise ApiError(429, "pin_locked", retry_after=max(1, math.ceil(self._pin_locked_until - now)))
            if hmac.compare_digest(_digest(given or ""), _digest(expected)):
                self._pin_failures.clear()
                return
            self._pin_failures.append(now)
            while self._pin_failures and now - self._pin_failures[0] > PIN_WINDOW_SEC:
                self._pin_failures.popleft()
            failures = len(self._pin_failures)
            if failures >= self.settings.max_pin_attempts:
                self._pin_failures.clear()
                self._pin_locked_until = now + self.settings.pin_lockout_sec
                log.warning("Yıldız Arena: yönetici PIN'i kilitlendi (%d hatalı deneme)", failures)
                raise ApiError(429, "pin_locked", retry_after=max(1, math.ceil(self.settings.pin_lockout_sec)))
        log.warning("Yıldız Arena: hatalı yönetici PIN'i denemesi (%d/%d)", failures, self.settings.max_pin_attempts)
        raise ApiError(401, "pin")

    def _admin_action(self, action, data):
        if action == "verify":
            payload = {"ok": True}
        elif action == "settings":
            payload = {"settings": self._update_settings(data)}
        elif action == "reset":
            payload = {"removed": self._reset(data)}
        elif action == "hide":
            entry_id, hidden = data.get("entryId"), data.get("hidden")
            if not isinstance(entry_id, str) or not 0 < len(entry_id) <= 64 or not isinstance(hidden, bool):
                raise ApiError(400, "bad_request")
            entry = self.store.set_hidden(entry_id, hidden)
            if entry is None:
                raise ApiError(404, "not_found")
            payload = {"entry": ranking.admin_entry(entry)}
        elif action == "recent":
            limit = data.get("limit", 50)
            if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 200:
                raise ApiError(400, "bad_request")
            entries = sorted(self.store.list_entries(),
                             key=lambda e: (ranking.parse_iso_ms(e["finishedAt"]) or 0, e["id"]), reverse=True)
            payload = {"entries": [ranking.admin_entry(e) for e in entries[:limit]]}
        elif action == "export":
            filename = f"yildiz-arena-{self.settings.event_id}.csv"
            return 200, self.store.export_csv(), "text/csv; charset=utf-8", {
                "Content-Disposition": f'attachment; filename="{filename}"'}
        else:
            payload = self._moderation_test(data)
        return 200, encode_json(payload), JSON_TYPE, {}

    def _load_admin_settings(self):
        settings = {"enabled": True, "games": {}, "audio": self.settings.audio_default, "perfMode": "auto"}
        try:
            data = json.loads(self.settings_path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return settings
        except (OSError, ValueError, UnicodeError, RecursionError):
            log.warning("Yıldız Arena: ayar dosyası okunamadı; varsayılan ayarlar kullanılıyor")
            return settings
        if not isinstance(data, dict):
            log.warning("Yıldız Arena: ayar dosyası geçersiz; varsayılan ayarlar kullanılıyor")
            return settings
        for key in ("enabled", "audio"):
            if isinstance(data.get(key), bool):
                settings[key] = data[key]
        if data.get("perfMode") in PERF_MODES:
            settings["perfMode"] = data["perfMode"]
        if isinstance(data.get("games"), dict):
            settings["games"] = {k: v for k, v in data["games"].items()
                                 if isinstance(k, str) and isinstance(v, bool)}
        return settings

    def _update_settings(self, data):
        update = {}
        for key in ("enabled", "audio"):
            if key in data:
                if not isinstance(data[key], bool):
                    raise ApiError(400, "bad_request")
                update[key] = data[key]
        if "perfMode" in data:
            if data["perfMode"] not in PERF_MODES:
                raise ApiError(400, "bad_request")
            update["perfMode"] = data["perfMode"]
        games = data.get("games")
        if games is not None:
            if not isinstance(games, dict) or not all(isinstance(v, bool) for v in games.values()):
                raise ApiError(400, "bad_request")
            for game_id in games:
                self._game(game_id)
        with self._lock:
            merged = {**self._admin, **update}
            if games:
                merged["games"] = {**self._admin["games"], **games}
            try:
                atomic_write_json(self.settings_path, {"version": 1, **merged})
            except OSError:
                log.warning("Yıldız Arena: ayar dosyası yazılamadı")
                raise StoreUnavailable("settings") from None
            self._admin = merged
        return self.admin_settings()

    def _reset(self, data):
        game_id = data.get("gameId")
        if data.get("confirm") != "SIFIRLA":
            raise ApiError(400, "bad_request")
        if game_id != "all":
            self._game(game_id)
        removed = self.store.reset(game_id)
        with self._lock:
            for table in (self._finished, self._offline):
                for key in [k for k, v in table.items() if game_id == "all" or v["entry"]["gameId"] == game_id]:
                    del table[key]
        log.warning("Yıldız Arena: liderlik sıfırlandı (%s, %d kayıt)", game_id, removed)
        return removed

    def _moderation_test(self, data):
        name = data.get("name")
        if not isinstance(name, str) or len(name) > MAX_NAME_INPUT:
            raise ApiError(400, "bad_request")
        outcome = self.moderator.moderate(name, use_cache=False, remote_on_local_reject=True)
        local = {"status": LOCAL_STATUS[outcome.local["code"]], "code": outcome.local["code"]}
        if outcome.local.get("reason"):
            local["reason"] = outcome.local["reason"]
        cs, fd = outcome.content_safety, outcome.foundry
        content_safety = {"status": cs.status}
        for key in ("severities", "blocklistHit"):
            if key in cs.detail:
                content_safety[key] = cs.detail[key]
        content_safety["ms"] = cs.ms
        foundry = {"status": fd.status}
        if fd.detail.get("reason"):
            foundry["reason"] = fd.detail["reason"]
        foundry["ms"] = fd.ms
        return {"name": outcome.name, "local": local, "contentSafety": content_safety, "foundry": foundry,
                "decision": {"allowed": outcome.allowed, "code": outcome.code, "moderation": outcome.moderation}}
