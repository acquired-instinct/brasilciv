#!/usr/bin/env python3
"""Bloqueia artefatos privados comuns. O Gitleaks complementa esta verificação."""

import ipaddress
import json
import os
import re
import subprocess
import sys
from pathlib import Path


CACHE_DIRECTORIES = {".git", ".venv", "__pycache__"}
AGENT_DIRECTORIES = {
    ".agents", ".codex", ".claude", ".gemini", ".cursor", ".local", ".worktrees", ".superpowers",
}
PUBLIC_ARCHIVE = "web/data/geography.json.gz"
IPV4 = re.compile(r"(?<![\w.-])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])")
IPV6 = re.compile(r"(?<![\w:])(?:[a-fA-F0-9]{0,4}:){2,}[a-fA-F0-9]{0,4}(?![\w:])")
PERSONAL_PATH = re.compile(
    r"(?:/(?:Users|home)/|[a-z]:[\\/]+Users[\\/]+)[^\\/\s<>${}\"']+", re.IGNORECASE
)


def artifact_category(path):
    name = path.name.lower()
    parts = {part.lower() for part in path.parts}
    if parts & AGENT_DIRECTORIES or name in {"agents.md", "claude.md", "gemini.md"} or (
        path.as_posix().lower().startswith(("docs/agents/", "docs/superpowers/"))
    ):
        return "artefato interno de agentes"
    if "private" in parts:
        return "artefato privado"
    if name != ".env.example" and (name == ".env" or name.startswith(".env.") or name.endswith(".env")):
        return "ambiente local"
    if name in {".netrc", ".pypirc", "access.json", "config.json"} or parts & {".aws", ".azure", "gcloud"} or re.search(
        r"(^|[-_.])(credentials?|credenciais|secrets?|service[-_]account)([-_.]|$)", name
    ):
        return "credenciais"
    if re.search(r"\.(sqlite3?|db)(-(wal|shm|journal))?$", name):
        return "banco local"
    if re.search(r"(visitors?|visitantes?|sessions?|analytics|access|acessos?|events?|eventos?)", name) and (
        path.suffix.lower() in {".json", ".jsonl", ".ndjson", ".csv", ".tsv", ".sql", ".dump", ".txt"}
    ):
        return "dados de visitantes"
    if ".ssh" in parts or re.match(r"id_(rsa|dsa|ecdsa|ed25519)(\.|$)", name) or (
        path.suffix.lower() in {".pem", ".key", ".p12", ".pfx"}
    ):
        return "chave privada"
    if "logs" in parts or re.search(r"\.log(\.|$)", name):
        return "registro local"
    if ".reports" in parts or name.startswith("gitleaks-report.") or name.endswith("-gitleaks.json"):
        return "relatório privado"
    if path.as_posix() != PUBLIC_ARCHIVE and path.suffix.lower() in {
        ".zip", ".gz", ".tgz", ".tar", ".bz2", ".xz", ".7z", ".rar", ".zst", ".bundle",
    }:
        return "arquivo compactado"
    return None


def private_address(value):
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    if address.version == 6:
        if address.ipv4_mapped:
            address = address.ipv4_mapped
        else:
            return address.is_link_local or address.packed[0] & 0xFE == 0xFC
    a, b, _, _ = address.packed
    return a == 10 or (a == 172 and 16 <= b <= 31) or (
        (a, b) in {(192, 168), (169, 254)}
    ) or (a == 100 and 64 <= b <= 127)


def inventory(root):
    if (root / ".git").exists():
        result = subprocess.run(
            ["git", "-C", str(root), "ls-files", "--cached", "-z"],
            capture_output=True, check=True,
        )
        return sorted({Path(os.fsdecode(name)) for name in result.stdout.split(b"\0") if name})
    files = []
    for directory, directories, names in os.walk(root):
        directories[:] = sorted(set(directories) - CACHE_DIRECTORIES)
        for name in names + [name for name in directories if (Path(directory) / name).is_symlink()]:
            files.append((Path(directory) / name).relative_to(root))
    return sorted(files)


def scan(root):
    for relative in inventory(root):
        path = root / relative
        category = artifact_category(relative)
        if category:
            yield relative, 0, category
            continue
        if path.is_symlink():
            yield relative, 0, "link simbólico"
            continue
        try:
            contents = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        except OSError:
            yield relative, 0, "arquivo indisponível"
            continue
        for number, line in enumerate(contents.splitlines(), start=1):
            if any(private_address(value) for pattern in (IPV4, IPV6) for value in pattern.findall(line)):
                yield relative, number, "rede privada"
            if PERSONAL_PATH.search(line):
                yield relative, number, "caminho pessoal"


def main():
    if len(sys.argv) > 2:
        print("Uso: python3 scripts/check_public_repo.py [diretório]")
        return 2
    root = Path(sys.argv[1]) if len(sys.argv) == 2 else Path(__file__).resolve().parents[1]
    if not root.is_dir():
        print('\".\":0: diretório indisponível')
        return 2
    found = False
    try:
        for path, line, category in scan(root):
            print(f"{json.dumps(path.as_posix(), ensure_ascii=False)}:{line}: {category}")
            found = True
    except (OSError, subprocess.CalledProcessError):
        print('\".\":0: inventário indisponível')
        return 2
    return int(found)


if __name__ == "__main__":
    raise SystemExit(main())
