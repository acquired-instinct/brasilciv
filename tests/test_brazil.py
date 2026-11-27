import unittest

from pipeline.core.geo import Albers, MapProjection, Shape
from pipeline.check import validate
from pipeline.core.hexgrid import HexGrid
from pipeline.brazil import elevation_grid
from pipeline.brazil import state_id, sidra_number, normalize_seats, normalize_series


class BrazilTests(unittest.TestCase):
    def test_albers_inverse_brasilia(self):
        projection = Albers()
        lon, lat = -47.882778, -15.793889
        recovered = projection.inverse(*projection(lon, lat))
        self.assertAlmostEqual(recovered[0], lon, delta=1e-7)
        self.assertAlmostEqual(recovered[1], lat, delta=1e-7)

    def test_albers_inverse_boa_vista(self):
        projection = Albers()
        lon, lat = -60.673333, 2.819722
        recovered = projection.inverse(*projection(lon, lat))
        self.assertAlmostEqual(recovered[0], lon, delta=1e-7)
        self.assertAlmostEqual(recovered[1], lat, delta=1e-7)

    def test_current_state_division_without_microregion(self):
        municipality = {"id": 5101837, "microrregiao": None,
            "regiao-imediata": {"regiao-intermediaria": {"UF": {"id": 51}}}}
        self.assertEqual(state_id(municipality), "51")

    def test_gdp_thousand_reais(self):
        self.assertEqual(sidra_number("1066825105", multiplier=1000), 1066825105000)

    def test_suppressed_value_stays_missing(self):
        self.assertIsNone(sidra_number("...", multiplier=1000))
        self.assertIsNone(sidra_number("-"))
        self.assertIsNone(sidra_number("X"))

    def test_official_seat_categories_and_capital_duplicates(self):
        rows = [
            {"CD_MUN": "3550308", "CT_LOCALIDADE": "Cidade", "SCT_LOCALIDADE": "Sede Municipal", "LAT_LOCALIDADE": -23.55, "LONG_LOCALIDADE": -46.58},
            {"CD_MUN": "3550308", "CT_LOCALIDADE": "Cidade", "SCT_LOCALIDADE": "Capital Estadual", "LAT_LOCALIDADE": -23.55, "LONG_LOCALIDADE": -46.58},
            {"CD_MUN": "2605459", "CT_LOCALIDADE": "Distrito Estadual de Fernando de Noronha", "SCT_LOCALIDADE": "", "LAT_LOCALIDADE": -3.84, "LONG_LOCALIDADE": -32.41},
            {"CD_MUN": "1100015", "CT_LOCALIDADE": "Vila", "SCT_LOCALIDADE": None, "LAT_LOCALIDADE": -12, "LONG_LOCALIDADE": -62},
        ]
        seats = normalize_seats(rows)
        self.assertEqual(set(seats), {"3550308", "2605459"})
        self.assertTrue(seats["3550308"]["capital"])
        self.assertEqual(seats["2605459"]["lon"], -32.41)

    def test_series_units_and_historical_absence(self):
        data = [{"id": "37", "unidade": "Mil Reais", "resultados": [{"series": [
            {"localidade": {"id": "3550308"}, "serie": {"2023": "1066825105"}},
            {"localidade": {"id": "5101837"}, "serie": {"2023": "..."}},
        ]}]}]
        values = normalize_series(data, "2023")
        self.assertEqual(values["37"]["3550308"], 1066825105000)
        self.assertIsNone(values["37"]["5101837"])

    def test_map_projection_round_trip(self):
        projection = MapProjection(-2000, 2500, 200)
        x, y = projection(-47.88, -15.79)
        lon, lat = projection.inverse(x, y)
        self.assertAlmostEqual(lon, -47.88, delta=1e-7)
        self.assertAlmostEqual(lat, -15.79, delta=1e-7)
        self.assertEqual(projection.to_dict()["lon0"], -54)

    def test_shape_preserves_holes(self):
        shape = Shape([[(0, 0), (10, 0), (10, 10), (0, 10)], [(3, 3), (7, 3), (7, 7), (3, 7)]])
        self.assertTrue(shape.contains(1, 1))
        self.assertFalse(shape.contains(5, 5))

    def test_check_rejects_incomplete_world_vectors(self):
        errors = validate({"grid": {"cols": 2, "rows": 2}, "owner": [0]}, [], [], {}, {})
        self.assertTrue(any("owner" in error for error in errors))

    def test_check_rejects_nonfinite_foreign_rings(self):
        rings = [[[0, 0], [1, float("nan")], [0, 1]]]
        errors = validate({"grid": {"cols": 1, "rows": 1}}, [], [], {"foreign": rings}, {})
        self.assertTrue(any("estrangeiro" in error for error in errors))

    def test_elevation_keeps_missing_cells_and_separates_ocean(self):
        grid = HexGrid(25, 2, 2)
        samples = [(0, 0, 100), (0, 0, 300), (0, 0, -500), (44, 0, -50)]
        elev, relief = elevation_grid(samples, lambda x, y: (x, y), grid, [0, -1, 0, 0])
        self.assertEqual(elev, [200, -50, None, None])
        self.assertEqual(relief[0], 2)
        self.assertEqual(relief[1:], [0, 0, 0])


if __name__ == "__main__":
    unittest.main()
