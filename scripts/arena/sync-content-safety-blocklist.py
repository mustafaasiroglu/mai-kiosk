#!/usr/bin/env python3
"""Katman 1 listesinden Azure AI Content Safety metin blocklist'ini kurar/günceller (idempotent).

Kullanım (repo kökünden):
    python3 scripts/arena/sync-content-safety-blocklist.py [--name arena-names] [--dry-run]

1. PATCH {CONTENT_SAFETY_ENDPOINT}/contentsafety/text/blocklists/{ad}?api-version=2024-09-01
2. Mevcut öğeler listelenir; yalnız eksik olanlar
   POST .../blocklists/{ad}:addOrUpdateBlocklistItems?api-version=2024-09-01 ile (istek başına ≤ 100) eklenir.
Öğeler varsayılan olarak `arena/moderation/name-blocklist.tr-en.json` içindeki `substring` (≥ 4 harfli kök) öğeleridir.
Kısa `tokenExact` öğeleri (am, mal, sik …) Content Safety'de alt dize olarak eşleşirse AMİNE, KEMAL, IŞIK gibi temiz
isimleri reddedebileceği için yalnız `--include-short` ile eklenir (karar K-44). ARENA_CS_BLOCKLIST'i açmadan önce
yönetim panelindeki moderasyon testiyle 06 §D'deki kabul isimlerini deneyin.
CONTENT_SAFETY_ENDPOINT ve CONTENT_SAFETY_KEY `.env`'den ya da ortamdan okunur; anahtar asla yazdırılmaz.
"""

import argparse
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from arena.server.config import https_endpoint, resolve_env  # noqa: E402
from arena.server.normalize import load_list  # noqa: E402
from arena.server.transport import TransportError, urllib_transport  # noqa: E402

API_VERSION = "2024-09-01"
DEFAULT_NAME = "arena-names"
BATCH_SIZE = 100
TIMEOUT_SEC = 15
MAX_PAGES = 100


class SyncError(Exception):
    pass


def blocklist_items(data, include_short=False):
    """`substring` (+ istenirse `tokenExact`) öğeleri, büyük/küçük harf duyarsız tekilleştirilmiş."""
    items, seen = [], set()
    for field in ("substring", "tokenExact") if include_short else ("substring",):
        for text in data.get(field, []):
            text = text.strip()
            if not text or len(text) > 128 or text.lower() in seen:
                continue
            seen.add(text.lower())
            items.append({"description": f"Yildiz Arena Katman 1 ({field})", "text": text})
    return items


def batches(items, size=BATCH_SIZE):
    return [items[i:i + size] for i in range(0, len(items), size)]


class Client:
    def __init__(self, endpoint, key, transport):
        self.endpoint = endpoint
        self.key = key
        self.transport = transport

    def call(self, method, url, body=None):
        headers = {"Ocp-Apim-Subscription-Key": self.key, "Accept": "application/json"}
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        try:
            status, _, payload = self.transport(method, url, headers, data, TIMEOUT_SEC)
        except TransportError as error:
            raise SyncError(f"{method} isteği ağ hatasıyla düştü ({type(error).__name__})") from None
        return status, payload or b""

    def same_origin(self, url):
        a, b = urlsplit(url), urlsplit(self.endpoint)
        return (a.scheme, a.netloc) == (b.scheme, b.netloc)

    def existing_texts(self, list_url):
        """Listedeki öğe metinleri (küçük harf); listelenemezse None."""
        texts, url = set(), f"{list_url}/blocklistItems?api-version={API_VERSION}&maxpagesize=1000"
        for _ in range(MAX_PAGES):
            status, payload = self.call("GET", url)
            if status != 200:
                return None
            try:
                data = json.loads(payload.decode("utf-8"))
                values = data.get("value", [])
                texts.update(str(item.get("text", "")).lower() for item in values if isinstance(item, dict))
                next_link = data.get("nextLink")
            except (ValueError, AttributeError, UnicodeError):
                return None
            if not next_link:
                return texts
            url = urljoin(self.endpoint + "/", next_link)
            if not self.same_origin(url):
                return None
        return None


