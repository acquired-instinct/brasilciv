"""Tests of measured terrain, categorical resampling and source provenance."""

import importlib.util
import hashlib
import json
import tempfile
import unittest
import warnings
from pathlib import Path

GEO_AVAILABLE = importlib.util.find_spec("rasterio") is not None


@unittest.skipUnless(GEO_AVAILABLE, "Install the geo extra to test raster generation")
class TerrainRasterTests(unittest.TestCase):
    def setUp(self):
        import numpy as np
        import rasterio
        from rasterio.transform import from_origin
        from rasterio.errors import NotGeoreferencedWarning
        self.np, self.rasterio, self.from_origin = np, rasterio, from_origin
        self.warning_context = warnings.catch_warnings()
        self.warning_context.__enter__()
        warnings.simplefilter("ignore", NotGeoreferencedWarning)
        warnings.simplefilter("ignore", PendingDeprecationWarning)
        self.addCleanup(self.warning_context.__exit__, None, None, None)
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.addCleanup(self.temporary.cleanup)

    def api(self):
        try:
            from pipeline import geography_rasters
        except ImportError:
            self.fail("Measured terrain builder is missing")
        return geography_rasters

    def raster(self, name, values, *, nodata=0, transform=None):
        values = self.np.array(values)
        path = self.root / name
        with self.rasterio.open(path, "w", driver="GTiff", width=values.shape[1],
                               height=values.shape[0], count=1, dtype=values.dtype,
                               crs="EPSG:4326", transform=transform or self.from_origin(-48, -23, 0.25, 0.25),
                               nodata=nodata) as output:
            output.write(values, 1)
        return path

    def test_source_reduction_preserves_cover_classes_and_nodata(self):
        api = self.api()
        values = self.np.array([[0, 0, 10, 10], [0, 0, 10, 10],
                               [40, 40, 60, 60], [40, 40, 60, 60]], dtype="uint8")
        source = self.raster("source.tif", values)
        output = self.root / "reduced.tif"
        api.reduce_raster(source, output, factor=2, categorical=True)
        with self.rasterio.open(output) as dataset:
            self.assertEqual(dataset.read(1).tolist(), [[0, 10], [40, 60]])
            self.assertEqual(dataset.nodata, 0)

    def test_projected_transform_matches_browser_projection(self):
        from pipeline.core.geo import MapProjection
        api = self.api()
        projection = MapProjection(-2100, 1900, 90)
        crs, transform = api.projected_grid(projection.to_dict())
        from rasterio.warp import transform as reproject_points
        for lon, lat in [(-46.6333, -23.5505), (-32.4109, -3.8413), (-60.025, -3.117)]:
            px, py = reproject_points("EPSG:4326", crs, [lon], [lat])
            col, row = ~transform * (px[0], py[0])
            x, y = projection(lon, lat)
            self.assertAlmostEqual(col * 0.25, x, places=6)
            self.assertAlmostEqual(row * 0.25, y, places=6)

    def test_samples_keep_unknown_and_real_anchor_positions(self):
        from pipeline.core.hexgrid import HexGrid
        api = self.api()
        grid = HexGrid(25, 1, 1)
        samples = api.HexSamples(grid)
        samples.add(self.np.array([0.1, 0.2, 0.3, 0.4]), self.np.array([0.1] * 4),
                    self.np.array([0, 10, 40, 40]), self.np.array([self.np.nan, 100, 300, 500]))
        data = samples.finish()
        self.assertEqual(data["cover"], [40])
        self.assertEqual(data["coverCoverage"], [0.75])
        self.assertEqual(data["coverFractions"], [{"10": 1 / 3, "40": 2 / 3}])
        self.assertEqual(data["elev"], [300])
        self.assertEqual(data["relief"], [3])
        self.assertEqual(data["reliefAnchors"], [[0.4, 0.1]])
        self.assertEqual({tuple(anchor) for anchor in data["coverAnchors"][0]},
                         {(0.2, 0.1, 10), (0.3, 0.1, 40), (0.4, 0.1, 40)})
        empty = api.HexSamples(grid).finish()
        self.assertEqual(empty["cover"], [0])
        self.assertEqual(empty["coverCoverage"], [0])
        self.assertEqual(empty["coverFractions"], [{}])
        self.assertEqual(empty["coverAnchors"], [[]])
        self.assertEqual(empty["elev"], [None])
        self.assertEqual(empty["reliefAnchors"], [None])

    def test_footprint_mask_preserves_holes_and_small_islands(self):
        api = self.api()
        rings = [[(0, 0), (1, 0), (1, 1), (0, 1)],
                 [(0.25, 0.25), (0.75, 0.25), (0.75, 0.75), (0.25, 0.75)],
                 [(2, 0), (2.5, 0), (2.5, 0.5), (2, 0.5)]]
        footprint = api.Footprint(rings)
        mask = footprint.mask(0, 0, width=12, height=4)
        self.assertTrue(mask[0, 0])
        self.assertFalse(mask[1, 1])
        self.assertTrue(mask[0, 8])
        self.assertFalse(mask[0, 7])

    def test_builder_outputs_padded_tiles_and_measured_metadata(self):
        from unittest.mock import patch
        from pipeline.core.geo import MapProjection
        from pipeline.core.hexgrid import HexGrid
        api = self.api()
        projection = MapProjection(0, 0, 0)
        world = {"width": 0.8, "height": 0.6, "projection": projection.to_dict(),
                 "grid": HexGrid(25, 1, 1).to_dict()}
        cover = self.np.full((256, 256), 10, dtype="uint8")
        cover[0, 0] = 0
        dem = self.np.full((256, 256), 250, dtype="float32")
        rings = [[(0, 0), (0.8, 0), (0.8, 0.6), (0, 0.6)]]
        with patch.object(api, "prepare_sources", return_value=([], [], [])), \
             patch.object(api, "read_projected_tile", side_effect=[cover, dem]):
            result = api.build_terrain_assets(self.root, world, rings, offline=True)
        self.assertEqual(result["cover"]["displayResolutionM"], 250)
        self.assertEqual(result["cover"]["tiles"], [[0, 0]])
        self.assertEqual(result["cover"]["width"], 4)
        self.assertEqual(result["cover"]["height"], 3)
        self.assertEqual(result["world_updates"]["cover"], [10])
        self.assertEqual(result["world_updates"]["elev"], [250])
        with self.rasterio.open(self.root / "web/data/terrain/0_0.png") as tile:
            self.assertEqual((tile.width, tile.height), (256, 256))
            alpha = tile.read(4)
            self.assertEqual(alpha[0, 0], 0)
            self.assertEqual(alpha[0, 1], 255)
            self.assertEqual(alpha[0, 4], 0)
            self.assertEqual(alpha[3, 0], 0)
        with self.rasterio.open(self.root / "web/data/terrain/overview.png") as overview:
            self.assertEqual((overview.width, overview.height), (4, 3))

    def test_range_reader_fetches_only_needed_bytes_through_source(self):
        try:
            from pipeline.sources.terrain import RangeReader
        except ImportError:
            self.fail("Cached HTTP range reader is missing")
        from unittest.mock import Mock
        values = bytes(range(256)) * 16
        source = Mock()
        source.size = len(values)
        source.read_range.side_effect = lambda start, end: values[start:end + 1]
        reader = RangeReader(source, chunk_size=1024)
        reader.seek(1000)
        self.assertEqual(reader.read(40), values[1000:1040])
        self.assertEqual(source.read_range.call_count, 2)
        reader.seek(1002)
        self.assertEqual(reader.read(10), values[1002:1012])
        self.assertEqual(source.read_range.call_count, 2)
        reader.seek(-10, 2)
        self.assertEqual(reader.read(), values[-10:])

    def test_offline_source_checks_cached_derivative_and_provenance(self):
        try:
            from pipeline.sources.terrain import TerrainTile
        except ImportError:
            self.fail("Reproducible raster cache is missing")
        from pipeline.core.fetch import OfflineError
        source = TerrainTile(self.root, "cover", "S03W045", "https://example.test/source.tif", offline=True)
        with self.assertRaises(OfflineError):
            source.prepare()
        source.directory.mkdir(parents=True)
        source.derived.write_bytes(b"cached-derived-data")
        record = {"path": str(source.derived), "sha256": hashlib.sha256(source.derived.read_bytes()).hexdigest(),
                  "url": source.url, "sourceEtag": "etag", "sourceBytes": 987654,
                  "bytes": source.derived.stat().st_size, "partial": "derived overview", "bounds": [-45, -3, -42, 0]}
        source.record_path.write_text(json.dumps(record))
        self.assertEqual(source.prepare()["sha256"], record["sha256"])
        source.derived.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "checksum"):
            source.prepare()

    def test_projected_mosaic_preserves_nodata_and_category_boundaries(self):
        from affine import Affine
        from pipeline.core.geo import Albers, MapProjection
        api = self.api()
        px, py = Albers()(-46.6, -23.5)
        projection = MapProjection(px - .5, py + .5, 0)
        crs, transform = api.projected_grid(projection.to_dict())
        entries = []
        for index, values in enumerate(([[0, 10], [10, 10]], [[40, 40], [40, 0]])):
            path = self.root / f"part-{index}.tif"
            local_transform = transform * Affine.translation(index * 2, 0)
            with self.rasterio.open(path, "w", driver="GTiff", width=2, height=2, count=1,
                                   dtype="uint8", crs=crs, transform=local_transform, nodata=0) as dataset:
                dataset.write(self.np.array(values, dtype="uint8"), 1)
            entries.append({"path": str(path), "bounds": [-48, -25, -45, -22]})
        result = api.read_projected_tile(entries, crs, transform, 0, 0, categorical=True)
        self.assertEqual(result[:2, :4].tolist(), [[0, 10, 40, 40], [10, 10, 40, 0]])
        self.assertEqual(int(result[2:].sum()), 0)

    def test_anchor_limit_and_grid_assignment_match_shared_hexgrid(self):
        from pipeline.core.hexgrid import HexGrid
        api = self.api()
        grid = HexGrid(25, 5, 4)
        x, y = self.np.meshgrid(self.np.arange(.125, 150, 2), self.np.arange(.125, 110, 2))
        x, y = x.ravel(), y.ravel()
        cover = self.np.full(len(x), 10, dtype="uint8")
        elevation = self.np.full(len(x), self.np.nan)
        samples = api.HexSamples(grid)
        samples.add(x, y, cover, elevation)
        data = samples.finish()
        expected = [0] * grid.size
        for sx, sy in zip(x, y):
            cell = grid.cell_at(sx, sy)
            if cell >= 0:
                expected[cell] += 1
        self.assertEqual(samples.expected.tolist(), expected)
        points = set(zip(x, y))
        for index, anchors in enumerate(data["coverAnchors"]):
            self.assertLessEqual(len(anchors), 7)
            for sx, sy, code in anchors:
                self.assertIn((sx, sy), points)
                self.assertEqual(grid.cell_at(sx, sy), index)
                self.assertEqual(code, 10)

    def test_all_water_island_becomes_unknown_but_mainland_lake_remains(self):
        from unittest.mock import patch
        from pipeline.core.geo import MapProjection
        from pipeline.core.hexgrid import HexGrid
        api = self.api()
        world = {"width": 2, "height": 1, "projection": MapProjection(0, 0, 0).to_dict(),
                 "grid": HexGrid(25, 1, 1).to_dict()}
        rings = [[[0, 0], [1, 0], [1, 1], [0, 1]],
                 [[1.5, 0], [2, 0], [2, .5], [1.5, .5]]]
        cover = self.np.full((256, 256), 10, dtype="uint8")
        cover[0, 0] = 80
        cover[:2, 6:8] = 80
        dem = self.np.full((256, 256), 250, dtype="float32")
        dem[:2, 6:8] = 600
        def read_tile(*args, categorical):
            return (cover if categorical else dem).copy()
        with patch.object(api, "prepare_sources", return_value=([], [], [])), \
             patch.object(api, "read_projected_tile", side_effect=read_tile):
            result = api.build_terrain_assets(self.root, world, rings, offline=True)
        self.assertEqual(result["world_updates"]["coverCoverage"], [.8])
        self.assertEqual(result["world_updates"]["coverFractions"], [{"10": 15 / 16, "80": 1 / 16}])
        self.assertEqual(result["world_updates"]["elev"], [320])
        self.assertEqual(result["cover"]["conflicts"], [{
            "bounds": [1.5, 0, 2, .5], "sampleCount": 4, "validSampleCount": 4,
            "waterSampleCount": 4, "reason": "isolated-land-component-classified-as-water"}])
        with self.rasterio.open(self.root / "web/data/terrain/0_0.png") as image:
            pixels = image.read()
            self.assertEqual(int(pixels[3, 0, 0]), 255)
            self.assertTrue(self.np.all(pixels[3, :2, 6:8] == 0))
        self.assertTrue(self.np.all(cover[:2, 6:8] == 80))

    def test_component_grouping_keeps_holes_with_their_mainland(self):
        api = self.api()
        footprint = api.Footprint([[[0, 0], [10, 0], [10, 10], [0, 10]],
                                   [[2, 2], [8, 2], [8, 8], [2, 8]],
                                   [[3, 3], [4, 3], [4, 4], [3, 4]],
                                   [[20, 0], [21, 0], [21, 1], [20, 1]]])
        self.assertTrue(hasattr(footprint, "components"), "Footprint component grouping is missing")
        self.assertEqual(sorted(component.area for component in footprint.components()), [1, 1, 64])

    def test_mixed_or_unsampled_islands_do_not_create_water_conflicts(self):
        from unittest.mock import patch
        api = self.api()
        footprint = api.Footprint([[[0, 0], [1, 0], [1, 1], [0, 1]],
                                   [[1.5, 0], [2, 0], [2, .5], [1.5, .5]]])
        for island_values in ([[80, 10], [80, 80]], [[0, 0], [0, 0]]):
            cover = self.np.zeros((256, 256), dtype="uint8")
            cover[:2, 6:8] = island_values
            with patch.object(api, "read_projected_tile", return_value=cover):
                _, conflicts = api.isolated_water_conflicts(footprint, [], None, None, 8, 4)
            self.assertEqual(conflicts, [])

    def test_unknown_samples_do_not_hide_an_island_water_conflict(self):
        from unittest.mock import patch
        api = self.api()
        footprint = api.Footprint([[[0, 0], [1, 0], [1, 1], [0, 1]],
                                   [[1.5, 0], [2, 0], [2, .5], [1.5, .5]]])
        cover = self.np.zeros((256, 256), dtype="uint8")
        cover[0, 6] = 80
        with patch.object(api, "read_projected_tile", return_value=cover):
            _, conflicts = api.isolated_water_conflicts(footprint, [], None, None, 8, 4)
        self.assertEqual(len(conflicts), 1)
        self.assertEqual(conflicts[0]["sampleCount"], 4)
        self.assertEqual(conflicts[0]["validSampleCount"], 1)
        self.assertEqual(conflicts[0]["waterSampleCount"], 1)


if __name__ == "__main__":
    unittest.main()
