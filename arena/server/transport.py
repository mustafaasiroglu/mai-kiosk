"""Dış HTTP çağrıları için tek taşıyıcı arayüzü.

transport(method, url, headers, body_bytes, timeout_sec) -> (status, headers_dict, body_bytes)

Testler sahte taşıyıcı enjekte eder. Zaman aşımı `TransportTimeout` (TimeoutError alt sınıfı),
diğer ağ hataları `TransportError` olarak yükselir. Yönlendirmeler izlenmez (anahtarlar başka
sunucuya taşınmaz); 3xx yanıtları olduğu gibi döner.
"""

import http.client
import socket
import urllib.error
import urllib.request

MAX_RESPONSE_BYTES = 8 * 1024 * 1024


class TransportError(Exception):
    pass


class TransportTimeout(TransportError, TimeoutError):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _is_timeout(error):
    return isinstance(error, (TimeoutError, socket.timeout)) or (
        isinstance(error, urllib.error.URLError) and isinstance(error.reason, (TimeoutError, socket.timeout)))


def urllib_transport(method, url, headers, body, timeout):
    request = urllib.request.Request(url, data=body, headers=dict(headers or {}), method=method)
    try:
        with _opener.open(request, timeout=max(0.05, float(timeout))) as response:
            return response.status, dict(response.headers.items()), response.read(MAX_RESPONSE_BYTES)
    except urllib.error.HTTPError as error:
        try:
            data = error.read(MAX_RESPONSE_BYTES)
        except (OSError, http.client.HTTPException):
            data = b""
        return error.code, dict(error.headers.items()) if error.headers else {}, data
    except Exception as error:  # noqa: BLE001 - ağ katmanı her türlü hatayı tek tipe indirger
        if _is_timeout(error):
            raise TransportTimeout("timeout") from None
        raise TransportError(type(error).__name__) from None


def lower_headers(headers):
    return {str(k).lower(): v for k, v in (headers or {}).items()}