def run(name, dry_run, endpoint, key, items, transport, out):
    list_path = f"/contentsafety/text/blocklists/{quote(name, safe='')}"
    shown = endpoint or "<CONTENT_SAFETY_ENDPOINT>"
    if dry_run:
        print("Kuru çalıştırma — ağ isteği yapılmadı.", file=out)
        print(f"  PATCH {shown}{list_path}?api-version={API_VERSION}", file=out)
        print(f"  GET   {shown}{list_path}/blocklistItems?api-version={API_VERSION} (eksikleri bulmak için)", file=out)
        for index, chunk in enumerate(batches(items), 1):
            print(f"  POST  {shown}{list_path}:addOrUpdateBlocklistItems?api-version={API_VERSION} "
                  f"— istek {index}: {len(chunk)} öğe", file=out)
        print(f"Toplam {len(items)} öğe (en çok {BATCH_SIZE} öğe/istek).", file=out)
        return
    if not endpoint or not key:
        raise SyncError("CONTENT_SAFETY_ENDPOINT (HTTPS) ve CONTENT_SAFETY_KEY gerekli (.env ya da ortam).")
    client = Client(endpoint, key, transport)
    list_url = endpoint + list_path
    status, _ = client.call("PATCH", f"{list_url}?api-version={API_VERSION}",
                            {"description": "Yildiz Arena isim moderasyonu (Katman 1 listesinden)"})
    if status not in (200, 201):
        raise SyncError(f"Blocklist oluşturulamadı (HTTP {status}).")
    print(f"Blocklist '{name}' hazır (HTTP {status}).", file=out)
    existing = client.existing_texts(list_url)
    if existing is None:
        print("Mevcut öğeler listelenemedi; tüm öğeler addOrUpdate ile gönderilecek.", file=out)
        existing = set()
    missing = [item for item in items if item["text"].lower() not in existing]
    for index, chunk in enumerate(batches(missing), 1):
        status, _ = client.call("POST", f"{list_url}:addOrUpdateBlocklistItems?api-version={API_VERSION}",
                                {"blocklistItems": chunk})
        if status != 200:
            raise SyncError(f"Öğeler eklenemedi (istek {index}, HTTP {status}).")
    print(f"{len(items) - len(missing)} öğe zaten vardı, {len(missing)} öğe eklendi/güncellendi.", file=out)


def main(argv=None, environ=None, transport=None, out=None):
    out = out or sys.stdout
    parser = argparse.ArgumentParser(description="Yıldız Arena Content Safety blocklist senkronu")
    parser.add_argument("--name", default=DEFAULT_NAME, help=f"Blocklist adı (varsayılan {DEFAULT_NAME})")
    parser.add_argument("--dry-run", action="store_true", help="Ağ isteği yapmadan planı yazdır")
    parser.add_argument("--env-file", default=str(ROOT / ".env"), help="Okunacak .env dosyası")
    parser.add_argument("--blocklist", default=str(ROOT / "arena" / "moderation" / "name-blocklist.tr-en.json"))
    parser.add_argument("--include-short", action="store_true",
                        help="Kısa tokenExact öğelerini de ekle (alt dize eşleşmesi temiz isimleri reddedebilir)")
    args = parser.parse_args(argv)
    if not re.fullmatch(r"[A-Za-z0-9_.~-]{1,64}", args.name):
        print("Hata: --name yalnız harf, rakam ve . _ ~ - içerebilir (en çok 64).", file=out)
        return 2
    env = resolve_env(Path(args.env_file), os.environ if environ is None else environ)
    endpoint = https_endpoint(env["CONTENT_SAFETY_ENDPOINT"])
    try:
        items = blocklist_items(load_list(args.blocklist), include_short=args.include_short)
        run(args.name, args.dry_run, endpoint, env["CONTENT_SAFETY_KEY"], items, transport or urllib_transport, out)
    except (OSError, ValueError) as error:
        print(f"Hata: Katman 1 listesi okunamadı ({type(error).__name__}).", file=out)
        return 1
    except SyncError as error:
        print(f"Hata: {error}", file=out)
        return 1
    print(f"Hatırlatma: sunucunun bu listeyi kullanması için .env dosyasında ARENA_CS_BLOCKLIST={args.name} "
          "ayarlayın ve sunucuyu yeniden başlatın.", file=out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
