"""Delivery geometry preserves source detail and keeps startup bounded."""

import copy
import gzip
import hashlib
import importlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

from shapely.geometry import Point, Polygon


def square(left, top, right, bottom):
    return [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]]


def fixture():
    return {
        "schema": "brasilciv-geography-1",
        "land": [square(4, 4, 252, 252), square(120, 100, 140, 150), square(300, 20, 301, 21)],
        "water": [{"id": "water:1", "sourceId": "water", "name": None, "regime": "unknown",
                   "rings": [square(110, 60, 150, 90), square(120, 70, 140, 80)], "bounds": [110, 60, 150, 90]}],
        "rivers": [{"id": "river:1", "sourceId": "rivers", "name": None, "order": None,
                    "upstreamAreaKm2": None, "points": [[100, 25], [120, 24.05], [150, 30], [100, 40]],
                    "bounds": [100, 24.05, 150, 40]}],
        "dunes": [], "beaches": [], "sources": ["water", "rivers"],
        "cover": {"year": 2021, "palette": {"80": "#0000ff"}, "tiles": [[1, 2]]},
        "coverage": {"simplificationM": 50},
    }


def filled(rings, x, y):
    return sum(Polygon(ring).covers(Point(x, y)) for ring in rings) % 2 == 1


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.assertIsNotNone(importlib.util.find_spec("pipeline.delivery"), "Delivery generator is missing")
        self.delivery = importlib.import_module("pipeline.delivery")
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.data = self.root / "web/data"
        self.data.mkdir(parents=True)
        self.source = fixture()
        self.original = gzip.compress(json.dumps(self.source).encode(), mtime=0)
        (self.data / "geography.json.gz").write_bytes(self.original)
        (self.data / "municipalities.json").write_text(json.dumps([{"id": "2605459", "x": 300.5, "y": 20.5}]))

    def build(self):
        self.delivery.build_delivery(self.root)
        return json.loads((self.data / "geography/overview.json").read_text())

    def tile(self, col, row):
        return json.loads((self.data / f"geography/tiles/{col}-{row}.json").read_text())

    def test_holes_crossing_tile_edges_keep_even_odd_fill(self):
        self.build()
        left, right = self.tile(0, 0), self.tile(1, 0)
        self.assertEqual(left["bounds"], [0, 0, 128, 128])
        self.assertTrue(filled(left["land"], 119, 110))
        self.assertFalse(filled(left["land"], 125, 110))
        self.assertFalse(filled(right["land"], 130, 110))
        self.assertTrue(filled(right["land"], 141, 110))
        water = left["water"][0]
        self.assertTrue(filled(water["rings"], 115, 75))
        self.assertFalse(filled(water["rings"], 125, 75))

    def test_outlines_do_not_include_artificial_clip_edges(self):
        self.build()
        tile = self.tile(0, 0)
        lines = tile["coast"] + tile["water"][0]["outline"]
        self.assertTrue(lines)
        for line in lines:
            for start, end in zip(line, line[1:]):
                self.assertFalse(start[0] == end[0] == 128)
                self.assertFalse(start[1] == end[1] == 128)
        self.assertIn([128.0, 4.0], [point for line in tile["coast"] for point in line])

    def test_detail_preserves_vertices_metadata_and_source_order(self):
        self.source["water"].extend({**self.source["water"][0], "id": f"water:{regime}", "regime": regime}
                                    for regime in ("permanent", "seasonal"))
        (self.data / "geography.json.gz").write_bytes(gzip.compress(json.dumps(self.source).encode(), mtime=0))
        self.build()
        tile = self.tile(0, 0)
        self.assertEqual([water["regime"] for water in tile["water"]], ["unknown", "permanent", "seasonal"])
        rivers = tile["rivers"]
        self.assertEqual(len(rivers), 2)
        self.assertEqual(rivers[0]["points"][:2], [[100, 25], [120, 24.05]])
        self.assertEqual(rivers[1]["points"][-1], [100, 40])
        for river in rivers:
            self.assertEqual(river["id"], "river:1")
            self.assertIsNone(river["order"])
            self.assertIsNone(river["upstreamAreaKm2"])
            self.assertIsNone(river["name"])
            self.assertEqual(river["bounds"], [min(p[0] for p in river["points"]), min(p[1] for p in river["points"]),
                                                max(p[0] for p in river["points"]), max(p[1] for p in river["points"])])
        for layer in ("land", "coast"):
            for line in tile[layer]:
                for x, y in line:
                    self.assertTrue(0 <= x <= 128 and 0 <= y <= 128)

    def test_overview_keeps_seat_island_exact_bounds_and_cover(self):
        overview = self.build()
        self.assertTrue(filled(overview["land"], 300.5, 20.5))
        self.assertEqual(overview["bounds"], [4, 4, 301, 252])
        self.assertEqual(overview["cover"], self.source["cover"])
        self.assertEqual(overview["sources"], self.source["sources"])
        self.assertEqual(overview["coverage"]["delivery"]["sourceSha256"], hashlib.sha256(self.original).hexdigest())
        self.assertEqual(overview["detail"]["tiles"], [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]])
        self.assertLessEqual((self.data / "geography/overview.json").stat().st_size, 2_000_000)

    def test_rebuild_is_deterministic_and_source_gzip_is_untouched(self):
        self.build()
        paths = sorted((self.data / "geography").rglob("*.json"))
        first = {p.relative_to(self.data): p.read_bytes() for p in paths}
        self.build()
        self.assertEqual(first, {p.relative_to(self.data): p.read_bytes() for p in paths})
        self.assertEqual((self.data / "geography.json.gz").read_bytes(), self.original)

    def test_invalid_crossing_ring_keeps_even_odd_fill_and_original_edges(self):
        self.source["land"] = [[[100, 20], [150, 70], [100, 70], [150, 20], [100, 20]]]
        (self.data / "geography.json.gz").write_bytes(gzip.compress(json.dumps(self.source).encode(), mtime=0))
        overview = self.build()
        tile = self.tile(0, 0)
        self.assertTrue(filled(tile["land"], 120, 25))
        self.assertFalse(filled(tile["land"], 105, 45))
        source_edges = Polygon(self.source["land"][0]).boundary
        from shapely.geometry import LineString
        for line in tile["coast"]:
            self.assertLess(LineString(line).difference(source_edges).length, .002)
        self.assertIn("fillRepair", overview["coverage"]["delivery"])
        repair = overview["coverage"]["delivery"]["fillRepair"]
        self.assertEqual(repair["invalidSourceRings"], 1)
        self.assertEqual(repair["repairedSourceRings"], 1)

    def test_overview_rejects_oversized_bytes_without_changing_source(self):
        source = copy.deepcopy(self.source)
        source["cover"]["oversized"] = "a" * 2_000_000
        with self.assertRaisesRegex(ValueError, "bytes"):
            self.delivery.build_overview(source, [], "test", [])

    def test_overview_rejects_more_than_2500_required_seat_islands(self):
        source = fixture()
        source["land"] = [square(2 * index, 0, 2 * index + 1, 1) for index in range(2501)]
        seats = [{"x": 2 * index + .5, "y": .5} for index in range(2501)]
        with self.assertRaisesRegex(ValueError, "2500"):
            self.delivery.build_overview(source, seats, "test", [])

    def test_overview_omits_subscale_water_holes_but_preserves_inhabited_holes(self):
        source = fixture()
        source["water"][0]["rings"] = [square(110, 60, 150, 90), square(111, 61, 112, 62), square(125, 75, 126, 76)]
        overview = self.delivery.build_overview(source, [{"x": 125.5, "y": 75.5}], "test", [])
        self.assertTrue(filled(overview["water"][0]["rings"], 111.5, 61.5))
        self.assertFalse(filled(overview["water"][0]["rings"], 125.5, 75.5))

    def test_empty_intersections_do_not_publish_ocean_tiles(self):
        self.source["land"] = [[[0, 0], [300, 0], [300, 300], [0, 0]]]
        for layer in ("water", "rivers"):
            self.source[layer] = []
        (self.data / "geography.json.gz").write_bytes(gzip.compress(json.dumps(self.source).encode(), mtime=0))
        try:
            overview = self.build()
        except (IndexError, ValueError) as error:
            self.fail(f"Empty tile intersection aborted delivery: {error}")
        self.assertNotIn([0, 2], overview["detail"]["tiles"])

    def validate(self):
        from pipeline import check
        self.assertTrue(callable(getattr(check, "validate_delivery", None)), "Delivery validation is missing")
        return check.validate_delivery(self.data, self.source)

    def test_delivery_check_accepts_generated_fixture(self):
        self.build()
        self.assertEqual(self.validate(), [])

    def test_delivery_check_rejects_missing_tile(self):
        self.build()
        (self.data / "geography/tiles/0-0.json").unlink()
        self.assertTrue(any("0-0" in error for error in self.validate()))

    def test_delivery_check_rejects_invented_regime_and_outside_coordinates(self):
        self.build()
        path = self.data / "geography/tiles/0-0.json"
        tile = self.tile(0, 0)
        tile["water"][0]["regime"] = "assumed-permanent"
        tile["land"][0][0] = [129, 15]
        path.write_text(json.dumps(tile))
        errors = self.validate()
        self.assertTrue(any("regime" in error for error in errors))
        self.assertTrue(any("coordenad" in error for error in errors))

    def test_delivery_check_rejects_changed_source_or_overview_bounds(self):
        self.build()
        path = self.data / "geography/overview.json"
        overview = json.loads(path.read_text())
        overview["coverage"]["delivery"]["sourceSha256"] = "wrong"
        overview["bounds"][0] = 0
        path.write_text(json.dumps(overview))
        errors = self.validate()
        self.assertTrue(any("hash" in error for error in errors))
        self.assertTrue(any("limites" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
