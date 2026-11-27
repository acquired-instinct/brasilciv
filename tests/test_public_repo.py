"""Verifica o bloqueio de artefatos privados sem divulgar seu conteúdo."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/check_public_repo.py"


class PublicRepositoryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def write(self, name, content="VALOR_SINTETICO_APENAS_PARA_TESTE"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def check(self):
        return subprocess.run(
            [sys.executable, str(SCRIPT), str(self.root)],
            capture_output=True, text=True, check=False,
        )

    def test_rejects_private_artifact_names_without_printing_contents(self):
        cases = {
            ".env": "ambiente local",
            ".env.production": "ambiente local",
            ".env.example.local": "ambiente local",
            "settings.env": "ambiente local",
            "config/credentials.json": "credenciais",
            "config/service-account-key.json": "credenciais",
            ".aws/credentials": "credenciais",
            ".netrc": "credenciais",
            "config.json": "credenciais",
            "access.json": "credenciais",
            "dados.sqlite3": "banco local",
            "dados.db-wal": "banco local",
            "exports/visitors.csv": "dados de visitantes",
            "exports/analytics-events.jsonl": "dados de visitantes",
            "exports/sessions.json": "dados de visitantes",
            "exports/visitors.ndjson": "dados de visitantes",
            "id_ed25519": "chave privada",
            "config/private.pem": "chave privada",
            "logs/access.log.1": "registro local",
            "backup.zip": "arquivo compactado",
            "dados.tar.gz": "arquivo compactado",
            "private-repository.bundle": "arquivo compactado",
            "backup/geography.json.gz": "arquivo compactado",
            ".codex/session.json": "artefato interno de agentes",
            ".superpowers/session.json": "artefato interno de agentes",
            ".reports/result.txt": "relatório privado",
            "private/notes.txt": "artefato privado",
            "gitleaks-report.json": "relatório privado",
            "docs/agents/handoff.md": "artefato interno de agentes",
            "docs/superpowers/specs/plano.md": "artefato interno de agentes",
            "AGENTS.md": "artefato interno de agentes",
        }
        for name in cases:
            self.write(name)
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stderr, "")
        self.assertEqual(set(result.stdout.splitlines()), {
            f"{json.dumps(name)}:0: {category}" for name, category in cases.items()
        })
        self.assertNotIn("VALOR_SINTETICO", result.stdout)

    def test_rejects_private_network_literals_without_printing_addresses(self):
        addresses = [
            ".".join(["10", "23", "45", "67"]),
            ".".join(["172", "20", "30", "40"]),
            ".".join(["192", "168", "45", "67"]),
            ".".join(["169", "254", "45", "67"]),
            ":".join(["fd12", "3456", "789a", "", "42"]),
            ":".join(["fe80", "", "42"]),
        ]
        self.write("config.py", "# Exemplo sintético\n" + "\n".join(
            f'ORIGEM = "http://{address}/"' for address in addresses
        ))
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stdout.splitlines(), [
            f'"config.py":{line}: rede privada' for line in range(2, 8)
        ])
        for address in addresses:
            self.assertNotIn(address, result.stdout + result.stderr)

    def test_rejects_personal_absolute_paths_without_printing_them(self):
        paths = [
            "/".join(["", "Users", "pessoa-teste", "projeto"]),
            "/".join(["", "home", "pessoa-teste", "projeto"]),
            "\\".join(["C:", "Users", "pessoa-teste", "projeto"]),
        ]
        self.write("README.md", "\n".join(paths))
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stdout.splitlines(), [
            f'"README.md":{line}: caminho pessoal' for line in range(1, 4)
        ])
        self.assertNotIn("pessoa-teste", result.stdout + result.stderr)

    def test_accepts_public_sources_coordinates_colors_and_localhost(self):
        self.write("README.md", "\n".join([
            "https://servicodados.ibge.gov.br/api/v1/localidades/estados",
            "http://127.0.0.1:8766/ http://localhost:8766/ http://[::1]:8766/",
            "0.0.0.0 :: 192.0.2.24 203.0.113.42",
        ]))
        self.write("web/data/exemplo.json", json.dumps({
            "coordenadas": [[-10.2345, -45.6789], [172.1234, 20.5678]],
            "cor": "#fd1234", "password_hash": None,
        }))
        self.write("web/css/exemplo.css", ":root { color: #fe8042; }")
        self.write("analytics/store.py", 'password_hash = "hash de teste"\n')
        self.write(".env.example", "VAR_PUBLICA=valor-exemplo\n")
        self.write("web/data/geography.json.gz", "arquivo público gerado")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_snapshot_ignores_runtime_cache_directories(self):
        for name in (".venv/.env", "__pycache__/dados.db"):
            self.write(name)
        self.write("README.md", "Projeto público")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_git_inventory_checks_tracked_files_including_ignored_ones(self):
        subprocess.run(["git", "init", "--quiet", str(self.root)], check=True)
        self.write("README.md", "Projeto público")
        self.write(".gitignore", ".env\nconfig.json\n")
        self.write(".env")
        self.write("config.json")
        subprocess.run(["git", "-C", str(self.root), "add", "README.md", ".gitignore"], check=True)
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        subprocess.run(["git", "-C", str(self.root), "add", "--force", ".env", "config.json"], check=True)
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('".env":0: ambiente local', result.stdout)
        self.assertIn('"config.json":0: credenciais', result.stdout)
        self.assertNotIn("VALOR_SINTETICO", result.stdout + result.stderr)

    def test_rejects_symlinks_without_reading_external_files(self):
        self.write("outside.txt")
        (self.root / "link.txt").symlink_to(self.root / "outside.txt")
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stdout, '"link.txt":0: link simbólico\n')
        self.assertNotIn("VALOR_SINTETICO", result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
