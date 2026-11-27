import unittest

from pipeline.core.geo import MapProjection
from pipeline.geography import project_geometry, dry_land_mask, reframe_world


class PhysicalGeographyTests(unittest.TestCase):
    def test_projected_point_matches_shared_projection(self):
        from shapely.geometry import Point
        projection = MapProjection(-2000, 2500, 220)
        point = project_geometry(Point(-35.195, -5.7564), projection)
        expected = projection(-35.195, -5.7564)
        self.assertAlmostEqual(point.x, expected[0], delta=1e-7)
        self.assertAlmostEqual(point.y, expected[1], delta=1e-7)

    def test_permanent_water_removes_land_but_preserves_islands(self):
        from shapely.geometry import Polygon, Point
        footprint = Polygon([(0, 0), (10, 0), (10, 10), (0, 10)])
        lake = Polygon([(2, 2), (8, 2), (8, 8), (2, 8)], [[(4, 4), (6, 4), (6, 6), (4, 6)]])
        water = [(lake, "permanent"), (Polygon([(0, 0), (1, 0), (1, 1), (0, 1)]), "seasonal")]
        land = dry_land_mask(footprint, water)
        self.assertFalse(land.covers(Point(3, 3)))
        self.assertTrue(land.covers(Point(5, 5)))
        self.assertTrue(land.covers(Point(.5, .5)))

    def test_world_extent_includes_outlying_islands(self):
        world = {"width": 100, "height": 100, "margin": 10, "projection": MapProjection(0, 0, 10).to_dict(), "grid": {"radius": 5, "cols": 13, "rows": 15}}
        boundaries = {"states": {}, "municipalities": {}, "foreign": []}
        result = reframe_world(world, [], [], boundaries, [[(120, 30), (121, 30), (121, 31), (120, 30)]])
        self.assertGreaterEqual(result["width"], 131)


if __name__ == "__main__":
    unittest.main()
