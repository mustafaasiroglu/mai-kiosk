"""Gerçek `local_server.LocalServer` üzerinden uçtan uca denetimler (rastgele port, iş parçacığı)."""

import http.client
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import unittest
from functools import partial
from unittest import mock

import local_server
from arena.server import load_arena
from arena.server.config import ENV_NAMES
from arena.server.tests.helpers import REPO, ArenaCase, player


class LocalServerIntegrationTests(ArenaCase):
    def setUp(self):
        self.root = self.make_root()
        self.secret_values = {"ARENA_NAME_TOKEN_SECRET": secrets.token_urlsafe(32),
                              "CONTENT_SAFETY_KEY": secrets.token_hex(16)}
        env_lines = ["FOUNDRY_ENDPOINT=https://kiosk.example.test", "FOUNDRY_IMAGE_DEPLOYMENT=gorsel"]
        (self.root / ".env").write_text("\n".join(env_lines) + "\n", encoding="utf-8")
        patcher = mock.patch.object(local_server.LocalHandler, "log_message", lambda *args: None)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.server = self.serve(load_arena(self.root, {**self.secret_values, "ARENA_DATA_DIR": str(self.root / "data")}))
        self.pin = self.server.arena.settings.admin_pin

    def serve(self, arena, pages_origin=""):
        handler = local_server.PublicArenaHandler if pages_origin else partial(local_server.LocalHandler, directory=str(REPO))
        server = local_server.LocalServer(("127.0.0.1", 0), handler)
        server.settings_path = self.root / ".env"
        server.shares, server.share_error = None, "share_disabled"
        server.arena = arena
        server.arena_pages_origin = pages_origin
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 5)
        self.addCleanup(server.shutdown)
        return server

    def request(self, method, path, body=None, headers=None, server=None, raw=None):
        port = (server or self.server).server_port
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        self.addCleanup(connection.close)
        data = raw if raw is not None else (None if body is None else json.dumps(body).encode("utf-8"))
        all_headers = {"Content-Type": "application/json"} if data is not None else {}
        all_headers.update(headers or {})
        connection.request(method, path, body=data, headers=all_headers)
        response = connection.getresponse()
        payload = response.read()
        return response.status, {k.lower(): v for k, v in response.getheaders()}, payload

    def origin(self):
        return {"Origin": f"http://127.0.0.1:{self.server.server_port}"}

    def test_config_over_http(self):
        status, headers, payload = self.request("GET", "/api/arena/config")
        self.assertEqual(status, 200)
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertEqual(headers["x-content-type-options"], "nosniff")
        data = json.loads(payload)
        self.assertTrue(data["ok"])
        self.assertEqual(data["store"], "file")
        self.assertEqual(data["moderation"]["contentSafety"], "missing")
        for value in self.secret_values.values():
            self.assertNotIn(value.encode(), payload)
        status, headers, payload = self.request("HEAD", "/api/arena/config")
        self.assertEqual((status, payload), (200, b""))
        self.assertGreater(int(headers["content-length"]), 0)

    def test_foreign_host_is_rejected(self):
        status, _, _ = self.request("GET", "/api/arena/config", headers={"Host": "evil.example:80"})
        self.assertEqual(status, 403)
        status, _, _ = self.request("POST", "/api/arena/moderate-name", raw=b"",
                                    headers={"Host": "evil.example:80", "Origin": "http://evil.example:80"})
        self.assertEqual(status, 403)

    def test_post_requires_same_origin(self):
        status, _, payload = self.request("POST", "/api/arena/moderate-name", raw=b"")
        self.assertEqual((status, json.loads(payload)), (403, {"code": "same_origin"}))
        status, _, _ = self.request("POST", "/api/arena/moderate-name", raw=b"",
                                    headers={"Origin": "http://localhost:1"})
        self.assertEqual(status, 403)
        status, _, payload = self.request("POST", "/api/arena/moderate-name", {"name": "kemal"}, headers=self.origin())
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload)["name"], "KEMAL")

    def test_local_config_has_no_arena_values(self):
        status, _, payload = self.request("GET", "/local-config")
        self.assertEqual(status, 200)
        data = json.loads(payload)
        self.assertEqual(data, {"endpoint": "https://kiosk.example.test", "imageModel": "gorsel"})
        for value in self.secret_values.values():
            self.assertNotIn(value.encode(), payload)
        self.assertNotIn(b"ARENA", payload.upper())

    def test_unknown_arena_paths(self):
        for method in ("GET", "POST"):
            status, _, payload = self.request(method, "/api/arena/bilinmeyen", {} if method == "POST" else None,
                                              headers=self.origin())
            self.assertEqual((status, json.loads(payload)["error"]), (404, "not_found"))
        status, _, payload = self.request("GET", "/api/arena/../.env")
        self.assertIn(status, (403, 404))
        self.assertNotIn(self.pin.encode(), payload)

    def test_body_framing_rules(self):
        status, _, payload = self.request("POST", "/api/arena/moderate-name", raw=b"",
                                          headers={**self.origin(), "Transfer-Encoding": "chunked"})
        self.assertEqual((status, json.loads(payload)["error"]), (400, "bad_request"))
        big = json.dumps({"name": "x" * 17000}).encode()
        status, _, payload = self.request("POST", "/api/arena/moderate-name", raw=big, headers=self.origin())
        self.assertEqual((status, json.loads(payload)["error"]), (413, "too_large"))
        port = self.server.server_port
        with socket.create_connection(("127.0.0.1", port), timeout=10) as sock:
            sock.sendall(b"POST /api/arena/moderate-name HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
                         b"Origin: http://127.0.0.1:%d\r\nContent-Type: application/json\r\n"
                         b"Content-Length: 0\r\nContent-Length: 0\r\n\r\n" % (port, port))
            reply = sock.recv(65536)
        self.assertTrue(reply.startswith(b"HTTP/1.0 400"), reply[:40])

    def test_full_flow_over_http(self):
        status, _, payload = self.request("POST", "/api/arena/moderate-name", {"name": "ışık"}, headers=self.origin())
        moderation = json.loads(payload)
        self.assertEqual((moderation["name"], moderation["moderation"]), ("IŞIK", "local"))
        me = player()
        status, _, payload = self.request("POST", "/api/arena/runs/start", {
            "gameId": "_test", "playerId": me, "name": "IŞIK", "mascotId": "tac",
            "nameToken": moderation["nameToken"]}, headers=self.origin())
        self.assertEqual(status, 201)
        run = json.loads(payload)
        app = self.server.arena
        with mock.patch.object(app.clock, "monotonic", return_value=time.monotonic() + 10):
            status, _, payload = self.request("POST", "/api/arena/runs/finish", {
                "runId": run["runId"], "score": 25, "tieBreaker": 0, "durationMs": 10000, "stats": {"taps": 25}},
                headers=self.origin())
        self.assertEqual(status, 200, payload)
        self.assertTrue(json.loads(payload)["isNewRecord"])
        status, _, payload = self.request("GET", f"/api/arena/leaderboard/_test?scope=today&playerId={me}")
        board = json.loads(payload)
        self.assertEqual((board["total"], board["player"]["rank"]), (1, 1))
        status, _, payload = self.request("POST", "/api/arena/admin/export", {},
                                          headers={**self.origin(), "x-arena-admin-pin": self.pin})
        self.assertEqual(status, 200)
        self.assertTrue(payload.startswith(b"\xef\xbb\xbf"))
        self.assertIn("IŞIK".encode("utf-8"), payload)

    def test_without_arena_package_state(self):
        server = self.serve(None)
        status, _, payload = self.request("GET", "/api/arena/config", server=server)
        self.assertEqual((status, json.loads(payload)), (404, {"code": "not_found"}))
        status, _, payload = self.request("POST", "/api/arena/moderate-name", {"name": "KEMAL"}, server=server,
                                          headers={"Origin": f"http://127.0.0.1:{server.server_port}"})
        self.assertEqual((status, json.loads(payload)), (404, {"code": "not_found"}))

    def test_pages_origin_can_record_scores_but_cannot_administer_or_read_files(self):
        origin = "https://kiosk.example.test"
        app = self.server.arena
        public = self.serve(app, pages_origin=origin)

        def visit(method, route, body=None, headers=None, requesting_origin=origin):
            return self.request(method, "/api/arena/" + route, body,
                                {"Origin": requesting_origin, **(headers or {})}, server=public)

        preflight = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"}
        status, headers, response = visit("OPTIONS", "runs/start", headers=preflight)
        self.assertEqual((status, response), (204, b""))
        self.assertEqual(headers["access-control-allow-origin"], origin)
        self.assertEqual(headers["access-control-allow-headers"], "Content-Type")
        self.assertNotIn("access-control-allow-credentials", headers)
        self.assertEqual(visit("OPTIONS", "runs/start", headers=preflight, requesting_origin="https://elsewhere.test")[0], 403)
        self.assertEqual(visit("POST", "admin/reset", {"gameId": "all"}, {"x-arena-admin-pin": "2760"})[0], 404)
        self.assertEqual(self.request("GET", "/local-config", headers={"Origin": origin}, server=public)[0], 404)

        status, _, payload = visit("POST", "moderate-name", {"name": "Işık"})
        self.assertEqual(status, 200)
        moderation = json.loads(payload)
        status, _, payload = visit("POST", "runs/start", {
            "gameId": "gofret-kulesi", "playerId": player(), "name": moderation["name"], "mascotId": "gunes",
            "nameToken": moderation["nameToken"]})
        self.assertEqual(status, 201)
        run = json.loads(payload)
        with mock.patch.object(app.clock, "monotonic", return_value=time.monotonic() + 10):
            status, _, payload = visit("POST", "runs/finish", {
                "runId": run["runId"], "score": 6, "tieBreaker": 0, "durationMs": 10000, "stats": {}})
        self.assertEqual(status, 200, payload)
        expected = json.loads(app.store.path.read_text(encoding="utf-8"))["entries"]
        self.assertEqual([row["score"] for row in expected], [6])
        for fetch in (lambda: visit("GET", "leaderboard/gofret-kulesi"),
                      lambda: self.request("GET", "/api/arena/leaderboard/gofret-kulesi")):
            status, _, payload = fetch()
            self.assertEqual(status, 200)
            self.assertEqual([row["score"] for row in json.loads(payload)["entries"]], [6])

    def test_existing_routes_still_work(self):
        self.assertEqual(self.request("GET", "/api/share/status")[0], 200)
        self.assertEqual(self.request("GET", "/.env")[0], 404)
        status, _, payload = self.request("POST", "/api/share", raw=b"", headers={**self.origin(),
                                                                                   "Content-Type": "image/png"})
        self.assertEqual((status, json.loads(payload)), (503, {"code": "share_disabled"}))
        self.assertEqual(self.request("POST", "/api/nope", raw=b"", headers=self.origin())[0], 404)


