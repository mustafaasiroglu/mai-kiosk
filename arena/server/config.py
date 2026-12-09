"""Yıldız Arena sunucu yapılandırması: `arena/arena.config.json` + `.env` + ortam değişkenleri.

Öncelik: ortam değişkeni > `.env` > config dosyası > yerleşik varsayılan (API.md §11).
Yerel yönetim PIN'i yalnızca ortak Arena config dosyasından okunur.
`.env` okuyucusu `local_server.py`'ninkinden bağımsızdır ve hataya dayanıklıdır (karar K-27):
hatalı satır atlanır ve uyarı yazılır, istisna fırlatılmaz. Günlüğe hiçbir değer yazılmaz.
"""

import json
import logging
import math
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

log = logging.getLogger("arena.server")

ENV_NAMES = (
    "ARENA_ENABLED", "ARENA_STORE", "ARENA_DATA_DIR", "ARENA_NAME_TOKEN_SECRET",
    "ARENA_EVENT_ID", "ARENA_KIOSK_ID", "CONTENT_SAFETY_ENDPOINT", "CONTENT_SAFETY_KEY",
    "ARENA_CS_BLOCKLIST", "FOUNDRY_ENDPOINT", "FOUNDRY_API_KEY", "ARENA_MODERATION_DEPLOYMENT",
    "ARENA_TABLE_SAS_URL", "AZURE_STORAGE_CONNECTION_STRING", "ARENA_TABLE_NAME",
)
SECRET_NAMES = {"ARENA_NAME_TOKEN_SECRET", "CONTENT_SAFETY_KEY", "FOUNDRY_API_KEY",
                "ARENA_TABLE_SAS_URL", "AZURE_STORAGE_CONNECTION_STRING"}
STORE_KINDS = ("file", "table", "local")
SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
KIOSK_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._ -]{0,63}")
GAME_ID = re.compile(r"[a-z0-9_][a-z0-9_-]{0,31}")
TABLE_NAME = re.compile(r"[A-Za-z][A-Za-z0-9]{2,62}")
_ENV_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
_TRUE = {"1", "true", "yes", "on", "evet"}
_FALSE = {"0", "false", "no", "off", "hayir", "hayır"}

CONFIG_DEFAULTS = {
    "enabled": True,
    "eventId": "yildiz-holding-2026-12",
    "kioskId": "kiosk-1",
    "timezone": "Europe/Istanbul",
    "utcOffsetMinutes": 180,
    "gameOrder": ["lezzet-kesici", "yildiz-kosusu", "gofret-kulesi"],
    "games": {},
    "leaderboard": {"limit": 10, "defaultScope": "today"},
    "name": {"minLength": 2, "maxLength": 12, "maxSpaces": 2, "tokenTtlMin": 60},
    "runs": {"maxStartsPerMinute": 6, "durationToleranceMs": 5000, "maxDurationMs": 1800000},
    "moderation": {
        "contentSafety": {"enabled": True, "apiVersion": "2024-09-01",
                          "categories": ["Hate", "Sexual", "Violence", "SelfHarm"],
                          "rejectAtSeverity": 2, "timeoutMs": 2500},
        "foundry": {"enabled": True, "timeoutMs": 3000, "maxTokens": 60},
        "totalBudgetMs": 3000,
        "cacheMin": 30,
    },
    "admin": {"maxPinAttempts": 5, "lockoutSec": 60},
    "audio": {"enabled": True},
    "mascots": [],
}


def read_env_file(path, names=ENV_NAMES):
    """`AD=değer` satırlarını okur; yalnız `names` içindeki adları döndürür. Asla istisna fırlatmaz."""
    try:
        text = Path(path).read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return {}
    except (OSError, UnicodeError, ValueError):
        log.warning("Yıldız Arena: .env okunamadı; yalnız ortam değişkenleri kullanılacak")
        return {}
    values = {}
    for number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name, separator, value = line.partition("=")
        name = name.strip()
        if not separator or not _ENV_NAME.fullmatch(name):
            log.warning("Yıldız Arena: .env satır %d atlandı (AD=değer biçiminde değil)", number)
            continue
        value = value.strip()
        if value[:1] in ("'", '"'):
            if len(value) < 2 or value[-1] != value[0]:
                log.warning("Yıldız Arena: .env satır %d atlandı (kapanmamış tırnak)", number)
                continue
            value = value[1:-1]
        if name in names:
            values[name] = value
    return values


def resolve_env(env_path, environ):
    values = read_env_file(env_path)
    for name in ENV_NAMES:
        if name in environ:
            values[name] = environ[name]
    resolved = {}
    for name in ENV_NAMES:
        value = str(values.get(name, "")).strip()
        if len(value) >= 2 and value.startswith("<") and value.endswith(">"):
            log.warning("Yıldız Arena: %s yer tutucu değer içeriyor; tanımsız sayıldı", name)
            value = ""
        resolved[name] = value
    return resolved


