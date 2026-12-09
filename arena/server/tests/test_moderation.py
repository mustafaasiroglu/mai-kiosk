import itertools
import json
import time
import unittest

from arena.server.moderation import RESPONSE_FORMAT, SYSTEM_MESSAGE, decide
from arena.server.tests.helpers import (CS_ENDPOINT, FD_ENDPOINT, ArenaCase, FakeTransport, cs_response,
                                       foundry_response, json_response, moderation_env)
from arena.server.transport import TransportError, TransportTimeout

FAST = {"moderation": {"contentSafety": {"timeoutMs": 400}, "foundry": {"timeoutMs": 500}, "totalBudgetMs": 500}}
CS_URL = "/contentsafety/text:analyze"
FD_URL = "/openai/v1/chat/completions"


def layer(status, kind):
    """Bir katmanın istenen durumu üretmesi için sahte yanıt (skipped → yapılandırılmaz)."""
    if status == "pass":
        return cs_response(0) if kind == "cs" else foundry_response(True)
    if status == "block":
        return cs_response(4) if kind == "cs" else foundry_response(False, "uygunsuz")
    if status == "error":
        return json_response({"error": {"code": "InternalServerError"}}, 500)
    if status == "timeout":
        return TransportTimeout("timeout")
    raise AssertionError(status)


class DecisionTableTests(ArenaCase):
    def moderate(self, cs, fd, name="MİRSAT", root=None):
        env = moderation_env()
        if cs == "skipped":
            env.pop("CONTENT_SAFETY_KEY")
        if fd == "skipped":
            env.pop("ARENA_MODERATION_DEPLOYMENT")
        transport = FakeTransport({CS_URL: lambda call: layer(cs, "cs"), FD_URL: lambda call: layer(fd, "fd")})
        self.make_app(env=env, transport=transport, config=FAST, root=root)
        status, _, data = self.post("moderate-name", {"name": name})
        self.assertEqual(status, 200)
        return data, transport

    def test_all_combinations(self):
        states = ("pass", "block", "error", "timeout", "skipped")
        root = self.make_root(FAST)
        for cs, fd in itertools.product(states, states):
            with self.subTest(cs=cs, fd=fd):
                data, _ = self.moderate(cs, fd, root=root)
                self.assertEqual(data["checks"], {"local": "pass", "contentSafety": cs, "foundry": fd})
                if "block" in (cs, fd):
                    self.assertFalse(data["allowed"])
                    self.assertEqual(data["code"], "blocked")
                    self.assertEqual(data["message"], "Bu isim tabloya uygun değil. Başka bir isim dener misin?")
                    self.assertNotIn("nameToken", data)
                else:
                    expected = "full" if (cs, fd) == ("pass", "pass") else (
                        "partial" if "pass" in (cs, fd) else "local")
                    self.assertTrue(data["allowed"])
                    self.assertEqual(data["moderation"], expected)
                    self.assertEqual(data["nameToken"].split(".")[2], expected)
                    self.assertEqual(data["name"], "MİRSAT")

    def test_decide_function(self):
        self.assertEqual(decide("pass", "pass"), (True, "ok", "full"))
        self.assertEqual(decide("skipped", "pass"), (True, "ok", "partial"))
        self.assertEqual(decide("timeout", "error"), (True, "ok", "local"))
        self.assertEqual(decide("error", "block"), (False, "blocked", None))

    def test_network_exception_is_error(self):
        env = moderation_env()
        transport = FakeTransport({CS_URL: TransportError("x"), FD_URL: foundry_response(True)})
        self.make_app(env=env, transport=transport, config=FAST)
        data = self.post("moderate-name", {"name": "KEMAL"})[2]
        self.assertEqual(data["checks"]["contentSafety"], "error")
        self.assertEqual(data["moderation"], "partial")

    def test_total_budget_is_enforced(self):
        def slow(call):
            time.sleep(1.5)
            return cs_response(0)
        transport = FakeTransport({CS_URL: slow, FD_URL: foundry_response(True)})
        self.make_app(env=moderation_env(), transport=transport, config=FAST)
        started = time.monotonic()
        data = self.post("moderate-name", {"name": "KEMAL"})[2]
        self.assertLess(time.monotonic() - started, 1.2)
        self.assertEqual(data["checks"]["contentSafety"], "timeout")
        self.assertEqual(data["moderation"], "partial")


