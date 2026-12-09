import json
import random
import shutil
import subprocess
import unittest

from arena.server.moderation import SYSTEM_MESSAGE
from arena.server.normalize import (MESSAGES, check_local, compile_list, display_name, format_check, load_list,
                                    message_for, normalize_name, tr_lower, tr_upper)
from arena.server.tests.helpers import REPO

VECTORS = json.loads((REPO / "arena" / "moderation" / "test-vectors.json").read_text(encoding="utf-8"))
BLOCKLIST = REPO / "arena" / "moderation" / "name-blocklist.tr-en.json"
COMPILED = compile_list(load_list(BLOCKLIST))


class VectorTests(unittest.TestCase):
    def test_display_vectors(self):
        for case in VECTORS["display"]:
            with self.subTest(case=case["input"]):
                self.assertEqual(display_name(case["input"]), case["expect"])

    def test_normalize_vectors(self):
        for case in VECTORS["normalize"]:
            with self.subTest(case=case["input"]):
                result = normalize_name(case["input"])
                self.assertEqual(result["plain"], case["plain"])
                self.assertEqual(result["leet"], case["leet"])

    def test_check_vectors(self):
        for case in VECTORS["check"]:
            with self.subTest(case=case["input"]):
                result = check_local(case["input"], COMPILED)
                self.assertEqual(result["code"], case["expect"])
                self.assertEqual(result.get("reason"), case.get("reason"))
                self.assertEqual(result["name"], display_name(case["input"]))

    def test_vector_counts_are_complete(self):
        self.assertGreaterEqual(len(VECTORS["check"]), 40)
        self.assertTrue(VECTORS["display"] and VECTORS["normalize"])


class AcceptanceTests(unittest.TestCase):
    """06 §D örnekleri (Katman 1)."""

    def test_rejected(self):
        for name in ("SİKTİR", "S.İ.K.T.İ.R", "S1KT1R", "SİİİKTİR", "FUCK", "SHIT HEAD", "HİTLER", "PKK",
                     "ADMIN", "MICROSOFT", "ÜLKER", "A M K"):
            with self.subTest(name=name):
                self.assertIn(check_local(name, COMPILED)["code"], ("blocked", "reserved"))

    def test_reserved_names(self):
        for name in ("ADMIN", "MICROSOFT", "ÜLKER", "YILDIZ HOLDING", "COPILOT"):
            with self.subTest(name=name):
                self.assertEqual(check_local(name, COMPILED)["code"], "reserved")

    def test_accepted(self):
        for name in ("IŞIK", "NAZİF", "KEMAL", "AMİNE", "MİRSAT", "GOFRET USTASI", "HALLEY FAN", "TAKIM 7"):
            with self.subTest(name=name):
                self.assertEqual(check_local(name, COMPILED)["code"], "ok")

    def test_messages_never_reveal_the_word(self):
        for name in ("SİKTİR", "ADMIN", "PKK"):
            result = check_local(name, COMPILED)
            message = message_for(result["code"])
            self.assertIn(message, (MESSAGES["blocked"], MESSAGES["reserved"]))
            self.assertNotIn(normalize_name(name)["plain"]["joined"], message.lower())

    def test_tr_case_mapping(self):
        self.assertEqual(tr_upper("ışık iğne"), "IŞIK İĞNE")
        self.assertEqual(tr_lower("IŞIK İĞNE"), "ışık iğne")
        self.assertEqual(display_name("mirsat"), "MİRSAT")
        self.assertEqual(display_name("ışık"), "IŞIK")

    def test_format_rule_k41(self):
        self.assertIsNone(format_check("GOFRET USTASI"))
        self.assertEqual(format_check("ABCDEFGHIJKLM"), "max")
        self.assertEqual(format_check("A B C D"), "spaces")
        self.assertEqual(format_check("A"), "min")
        self.assertEqual(format_check("ALİ_VELİ"), "chars")
        self.assertEqual(format_check("ALİ\n"), "chars")


class SystemMessageTests(unittest.TestCase):
    def test_system_message_is_verbatim_from_spec(self):
        text = (REPO / "docs" / "arena" / "01_ORTAK_KURALLAR.md").read_text(encoding="utf-8")
        start = text.index("```", text.index("Sistem mesajı (aynen kullan):"))
        body = text[text.index("\n", start) + 1:text.index("```", start + 3)]
        lines = body.split("\n")[:-1]
        self.assertTrue(all(line.startswith("  ") for line in lines))
        self.assertEqual(SYSTEM_MESSAGE, "\n".join(line[2:] for line in lines))


@unittest.skipUnless(shutil.which("node"), "Node.js yok; JS çapraz denetimi atlandı")
class JavaScriptParityTests(unittest.TestCase):
    """Python ve JS (`arena/moderation/normalize.js`) aynı girdide birebir aynı sonucu verir."""

    SCRIPT = r"""
import { displayName, formatCheck, normalizeName, compileList, checkLocal, MESSAGES } from './arena/moderation/normalize.js';
import { readFileSync } from 'node:fs';
const list = compileList(JSON.parse(readFileSync('arena/moderation/name-blocklist.tr-en.json', 'utf8')));
const inputs = JSON.parse(readFileSync(0, 'utf8'));
const rows = inputs.map((s) => { const d = displayName(s); return [d, formatCheck(d), normalizeName(s), checkLocal(s, list)]; });
process.stdout.write(JSON.stringify({ rows, messages: MESSAGES }));
"""

    def corpus(self):
        alphabet = list("aAbBcCçÇgGğĞiIıİoOöÖsSşŞuUüÜâÂîÎûÛkKtTrRmMlLzZ0123456789@$!|€.-_ ,'\"") + [
            "\u0307", "\t", "\n", "\u00a0", "\u2003", "\ufeff", "\x85", "\x1c", "\u200b", "\U0001F600", "Σ",
            "ß", "\ufb01", "\u0149", "Ì", "\u0301", "\u0323", "\u0346", "\u1e9e", "  "]
        rng = random.Random(20261202)
        inputs = ["".join(rng.choice(alphabet) for _ in range(rng.randint(0, 16))) for _ in range(1500)]
        inputs += [case["input"] for group in ("display", "normalize", "check") for case in VECTORS[group]]
        return inputs + ["I\u0307", "i\u0307", "I\u0346\u0307", "ΟΔΟΣ ΟΔΟΣ", "\ufeffALİ\ufeff", "\x85ALI\x85"]

    def test_parity_with_reference_implementation(self):
        inputs = self.corpus()
        result = subprocess.run(["node", "--input-type=module", "-e", self.SCRIPT], cwd=REPO,
                                input=json.dumps(inputs).encode("utf-8"), capture_output=True, timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8", "replace")[:500])
        output = json.loads(result.stdout.decode("utf-8"))
        self.assertEqual(output["messages"], MESSAGES)
        mismatches = []
        for text, (display, reason, normalized, check) in zip(inputs, output["rows"]):
            mine = display_name(text)
            if (mine, format_check(mine), normalize_name(text), check_local(text, COMPILED)) != (
                    display, reason, normalized, check):
                mismatches.append(text)
        self.assertEqual(mismatches, [])
        self.assertEqual(len(output["rows"]), len(inputs))


if __name__ == "__main__":
    unittest.main()
