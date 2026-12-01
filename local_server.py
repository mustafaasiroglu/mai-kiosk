"""Loopback-only kiosk server with private Azure Blob sharing."""

import argparse
import json
import logging
import os
import re
import threading
from contextlib import ExitStack
from datetime import datetime, timezone
from functools import partial
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from blob_share import BlobShares, IMAGE_EXTENSIONS, MAX_IMAGE_BYTES, ShareError


ENV_FIELDS = {
    "FOUNDRY_ENDPOINT": "endpoint",
    "FOUNDRY_API_KEY": "key",
    "WEBIQ_API_KEY": "webIQKey",
    "FOUNDRY_IMAGE_DEPLOYMENT": "imageModel",
    "FOUNDRY_LAB_DEPLOYMENT": "labModel",
    "FOUNDRY_SPEECH_VOICE": "voice",
}


SHARE_FIELDS = {
    "AZURE_BLOB_CONTAINER_SAS_URL": "sas",
    "KIOSK_SHARE_PUBLIC_URL": "public_origin",
}

FRESH_KIOSK_PATHS = {
    "/", "/index.html", "/copilot/", "/copilot/index.html", "/samples.html",
    "/samples.js", "/kiosk-engine.js", "/copilot/app.js",
}


def read_fields(path, fields):
    if not path.exists():
        return {}
    settings = {}
    for number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name, separator, value = line.partition("=")
        if not separator:
            raise ValueError(f"Invalid .env assignment on line {number}")
        field = fields.get(name.strip())
        if field is None:
            continue
        value = value.strip()
        if value.startswith(("'", '"')):
            if len(value) < 2 or value[-1] != value[0]:
                raise ValueError(f"Unclosed .env quote on line {number}")
            value = value[1:-1]
        settings[field] = value
    return settings


def read_settings(path):
    return read_fields(path, ENV_FIELDS)


def load_sharing(path, environ):
    try:
        config = read_fields(path, SHARE_FIELDS)
        for name, field in SHARE_FIELDS.items():
            if name in environ:
                config[field] = environ[name]
        sas = config.get("sas", "").strip()
        if not sas:
            return None, "share_disabled"
        return BlobShares(sas, config.get("public_origin", "").strip()), None
    except (OSError, ValueError, UnicodeError, OverflowError):
        logging.error("Invalid private Blob sharing settings")
        return None, "share_config"


class LocalServer(ThreadingHTTPServer):
    request_queue_size = 64
    settings_path = None
    shares = None
    share_error = "share_disabled"


class ShareDownloads:
    def private_response(self, status, content_type, length):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
        self.end_headers()

    def send_json(self, status, payload, head_only=False):
        body = json.dumps(payload).encode("utf-8")
        self.private_response(status, "application/json; charset=utf-8", len(body))
        if not head_only:
            self.wfile.write(body)

    def send_shared_photo(self, head_only=False):
        match = re.fullmatch(r"/s/([A-Za-z0-9_-]{32})", self.path)
        if not match or self.server.shares is None:
            self.send_json(404, {"code": "link_unavailable"}, head_only)
            return
        try:
            link = self.server.shares.resolve(match[1])
            data = None if head_only else self.server.shares.download(link)
        except ShareError as error:
            self.send_json(error.status, {"code": error.code}, head_only)
            return
        self.private_response(200, link.media_type, link.size)
        if data is not None:
            self.wfile.write(data)


