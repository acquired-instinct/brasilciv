"""Lossless geography delivery must preserve every source byte."""

import gzip
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pipeline.geography import package_geography
from pipeline.check import load_geography


class GeographyDeliveryTests(unittest.TestCase):
    def test_packaging_preserves_exact_bytes_and_geometry(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory) / "web/data"
            data.mkdir(parents=True)
            payload = {"schema": "brasilciv-geography-1", "land": [[[.001, -0.0], [123.456, 789.012], [.001, -0.0]]], "name": "São Luís"}
            original = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
            source = data / "geography.json"
            source.write_bytes(original)
            record = package_geography(directory)
            compressed = data / "geography.json.gz"
            self.assertTrue(compressed.exists())
            self.assertFalse(source.exists())
            self.assertEqual(gzip.decompress(compressed.read_bytes()), original)
            self.assertEqual(record["uncompressedSha256"], hashlib.sha256(original).hexdigest())
            self.assertEqual(record["sha256"], hashlib.sha256(compressed.read_bytes()).hexdigest())
            self.assertEqual(load_geography(data), payload)

    def test_missing_source_does_not_create_delivery(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(FileNotFoundError):
                package_geography(directory)
            self.assertFalse((Path(directory) / "web/data/geography.json.gz").exists())

    def test_missing_gzip_is_not_replaced_by_plain_file(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            (data / "geography.json").write_text('{"schema":"brasilciv-geography-1"}')
            with self.assertRaises(FileNotFoundError):
                load_geography(data)

    def test_corrupt_gzip_is_rejected_even_with_plain_file_present(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            (data / "geography.json.gz").write_bytes(b"corrupt")
            (data / "geography.json").write_text('{"schema":"brasilciv-geography-1"}')
            with self.assertRaises(OSError):
                load_geography(data)

    def test_failed_compression_preserves_plain_source_and_previous_delivery(self):
        class BrokenCompressor:
            def __init__(self, *, fileobj, **kwargs):
                self.output = fileobj
            def __enter__(self):
                return self
            def __exit__(self, *args):
                pass
            def write(self, chunk):
                self.output.write(b"not-gzip")
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory) / "web/data"
            data.mkdir(parents=True)
            source, destination = data / "geography.json", data / "geography.json.gz"
            source.write_bytes(b'{"land":[]}')
            destination.write_bytes(b"previous-delivery")
            original_gzip = gzip.GzipFile
            def factory(*args, **kwargs):
                return BrokenCompressor(**kwargs) if kwargs.get("mode") == "wb" else original_gzip(*args, **kwargs)
            with patch("gzip.GzipFile", factory), self.assertRaises(OSError):
                package_geography(directory)
            self.assertEqual(source.read_bytes(), b'{"land":[]}')
            self.assertEqual(destination.read_bytes(), b"previous-delivery")


if __name__ == "__main__":
    unittest.main()