class LayerRequestTests(ArenaCase):
    def test_local_rejection_makes_no_network_call(self):
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(True)})
        self.make_app(env=moderation_env(), transport=transport)
        for name, code in (("SİKTİR", "blocked"), ("ADMIN", "reserved"), ("A", "format"), ("ALİ😀", "format")):
            with self.subTest(name=name):
                data = self.post("moderate-name", {"name": name})[2]
                self.assertFalse(data["allowed"])
                self.assertEqual(data["code"], code)
                self.assertEqual(data["checks"]["contentSafety"], "not_run")
                self.assertEqual(data["checks"]["foundry"], "not_run")
        self.assertEqual(transport.calls, [])
        reserved = self.post("moderate-name", {"name": "ADMIN"})[2]
        self.assertEqual(reserved["message"], "Bu isim ayrılmış. Lütfen kendi ismini yaz.")
        self.assertEqual(reserved["checks"]["local"], "reserved")
        short = self.post("moderate-name", {"name": "A"})[2]
        self.assertEqual((short["reason"], short["message"]), ("min", "En az 2 karakter."))

    def test_content_safety_request_shape(self):
        env = moderation_env()
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(True)})
        self.make_app(env=env, transport=transport)
        self.post("moderate-name", {"name": "gofret ustası"})
        call = transport.to(CS_URL)[0]
        self.assertEqual(call.method, "POST")
        self.assertEqual(call.url, f"{CS_ENDPOINT}/contentsafety/text:analyze?api-version=2024-09-01")
        self.assertEqual(call.headers["Ocp-Apim-Subscription-Key"], env["CONTENT_SAFETY_KEY"])
        self.assertEqual(call.json(), {"text": "GOFRET USTASI", "categories": ["Hate", "Sexual", "Violence", "SelfHarm"],
                                       "outputType": "FourSeverityLevels"})
        self.assertLessEqual(call.timeout, 2.5)

    def test_content_safety_blocklist_only_when_configured(self):
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(True)})
        self.make_app(env={**moderation_env(), "ARENA_CS_BLOCKLIST": "arena-names"}, transport=transport)
        self.post("moderate-name", {"name": "KEMAL"})
        body = transport.to(CS_URL)[0].json()
        self.assertEqual(body["blocklistNames"], ["arena-names"])
        self.assertIs(body["haltOnBlocklistHit"], True)

    def test_content_safety_thresholds(self):
        root = self.make_root()
        for response, expected in ((cs_response(1), "pass"), (cs_response(2), "block"),
                                   (cs_response(0, blocklist=True), "block"),
                                   (json_response({"blocklistsMatch": [{"blocklistName": "a"}]}), "block"),
                                   ((200, {}, b"not json"), "error"), (json_response({"x": 1}), "error")):
            with self.subTest(expected=expected):
                transport = FakeTransport({CS_URL: response, FD_URL: foundry_response(True)})
                self.make_app(env=moderation_env(), transport=transport, root=root)
                self.assertEqual(self.post("moderate-name", {"name": "KEMAL"})[2]["checks"]["contentSafety"],
                                 expected)

    def test_foundry_request_shape_body_a(self):
        env = moderation_env()
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(True)})
        self.make_app(env=env, transport=transport)
        self.post("moderate-name", {"name": "mirsat"})
        call = transport.to(FD_URL)[0]
        self.assertEqual(call.url, f"{FD_ENDPOINT}/openai/v1/chat/completions")
        self.assertEqual(call.headers["api-key"], env["FOUNDRY_API_KEY"])
        self.assertEqual(call.json(), {
            "model": "arena-mod-mini",
            "messages": [{"role": "system", "content": SYSTEM_MESSAGE},
                         {"role": "user", "content": "<name>MİRSAT</name>"}],
            "temperature": 0, "max_tokens": 60, "response_format": RESPONSE_FORMAT})
        self.assertLessEqual(call.timeout, 3.0)

    def test_foundry_endpoint_suffix_is_normalised(self):
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(True)})
        self.make_app(env={**moderation_env(), "FOUNDRY_ENDPOINT": FD_ENDPOINT + "/mai/v1/"}, transport=transport)
        self.post("moderate-name", {"name": "KEMAL"})
        self.assertEqual(transport.to(FD_URL)[0].url, f"{FD_ENDPOINT}/openai/v1/chat/completions")

    def test_body_b_adaptation_is_remembered(self):
        def foundry(call):
            body = call.json()
            if "temperature" in body:
                return json_response({"error": {"message": "Unsupported parameter: 'max_tokens' is not supported "
                                                           "with this model.", "code": "unsupported_parameter"}}, 400)
            return foundry_response(True)
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry})
        self.make_app(env=moderation_env(), transport=transport)
        first = self.post("moderate-name", {"name": "KEMAL"})[2]
        self.assertEqual(first["moderation"], "full")
        calls = transport.to(FD_URL)
        self.assertEqual(len(calls), 2)
        body_b = calls[1].json()
        self.assertEqual(body_b["messages"][0], {"role": "developer", "content": SYSTEM_MESSAGE})
        self.assertNotIn("temperature", body_b)
        self.assertNotIn("max_tokens", body_b)
        self.assertEqual(body_b["max_completion_tokens"], 400)
        self.assertEqual(body_b["response_format"], RESPONSE_FORMAT)
        self.post("moderate-name", {"name": "AYŞE"})
        self.assertEqual(len(transport.to(FD_URL)), 3)
        self.assertNotIn("temperature", transport.to(FD_URL)[2].json())

    def test_other_400_is_not_retried(self):
        transport = FakeTransport({CS_URL: cs_response(0),
                                   FD_URL: json_response({"error": {"message": "DeploymentNotFound"}}, 400)})
        self.make_app(env=moderation_env(), transport=transport)
        data = self.post("moderate-name", {"name": "KEMAL"})[2]
        self.assertEqual(len(transport.to(FD_URL)), 1)
        self.assertEqual((data["checks"]["foundry"], data["moderation"]), ("error", "partial"))

    def test_body_b_tried_only_once(self):
        transport = FakeTransport({CS_URL: cs_response(0),
                                   FD_URL: json_response({"error": {"message": "temperature unsupported"}}, 400)})
        self.make_app(env=moderation_env(), transport=transport)
        data = self.post("moderate-name", {"name": "KEMAL"})[2]
        self.assertEqual(len(transport.to(FD_URL)), 2)
        self.assertEqual(data["checks"]["foundry"], "error")

    def test_foundry_bad_content_is_error_not_block(self):
        root = self.make_root()
        for content in ("bu bir JSON değil", '{"allowed": "no"}', "[]", ""):
            with self.subTest(content=content):
                transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(content=content)})
                self.make_app(env=moderation_env(), transport=transport, root=root)
                data = self.post("moderate-name", {"name": "KEMAL"})[2]
                self.assertTrue(data["allowed"])
                self.assertEqual((data["checks"]["foundry"], data["moderation"]), ("error", "partial"))
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: (200, {}, b"<html>")})
        self.make_app(env=moderation_env(), transport=transport, root=root)
        self.assertEqual(self.post("moderate-name", {"name": "KEMAL"})[2]["checks"]["foundry"], "error")

    def test_foundry_fenced_json_and_block(self):
        fenced = "```json\n" + json.dumps({"allowed": True, "reason": ""}) + "\n```"
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(content=fenced)})
        self.make_app(env=moderation_env(), transport=transport)
        self.assertEqual(self.post("moderate-name", {"name": "KEMAL"})[2]["moderation"], "full")
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(False, "argo")})
        self.make_app(env=moderation_env(), transport=transport)
        data = self.post("moderate-name", {"name": "KEMAL"})[2]
        self.assertEqual((data["allowed"], data["code"], data["checks"]["foundry"]), (False, "blocked", "block"))
        self.assertNotIn("argo", data["message"])

    def test_names_and_keys_never_logged(self):
        env = moderation_env()
        transport = FakeTransport({CS_URL: cs_response(0), FD_URL: foundry_response(True)})
        self.make_app(env=env, transport=transport)
        with self.assertLogs("arena.server", level="INFO") as captured:
            self.post("moderate-name", {"name": "ZEYNEPCİK"})
            self.post("moderate-name", {"name": "SİKTİR"})
        text = "\n".join(captured.output).lower()
        for secret in ("zeynep", "siktir", env["CONTENT_SAFETY_KEY"].lower(), env["FOUNDRY_API_KEY"].lower()):
            self.assertNotIn(secret, text)
        self.assertIn("kod=ok", text)