class PublicShareHandler(ShareDownloads, BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_shared_photo()

    def do_HEAD(self):
        self.send_shared_photo(head_only=True)

    def do_POST(self):
        self.send_json(405, {"code": "read_only"})

    def log_message(self, format, *args):
        # A share link is itself a bearer credential; never log public request URLs.
        pass


class LocalHandler(ShareDownloads, SimpleHTTPRequestHandler):
    fresh_asset = False

    def do_GET(self):
        self.serve_request()

    def do_HEAD(self):
        self.serve_request(head_only=True)

    def same_origin(self, require_origin=False):
        port = self.server.server_port
        hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        return host in hosts and (origin == f"http://{host}" or (origin is None and not require_origin))

    def serve_request(self, head_only=False):
        if not self.same_origin():
            self.send_error(403, "Local same-origin access only")
            return
        path = unquote(urlsplit(self.path).path).replace("\\", "/")
        if path.startswith("/s/"):
            self.send_shared_photo(head_only)
            return
        if path == "/api/share/status":
            shares = self.server.shares
            code = self.server.share_error
            if shares is not None:
                try:
                    shares.check_ready()
                except ShareError as error:
                    code = error.code
            self.send_json(200, {"available": code is None, "code": code,
                                 "localOnly": not (shares and shares.public_origin)}, head_only)
            return
        if any(part.startswith(".") for part in path.split("/") if part):
            self.send_error(404)
            return
        if path == "/local-config":
            try:
                settings = read_settings(self.server.settings_path) if self.server.settings_path else {}
            except (OSError, UnicodeError, ValueError) as error:
                logging.error("Cannot read local .env (%s)", type(error).__name__)
                self.send_error(500, "Cannot read local .env; check its format and permissions")
                return
            body = json.dumps(settings).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if not head_only:
                self.wfile.write(body)
            return
        self.fresh_asset = path in FRESH_KIOSK_PATHS or (
            path.startswith("/samples/") and path.lower().endswith((".jpg", ".jpeg", ".png"))
        )
        if self.fresh_asset:
            # A replacement file may preserve the original modification time.
            del self.headers["If-Modified-Since"]
        if head_only:
            super().do_HEAD()
        else:
            super().do_GET()

    def end_headers(self):
        if self.fresh_asset:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        if self.path != "/api/share":
            self.send_json(404, {"code": "not_found"})
            return
        if not self.same_origin(require_origin=True):
            self.send_json(403, {"code": "same_origin"})
            return
        shares = self.server.shares
        if shares is None:
            self.send_json(503, {"code": self.server.share_error})
            return
        media_type = self.headers.get("Content-Type", "")
        if media_type not in IMAGE_EXTENSIONS:
            self.send_json(415, {"code": "image_type"})
            return
        lengths = self.headers.get_all("Content-Length") or []
        if self.headers.get("Transfer-Encoding") is not None or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,10}", lengths[0]):
            self.send_json(400, {"code": "image_invalid"})
            return
        length = int(lengths[0])
        if not 0 < length <= MAX_IMAGE_BYTES:
            self.send_json(413, {"code": "image_size"})
            return
        self.connection.settimeout(15)
        try:
            image = self.rfile.read(length)
        except (TimeoutError, ConnectionError):
            self.send_json(400, {"code": "image_invalid"})
            return
        if len(image) != length:
            self.send_json(400, {"code": "image_invalid"})
            return
        try:
            token, link = shares.upload(image, media_type)
        except ShareError as error:
            self.send_json(error.status, {"code": error.code})
            return
        self.send_json(201, {
            "url": shares.link_url(token),
            "expires": datetime.fromtimestamp(link.expires, timezone.utc).isoformat(),
            "localOnly": not shares.public_origin,
        })

    def log_message(self, format, *args):
        path = unquote(getattr(self, "path", ""))
        if not path.startswith(("/s/", "/api/share")):
            super().log_message(format, *args)

    def list_directory(self, path):
        self.send_error(404)
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--share-port", type=int, default=8001,
                        help="Loopback port for the read-only server (when KIOSK_SHARE_PUBLIC_URL is set)")
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    shares, error = load_sharing(root / ".env", os.environ)
    handler = partial(LocalHandler, directory=str(root))
    with ExitStack() as stack:
        server = stack.enter_context(LocalServer(("127.0.0.1", args.port), handler))
        server.settings_path = root / ".env"
        server.shares, server.share_error = shares, error
        if shares and shares.public_origin:
            reader = stack.enter_context(LocalServer(("127.0.0.1", args.share_port), PublicShareHandler))
            reader.shares = shares
            thread = threading.Thread(target=reader.serve_forever, daemon=True)
            thread.start()
            stack.callback(thread.join)
            stack.callback(reader.shutdown)
            print(f"Read-only sharing upstream: http://127.0.0.1:{reader.server_port}/", flush=True)
        print(f"Kiosk: http://localhost:{server.server_port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nKiosk stopped.", flush=True)
