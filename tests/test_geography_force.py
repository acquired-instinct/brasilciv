"""Forced refresh must replace source caches, including cached missing tiles."""

import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pipeline.core.source import SourceInfo
from pipeline.sources.geography import GeographySource, physical_sources
from pipeline.sources.terrain import TerrainTile


class Response(io.BytesIO):
    status = 206
    def __init__(self, body=b"2", **headers):
        super().__init__(body)
        self.headers = {"Content-Length": str(len(body)), "ETag": "v2", **headers}


class ForceTests(unittest.TestCase):
    def test_vector_force_refreshes_existing_cache(self):
        with tempfile.TemporaryDirectory() as directory:
            info = SourceInfo("test-vector", "Teste", "Teste", "https://example.test/", "", "")
            source = GeographySource(directory, info)
            body = b'{"version":1}'
            def receive(url, path, timeout, headers, binary):
                path.write_bytes(body)
                return hashlib.sha256(body).hexdigest(), len(body)
            with patch("pipeline.core.fetch._fetch_to", receive):
                self.assertEqual(source.get("https://example.test/vector", "data.json")["version"], 1)
                body = b'{"version":2}'
                self.assertEqual(source.get("https://example.test/vector", "data.json")["version"], 1)
                source.force = True
                self.assertEqual(source.get("https://example.test/vector", "data.json")["version"], 2)

    def test_complete_builder_propagates_force_to_geography_and_sites(self):
        from contextlib import ExitStack
        from pipeline import build_brazil
        geometry = {"type": "Polygon", "coordinates": [[[-50, -18], [-45, -18], [-45, -14], [-50, -14], [-50, -18]]]}
        variables = {key: {"1": 1, "11": 1, "1100015": 1} for key in ("9324", "93", "37", "6318", "614")}
        data = {"states": [{"id": 11, "sigla": "RO", "nome": "Rondônia", "regiao": {"nome": "Norte"}}],
                "municipalities": [{"id": 1100015, "nome": "Teste", "regiao-imediata": {"regiao-intermediaria": {"UF": {"id": 11}}}}],
                "values": variables, "stateShapes": {"features": [{"properties": {"codarea": "11"}, "geometry": geometry}]},
                "municipalShapes": {"1100015": geometry}}
        payloads = {"IBGE": data, "IBGESeats": {"1100015": {"lon": -48, "lat": -16, "capital": True}},
                    "NaturalEarth": [], "Etopo": [], "IBGEBiomes": []}
        class Input:
            def __init__(self, name):
                self.id, self.payload = name, payloads[name]
            def fetch(self, force=False):
                pass
            def process(self):
                return self.payload
        received, written = {}, {}
        def physical(root, world, municipalities, states, boundaries, **options):
            received["geography"] = options.get("force", False)
            return {"world": world, "boundaries": boundaries, "sources": [], "geography": {"coverage": {}, "cover": {"sourceId": "test", "year": 2021, "sourceResolutionM": 10, "displayResolutionM": 250, "sampling": "fixture"}}}
        def sites(root, world, municipalities, **options):
            received["sites"] = options.get("force", False)
            return {"sites": {}, "sources": []}
        with ExitStack() as stack:
            for name in payloads:
                stack.enter_context(patch.object(build_brazil, name, lambda name=name: Input(name)))
            stack.enter_context(patch.object(build_brazil, "save_interim", lambda *args: None))
            stack.enter_context(patch.object(build_brazil, "source_metadata", lambda source, vintage: {"id": source.id}))
            stack.enter_context(patch.object(build_brazil, "write_web", lambda name, value: written.update({name: value})))
            stack.enter_context(patch("pipeline.geography.build_geography", physical))
            stack.enter_context(patch("pipeline.geography.package_geography", lambda root: {"url": "data/geography.json.gz"}))
            stack.enter_context(patch("pipeline.delivery.build_delivery", lambda root: {}))
            stack.enter_context(patch("pipeline.sites.build_sites", sites))
            build_brazil.build(force=True)
        self.assertEqual(received, {"geography": True, "sites": True})
        self.assertIn("sites.json", written)

    def test_physical_source_factory_propagates_force(self):
        with tempfile.TemporaryDirectory() as directory:
            sources = physical_sources(directory, force=True)
            self.assertTrue(all(source.force for source in sources))

    def test_raster_force_rechecks_cached_missing_source(self):
        with tempfile.TemporaryDirectory() as directory:
            tile = TerrainTile(directory, "cover", "test", "https://example.test/tile.tif")
            tile.directory.mkdir(parents=True)
            tile.record_path.write_text(json.dumps({"missing": True, "retrieved": "2000-01-01"}))
            tile.force = True
            def reduce(source, destination, **kwargs):
                Path(destination).write_bytes(b"fresh-raster")
                return {}
            with patch("urllib.request.urlopen", return_value=Response()), patch("pipeline.geography_rasters.reduce_raster", reduce):
                record = tile.prepare()
            self.assertFalse(record.get("missing"))
            self.assertEqual(tile.derived.read_bytes(), b"fresh-raster")

    def test_raster_force_refreshes_cached_range(self):
        with tempfile.TemporaryDirectory() as directory:
            tile = TerrainTile(directory, "cover", "test", "https://example.test/tile.tif")
            cached = tile.directory / "ranges/0-0.bin"
            cached.parent.mkdir(parents=True)
            cached.write_bytes(b"1")
            cached.with_suffix(".bin.json").write_text(json.dumps({"sha256": hashlib.sha256(b"1").hexdigest(), "sourceEtag": "v1", "contentRange": "bytes 0-0/1"}))
            tile.force, tile.size, tile.etag = True, 1, "v2"
            with patch("urllib.request.urlopen", return_value=Response(**{"Content-Range": "bytes 0-0/1"})):
                try:
                    values = tile.read_range(0, 0)
                except ValueError:
                    self.fail("A leitura forçada reutilizou o intervalo antigo")
            self.assertEqual(values, b"2")


if __name__ == "__main__":
    unittest.main()
