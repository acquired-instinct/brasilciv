"""O servidor local continua atendendo quando um navegador deixa uma conexão aberta."""

import socket
import subprocess
import sys
import unittest
import urllib.request
from pathlib import Path


class ServeTests(unittest.TestCase):
    def test_idle_browser_connection_does_not_block_another_request(self):
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        process = subprocess.Popen(
            [sys.executable, "-u", "-B", "-m", "pipeline", "serve", "--port", str(port)],
            cwd=Path(__file__).resolve().parents[1], stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True,
        )
        idle = None
        try:
            self.assertIn(f"127.0.0.1:{port}", process.stdout.readline())
            idle = socket.create_connection(("127.0.0.1", port), timeout=2)
            idle.sendall(b"GET / HTTP/1.1\r\nHost: localhost\r\n")
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/index.html", timeout=2) as response:
                self.assertEqual(response.status, 200)
                self.assertIn(b"Brasilciv", response.read())
        finally:
            if idle:
                idle.close()
            process.terminate()
            process.wait(timeout=5)
            process.stdout.close()
