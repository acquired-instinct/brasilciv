import json
import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pipeline.core.geo import MapProjection
from pipeline import sites
from pipeline.core import fetch
from pipeline.sources.sites import ANP_URL, IPHAN_URL, WIKIDATA_URL


class SitesTests(unittest.TestCase):
    def setUp(self):
        self.projection = MapProjection(-3000, 1800, 220)
        self.catalog = {"asOf": "2026-11-26", "selectionRule": "Seleção editorial", "landmarks": [{
            "id": "iphan:1057", "name": "Forte dos Reis Magos", "municipalityId": "2408102",
            "sourceName": "Forte dos Reis Magos", "sourceId": "iphan-sicg", "sourceRecordId": "1057",
            "sourceUrl": "https://sicg.iphan.gov.br/sicg/bem/visualizar/1057", "motif": "forte-reis-magos"
        }]}
        self.iphan = {"type": "FeatureCollection", "numberMatched": 1, "features": [{"type": "Feature", "properties": {
            "id_bem": 1057, "identificacao_bem": "Forte dos Reis Magos", "co_iphan": "RN2408102BIED00002"
        }, "geometry": {"type": "Point", "coordinates": [-35.195, -5.7564]}}]}
        self.municipalities = [{"id": "2408102", "name": "Natal", "lon": -35.2, "lat": -5.8}]

    def platform(self, code=10622, kind="FPSO", valid_from="2009-02-17T00:00:00Z"):
        return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [-41.2578, -23.31780002]}, "properties": {
            "COD_INSTALACAO": code, "NOM_INSTALACAO": "FPSO Cidade de Maricá", "SIG_INSTALACAO": "CDM   ",
            "DESC_TIPO_UEP": kind, "DAT_INICIO_VIGENCIA": valid_from, "QTD_PROCESSAMENTO_PETROLEO": 80000
        }}

    def test_landmark_keeps_source_point_instead_of_natal_seat(self):
        result = sites.normalize_landmarks(self.catalog, self.iphan, {"entities": {}}, self.municipalities, self.projection)[0]
        self.assertEqual((result["lon"], result["lat"]), (-35.195, -5.7564))
        self.assertEqual((result["x"], result["y"]), tuple(round(v, 3) for v in self.projection(-35.195, -5.7564)))
        self.assertEqual(result["id"], "iphan:1057")

    def test_unknown_landmark_motif_and_municipal_code_are_rejected(self):
        for key, value in [("motif", "generic-building"), ("municipalityId", "0000000")]:
            catalog = json.loads(json.dumps(self.catalog))
            catalog["landmarks"][0][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                sites.normalize_landmarks(catalog, self.iphan, {"entities": {}}, self.municipalities, self.projection)

    def test_wrong_source_join_and_missing_coordinates_are_rejected(self):
        for change in ["code", "point"]:
            payload = json.loads(json.dumps(self.iphan))
            if change == "code":
                payload["features"][0]["properties"]["co_iphan"] = "RN2400000BIED00002"
            else:
                payload["features"][0]["geometry"]["coordinates"][0] = None
            with self.subTest(change=change), self.assertRaises(ValueError):
                sites.normalize_landmarks(self.catalog, payload, {"entities": {}}, self.municipalities, self.projection)

    def test_landmark_url_identifies_the_same_published_source_record(self):
        for url in ["https://www.wikidata.org/wiki/Q82941", "https://sicg.iphan.gov.br/sicg/bem/visualizar/9999", "http://sicg.iphan.gov.br/sicg/bem/visualizar/1057"]:
            catalog = json.loads(json.dumps(self.catalog))
            catalog["landmarks"][0]["sourceUrl"] = url
            with self.subTest(url=url), self.assertRaises(ValueError):
                sites.normalize_landmarks(catalog, self.iphan, {"entities": {}}, self.municipalities, self.projection)

    def test_wikidata_complement_preserves_coordinate_and_source_name(self):
        catalog = json.loads(json.dumps(self.catalog))
        catalog["landmarks"][0].update({"id": "wikidata:Q82941", "sourceId": "wikidata", "sourceRecordId": "Q82941", "sourceUrl": "https://www.wikidata.org/wiki/Q82941"})
        payload = {"entities": {"Q82941": {"labels": {"pt": {"value": "Nome publicado"}}, "claims": {"P625": [{"mainsnak": {"datavalue": {"value": {"longitude": -35.19, "latitude": -5.75, "globe": "http://www.wikidata.org/entity/Q2"}}}}]}}}}
        result = sites.normalize_landmarks(catalog, self.iphan, payload, self.municipalities, self.projection)[0]
        self.assertEqual(result["sourceName"], "Nome publicado")
        self.assertEqual((result["lon"], result["lat"]), (-35.19, -5.75))
        payload["entities"]["Q82941"]["claims"]["P625"] = []
        with self.assertRaises(ValueError):
            sites.normalize_landmarks(catalog, self.iphan, payload, self.municipalities, self.projection)

    def test_platform_name_never_creates_municipality_operation_or_production(self):
        result, excluded = sites.normalize_platforms({"features": [self.platform()], "numberMatched": 1}, self.projection, "2026-11-26")
        self.assertEqual(excluded, [])
        self.assertEqual(result[0]["id"], "anp:10622")
        self.assertEqual(result[0]["motif"], "offshore-fpso")
        self.assertEqual(result[0]["shortName"], "CDM")
        self.assertIsNone(result[0]["municipalityId"])
        self.assertIsNone(result[0]["operatingStatus"])
        self.assertNotIn("production", result[0])
        self.assertEqual((result[0]["lon"], result[0]["lat"]), (-41.2578, -23.31780002))

    def test_future_dates_are_excluded_and_missing_date_stays_unknown(self):
        features = [self.platform(71430, valid_from="2028-12-19T00:00:00Z"), self.platform(1, valid_from=None), self.platform(2, valid_from="2026-11-26T00:00:00Z")]
        result, excluded = sites.normalize_platforms({"features": features, "numberMatched": 3}, self.projection, "2026-11-26")
        self.assertEqual([row["id"] for row in result], ["anp:1", "anp:2"])
        self.assertIsNone(result[0]["validFrom"])
        self.assertEqual(excluded, [{"id": "anp:71430", "name": "FPSO Cidade de Maricá", "validFrom": "2028-12-19"}])

    def test_all_published_installation_categories_are_explicit(self):
        types = ["FIXA", "FIXA (CONCRETO)", "FPSO", "SEMI SUBMERSÍVEL", "Navio Sonda", "FSO", "BOIA", "FPU", "TLWP", "Navio Tanque"]
        wanted = ["offshore-fixed", "offshore-fixed", "offshore-fpso", "offshore-semisub", "offshore-drillship", "offshore-fso", "offshore-buoy", "offshore-fpu", "offshore-tlwp", "offshore-tanker"]
        features = [self.platform(i + 1, kind) for i, kind in enumerate(types)]
        result, _ = sites.normalize_platforms({"features": features, "numberMatched": 10}, self.projection, "2026-11-26")
        self.assertEqual([row["motif"] for row in result], wanted)

    def test_unknown_type_duplicate_code_and_incomplete_response_fail(self):
        for payload in [
            {"features": [self.platform(kind="OUTRO")], "numberMatched": 1},
            {"features": [self.platform(), self.platform()], "numberMatched": 2},
            {"features": [self.platform()], "numberMatched": 183},
        ]:
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                sites.normalize_platforms(payload, self.projection, "2026-11-26")

    def test_builder_returns_sites_without_writing_generated_json(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "data/curated").mkdir(parents=True)
            (root / "data/curated/landmarks.json").write_text(json.dumps(self.catalog))
            with patch("pipeline.sites.fetch_site_sources", return_value={"iphan": self.iphan, "wikidata": {"entities": {}}, "anp": {"features": [], "numberMatched": 0}, "sources": []}):
                result = sites.build_sites(root, {"projection": self.projection.to_dict()}, self.municipalities, offline=True)
            self.assertEqual(result["sites"]["schema"], "brasilciv-sites-1")
            self.assertEqual(result["sites"]["asOf"], "2026-11-26")
            self.assertFalse((root / "web/data").exists())

    def test_force_refreshes_all_site_sources_and_offline_cache_remains_available(self):
        payloads = {IPHAN_URL: self.iphan, WIKIDATA_URL: {"entities": {}}, ANP_URL: {"features": [self.platform()], "numberMatched": 1}}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "data/curated").mkdir(parents=True)
            (root / "data/curated/landmarks.json").write_text(json.dumps(self.catalog))
            for source_id, filename, url in [("iphan-sicg", "landmarks.json", IPHAN_URL), ("wikidata", "landmarks.json", WIKIDATA_URL), ("anp-sites", "platforms.json", ANP_URL)]:
                cache = root / "data/raw" / source_id
                cache.mkdir(parents=True)
                content = json.dumps(payloads[url]).encode()
                (cache / filename).write_bytes(content)
                (cache / "manifest.json").write_text(json.dumps({filename: {"url": url, "sha256": hashlib.sha256(content).hexdigest(), "bytes": len(content), "retrieved": "2026-11-01T00:00:00+00:00"}}))
            previous_settings = (fetch.RAW, fetch.OFFLINE)
            with patch("pipeline.core.fetch._fetch_to") as network:
                cached = sites.build_sites(root, {"projection": self.projection.to_dict()}, self.municipalities, offline=True)
                self.assertEqual(cached["sites"]["platforms"][0]["name"], "FPSO Cidade de Maricá")
                network.assert_not_called()
            payloads[ANP_URL]["features"][0]["properties"]["NOM_INSTALACAO"] = "Registro atualizado"

            def local_response(url, temporary, *args):
                content = json.dumps(payloads[url]).encode()
                temporary.write_bytes(content)
                return hashlib.sha256(content).hexdigest(), len(content)

            with patch("pipeline.core.fetch._fetch_to", side_effect=local_response) as network:
                refreshed = sites.build_sites(root, {"projection": self.projection.to_dict()}, self.municipalities, force=True)
                self.assertEqual(network.call_count, 3)
                self.assertEqual(refreshed["sites"]["platforms"][0]["name"], "Registro atualizado")
                self.assertTrue(all(source["files"][0]["retrieved"] != "2026-11-01T00:00:00+00:00" for source in refreshed["sources"]))
            with patch("pipeline.core.fetch._fetch_to") as network:
                with self.assertRaises(fetch.OfflineError):
                    sites.build_sites(root, {"projection": self.projection.to_dict()}, self.municipalities, offline=True, force=True)
                network.assert_not_called()
            self.assertEqual((fetch.RAW, fetch.OFFLINE), previous_settings)
            self.assertFalse((root / "web/data").exists())


if __name__ == "__main__":
    unittest.main()
