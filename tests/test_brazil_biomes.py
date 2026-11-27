import io
import struct
import unittest

from pipeline.sources.biomes import read_polygon_shapefile, read_dbf
from pipeline.brazil import biome_grid
from pipeline.core.hexgrid import HexGrid
from pipeline.check import validate


class BiomeTests(unittest.TestCase):
    def test_polygon_reader_preserves_parts_and_holes(self):
        points = [(0, 0), (10, 0), (10, 10), (0, 10), (0, 0),
                  (3, 3), (7, 3), (7, 7), (3, 7), (3, 3)]
        body = struct.pack("<I4d2i2i", 5, 0, 0, 10, 10, 2, len(points), 0, 5)
        body += b"".join(struct.pack("<2d", *point) for point in points)
        file = bytes(100) + struct.pack(">2i", 1, len(body) // 2) + body
        rings = read_polygon_shapefile(io.BytesIO(file))
        self.assertEqual(rings, [[points[:5], points[5:]]])

    def test_dbf_reader_keeps_official_id_and_unicode_name(self):
        fields = [("CD_BIOMA", 1), ("NM_BIOMA", 100)]
        header = bytearray(32)
        struct.pack_into("<IHH", header, 4, 1, 97, 102)
        descriptors = b""
        for name, length in fields:
            field = bytearray(32)
            field[:len(name)] = name.encode()
            field[11] = ord("C")
            field[16] = length
            descriptors += field
        record = b" " + b"1" + "Amazônia".encode("utf-8").ljust(100)
        data = bytes(header) + descriptors + b"\r" + record
        self.assertEqual(read_dbf(io.BytesIO(data)), [{"CD_BIOMA": "1", "NM_BIOMA": "Amazônia"}])

    def test_biome_grid_keeps_foreign_and_unknown_cells_zero(self):
        biomes = [{"id": 3, "name": "Cerrado", "rings": [[(-10, -10), (100, -10), (100, 100), (-10, 100), (-10, -10)]]}]
        grid = HexGrid(25, 2, 2)
        result = biome_grid(biomes, lambda x, y: (x, y), grid, [0, -2, -1, 0])
        self.assertEqual(result, [3, 0, 0, 3])

    def test_full_polygon_recovers_land_omitted_by_simplification(self):
        ring = [(1, -10), (10, -10), (10, 10), (1, 10), (1, .5),
                (-1, .5), (-1, -.5), (1, -.5), (1, -10)]
        biomes = [{"id": 3, "name": "Cerrado", "rings": [ring]}]
        result = biome_grid(biomes, lambda x, y: (x, y), HexGrid(25, 1, 1), [0])
        self.assertEqual(result, [3])

    def test_check_rejects_invalid_biome_codes(self):
        errors = validate({"grid": {"cols": 1, "rows": 1}, "biome": [7], "biomes": []}, [], [], {}, {})
        self.assertTrue(any("bioma" in error.lower() for error in errors))


if __name__ == "__main__":
    unittest.main()
