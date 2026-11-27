"""Loopback-only HTTP service for the collector and authenticated dashboard."""

import argparse
import base64
import binascii
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
from urllib.parse import parse_qsl, urlsplit

from .store import AnalyticsError, Catalog, MAX_BODY, Store, decode_batch, exact_keys, strict_json


ASSETS = {"/analytics/": ("index.html", "text/html; charset=utf-8"),
          "/analytics/dashboard.js": ("dashboard.js", "text/javascript; charset=utf-8"),
          "/analytics/dashboard.css": ("dashboard.css", "text/css; charset=utf-8")}


def load_config(path):
    config = strict_json(Path(path).read_bytes())
    exact_keys(config, ("username", "password_salt", "password_hash", "password_iterations", "allowed_origins"))
    try:
        salt = bytes.fromhex(config["password_salt"])
        digest = bytes.fromhex(config["password_hash"])
        iterations = config["password_iterations"]
        if config["username"] != "admin" or len(salt) < 16 or len(digest) != 32:
            raise ValueError()
        if type(iterations) is not int or iterations < 600000:
            raise ValueError()
        origins = config["allowed_origins"]
        if type(origins) is not list or not origins:
            raise ValueError()
        for origin in origins:
            if type(origin) is not str:
                raise ValueError()
            parsed = urlsplit(origin)
            if (not parsed.hostname or parsed.username or parsed.password or
                    parsed.path or parsed.query or parsed.fragment or
                    parsed.scheme not in ("http", "https")):
                raise ValueError()
            if parsed.scheme == "http" and parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
                raise ValueError()
            # Evaluating port also rejects malformed ports at startup.
            parsed.port
    except (TypeError, ValueError, AttributeError) as error:
        raise ValueError("Configuração de autenticação inválida") from error
    return config


class AnalyticsServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, store, static_root, config):
        if address[0] != "127.0.0.1":
            raise ValueError("O serviço deve escutar em 127.0.0.1")
        self.store = store
        self.static_root = Path(static_root).resolve()
        self.config = config
        self.password_salt = bytes.fromhex(config["password_salt"])
        self.password_hash = bytes.fromhex(config["password_hash"])
        self.auth_cache = {}
        self.auth_cache_lock = threading.Lock()
        self.auth_slots = threading.BoundedSemaphore(1)
        self.summary_slots = threading.BoundedSemaphore(1)
        super().__init__(address, Handler)

    def service_actions(self):
        try:
            self.store.maintain()
        except sqlite3.Error:
            # Ingestion reports storage failures; never log request or identity data.
            pass

    def handle_error(self, request, client_address):
        # socketserver's default prints a traceback and the client's address.
        pass


