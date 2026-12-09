"""Yıldız Arena — Katman 1 isim denetimi (yerel kural + liste), Python eşi.

JS referansı `arena/moderation/normalize.js`; sözleşme `arena/API.md` §2–§3.
İki uygulama `arena/moderation/test-vectors.json` vakalarını birebir geçer.
Ağ çağrısı yapmaz ve gizli değer içermez.
"""

import json
import re
import unicodedata
from pathlib import Path

MESSAGES = {
    "blocked": "Bu isim tabloya uygun değil. Başka bir isim dener misin?",
    "reserved": "Bu isim ayrılmış. Lütfen kendi ismini yaz.",
    "min": "En az 2 karakter.",
    "max": "En fazla 12 karakter.",
    "chars": "Yalnızca harf, rakam ve tek boşluk kullanabilirsin.",
    "spaces": "En fazla 2 boşluk kullanabilirsin.",
}

FOLD = {"ı": "i", "ğ": "g", "ü": "u", "ş": "s", "ö": "o", "ç": "c", "â": "a", "î": "i", "û": "u"}
LEET = {"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b",
        "@": "a", "$": "s", "!": "i", "|": "i", "€": "e"}

# JS'deki `\s` ve `String.prototype.trim()` ile aynı küme (WhiteSpace + LineTerminator).
# Python'un `str.strip()` / `\s` kümesi farklıdır (U+0085, U+001C–U+001F var; U+FEFF yok).
JS_SPACE = ("\t\n\v\f\r \u00a0\u1680" + "".join(chr(c) for c in range(0x2000, 0x200B))
            + "\u2028\u2029\u202f\u205f\u3000\ufeff")
_SPACE_RUN = re.compile("[" + re.escape(JS_SPACE) + "]+")
_NOT_ALNUM = re.compile("[^a-z0-9]")
_REPEAT = re.compile(r"(.)\1+")
_NAME_RE = re.compile("[A-ZÇĞİÖŞÜ0-9]+(?: [A-ZÇĞİÖŞÜ0-9]+)*")

DEFAULT_LIMITS = {"min": 2, "max": 12, "maxSpaces": 2}


def _text(raw):
    if raw is None:
        return ""
    return raw if isinstance(raw, str) else str(raw)


def tr_lower(text):
    return text.replace("İ", "i").replace("I", "ı").lower()


def tr_upper(text):
    return text.replace("i", "İ").replace("ı", "I").upper()


def display_name(raw):
    """NFC → kırp → boşlukları teke indir → tr-TR büyük harf."""
    text = unicodedata.normalize("NFC", _text(raw)).strip(JS_SPACE)
    return tr_upper(_SPACE_RUN.sub(" ", text))


def format_check(display, limits=None):
    """Biçim denetimi (karar K-41): boşluklar hariç 2–12 karakter, en fazla 2 boşluk.

    Geçerliyse None, değilse 'min' | 'max' | 'chars' | 'spaces'.
    """
    limits = {**DEFAULT_LIMITS, **(limits or {})}
    length = len(display.replace(" ", ""))
    if length < limits["min"]:
        return "min"
    if length > limits["max"]:
        return "max"
    if not _NAME_RE.fullmatch(display):
        return "chars"
    if display.count(" ") > limits["maxSpaces"]:
        return "spaces"
    return None


def _fold(text):
    return "".join(FOLD.get(ch, ch) for ch in text if ch != "\u0307")


def _variant(base, leet):
    mapped = "".join(LEET.get(ch, ch) for ch in base) if leet else base
    whole = _SPACE_RUN.sub(" ", mapped).strip(JS_SPACE)
    tokens = [token for token in (_NOT_ALNUM.sub("", part) for part in whole.split(" ")) if token]
    joined = _NOT_ALNUM.sub("", whole)
    collapsed = _REPEAT.sub(r"\1", joined)
    return {"whole": whole, "tokens": tokens, "joined": joined, "collapsed": collapsed}


def normalize_name(raw):
    """tr-TR küçük harf → ASCII katlama → `plain` ve `leet` varyantları."""
    base = _fold(tr_lower(unicodedata.normalize("NFC", _text(raw))))
    return {"plain": _variant(base, False), "leet": _variant(base, True)}


class CompiledList:
    __slots__ = ("allow", "reserved", "substring", "token")

    def __init__(self, allow, reserved, substring, token):
        self.allow = allow
        self.reserved = reserved
        self.substring = substring
        self.token = token


def compile_list(data):
    """Liste öğelerini isimle aynı işlemlerden geçirir (`plain` varyantı)."""
    def plain(entry):
        return normalize_name(entry)["plain"]

    reserved = set()
    for entry in data.get("reserved", []):
        variant = plain(entry)
        reserved.update((variant["whole"], variant["joined"]))
    substring = []
    for entry in data.get("substring", []):
        collapsed = plain(entry)["collapsed"]
        if collapsed and collapsed not in substring:
            substring.append(collapsed)
    return CompiledList(
        allow={plain(e)["whole"] for e in data.get("allowlist", [])} - {""},
        reserved=reserved - {""},
        substring=tuple(substring),
        token={plain(e)["joined"] for e in data.get("tokenExact", [])} - {""},
    )


def load_list(path):
    with Path(path).open(encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, dict):
        raise ValueError("Blocklist must be a JSON object")
    for field in ("substring", "tokenExact", "reserved", "allowlist"):
        values = data.get(field, [])
        if not isinstance(values, list) or not all(isinstance(v, str) for v in values):
            raise ValueError(f"Blocklist field {field} must be a list of strings")
    return data


def check_local(raw, compiled, limits=None):
    """Katman 1 kararı. Sıra: allowlist → reserved → substring → tokenExact → biçim."""
    normalized = normalize_name(raw)
    variants = (normalized["plain"], normalized["leet"])
    name = display_name(raw)
    key = normalized["plain"]["whole"]
    allowlisted = key in compiled.allow
    if not allowlisted:
        if any(v["whole"] in compiled.reserved or v["joined"] in compiled.reserved for v in variants):
            return {"code": "reserved", "name": name, "key": key}
        if any(entry in v["collapsed"] for v in variants for entry in compiled.substring):
            return {"code": "blocked", "name": name, "key": key}
        if any(any(t in compiled.token for t in v["tokens"]) or v["joined"] in compiled.token
               or v["collapsed"] in compiled.token for v in variants):
            return {"code": "blocked", "name": name, "key": key}
    reason = format_check(name, limits)
    if reason:
        return {"code": "format", "name": name, "key": key, "reason": reason}
    return {"code": "ok", "name": name, "key": key, "allowlisted": allowlisted}


def message_for(code, reason=None):
    if code == "format":
        return MESSAGES.get(reason or "", MESSAGES["chars"])
    return MESSAGES.get(code, "")
