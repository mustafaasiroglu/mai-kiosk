"""Liderlik depolama adaptörü (spec 01 §5.4, karar K-07) ve dosya deposu.

Bekleyen (başlamış, bitmemiş) koşular depoda değil sunucu belleğindedir (karar K-38);
depo yalnız bitmiş kayıtları (RunEntry) tutar. Kayıtlar salt okunur sözlüklerdir:
güncelleme yeni sözlükle yapılır, böylece okuyucular tutarlı bir anlık görüntü görür.
"""

import abc
import contextlib
import csv
import io
import json
import logging
import math
import os
import tempfile
import threading
import time
from pathlib import Path

from . import ranking

log = logging.getLogger("arena.server")

LEVELS = ("full", "partial", "local")
CSV_FIELDS = ("id", "eventId", "gameId", "playerId", "name", "mascotId", "score", "tieBreaker", "durationMs",
              "moderation", "hidden", "offline", "startedAt", "finishedAt", "kioskId", "clientRunId", "stats")
MAX_NUMBER = 1e15


class StoreUnavailable(Exception):
    """Depoya erişilemiyor (HTTP 503 `unavailable`)."""


class StoreConflict(Exception):
    """Aynı kimlikli kayıt zaten var."""


def clean_number(value):
    """Sonlu sayıyı döndürür (tam değerli float → int); değilse ValueError."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("not a number")
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("not finite")
        if value.is_integer() and abs(value) <= MAX_NUMBER:
            value = int(value)
    if abs(value) > MAX_NUMBER:
        raise ValueError("out of range")
    return value


def _text(value):
    if not isinstance(value, str) or not value or len(value) > 256:
        raise ValueError("invalid text")
    return value


def clean_entry(item):
    """Depodan okunan kaydı doğrular ve standart biçime getirir; geçersizse None."""
    if not isinstance(item, dict):
        return None
    try:
        stats = item.get("stats") or {}
        if not isinstance(stats, dict):
            raise ValueError("stats")
        score, duration = clean_number(item["score"]), clean_number(item["durationMs"])
        if not isinstance(score, int) or not isinstance(duration, int) or item["moderation"] not in LEVELS:
            raise ValueError("fields")
        if ranking.parse_iso_ms(item["finishedAt"]) is None or ranking.parse_iso_ms(item["startedAt"]) is None:
            raise ValueError("time")
        entry = {
            "id": _text(item["id"]), "eventId": _text(item["eventId"]), "gameId": _text(item["gameId"]),
            "playerId": _text(item["playerId"]), "name": _text(item["name"]), "mascotId": _text(item["mascotId"]),
            "score": score, "tieBreaker": clean_number(item["tieBreaker"]), "durationMs": duration,
            "stats": {str(k): clean_number(v) for k, v in stats.items()},
            "moderation": item["moderation"], "hidden": item.get("hidden") is True,
            "startedAt": item["startedAt"], "finishedAt": item["finishedAt"],
        }
        for optional in ("kioskId", "clientRunId"):
            if item.get(optional):
                entry[optional] = _text(item[optional])
        entry["offline"] = item.get("offline") is True
        return entry
    except (KeyError, TypeError, ValueError):
        return None


def _csv_cell(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        # Türkçe Excel ondalık virgül bekler (karar K-36: ';' ayırıcı).
        return str(int(value)) if value.is_integer() else repr(value).replace(".", ",")
    if isinstance(value, dict):
        text = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    else:
        text = "" if value is None else str(value)
    if text[:1] in ("=", "+", "-", "@", "\t", "\r"):
        text = "'" + text  # Excel formül enjeksiyonuna karşı
    return text


def entries_to_csv(entries):
    """UTF-8 BOM + ';' ayırıcı + gerektiğinde tırnaklama (karar K-36)."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";", quotechar='"', quoting=csv.QUOTE_MINIMAL, lineterminator="\r\n")
    writer.writerow(CSV_FIELDS)
    ordered = sorted(entries, key=lambda e: (e["gameId"], ranking.parse_iso_ms(e["finishedAt"]) or 0, e["id"]))
    for entry in ordered:
        writer.writerow([_csv_cell(entry.get(name)) for name in CSV_FIELDS])
    return ("\ufeff" + buffer.getvalue()).encode("utf-8")


