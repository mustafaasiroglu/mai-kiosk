"""İsim jetonu (API.md §5, karar K-31).

nameToken = "v1." + expiresAt + "." + moderation + "." + base64url(HMAC_SHA256(secret,
            displayName + "|" + expiresAt + "|" + moderation))
"""

import base64
import hashlib
import hmac
import re

LEVELS = ("full", "partial", "local")
_TOKEN = re.compile(r"v1\.([0-9]{1,12})\.(full|partial|local)\.([A-Za-z0-9_-]{43})")


def _signature(secret, display_name, expires_at, moderation):
    message = f"{display_name}|{expires_at}|{moderation}".encode("utf-8", "surrogatepass")
    digest = hmac.new(secret, message, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def make_token(secret, display_name, moderation, now_sec, ttl_sec):
    """(nameToken, expiresAt) döndürür; expiresAt Unix saniyesi (tamsayı)."""
    if moderation not in LEVELS:
        raise ValueError("unknown moderation level")
    expires_at = int(now_sec) + int(ttl_sec)
    signature = _signature(secret, display_name, expires_at, moderation)
    return f"v1.{expires_at}.{moderation}.{signature}", expires_at


def verify_token(secret, token, display_name, now_sec):
    """Geçerliyse moderasyon düzeyini, değilse None döndürür (biçim, süre, düzey, imza)."""
    if not isinstance(token, str) or not isinstance(display_name, str) or len(token) > 128:
        return None
    match = _TOKEN.fullmatch(token)
    if not match:
        return None
    expires_at, moderation, signature = int(match[1]), match[2], match[3]
    if expires_at <= now_sec:
        return None
    expected = _signature(secret, display_name, expires_at, moderation)
    if not hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii")):
        return None
    return moderation
