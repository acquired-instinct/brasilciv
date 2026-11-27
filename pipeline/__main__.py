"""Comandos para gerar, validar e servir o mapa brasileiro."""

import argparse
import functools
import http.server
import sys

from .core import fetch
from .core.paths import WEB


def main():
    parser = argparse.ArgumentParser(description="Pipeline de dados do Brasilciv")
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("all", help="Baixar fontes, gerar dados e validar")
    build.add_argument("--offline", action="store_true", help="Usar somente fontes em cache")
    build.add_argument("--force", action="store_true", help="Baixar novamente as fontes")
    commands.add_parser("check", help="Validar os arquivos do navegador")
    serve = commands.add_parser("serve", help="Servir o mapa em localhost")
    serve.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    if args.command == "serve":
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WEB))
        with http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"Brasilciv: http://127.0.0.1:{args.port}")
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
        return 0
    from .check import check
    if args.command == "all":
        fetch.OFFLINE = args.offline
        from .build_brazil import build
        try:
            build(force=args.force)
        except ImportError as exc:
            print(f"Dependência geográfica ausente. Execute uv run --extra geo python -m pipeline all: {exc}", file=sys.stderr)
            return 1
        except fetch.OfflineError as exc:
            print(f"Fonte ausente no cache. Execute sem --offline para obter o arquivo: {exc}", file=sys.stderr)
            return 1
        except (OSError, ValueError, RuntimeError) as exc:
            print(f"Falha na geração dos dados: {exc}", file=sys.stderr)
            return 1
    return 0 if check() else 1


if __name__ == "__main__":
    raise SystemExit(main())