def atomic_write_bytes(path, data):
    """Aynı klasörde geçici dosya + fsync + os.replace (Windows'ta kısa kilitlere karşı yeniden dener)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        for attempt in range(10):
            try:
                os.replace(temporary, path)
                return
            except PermissionError:
                if attempt == 9:
                    raise
                time.sleep(0.02 * (attempt + 1))
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(temporary)
        raise


def atomic_write_json(path, payload):
    atomic_write_bytes(path, json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


class LeaderboardStore(abc.ABC):
    """Bitmiş koşu kayıtlarının deposu. Uygulamalar iş parçacığı güvenlidir."""

    kind = "abstract"

    @abc.abstractmethod
    def insert(self, entry):
        """Yeni kaydı ekler; aynı kimlik varsa StoreConflict, erişim yoksa StoreUnavailable."""

    @abc.abstractmethod
    def list_entries(self, game_id=None):
        """Etkinliğin kayıtları (gizliler dahil); `game_id` verilirse yalnız o oyun."""

    @abc.abstractmethod
    def set_hidden(self, entry_id, hidden):
        """Kaydı gizler/gösterir; güncellenmiş kaydı ya da bulunamazsa None döndürür."""

    @abc.abstractmethod
    def reset(self, game_id):
        """`game_id` ya da 'all' kayıtlarını siler; silinen sayıyı döndürür."""

    def get_entry(self, entry_id):
        for entry in self.list_entries():
            if entry["id"] == entry_id:
                return entry
        return None

    def top(self, game_id, scope, limit, now_ms, offset_minutes):
        return ranking.ranked(self.list_entries(game_id), scope, now_ms, offset_minutes)[:limit]

    def rank_of(self, game_id, scope, player_id, now_ms, offset_minutes):
        rank, entry = ranking.position_of(
            ranking.ranked(self.list_entries(game_id), scope, now_ms, offset_minutes), player_id)
        return None if rank is None else {"rank": rank, "entry": entry}

    def export_csv(self):
        return entries_to_csv(self.list_entries())


class FileStore(LeaderboardStore):
    """Tek makine deposu: `<data_dir>/runs-<eventId>.json` (karar K-07).

    Tüm kayıtlar bellekte tutulur; her yazımda dosya atomik olarak yeniden yazılır.
    Aynı klasörü kullanan ikinci bir sunucu süreci desteklenmez (çoklu kiosk için `table`).
    """

    kind = "file"

    def __init__(self, data_dir, event_id):
        self.data_dir = Path(data_dir)
        self.event_id = event_id
        self.path = self.data_dir / f"runs-{event_id}.json"
        self._lock = threading.Lock()
        self._entries = {}
        self._load()

    def _load(self):
        try:
            raw = self.path.read_bytes()
        except FileNotFoundError:
            return
        try:
            data = json.loads(raw.decode("utf-8"))
            items = data.get("entries") if isinstance(data, dict) else None
            if not isinstance(items, list):
                raise ValueError("entries")
        except (ValueError, UnicodeError, RecursionError):
            backup = self.path.with_name(f"{self.path.stem}.bozuk-{int(time.time())}.json")
            os.replace(self.path, backup)
            log.warning("Yıldız Arena: kayıt dosyası okunamadı; kenara alındı (%s), boş tabloyla başlandı",
                        backup.name)
            return
        skipped = 0
        for item in items:
            entry = clean_entry(item)
            if entry is None or entry["eventId"] != self.event_id or entry["id"] in self._entries:
                skipped += 1
                continue
            self._entries[entry["id"]] = entry
        if skipped:
            log.warning("Yıldız Arena: kayıt dosyasında %d geçersiz kayıt atlandı", skipped)

    def _save_locked(self):
        atomic_write_json(self.path, {"version": 1, "eventId": self.event_id,
                                      "entries": list(self._entries.values())})

    def insert(self, entry):
        with self._lock:
            if entry["id"] in self._entries:
                raise StoreConflict(entry["id"])
            self._entries[entry["id"]] = entry
            try:
                self._save_locked()
            except OSError:
                del self._entries[entry["id"]]
                log.warning("Yıldız Arena: kayıt dosyası yazılamadı")
                raise StoreUnavailable("write") from None
        return entry

    def list_entries(self, game_id=None):
        with self._lock:
            return [e for e in self._entries.values() if game_id is None or e["gameId"] == game_id]

    def get_entry(self, entry_id):
        with self._lock:
            return self._entries.get(entry_id)

    def set_hidden(self, entry_id, hidden):
        with self._lock:
            current = self._entries.get(entry_id)
            if current is None:
                return None
            self._entries[entry_id] = {**current, "hidden": bool(hidden)}
            try:
                self._save_locked()
            except OSError:
                self._entries[entry_id] = current
                log.warning("Yıldız Arena: kayıt dosyası yazılamadı")
                raise StoreUnavailable("write") from None
            return self._entries[entry_id]

    def reset(self, game_id):
        with self._lock:
            previous = self._entries
            kept = {k: e for k, e in previous.items() if game_id != "all" and e["gameId"] != game_id}
            removed = len(previous) - len(kept)
            if removed:
                self._entries = kept
                try:
                    self._save_locked()
                except OSError:
                    self._entries = previous
                    log.warning("Yıldız Arena: kayıt dosyası yazılamadı")
                    raise StoreUnavailable("write") from None
            return removed
