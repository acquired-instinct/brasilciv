"""Exercise actual loopback HTTP handlers without a proxy or public database."""

import base64
import hashlib
import http.client
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from test_analytics import NOW, batch, make_catalog, opening, uid

from analytics.server import AnalyticsServer, load_config
from analytics.store import Catalog, Store


class AnalyticsHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Only synthetic test credentials. They never leave the temporary fixture.
        cls.test_password = uid()
        cls.salt = bytes.fromhex("1a" * 32)
        cls.password_hash = hashlib.pbkdf2_hmac("sha256", cls.test_password.encode(), cls.salt, 600000).hex()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.data_root = make_catalog(root / "data")
        self.static_root = root / "private-assets"
        self.static_root.mkdir()
        for filename, data in (("index.html", "<p>Painel</p>"), ("dashboard.js", "export {};"),
                               ("dashboard.css", "body { color: #222; }")):
            (self.static_root / filename).write_text(data, encoding="utf-8")
        (root / "secret.txt").write_text("private content", encoding="utf-8")
        (self.static_root / "secret.txt").write_text("also private", encoding="utf-8")
        self.config_path = root / "config.json"
        self.config = {"username": "admin", "password_salt": self.salt.hex(),
                       "password_hash": self.password_hash, "password_iterations": 600000,
                       "allowed_origins": ["https://escarlate.com", "http://localhost:8766"]}
        self.config_path.write_text(json.dumps(self.config), encoding="utf-8")
        self.store = Store(root / "private" / "events.sqlite3", Catalog(self.data_root), clock=lambda: NOW)
        self.server = AnalyticsServer(("127.0.0.1", 0), self.store, self.static_root, load_config(self.config_path))
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        self.thread.start()
        self.addCleanup(self.close_server)

    def close_server(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(2)

    def request(self, method, path, body=None, *, auth=False, headers=None):
        supplied = dict(headers or {})
        if auth:
            encoded = base64.b64encode(("admin:" + self.test_password).encode()).decode()
            supplied["Authorization"] = "Basic " + encoded
        if isinstance(body, dict):
            body = json.dumps(body).encode()
            supplied.setdefault("Content-Type", "application/json")
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=4)
        self.addCleanup(connection.close)
        connection.request(method, path, body=body, headers=supplied)
        response = connection.getresponse()
        payload = response.read()
        return response.status, dict(response.getheaders()), payload

    def test_every_get_and_redirect_requires_auth_except_internal_health(self):
        for path in ("/analytics/", "/analytics", "/analytics/dashboard.js", "/analytics/dashboard.css",
                     "/analytics/api/summary", "/anything", "/events", "/health?full=true"):
            with self.subTest(path=path):
                status, headers, payload = self.request("GET", path)
                self.assertEqual(status, 401)
                self.assertEqual(json.loads(payload), {"error": "unauthorized"})
                self.assertIn("Basic realm=", headers["WWW-Authenticate"])
                self.assertEqual(headers["Cache-Control"], "no-store")
        status, headers, payload = self.request("GET", "/health")
        self.assertEqual((status, json.loads(payload)), (200, {"ok": True}))

    def test_wrong_malformed_and_duplicate_authorization_stay_private(self):
        for authorization in ("Basic !!!", "Bearer secret", "Basic " + base64.b64encode(b"admin:wrong").decode(),
                              "Basic " + base64.b64encode(b"wrong:wrong").decode()):
            status, _, _ = self.request("GET", "/analytics/", headers={"Authorization": authorization})
            self.assertEqual(status, 401)

    def test_successful_auth_is_cached_briefly_but_failures_are_not(self):
        original = hashlib.pbkdf2_hmac
        with patch("analytics.server.hashlib.pbkdf2_hmac", wraps=original) as verify:
            with patch("analytics.server.time.monotonic", return_value=100):
                self.assertEqual(self.request("GET", "/analytics/", auth=True)[0], 200)
                self.assertEqual(self.request("GET", "/analytics/dashboard.js", auth=True)[0], 200)
                self.assertEqual(verify.call_count, 1)
            with patch("analytics.server.time.monotonic", return_value=161):
                self.assertEqual(self.request("GET", "/analytics/", auth=True)[0], 200)
                self.assertEqual(verify.call_count, 2)
                wrong = "Basic " + base64.b64encode(b"admin:wrong").decode()
                for _ in range(2):
                    self.assertEqual(self.request("GET", "/analytics/", headers={"Authorization": wrong})[0], 401)
                self.assertEqual(verify.call_count, 4)
        self.assertLessEqual(len(self.server.auth_cache), 16)
        self.assertTrue(all(isinstance(key, bytes) and len(key) == 32 for key in self.server.auth_cache))

    def test_busy_auth_or_summary_returns_retry_without_blocking_other_work(self):
        self.server.auth_slots.acquire()
        try:
            status, headers, _ = self.request("GET", "/analytics/", auth=True)
            self.assertEqual((status, headers.get("Retry-After")), (503, "2"))
            self.assertEqual(self.request("GET", "/health")[0], 200)
        finally:
            self.server.auth_slots.release()
        self.server.summary_slots.acquire()
        try:
            status, headers, _ = self.request("GET", "/analytics/api/summary", auth=True)
            self.assertEqual((status, headers.get("Retry-After")), (503, "2"))
            self.assertEqual(self.request("GET", "/analytics/", auth=True)[0], 200)
            self.assertEqual(self.request("POST", "/events", batch(), headers={"Origin": "https://escarlate.com"})[0], 202)
        finally:
            self.server.summary_slots.release()
        self.assertEqual(self.request("GET", "/analytics/api/summary", auth=True)[0], 200)

    def test_authenticated_assets_summary_and_canonical_redirect(self):
        for path, content_type in (("/analytics/", "text/html"), ("/analytics/dashboard.js", "text/javascript"),
                                   ("/analytics/dashboard.css", "text/css")):
            with self.subTest(path=path):
                status, headers, _ = self.request("GET", path, auth=True)
                self.assertEqual(status, 200)
                self.assertIn(content_type, headers["Content-Type"])
                self.assertEqual(headers["Referrer-Policy"], "no-referrer")
                self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
                self.assertNotIn("Access-Control-Allow-Origin", headers)
        status, headers, _ = self.request("GET", "/analytics", auth=True)
        self.assertEqual(status, 308)
        self.assertEqual(headers["Location"], "analytics/")
        status, _, payload = self.request("GET", "/analytics/api/summary", auth=True)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload)["window"]["days"], 30)

    def test_authenticated_unknown_files_traversal_and_symlinks_are_rejected(self):
        for path in ("/analytics/secret.txt", "/analytics/../secret.txt", "/analytics/%2e%2e/secret.txt",
                     "/analytics/%2f..%2fsecret.txt", "/analytics//dashboard.js", "/analytics/config.json",
                     "/analytics/api/../index.html"):
            with self.subTest(path=path):
                status, _, _ = self.request("GET", path, auth=True)
                self.assertEqual(status, 404)
        asset = self.static_root / "dashboard.js"
        asset.unlink()
        asset.symlink_to(self.static_root.parent / "secret.txt")
        status, _, _ = self.request("GET", "/analytics/dashboard.js", auth=True)
        self.assertEqual(status, 404)

    def test_summary_parameters_are_exact_and_sql_strings_are_rejected(self):
        for query in ("days=1", "days=7&days=7", "days=7&x=1", "days=", "days=30%20OR%201=1",
                      "days=07", "days=7&", "unknown=1"):
            with self.subTest(query=query):
                status, _, payload = self.request("GET", "/analytics/api/summary?" + query, auth=True)
                self.assertEqual(status, 400)
                self.assertEqual(json.loads(payload), {"error": "invalid_request"})
        for days in (7, 30, 90):
            status, _, payload = self.request("GET", "/analytics/api/summary?days=" + str(days), auth=True)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(payload)["window"]["days"], days)

    def test_collector_origin_method_media_size_and_validation_boundaries(self):
        for origin in (None, "null", "https://escarlate.com.evil.invalid", "https://www.escarlate.com", "https://escarlate.com/"):
            status, _, _ = self.request("POST", "/events", batch(), headers={"Origin": origin} if origin else {})
            self.assertEqual(status, 403)
        origin = {"Origin": "https://escarlate.com"}
        status, _, payload = self.request("POST", "/events", batch(opening()), headers=origin)
        self.assertEqual((status, json.loads(payload)), (202, {"accepted": 1, "duplicates": 0}))
        status, _, _ = self.request("POST", "/events", b"{}", headers=origin)
        self.assertEqual(status, 415)
        status, _, _ = self.request("POST", "/events", b" " * 16385,
                                    headers={**origin, "Content-Type": "application/json"})
        self.assertEqual(status, 413)
        status, _, _ = self.request("POST", "/events", b'{"schema":1,"schema":2}',
                                    headers={**origin, "Content-Type": "application/json"})
        self.assertEqual(status, 400)
        status, _, _ = self.request("POST", "/missing", batch(), headers=origin)
        self.assertEqual(status, 404)
        status, _, _ = self.request("POST", "/analytics-unknown", batch(), headers=origin)
        self.assertEqual(status, 404)
        status, headers, _ = self.request("OPTIONS", "/events")
        self.assertEqual(status, 405)
        self.assertEqual(headers["Allow"], "POST")
        self.assertNotIn("Access-Control-Allow-Origin", headers)
        status, headers, _ = self.request("GET", "/events", auth=True)
        self.assertEqual((status, headers["Allow"]), (405, "POST"))

    def test_duplicate_headers_and_ambiguous_transfer_framing_are_rejected(self):
        normal = [("Origin", "https://escarlate.com"), ("Content-Type", "application/json"),
                  ("Content-Length", "2")]
        for extra, expected in (([("Origin", "https://escarlate.com")], 403),
                                ([("Content-Type", "application/json")], 415),
                                ([("Content-Length", "2")], 400),
                                ([("Transfer-Encoding", "chunked")], 400)):
            connection = http.client.HTTPConnection(*self.server.server_address, timeout=4)
            self.addCleanup(connection.close)
            connection.putrequest("POST", "/events")
            for key, value in normal + extra:
                connection.putheader(key, value)
            connection.endheaders(b"{}")
            response = connection.getresponse()
            self.assertEqual(response.status, expected)
            response.read()
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=4)
        self.addCleanup(connection.close)
        connection.putrequest("GET", "/analytics/")
        token = "Basic " + base64.b64encode(("admin:" + self.test_password).encode()).decode()
        connection.putheader("Authorization", token)
        connection.putheader("Authorization", token)
        connection.endheaders()
        response = connection.getresponse()
        self.assertEqual(response.status, 401)
        response.read()

    def test_storage_error_has_generic_503_and_private_get_still_works(self):
        with patch.object(self.store, "ingest", side_effect=sqlite3.OperationalError("private database path")):
            status, _, payload = self.request("POST", "/events", batch(), headers={"Origin": "https://escarlate.com"})
        self.assertEqual((status, json.loads(payload)), (503, {"error": "temporarily_unavailable"}))
        status, _, _ = self.request("GET", "/analytics/", auth=True)
        self.assertEqual(status, 200)

    def test_configuration_refuses_plaintext_passwords_weak_hashes_and_bad_origins(self):
        invalid = [dict(password="secret"), dict(password_iterations=599999), dict(password_iterations=True),
                   dict(password_salt="aa"), dict(password_hash="00"), dict(username="other"),
                   dict(allowed_origins=[]), dict(allowed_origins=["https://escarlate.com/path"])]
        for updates in invalid:
            with self.subTest(updates=updates):
                self.config_path.write_text(json.dumps({**self.config, **updates}), encoding="utf-8")
                with self.assertRaises(ValueError):
                    load_config(self.config_path)


if __name__ == "__main__":
    unittest.main()
