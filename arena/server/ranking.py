"""Sıralama, kapsam ve `finish` özeti (API.md §7). İstemcideki `arena/core/ranking.js` ile aynı kurallar.

1. score ↓ → tieBreaker ↓ → finishedAt ↑ → id ↑
2. event = etkinliğin gizli olmayan tüm kayıtları; today = finishedAt'in İstanbul tarihi (sabit UTC+03:00,
   karar K-17) bugünün İstanbul tarihine eşit olanlar
3. Oyuncu başına en iyi kayıt, sonra sıralama; sıra = konum + 1 (paylaşılan sıra yok)
"""

import re
from datetime import datetime, timedelta, timezone
from functools import lru_cache

_ISO = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})"
                  r"(?:\.([0-9]{1,9}))?(Z|[+-][0-9]{2}:[0-9]{2})")
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
SCOPES = ("today", "event")


@lru_cache(maxsize=65536)
def parse_iso_ms(value):
    """ISO 8601 (saat dilimli) → Unix milisaniye; geçersizse None."""
    if not isinstance(value, str):
        return None
    match = _ISO.fullmatch(value)
    if not match:
        return None
    year, month, day, hour, minute, second = (int(match[i]) for i in range(1, 7))
    millis = int((match[7] or "0").ljust(3, "0")[:3])
    zone = match[8]
    try:
        offset = timedelta(0) if zone == "Z" else timedelta(
            hours=int(zone[1:3]), minutes=int(zone[4:6])) * (1 if zone[0] == "+" else -1)
        moment = datetime(year, month, day, hour, minute, second, tzinfo=timezone(offset))
        return int((moment - _EPOCH).total_seconds()) * 1000 + millis
    except (ValueError, OverflowError):
        return None


def iso_ms(ms):
    ms = int(ms)
    moment = _EPOCH + timedelta(milliseconds=ms - ms % 1000)
    return moment.strftime("%Y-%m-%dT%H:%M:%S") + f".{ms % 1000:03d}Z"


def local_date(ms, offset_minutes):
    return (_EPOCH + timedelta(milliseconds=int(ms), minutes=offset_minutes)).date()


def sort_key(entry):
    return (-entry["score"], -entry["tieBreaker"], parse_iso_ms(entry["finishedAt"]) or 0, entry["id"])


def in_scope(entries, scope, now_ms, offset_minutes):
    visible = [e for e in entries if not e.get("hidden")]
    if scope == "event":
        return visible
    today = local_date(now_ms, offset_minutes)
    return [e for e in visible if local_date(parse_iso_ms(e["finishedAt"]) or 0, offset_minutes) == today]


def best_per_player(entries):
    best = {}
    for entry in entries:
        current = best.get(entry["playerId"])
        if current is None or sort_key(entry) < sort_key(current):
            best[entry["playerId"]] = entry
    return sorted(best.values(), key=sort_key)


def ranked(entries, scope, now_ms, offset_minutes):
    return best_per_player(in_scope(entries, scope, now_ms, offset_minutes))


def position_of(ranked_entries, player_id):
    for index, entry in enumerate(ranked_entries):
        if entry["playerId"] == player_id:
            return index + 1, entry
    return None, None


def public_entry(entry, rank):
    item = {"id": entry["id"], "rank": rank, "playerId": entry["playerId"], "name": entry["name"],
            "mascotId": entry["mascotId"], "score": entry["score"], "tieBreaker": entry["tieBreaker"],
            "durationMs": entry["durationMs"], "finishedAt": entry["finishedAt"]}
    if entry.get("kioskId"):
        item["kioskId"] = entry["kioskId"]
    return item


def admin_entry(entry):
    item = public_entry(entry, None)
    del item["rank"]
    item.update({"gameId": entry["gameId"], "moderation": entry["moderation"], "hidden": bool(entry.get("hidden")),
                 "stats": dict(entry.get("stats") or {}), "offline": bool(entry.get("offline"))})
    return item


def finish_summary(entries, entry, now_ms, offset_minutes, limit):
    """`runs/finish` yanıtı. `entries` bu oyunun (yeni kayıt dahil) tüm etkinlik kayıtlarıdır."""
    player_id = entry["playerId"]
    event_ranked = ranked(entries, "event", now_ms, offset_minutes)
    today_ranked = ranked(entries, "today", now_ms, offset_minutes)
    rank, _ = position_of(event_ranked, player_id)
    rank_today, best_today = position_of(today_ranked, player_id)
    own = [e for e in entries if e["playerId"] == player_id and not e.get("hidden") and e["id"] != entry["id"]]
    personal_best = max([e["score"] for e in own] + [entry["score"]])
    key = sort_key(entry)
    return {
        "entry": public_entry(entry, rank),
        "rank": rank,
        "rankToday": rank_today,
        "personalBest": personal_best,
        "isPersonalBest": all(key < sort_key(e) for e in own),
        "isTopTen": bool(best_today is not None and best_today["id"] == entry["id"] and rank_today <= limit),
        "isNewRecord": bool(today_ranked and today_ranked[0]["id"] == entry["id"]),
    }
