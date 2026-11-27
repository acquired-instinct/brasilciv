import unittest
import io
import json

from pipeline.sources.geography import collect_pages, iterate_pages, iter_geojson_features
from pipeline.geography import water_regime


class GeographySourceTests(unittest.TestCase):
    def test_all_pages_collected_and_ids_preserved(self):
        pages = {0: {"features": [{"id": "a"}, {"id": "b"}]}, 2: {"features": [{"id": "c"}]}}
        features = collect_pages(lambda offset, count: pages[offset], 3, 2)
        self.assertEqual([feature["id"] for feature in features], ["a", "b", "c"])

    def test_duplicate_page_ids_fail_instead_of_faking_coverage(self):
        with self.assertRaisesRegex(ValueError, "duplicado"):
            collect_pages(lambda offset, count: {"features": [{"id": "a"}]}, 2, 1)

    def test_streaming_loads_one_page_at_a_time(self):
        calls = []
        def load(offset, count):
            calls.append(offset)
            return {"features": [{"id": str(offset)}]}
        iterator = iterate_pages(load, 2, 1)
        self.assertEqual(calls, [])
        self.assertEqual(next(iterator)["id"], "0")
        self.assertEqual(calls, [0])
        self.assertEqual(list(iterator), [{"id": "1"}])

    def test_streamed_geojson_handles_chunk_boundaries_and_unicode(self):
        text = json.dumps({"type": "FeatureCollection", "features": [{"id": "a", "properties": {"nome": "São Luís"}}, {"id": "b"}]}, ensure_ascii=False)
        features = list(iter_geojson_features(io.StringIO(text), chunk_size=9))
        self.assertEqual(len(features), 2)
        self.assertEqual(features[0]["properties"]["nome"], "São Luís")
        self.assertEqual([feature["id"] for feature in features], ["a", "b"])

    def test_short_download_fails(self):
        with self.assertRaisesRegex(ValueError, "contagem"):
            collect_pages(lambda offset, count: {"features": []}, 2, 1)

    def test_seasonal_and_unknown_water_are_distinct(self):
        self.assertEqual(water_regime("Permanente"), "permanent")
        self.assertEqual(water_regime("Temporário"), "seasonal")
        self.assertEqual(water_regime("Desconhecido"), "unknown")
        self.assertEqual(water_regime(None), "unknown")


if __name__ == "__main__":
    unittest.main()
