"""Verifica a geração local de credenciais em diretórios temporários."""

import hashlib
import json
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

from analytics.server import load_config


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/analytics-access.py"


class AnalyticsAccessTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def run_helper(self, directory, *arguments, script=SCRIPT):
        return subprocess.run([sys.executable, str(script), str(directory), *arguments],
                              capture_output=True, text=True, check=False)

    def test_explicit_origin_creates_private_usable_credentials(self):
        directory = self.root / "privado"
        result = self.run_helper(directory, "--origin", "https://civ.example")
        self.assertEqual(result.returncode, 0)
        config_path, access_path = directory / "config.json", directory / "access.json"
        config = load_config(config_path)
        access = json.loads(access_path.read_text())
        self.assertEqual(config["allowed_origins"], ["https://civ.example"])
        self.assertEqual(access["url"], "https://civ.example/brasilciv/analytics/")
        self.assertEqual(access["username"], "admin")
        self.assertGreaterEqual(len(access["password"]), 40)
        self.assertEqual(config["password_iterations"], 600000)
        salt = bytes.fromhex(config["password_salt"])
        self.assertEqual(len(salt), 32)
        digest = hashlib.pbkdf2_hmac("sha256", access["password"].encode(), salt, 600000).hex()
        self.assertTrue(digest == config["password_hash"], "A senha deve validar o hash salvo")
        self.assertTrue(access["password"] not in result.stdout + result.stderr,
                        "A saída deve preservar a senha")
        self.assertNotIn("password", config)
        self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)
        for path in (config_path, access_path):
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)

    def test_loopback_and_custom_base_paths_build_the_dashboard_url(self):
        cases = [
            ("https://civ.example:8443", "/mapa/v1.2", "https://civ.example:8443/mapa/v1.2/analytics/"),
            ("http://localhost:8772", "", "http://localhost:8772/analytics/"),
            ("http://127.0.0.1:8772", "", "http://127.0.0.1:8772/analytics/"),
            ("http://[::1]:8772", "", "http://[::1]:8772/analytics/"),
        ]
        for index, (origin, base_path, expected) in enumerate(cases):
            with self.subTest(origin=origin, base_path=base_path):
                directory = self.root / str(index)
                result = self.run_helper(directory, "--origin", origin, "--base-path", base_path)
                self.assertEqual(result.returncode, 0)
                config = load_config(directory / "config.json")
                self.assertEqual(config["allowed_origins"], [origin])
                self.assertEqual(json.loads((directory / "access.json").read_text())["url"], expected)

    def test_each_generation_uses_new_password_and_salt(self):
        values = []
        for name in ("primeiro", "segundo"):
            directory = self.root / name
            self.assertEqual(self.run_helper(directory, "--origin", "https://civ.example").returncode, 0)
            values.append((json.loads((directory / "config.json").read_text())["password_salt"],
                           json.loads((directory / "access.json").read_text())["password"]))
        self.assertTrue(values[0][0] != values[1][0], "Cada configuração deve ter um sal novo")
        self.assertTrue(values[0][1] != values[1][1], "Cada acesso deve ter uma senha nova")

    def test_generated_config_matches_the_browser_origin(self):
        cases = [
            ("https://CIV.EXAMPLE", "https://civ.example"),
            ("https://civ.example:443", "https://civ.example"),
            ("HTTPS://CIV.EXAMPLE:0443", "https://civ.example"),
            ("http://LOCALHOST:80", "http://localhost"),
            ("http://127.0.0.1:80", "http://127.0.0.1"),
            ("https://CIV.EXAMPLE:08443", "https://civ.example:8443"),
            ("http://[0:0:0:0:0:0:0:1]:80", "http://[::1]"),
            ("https://[2001:0DB8:0:0:0:0:0:1]:443", "https://[2001:db8::1]"),
        ]
        for index, (origin, browser_origin) in enumerate(cases):
            with self.subTest(origin=origin):
                directory = self.root / str(index)
                result = self.run_helper(directory, "--origin", origin)
                self.assertEqual(result.returncode, 0)
                config = load_config(directory / "config.json")
                self.assertEqual(config["allowed_origins"], [browser_origin])
                access = json.loads((directory / "access.json").read_text())
                self.assertEqual(access["url"], browser_origin + "/brasilciv/analytics/")

    def test_missing_origin_creates_no_artifacts(self):
        directory = self.root / "ausente"
        self.assertNotEqual(self.run_helper(directory).returncode, 0)
        self.assertFalse(directory.exists())

    def test_ipv4_mapped_ipv6_is_refused_before_creating_files(self):
        directory = self.root / "ipv4-em-ipv6"
        result = self.run_helper(directory, "--origin", "https://[::ffff:7f00:1]")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("IPv4 embutido em IPv6", result.stderr)
        self.assertFalse(directory.exists())

    def test_invalid_origins_create_no_artifacts(self):
        origins = [
            "", "civ.example", "https://", "http://civ.example", "ftp://civ.example",
            "https://admin@civ.example", "https://admin:teste@civ.example", "https://@civ.example",
            "https://civ.example/", "https://civ.example/caminho", "https://civ.example?x=1",
            "https://civ.example?", "https://civ.example#painel", "https://civ.example#",
            "https://civ.example:abc", "https://civ.example:65536", "https://civ.example:",
            "https://[::1", "https://civ.example\n", " https://civ.example",
            "https://civ example", "https://civ.example\\outro", "https://civ%2eexample",
            "https://127.1", "https://2130706433", "https://0x7f000001", "https://127.000.0.1",
            "https://civ.1", "https://civ.example.", "https://civ..example", "https://-civ.example",
            "https://civ-.example", "https://cív.example", "https://xn--bcher-kva.example",
        ]
        for index, origin in enumerate(origins):
            with self.subTest(origin=origin):
                directory = self.root / str(index)
                result = self.run_helper(directory, "--origin", origin)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(directory.exists())

    def test_unsafe_base_paths_create_no_artifacts(self):
        for index, base_path in enumerate(("brasilciv", "/", "/../mapa", "/mapa/./x", "/mapa/..",
                                           "/mapa//x", "/mapa/", "/mapa?x=1", "/mapa#x",
                                           "/%2e%2e", "/mapa\\x", "/mapa x")):
            with self.subTest(base_path=base_path):
                directory = self.root / str(index)
                result = self.run_helper(directory, "--origin", "https://civ.example", "--base-path", base_path)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(directory.exists())

    def test_repository_directory_is_refused_before_creation(self):
        repository = self.root / "repositorio"
        (repository / "scripts").mkdir(parents=True)
        script = repository / "scripts/analytics-access.py"
        shutil.copyfile(SCRIPT, script)
        directory = repository / "privado"
        result = self.run_helper(directory, "--origin", "https://civ.example", script=script)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(directory.exists())

    def test_existing_files_are_preserved_without_partial_output(self):
        for name in ("config.json", "access.json"):
            with self.subTest(filename=name):
                directory = self.root / name
                directory.mkdir(mode=0o700)
                existing = directory / name
                existing.write_text("conteúdo existente")
                result = self.run_helper(directory, "--origin", "https://civ.example")
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(existing.read_text(), "conteúdo existente")
                self.assertEqual([path.name for path in directory.iterdir()], [name])

    def test_shared_directory_is_refused(self):
        directory = self.root / "compartilhado"
        directory.mkdir(mode=0o755)
        directory.chmod(0o755)
        result = self.run_helper(directory, "--origin", "https://civ.example")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(directory.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
