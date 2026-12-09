import base64
import os
import unittest

from arena.server.tokens import make_token, verify_token

NOW = 1_800_000_000


class TokenTests(unittest.TestCase):
    def setUp(self):
        self.secret = os.urandom(32)
        self.token, self.expires = make_token(self.secret, "MİRSAT", "full", NOW, 3600)

    def test_format(self):
        version, expires, level, signature = self.token.split(".")
        self.assertEqual((version, int(expires), level), ("v1", NOW + 3600, "full"))
        self.assertEqual(len(signature), 43)
        self.assertEqual(self.expires, NOW + 3600)

    def test_valid(self):
        self.assertEqual(verify_token(self.secret, self.token, "MİRSAT", NOW + 10), "full")

    def test_forged_signature(self):
        forged = self.token.rsplit(".", 1)[0] + "." + base64.urlsafe_b64encode(os.urandom(32)).rstrip(b"=").decode()
        self.assertIsNone(verify_token(self.secret, forged, "MİRSAT", NOW))
        other, _ = make_token(os.urandom(32), "MİRSAT", "full", NOW, 3600)
        self.assertIsNone(verify_token(self.secret, other, "MİRSAT", NOW))

    def test_expired(self):
        self.assertIsNone(verify_token(self.secret, self.token, "MİRSAT", NOW + 3600))
        self.assertIsNone(verify_token(self.secret, self.token, "MİRSAT", NOW + 7200))

    def test_name_mismatch(self):
        self.assertIsNone(verify_token(self.secret, self.token, "KEMAL", NOW))
        self.assertIsNone(verify_token(self.secret, self.token, "MIRSAT", NOW))

    def test_level_is_signed(self):
        local, _ = make_token(self.secret, "MİRSAT", "local", NOW, 3600)
        self.assertEqual(verify_token(self.secret, local, "MİRSAT", NOW), "local")
        self.assertIsNone(verify_token(self.secret, local.replace(".local.", ".full."), "MİRSAT", NOW))
        self.assertIsNone(verify_token(self.secret, self.token.replace(".full.", ".partial."), "MİRSAT", NOW))

    def test_expiry_is_signed(self):
        version, expires, level, signature = self.token.split(".")
        stretched = ".".join((version, str(int(expires) + 86400), level, signature))
        self.assertIsNone(verify_token(self.secret, stretched, "MİRSAT", NOW))

    def test_malformed(self):
        for value in (None, "", "v1", "v2." + self.token[3:], self.token + ".x", self.token + "x" * 200, 42,
                      self.token.replace(".full.", ".admin.")):
            with self.subTest(value=str(value)[:20]):
                self.assertIsNone(verify_token(self.secret, value, "MİRSAT", NOW))

    def test_unknown_level_rejected_when_signing(self):
        with self.assertRaises(ValueError):
            make_token(self.secret, "MİRSAT", "admin", NOW, 60)


if __name__ == "__main__":
    unittest.main()
