import unittest

from pipeline.check import validate, validate_physical


class PhysicalCheckTests(unittest.TestCase):
    def test_v2_allows_measured_cover_codes(self):
        world = {"schema": "brasilciv-2", "grid": {"cols": 1, "rows": 1}, "cover": [10]}
        errors = validate(world, [], [], {}, {"schema": "brasilciv-2"})
        self.assertFalse(any("vetor cover" in error for error in errors))

    def test_coverage_outside_unit_interval_fails(self):
        errors = validate_physical({"grid": {"cols": 1, "rows": 1}, "coverCoverage": [1.2]}, {}, {})
        self.assertTrue(any("coverCoverage" in error for error in errors))

    def test_unknown_regime_cannot_be_invented(self):
        feature = {"id": "water1", "sourceId": "test", "regime": "assumed-permanent", "rings": [[[0, 0], [1, 0], [0, 1]]]}
        errors = validate_physical({"grid": {"cols": 1, "rows": 1}}, {"water": [feature]}, {"sources": [{"id": "test"}]})
        self.assertTrue(any("regime" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
