"""Gera a configuração e o acesso local sem imprimir a senha."""

import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
from urllib.parse import urlsplit


def origin_argument(value):
    try:
        if not re.fullmatch(r"https?://(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::[0-9]+)?", value,
                            flags=re.IGNORECASE | re.ASCII):
            raise ValueError()
        parsed = urlsplit(value)
        host = parsed.hostname
        if ":" in host:
            address = ipaddress.IPv6Address(host)
            if address.ipv4_mapped is not None:
                raise argparse.ArgumentTypeError("IPv4 embutido em IPv6 não é aceito; use um endereço IPv4 direto.")
            host = address.compressed
        elif re.fullmatch(r"[0-9.]+", host):
            host = str(ipaddress.IPv4Address(host))
        else:
            labels = host.split(".")
            if (not re.fullmatch(r"[a-z][a-z0-9-]*", labels[-1]) or
                    any(label.startswith("xn--") or
                        not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                        for label in labels)):
                raise ValueError()
        if parsed.scheme == "http" and host not in ("localhost", "127.0.0.1", "::1"):
            raise ValueError()
        port = parsed.port
        authority = f"[{host}]" if ":" in host else host
        if port is not None and port != (443 if parsed.scheme == "https" else 80):
            authority += f":{port}"
    except ValueError:
        raise argparse.ArgumentTypeError("Use HTTPS com domínio ASCII sem IDN ou IP completo, sem caminho ou credenciais. HTTP aceita apenas localhost, 127.0.0.1 ou [::1].") from None
    return f"{parsed.scheme}://{authority}"


def base_path_argument(value):
    if (not re.fullmatch(r"(?:/[A-Za-z0-9._~-]+)*", value) or
            any(segment in (".", "..") for segment in value.split("/"))):
        raise argparse.ArgumentTypeError("Use um caminho como /brasilciv, sem barra final, ou uma string vazia para a raiz")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Diretório privado fora do repositório")
    parser.add_argument("--origin", required=True, type=origin_argument,
                        help="Origem pública HTTPS ou endereço HTTP local")
    parser.add_argument("--base-path", default="/brasilciv", type=base_path_argument,
                        help="Caminho público (padrão: /brasilciv); use uma string vazia para a raiz")
    args = parser.parse_args()
    directory = args.directory.resolve()
    if directory.is_relative_to(Path(__file__).resolve().parents[1]):
        parser.error("Use um diretório fora do repositório")
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077:
        parser.error("O diretório deve pertencer ao usuário e ter permissão 0700")
    config_path, access_path = directory / "config.json", directory / "access.json"
    if config_path.exists() or access_path.exists():
        parser.error("Os arquivos já existem; nenhuma credencial foi substituída")
    password, salt = secrets.token_urlsafe(32), secrets.token_bytes(32)
    config = {
        "username": "admin", "password_salt": salt.hex(), "password_iterations": 600000,
        "password_hash": hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600000).hex(),
        "allowed_origins": [args.origin],
    }
    access = {"url": args.origin + args.base_path + "/analytics/",
              "username": "admin", "password": password}
    for path, value in ((config_path, config), (access_path, access)):
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as output:
            json.dump(value, output, ensure_ascii=False, indent=2)
            output.write("\n")
    print("Configuração e acesso criados em arquivos privados. A senha não foi exibida.")


if __name__ == "__main__":
    main()
