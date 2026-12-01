"""Private Blob uploads and short-lived kiosk download links."""

import http.client
import re
import secrets
import threading
import time
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4


MAX_IMAGE_BYTES = 8 * 1024 * 1024
LINK_LIFETIME = 15 * 60
IMAGE_EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}


class ShareError(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status
        self.code = code


def image_matches(data, media_type):
    if media_type == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if media_type == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if media_type == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False


def utc_timestamp(value):
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        raise ValueError("SAS time must specify a timezone")
    return dt.timestamp()


def public_share_origin(value):
    if not value:
        return ""
    parsed = urlsplit(value)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.path not in ("", "/")
            or "?" in value or "#" in value or not re.fullmatch(r"[a-z0-9.-]+(?::[0-9]+)?", parsed.netloc, re.I)
            or parsed.port == 0):
        raise ValueError("Sharing requires an HTTPS origin")
    return f"https://{parsed.netloc}"


@dataclass(frozen=True)
class ShareLink:
    filename: str
    media_type: str
    size: int
    expires: int


class BlobShares:
    def __init__(self, sas, public_origin=""):
        if not re.fullmatch(r"[!-~]{1,4096}", sas):
            raise ValueError("Invalid SAS URL characters")
        url = urlsplit(sas)
        container = url.path.removesuffix("/")
        if (url.scheme != "https" or not re.fullmatch(r"[a-z0-9]{3,24}\.blob\.core\.windows\.net", url.netloc)
                or not re.fullmatch(r"/[a-z0-9](?:[a-z0-9]|-(?!-)){1,61}[a-z0-9]", container)
                or "#" in sas):
            raise ValueError("Expected an Azure Blob container SAS URL")
        query = parse_qs(url.query, keep_blank_values=True, strict_parsing=True, max_num_fields=32)
        if any(len(values) != 1 for values in query.values()):
            raise ValueError("Duplicate SAS parameters")
        fields = {name: values[0] for name, values in query.items()}
        if (fields.get("sr") != "c" or fields.get("spr") != "https" or fields.get("sp") not in ("rc", "rw", "rcw")
                or not fields.get("sig") or not fields.get("sv") or {"si", "ss", "srt"} & fields.keys()):
            raise ValueError("Expected an HTTPS-only container SAS with Read and Create or Write")

        self.host = url.netloc
        self._container = container
        self._query = url.query
        self._expiry = utc_timestamp(fields.get("se", ""))
        self._start = utc_timestamp(fields["st"]) if fields.get("st") else 0
        self.public_origin = public_share_origin(public_origin)
        self._links = {}
        self._lock = threading.Lock()
        self._requests = threading.BoundedSemaphore(4)

    def check_ready(self):
        if not self._start <= time.time() < self._expiry:
            raise ShareError(503, "storage_sas_time")

    def link_url(self, token):
        return f"{self.public_origin}/s/{token}"

    def upload(self, image, media_type):
        self.check_ready()
        if media_type not in IMAGE_EXTENSIONS or not image_matches(image, media_type):
            raise ShareError(415, "image_type")
        if len(image) > MAX_IMAGE_BYTES:
            raise ShareError(413, "image_size")
        token = secrets.token_urlsafe(24)
        now = time.time()
        link = ShareLink(f"{uuid4().hex}.{IMAGE_EXTENSIONS[media_type]}", media_type, len(image),
                         int(min(now + LINK_LIFETIME, self._expiry)))
        if link.expires <= now:
            raise ShareError(503, "storage_sas_time")
        with self._lock:
            self._links = {key: value for key, value in self._links.items() if value.expires > now}
            if len(self._links) >= 1024:
                raise ShareError(503, "share_busy")
            self._links[token] = link
        try:
            self._exchange("PUT", link, image)
        except ShareError:
            with self._lock:
                self._links.pop(token, None)
            raise
        return token, link

    def resolve(self, token):
        with self._lock:
            link = self._links.get(token)
            if link is not None and link.expires <= time.time():
                self._links.pop(token)
                link = None
        if link is None:
            raise ShareError(404, "link_unavailable")
        return link

    def download(self, link):
        self.check_ready()
        return self._exchange("GET", link)

    def _exchange(self, method, link, image=None):
        if not self._requests.acquire(blocking=False):
            raise ShareError(503, "share_busy")
        try:
            conn = http.client.HTTPSConnection(self.host, timeout=12)
            try:
                headers = {}
                if method == "PUT":
                    headers = {"Content-Type": link.media_type, "x-ms-blob-type": "BlockBlob",
                               "x-ms-blob-cache-control": "private, no-store", "If-None-Match": "*"}
                conn.request(method, f"{self._container}/{link.filename}?{self._query}", body=image, headers=headers)
                response = conn.getresponse()
                if response.status == 403:
                    codes = {"AuthorizationPermissionMismatch": "storage_permissions",
                             "AuthenticationFailed": "storage_auth",
                             "AuthorizationFailure": "storage_network",
                             "AuthorizationSourceIPMismatch": "storage_network"}
                    raise ShareError(502, codes.get(response.getheader("x-ms-error-code"), "storage_denied"))
                if response.status == 404:
                    raise ShareError(404 if method == "GET" else 502,
                                     "link_unavailable" if method == "GET" else "storage_container")
                if method == "PUT" and response.status == 201:
                    return None
                if method == "GET" and response.status == 200:
                    data = response.read(link.size + 1)
                    if len(data) == link.size and image_matches(data, link.media_type):
                        return data
                raise ShareError(502, "storage_response")
            finally:
                conn.close()
        except (OSError, http.client.HTTPException):
            raise ShareError(502, "storage_network") from None
        finally:
            self._requests.release()
