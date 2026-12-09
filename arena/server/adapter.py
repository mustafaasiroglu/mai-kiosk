"""`local_server.py` bağdaştırıcısı: `load_arena(root, environ)` ve `handle_arena(handler, method)`.

`load_arena` hiçbir durumda istisna fırlatmaz: yapılandırma okunamazsa uyarı yazar ve None döndürür
(kiosk aynen çalışır, `/api/arena/*` 404 olur, istemci yerel moda geçer).
"""

import logging
import re
import time
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .api import MAX_BODY_BYTES, ArenaApp, error_response
from .config import build_settings
from .moderation import Moderator
from .normalize import compile_list, load_list
from .store import FileStore
from .table_store import TableClient, TableConfigError, TableStore

log = logging.getLogger("arena.server")
BLOCKLIST = Path("arena") / "moderation" / "name-blocklist.tr-en.json"
DRAIN_LIMIT_BYTES = 1024 * 1024


def build_store(settings, transport=None, clock=None):
    """`file` | `table` deposunu kurar; `local` için None. Hatalı yapılandırmada istisna fırlatır."""
    if settings.store_kind == "local":
        return None
    if settings.store_kind == "file":
        return FileStore(settings.data_dir, settings.event_id)
    wall = clock.time if clock is not None else time.time
    if settings.table_sas_url:
        client = TableClient.from_sas_url(settings.table_sas_url, transport, clock=wall)
    elif settings.storage_connection_string:
        client = TableClient.from_connection_string(settings.storage_connection_string, settings.table_name,
                                                    transport, clock=wall)
    else:
        raise TableConfigError("ARENA_STORE=table needs ARENA_TABLE_SAS_URL or AZURE_STORAGE_CONNECTION_STRING")
    return TableStore(client, settings.event_id, settings.games.keys(),
                      monotonic=clock.monotonic if clock is not None else time.monotonic)


def create_app(root, environ, transport=None, clock=None):
    """Uygulamayı kurar. Config/blocklist okunamazsa istisna fırlatır; depo hatası yerel moda düşürür."""
    root = Path(root)
    settings = build_settings(root, environ)
    compiled = compile_list(load_list(root / BLOCKLIST))
    try:
        store = build_store(settings, transport, clock)
    except (TableConfigError, OSError, ValueError) as error:
        log.warning("Yıldız Arena: '%s' deposu kurulamadı (%s); istemci yerel moda geçecek",
                    settings.store_kind, type(error).__name__)
        store, settings.store_kind = None, "local"
    moderator = Moderator(settings, compiled, transport=transport,
                          monotonic=clock.monotonic if clock is not None else time.monotonic)
    return ArenaApp(settings, store, moderator, clock=clock)


def load_arena(root, environ):
    try:
        app = create_app(root, environ)
    except Exception as error:  # noqa: BLE001 - kiosk hiçbir Arena hatasında düşmez
        log.warning("Yıldız Arena devre dışı: yapılandırma yüklenemedi (%s)", type(error).__name__)
        return None
    log.info("Yıldız Arena: depo=%s, açık=%s", app.config_payload()["store"], app.settings.enabled_env)
    return app


def _drain(handler, length):
    """Makul boyuttaki fazla gövdeyi okuyup atar; böylece 413 yanıtı bağlantı sıfırlanmadan istemciye ulaşır."""
    if length > DRAIN_LIMIT_BYTES:
        return
    try:
        while length > 0:
            chunk = handler.rfile.read(min(length, 65536))
            if not chunk:
                return
            length -= len(chunk)
    except (TimeoutError, OSError):
        return


def _read_body(handler):
    """(gövde, hata_yanıtı) — `/api/share` kalıbı: Transfer-Encoding ya da birden çok Content-Length reddedilir."""
    lengths = handler.headers.get_all("Content-Length") or []
    if handler.headers.get("Transfer-Encoding") is not None or len(lengths) > 1:
        return None, error_response(400, "bad_request")
    if not lengths:
        return b"", None
    if not re.fullmatch(r"[0-9]{1,10}", lengths[0]):
        return None, error_response(400, "bad_request")
    length = int(lengths[0])
    handler.connection.settimeout(15)
    if length > MAX_BODY_BYTES:
        _drain(handler, length)
        return None, error_response(413, "too_large")
    if length == 0:
        return b"", None
    try:
        body = handler.rfile.read(length)
    except (TimeoutError, OSError):
        return None, error_response(400, "bad_request")
    if len(body) != length:
        return None, error_response(400, "bad_request")
    return body, None


def handle_arena(handler, method):
    """`LocalHandler` için ince bağdaştırıcı; yanıtı handler.send_response / send_header / wfile ile yazar."""
    app = getattr(handler.server, "arena", None)
    try:
        if app is None:
            status, headers, payload = error_response(404, "not_found")
        else:
            parts = urlsplit(handler.path)
            path = unquote(parts.path).replace("\\", "/")
            body, failure = (_read_body(handler) if method == "POST" else (b"", None))
            if failure is not None:
                handler.close_connection = True
                status, headers, payload = failure
            else:
                request_headers = {}
                for name, value in handler.headers.items():
                    request_headers.setdefault(name.lower(), value)
                status, headers, payload = app.dispatch(method, path, parts.query, request_headers, body)
    except Exception as error:  # noqa: BLE001
        log.error("Yıldız Arena: istek işlenemedi (%s)", type(error).__name__)
        handler.close_connection = True
        status, headers, payload = error_response(500, "internal")
    try:
        handler.send_response(status)
        for name, value in headers.items():
            handler.send_header(name, value)
        handler.end_headers()
        if method != "HEAD" and payload:
            handler.wfile.write(payload)
    except (ConnectionError, TimeoutError):
        handler.close_connection = True