class ServerProcessSmokeTests(ArenaCase):
    def test_local_server_starts_and_accepts_static_arena_pin_without_env_file(self):
        root = self.make_root()
        for name in ("local_server.py", "blob_share.py"):
            shutil.copyfile(REPO / name, root / name)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        deployment_settings = set(ENV_NAMES) | local_server.SHARE_FIELDS.keys() | local_server.ENV_FIELDS.keys()
        env = {name: value for name, value in os.environ.items() if name not in deployment_settings}
        env.update(PYTHONPATH=str(REPO), PYTHONDONTWRITEBYTECODE="1", PYTHONUNBUFFERED="1")
        process = subprocess.Popen([sys.executable, str(root / "local_server.py"), "--port", str(port)], cwd=root,
                                   env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        try:
            line = process.stdout.readline().decode("utf-8", "replace")
            while line and "Kiosk:" not in line:
                line = process.stdout.readline().decode("utf-8", "replace")
            self.assertIn(f"localhost:{port}", line)
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            connection.request("GET", "/api/arena/config")
            response = connection.getresponse()
            data = json.loads(response.read())
            self.assertEqual(response.status, 200)
            self.assertTrue(data["ok"])
            self.assertRegex(data["serverTime"], re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$"))
            connection.request("POST", "/api/arena/admin/verify", body="{}", headers={
                "Origin": f"http://127.0.0.1:{port}", "Content-Type": "application/json", "x-arena-admin-pin": "2760"})
            response = connection.getresponse()
            self.assertEqual((response.status, json.loads(response.read())), (200, {"ok": True}))
            connection.close()
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=10)
            process.stdout.close()


if __name__ == "__main__":
    unittest.main()