def _merge(base, override):
    if not isinstance(override, dict):
        return base
    merged = dict(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def load_config_file(path):
    with Path(path).open(encoding="utf-8") as handle:
        data = json.load(handle)
    arena = data.get("arena") if isinstance(data, dict) else None
    if not isinstance(arena, dict):
        raise ValueError("arena.config.json must contain an 'arena' object")
    return _merge(CONFIG_DEFAULTS, arena)


def _number(value, default, minimum=None, maximum=None):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return default
    if (minimum is not None and value < minimum) or (maximum is not None and value > maximum):
        return default
    return value


def parse_bool(value, default):
    text = str(value).strip().lower()
    if text in _TRUE:
        return True
    if text in _FALSE:
        return False
    return default


def https_endpoint(value, strip_suffix=None):
    """Geçerli bir HTTPS uç noktasını sondaki `/` olmadan döndürür; değilse ''."""
    if not value or not re.fullmatch(r"[!-~]{1,2048}", value):
        return ""
    parts = urlsplit(value)
    if parts.scheme != "https" or not parts.hostname or parts.query or parts.fragment or "@" in parts.netloc:
        return ""
    path = parts.path.rstrip("/")
    if strip_suffix:
        path = re.sub(strip_suffix, "", path)
    return f"https://{parts.netloc}{path}"


@dataclass(frozen=True)
class GameConfig:
    id: str
    enabled: bool
    dev: bool
    per_second: float = 0.0
    per_ms: float = 0.0

    def max_plausible_score(self, duration_ms):
        if self.per_second > 0:
            return math.ceil(duration_ms / 1000) * self.per_second
        if self.per_ms > 0:
            return math.ceil(duration_ms / self.per_ms)
        return 0


@dataclass
class ArenaSettings:
    root: Path
    config: dict
    enabled_env: bool = True
    store_kind: str = "file"
    data_dir: Path = None
    admin_pin: str = ""
    token_secret: bytes = b""
    event_id: str = "yildiz-holding-2026-12"
    kiosk_id: str = "kiosk-1"
    games: dict = field(default_factory=dict)
    game_order: tuple = ()
    mascots: frozenset = frozenset()
    cs_endpoint: str = ""
    cs_key: str = ""
    cs_blocklist: str = ""
    foundry_endpoint: str = ""
    foundry_key: str = ""
    foundry_deployment: str = ""
    table_sas_url: str = ""
    storage_connection_string: str = ""
    table_name: str = "arenaruns"

    def section(self, *path):
        node = self.config
        for key in path:
            node = node.get(key) if isinstance(node, dict) else None
        return node if isinstance(node, dict) else {}

    def value(self, path, default, minimum=None, maximum=None):
        *parents, key = path.split(".")
        return _number(self.section(*parents).get(key), default, minimum, maximum)

    @property
    def utc_offset_minutes(self):
        return int(self.value("utcOffsetMinutes", 180, -840, 840))

    @property
    def name_limits(self):
        return {"min": int(self.value("name.minLength", 2, 1, 64)),
                "max": int(self.value("name.maxLength", 12, 1, 64)),
                "maxSpaces": int(self.value("name.maxSpaces", 2, 0, 16))}

    @property
    def token_ttl_sec(self):
        return int(self.value("name.tokenTtlMin", 60, 1, 24 * 60) * 60)

    @property
    def leaderboard_limit(self):
        return int(self.value("leaderboard.limit", 10, 1, 50))

    @property
    def default_scope(self):
        scope = self.section("leaderboard").get("defaultScope")
        return scope if scope in ("today", "event") else "today"

    @property
    def max_starts_per_minute(self):
        return int(self.value("runs.maxStartsPerMinute", 6, 1, 1000))

    @property
    def duration_tolerance_ms(self):
        return self.value("runs.durationToleranceMs", 5000, 0, 600000)

    @property
    def max_duration_ms(self):
        return int(self.value("runs.maxDurationMs", 1800000, 1000, 24 * 3600 * 1000))

    @property
    def max_pin_attempts(self):
        return int(self.value("admin.maxPinAttempts", 5, 1, 100))

    @property
    def pin_lockout_sec(self):
        return self.value("admin.lockoutSec", 60, 1, 3600)

    @property
    def audio_default(self):
        enabled = self.section("audio").get("enabled", True)
        return enabled if isinstance(enabled, bool) else True


def _games(config):
    games = {}
    raw = config.get("games")
    for game_id, item in (raw.items() if isinstance(raw, dict) else ()):
        if not isinstance(game_id, str) or not GAME_ID.fullmatch(game_id) or not isinstance(item, dict):
            log.warning("Yıldız Arena: config'te geçersiz oyun kaydı atlandı")
            continue
        plausible = item.get("maxPlausible") if isinstance(item.get("maxPlausible"), dict) else {}
        per_second = _number(plausible.get("perSecond"), 0, 0)
        per_ms = _number(plausible.get("perMs"), 0, 0)
        if not per_second and not per_ms:
            log.warning("Yıldız Arena: %s için maxPlausible tanımsız; skorlar reddedilecek", game_id)
        games[game_id] = GameConfig(game_id, item.get("enabled", True) is not False, item.get("dev") is True,
                                    float(per_second), float(per_ms))
    return games


def build_settings(root, environ):
    """Yapılandırmayı kurar. Config dosyası okunamazsa istisna fırlatır (load_arena yakalar)."""
    root = Path(root)
    config = load_config_file(root / "arena" / "arena.config.json")
    env = resolve_env(root / ".env", environ)
    settings = ArenaSettings(root=root, config=config)

    settings.enabled_env = parse_bool(env["ARENA_ENABLED"], True) if env["ARENA_ENABLED"] else True
    if env["ARENA_ENABLED"] and str(env["ARENA_ENABLED"]).strip().lower() not in _TRUE | _FALSE:
        log.warning("Yıldız Arena: ARENA_ENABLED anlaşılamadı; varsayılan (true) kullanılıyor")

    store = env["ARENA_STORE"].lower() or "file"
    if store not in STORE_KINDS:
        log.warning("Yıldız Arena: ARENA_STORE geçersiz; 'file' kullanılıyor")
        store = "file"
    settings.store_kind = store

    data_dir = Path(env["ARENA_DATA_DIR"]) if env["ARENA_DATA_DIR"] else root / ".arena-data"
    settings.data_dir = data_dir if data_dir.is_absolute() else root / data_dir

    pin = settings.section("admin").get("localModePin")
    if pin and (not isinstance(pin, str) or not re.fullmatch(r"[0-9]{4,8}", pin)):
        log.warning("Yıldız Arena: yönetim PIN'i 4–8 rakam olmalı; yönetim kapalı")
        pin = ""
    settings.admin_pin = pin or ""

    secret = env["ARENA_NAME_TOKEN_SECRET"].encode("utf-8")
    if not secret:
        log.warning("Yıldız Arena: ARENA_NAME_TOKEN_SECRET tanımsız; süreç ömrü için rastgele anahtar "
                    "üretildi (yeniden başlatmada eski isim jetonları geçersiz olur)")
        secret = os.urandom(32)
    elif len(secret) < 32:
        log.warning("Yıldız Arena: ARENA_NAME_TOKEN_SECRET 32 bayttan kısa; daha uzun bir değer önerilir")
    settings.token_secret = secret

    event_id = env["ARENA_EVENT_ID"] or str(config.get("eventId") or "")
    if not SAFE_ID.fullmatch(event_id):
        log.warning("Yıldız Arena: etkinlik kimliği geçersiz; varsayılan kullanılıyor")
        event_id = CONFIG_DEFAULTS["eventId"]
    settings.event_id = event_id
    kiosk_id = env["ARENA_KIOSK_ID"] or str(config.get("kioskId") or "")
    if not KIOSK_ID.fullmatch(kiosk_id):
        log.warning("Yıldız Arena: kiosk kimliği geçersiz; varsayılan kullanılıyor")
        kiosk_id = CONFIG_DEFAULTS["kioskId"]
    settings.kiosk_id = kiosk_id

    settings.games = _games(config)
    order = config.get("gameOrder") if isinstance(config.get("gameOrder"), list) else []
    settings.game_order = tuple(g for g in order if g in settings.games and not settings.games[g].dev)
    mascots = config.get("mascots") if isinstance(config.get("mascots"), list) else []
    settings.mascots = frozenset(m["id"] for m in mascots if isinstance(m, dict) and isinstance(m.get("id"), str))

    settings.cs_endpoint = https_endpoint(env["CONTENT_SAFETY_ENDPOINT"])
    if env["CONTENT_SAFETY_ENDPOINT"] and not settings.cs_endpoint:
        log.warning("Yıldız Arena: CONTENT_SAFETY_ENDPOINT geçerli bir HTTPS adresi değil; Katman 2 kapalı")
    settings.cs_key = env["CONTENT_SAFETY_KEY"]
    blocklist = env["ARENA_CS_BLOCKLIST"]
    if blocklist and not re.fullmatch(r"[A-Za-z0-9_.~-]{1,64}", blocklist):
        log.warning("Yıldız Arena: ARENA_CS_BLOCKLIST geçersiz; liste adı gönderilmeyecek")
        blocklist = ""
    settings.cs_blocklist = blocklist

    settings.foundry_endpoint = https_endpoint(
        env["FOUNDRY_ENDPOINT"], r"(?:/mai/v1(?:/images/(?:generations|edits))?|/openai/v1)$")
    if env["FOUNDRY_ENDPOINT"] and not settings.foundry_endpoint:
        log.warning("Yıldız Arena: FOUNDRY_ENDPOINT geçerli bir HTTPS adresi değil; Katman 3 kapalı")
    settings.foundry_key = env["FOUNDRY_API_KEY"]
    settings.foundry_deployment = env["ARENA_MODERATION_DEPLOYMENT"]

    settings.table_sas_url = env["ARENA_TABLE_SAS_URL"]
    settings.storage_connection_string = env["AZURE_STORAGE_CONNECTION_STRING"]
    table_name = env["ARENA_TABLE_NAME"] or "arenaruns"
    if not TABLE_NAME.fullmatch(table_name):
        log.warning("Yıldız Arena: ARENA_TABLE_NAME geçersiz; 'arenaruns' kullanılıyor")
        table_name = "arenaruns"
    settings.table_name = table_name
    return settings
