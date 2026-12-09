"""Test yardımcıları. Gizli değerler yalnız çalışma anında üretilir (DLP kuralı); dosyalar tempfile'da."""

import json
import logging
import secrets
import shutil
import tempfile
import threading
import unittest
import uuid
from pathlib import Path

from arena.server.adapter import create_app

REPO = Path(__file__).resolve().parents[3]
# Test çıktısında uyarı gürültüsü olmasın; assertLogs kendi işleyicisini ayrıca ekler.
logging.getLogger("arena.server").addHandler(logging.NullHandler())
CS_ENDPOINT = "https://cs.example.test"
FD_ENDPOINT = "https://fd.example.test"
CATEGORIES = ("Hate", "Sexual", "Violence", "SelfHarm")


class FakeClock:
    def __init__(self, wall=1796212345.0, mono=5000.0):
        self.wall = float(wall)
        self.mono = float(mono)

    def time(self):
        return self.wall

    def monotonic(self):
        return self.mono

    def advance(self, seconds):
        self.wall += seconds
        self.mono += seconds


class Call:
    def __init__(self, method, url, headers, body, timeout):
        self.method, self.url, self.headers, self.body, self.timeout = method, url, headers, body, timeout

    def json(self):
        return json.loads(self.body.decode("utf-8"))


class FakeTransport:
    """URL parçasına göre yönlendiren sahte taşıyıcı; her çağrıyı kaydeder."""

    def __init__(self, routes=None):
        self.calls = []
        self.routes = dict(routes or {})
        self._lock = threading.Lock()

    def __call__(self, method, url, headers, body, timeout):
        call = Call(method, url, dict(headers), body, timeout)
        with self._lock:
            self.calls.append(call)
        for needle, handler in self.routes.items():
            if needle in url:
                result = handler(call) if callable(handler) else handler
                if isinstance(result, BaseException):
                    raise result
                return result
        raise AssertionError("beklenmeyen istek")

    def to(self, needle):
        return [c for c in self.calls if needle in c.url]


def json_response(payload, status=200):
    return status, {"Content-Type": "application/json"}, json.dumps(payload).encode("utf-8")


def cs_response(severity=0, blocklist=False):
    return json_response({
        "categoriesAnalysis": [{"category": c, "severity": severity} for c in CATEGORIES],
        "blocklistsMatch": [{"blocklistName": "arena-names", "blocklistItemId": "x", "blocklistItemText": "x"}]
        if blocklist else []})


def foundry_response(allowed=True, reason="", content=None):
    text = content if content is not None else json.dumps({"allowed": allowed, "reason": reason})
    return json_response({"choices": [{"index": 0, "message": {"role": "assistant", "content": text}}]})


def moderation_env():
    return {"CONTENT_SAFETY_ENDPOINT": CS_ENDPOINT, "CONTENT_SAFETY_KEY": secrets.token_hex(16),
            "FOUNDRY_ENDPOINT": FD_ENDPOINT, "FOUNDRY_API_KEY": secrets.token_hex(16),
            "ARENA_MODERATION_DEPLOYMENT": "arena-mod-mini"}


def merge(base, override):
    result = dict(base)
    for key, value in override.items():
        result[key] = merge(result[key], value) if isinstance(value, dict) and isinstance(result.get(key), dict) \
            else value
    return result


def player():
    return str(uuid.uuid4())


class ArenaCase(unittest.TestCase):
    """Her test için geçici bir kök (config + blocklist kopyası) ve veri klasörü."""

    def make_root(self, config=None):
        root = Path(tempfile.mkdtemp(prefix="arena-test-"))
        self.addCleanup(shutil.rmtree, root, True)
        (root / "arena" / "moderation").mkdir(parents=True)
        data = json.loads((REPO / "arena" / "arena.config.json").read_text(encoding="utf-8"))
        data["arena"] = merge(data["arena"], config or {})
        (root / "arena" / "arena.config.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        shutil.copy(REPO / "arena" / "moderation" / "name-blocklist.tr-en.json",
                    root / "arena" / "moderation" / "name-blocklist.tr-en.json")
        return root

    def make_app(self, env=None, config=None, transport=None, clock=None, root=None):
        root = root or self.make_root(config)
        self.root = root
        self.clock = clock or FakeClock()
        environ = {"ARENA_DATA_DIR": str(root / "data"), "ARENA_NAME_TOKEN_SECRET": secrets.token_urlsafe(32),
                   **(env or {})}
        self.environ = environ
        self.app = create_app(root, environ, transport=transport, clock=self.clock)
        self.pin = self.app.settings.admin_pin
        return self.app

    def call(self, method, path, body=None, headers=None, query=None, raw=None):
        payload = raw if raw is not None else (b"" if body is None else json.dumps(body).encode("utf-8"))
        request_headers = {"Content-Type": "application/json", **(headers or {})}
        status, response_headers, data = self.app.dispatch(method, path, query, request_headers, payload)
        if data and response_headers["Content-Type"].startswith("application/json"):
            return status, response_headers, json.loads(data.decode("utf-8"))
        return status, response_headers, data

    def post(self, path, body=None, **kwargs):
        return self.call("POST", "/api/arena/" + path, body, **kwargs)

    def get(self, path, query=None):
        return self.call("GET", "/api/arena/" + path, query=query)

    def admin(self, action, body=None, pin=None):
        return self.post("admin/" + action, body or {}, headers={"x-arena-admin-pin": self.pin if pin is None else pin})

    def token_for(self, name):
        status, _, data = self.post("moderate-name", {"name": name})
        self.assertEqual(status, 200)
        self.assertTrue(data["allowed"], data)
        return data["nameToken"]

    def start(self, name="MİRSAT", game="_test", player_id=None, mascot="gunes", token=None, expect=201):
        token = token if token is not None else self.token_for(name)
        body = {"gameId": game, "playerId": player_id or player(), "name": name, "mascotId": mascot,
                "nameToken": token}
        status, _, data = self.post("runs/start", body)
        self.assertEqual(status, expect, data)
        return data

    def play(self, score, duration_ms=10000, tie=0, name="MİRSAT", game="_test", player_id=None, stats=None):
        run = self.start(name=name, game=game, player_id=player_id)
        self.clock.advance(duration_ms / 1000)
        status, _, data = self.post("runs/finish", {"runId": run["runId"], "score": score, "tieBreaker": tie,
                                                    "durationMs": duration_ms, "stats": stats or {}})
        self.assertEqual(status, 200, data)
        return data