class Handler(BaseHTTPRequestHandler):
    server_version = "brasilciv"
    sys_version = ""

    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def log_message(self, format, *args):
        # Access logs would retain client addresses and raw request targets.
        pass

    def respond(self, status, body, content_type="application/json; charset=utf-8", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        self.send_header("Connection", "close")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.close_connection = True
        if self.command != "HEAD":
            self.wfile.write(body)

    def json_response(self, status, body, headers=None):
        self.respond(status, json.dumps(body, ensure_ascii=False, allow_nan=False,
                                      separators=(",", ":")).encode("utf-8"), headers=headers)

    def fail(self, status, code, headers=None):
        self.json_response(status, {"error": code}, headers)

    def send_error(self, code, message=None, explain=None):
        # The base implementation interpolates malformed request details into HTML.
        self.fail(code, "invalid_request")

    def authenticated(self):
        values = self.headers.get_all("Authorization", [])
        if len(values) != 1 or len(values[0]) > 4096:
            return False
        token = hashlib.sha256(values[0].encode("utf-8")).digest()
        now = time.monotonic()
        with self.server.auth_cache_lock:
            if self.server.auth_cache.get(token, 0) > now:
                return True
        try:
            scheme, value = values[0].split(" ", 1)
            if scheme.lower() != "basic":
                return False
            credentials = base64.b64decode(value, validate=True).decode("utf-8")
            username, password = credentials.split(":", 1)
            if not self.server.auth_slots.acquire(blocking=False):
                return None
            try:
                digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), self.server.password_salt,
                                           self.server.config["password_iterations"])
            finally:
                self.server.auth_slots.release()
            password_valid = hmac.compare_digest(digest, self.server.password_hash)
            username_valid = hmac.compare_digest(username.encode("utf-8"), self.server.config["username"].encode("utf-8"))
            valid = password_valid and username_valid
            if valid:
                with self.server.auth_cache_lock:
                    self.server.auth_cache = {key: expiry for key, expiry in self.server.auth_cache.items() if expiry > now}
                    if len(self.server.auth_cache) >= 16:
                        self.server.auth_cache.pop(next(iter(self.server.auth_cache)))
                    self.server.auth_cache[token] = time.monotonic() + 60
            return valid
        except (ValueError, UnicodeError, binascii.Error):
            return False

    def require_auth(self):
        authenticated = self.authenticated()
        if authenticated:
            return True
        if authenticated is None:
            self.fail(503, "temporarily_unavailable", {"Retry-After": "2"})
            return False
        self.fail(401, "unauthorized", {"WWW-Authenticate": 'Basic realm="brasilciv analytics", charset="UTF-8"'})
        return False

    def do_GET(self):
        if self.path == "/health":
            self.json_response(200, {"ok": True})
            return
        if not self.require_auth():
            return
        path, separator, query = self.path.partition("?")
        if path == "/events":
            self.fail(405, "method_not_allowed", {"Allow": "POST"})
        elif path == "/analytics" and not separator:
            self.respond(308, b"", headers={"Location": "analytics/"})
        elif path == "/analytics/api/summary":
            try:
                if separator:
                    pairs = parse_qsl(query, keep_blank_values=True, strict_parsing=True)
                    if len(pairs) != 1 or pairs[0][0] != "days" or pairs[0][1] not in ("7", "30", "90"):
                        raise AnalyticsError()
                    days = int(pairs[0][1])
                else:
                    days = 30
                if not self.server.summary_slots.acquire(blocking=False):
                    self.fail(503, "temporarily_unavailable", {"Retry-After": "2"})
                    return
                try:
                    self.json_response(200, self.server.store.summary(days))
                finally:
                    self.server.summary_slots.release()
            except (AnalyticsError, ValueError):
                self.fail(400, "invalid_request")
            except sqlite3.Error:
                self.fail(503, "temporarily_unavailable")
        elif path in ASSETS and not separator:
            filename, content_type = ASSETS[path]
            target = self.server.static_root / filename
            try:
                if target.is_symlink() or target.resolve().parent != self.server.static_root:
                    raise FileNotFoundError()
                body = target.read_bytes()
            except OSError:
                self.fail(404, "not_found")
                return
            self.respond(200, body, content_type)
        else:
            self.fail(404, "not_found")

    def do_POST(self):
        if self.path != "/events":
            path = self.path.partition("?")[0]
            if path in ASSETS or path in ("/analytics", "/analytics/api/summary", "/health"):
                self.fail(405, "method_not_allowed", {"Allow": "GET"})
            else:
                self.fail(404, "not_found")
            return
        origins = self.headers.get_all("Origin", [])
        if len(origins) != 1 or origins[0] not in self.server.config["allowed_origins"]:
            self.fail(403, "forbidden_origin")
            return
        types = self.headers.get_all("Content-Type", [])
        if len(types) != 1 or types[0].split(";", 1)[0].strip().lower() != "application/json":
            self.fail(415, "unsupported_media_type")
            return
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get_all("Transfer-Encoding") or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,10}", lengths[0]):
            self.fail(400, "invalid_request")
            return
        length = int(lengths[0])
        if length > MAX_BODY:
            self.fail(413, "payload_too_large")
            return
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise AnalyticsError()
            body = decode_batch(raw, self.server.store.catalog)
            result = self.server.store.ingest(body)
            self.json_response(202, result)
        except AnalyticsError as error:
            self.fail(error.status, error.code)
        except sqlite3.Error:
            self.fail(503, "temporarily_unavailable")
        except (TimeoutError, ConnectionError):
            self.close_connection = True

    def unsupported(self):
        if self.command == "HEAD" and not self.require_auth():
            return
        self.fail(405, "method_not_allowed", {"Allow": "POST" if self.path == "/events" else "GET"})

    do_HEAD = unsupported
    do_OPTIONS = unsupported
    do_PUT = unsupported
    do_PATCH = unsupported
    do_DELETE = unsupported
    do_TRACE = unsupported
    do_CONNECT = unsupported


def main():
    parser = argparse.ArgumentParser(description="Coleta de métricas e painel privado do Brasilciv")
    parser.add_argument("--host", default="127.0.0.1", choices=("127.0.0.1",))
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--database", required=True, type=Path)
    parser.add_argument("--data-root", required=True, type=Path)
    parser.add_argument("--static-root", required=True, type=Path)
    parser.add_argument("--config", required=True, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    public_root = args.data_root.resolve().parent
    for private_path in (args.database, args.config):
        if private_path.resolve().is_relative_to(public_root) or private_path.resolve().is_relative_to(args.static_root.resolve()):
            parser.error("Banco e configuração devem ficar fora dos diretórios de arquivos web")
    try:
        config = load_config(args.config)
        store = Store(args.database, Catalog(args.data_root))
        server = AnalyticsServer((args.host, args.port), store, args.static_root, config)
    except (OSError, ValueError, sqlite3.Error):
        parser.error("Não foi possível iniciar o serviço; verifique os arquivos e a configuração")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