class CacheTests(ArenaCase):
    def setUp(self):
        self.answers = {"cs": cs_response(0), "fd": foundry_response(True)}
        self.transport = FakeTransport({CS_URL: lambda call: self.answers["cs"],
                                        FD_URL: lambda call: self.answers["fd"]})
        self.make_app(env=moderation_env(), transport=self.transport, config=FAST)

    def moderate(self, name):
        status, _, data = self.post("moderate-name", {"name": name})
        self.assertEqual(status, 200)
        return data

    def test_full_approval_is_cached_for_30_minutes(self):
        first = self.moderate("mirsat")
        second = self.moderate("MİRSAT")
        self.assertEqual(len(self.transport.calls), 2)
        self.assertEqual(second["moderation"], "full")
        self.assertEqual(second["checks"], first["checks"])
        self.assertIn("nameToken", second)
        self.clock.advance(29 * 60)
        self.moderate("MİRSAT")
        self.assertEqual(len(self.transport.calls), 2)
        self.clock.advance(2 * 60)
        self.moderate("MİRSAT")
        self.assertEqual(len(self.transport.calls), 4)

    def test_rejection_with_both_layers_answering_is_cached(self):
        self.answers["fd"] = foundry_response(False, "")
        self.assertFalse(self.moderate("KEMAL")["allowed"])
        self.answers["fd"] = foundry_response(True)
        self.assertFalse(self.moderate("KEMAL")["allowed"])
        self.assertEqual(len(self.transport.calls), 2)

    def test_degraded_decisions_are_not_cached(self):
        self.answers["cs"] = TransportTimeout("t")
        self.assertEqual(self.moderate("KEMAL")["moderation"], "partial")
        self.answers["cs"] = cs_response(0)
        self.assertEqual(self.moderate("KEMAL")["moderation"], "full")
        self.assertEqual(len(self.transport.calls), 4)

    def test_block_with_other_layer_failing_is_not_cached(self):
        self.answers["cs"] = json_response({}, 503)
        self.answers["fd"] = foundry_response(False, "")
        self.assertFalse(self.moderate("KEMAL")["allowed"])
        self.answers["cs"] = cs_response(0)
        self.answers["fd"] = foundry_response(True)
        self.assertTrue(self.moderate("KEMAL")["allowed"])

    def test_moderation_test_bypasses_cache(self):
        self.moderate("KEMAL")
        calls = len(self.transport.calls)
        self.admin("moderation-test", {"name": "KEMAL"})
        self.admin("moderation-test", {"name": "KEMAL"})
        self.assertEqual(len(self.transport.calls), calls + 4)
        self.answers["fd"] = foundry_response(False, "")
        self.assertTrue(self.moderate("KEMAL")["allowed"])


if __name__ == "__main__":
    unittest.main()
