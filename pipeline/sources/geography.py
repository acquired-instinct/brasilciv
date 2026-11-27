"""Fontes vetoriais físicas, com downloads completos e paginados."""

import json
import hashlib
import re
from pathlib import Path
from urllib.parse import urlencode

from ..core import fetch
from ..core.source import Source, SourceInfo

WFS = "https://geoservicos.ibge.gov.br/geoserver/ows"
ANA = "https://www.snirh.gov.br/arcgis/rest/services/INDE/Camadas/MapServer/56/query"


def iterate_pages(load_page, total, page_size):
    ids = set()
    for offset in range(0, total, page_size):
        page = load_page(offset, page_size)["features"]
        if not page:
            raise ValueError(f"A contagem recebida difere da fonte: {len(ids)}/{total}")
        for feature in page:
            code = feature.get("id", feature.get("properties", {}).get("OBJECTID"))
            if code is None or code in ids:
                raise ValueError(f"Código ausente ou duplicado na paginação: {code}")
            ids.add(code)
            yield feature
    if len(ids) != total:
        raise ValueError(f"A contagem recebida difere da fonte: {len(ids)}/{total}")


def collect_pages(load_page, total, page_size):
    return list(iterate_pages(load_page, total, page_size))

class GeographySource(Source):
    def __init__(self, root, info, offline=False, force=False):
        self.root, self.info, self._offline = Path(root), info, offline
        self.used_files = set()
        self.force = force

    @property
    def raw_dir(self):
        return self.root / "data/raw" / self.id

    @property
    def offline(self):
        return self._offline

    def get_path(self, url, name):
        manifest_path = self.raw_dir / "manifest.json"
        manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
        if name in manifest and manifest[name]["url"] != url:
            path = Path(name)
            name = str(path.with_name(path.stem + "." + hashlib.sha256(url.encode()).hexdigest()[:16] + path.suffix))
        self.used_files.add(name)
        previous_root, previous_offline = fetch.RAW, fetch.OFFLINE
        try:
            fetch.RAW, fetch.OFFLINE = self.root / "data/raw", self.offline
            path = self.download(url, name, force=self.force)
        finally:
            fetch.RAW, fetch.OFFLINE = previous_root, previous_offline
        return path

    def get(self, url, name):
        return json.loads(self.get_path(url, name).read_text())

    def metadata(self, vintage):
        manifest = json.loads((self.raw_dir / "manifest.json").read_text())
        return {"id": self.id, "title": self.info.title, "publisher": self.info.publisher,
                "url": self.info.homepage, "vintage": vintage, "license": self.info.license,
                "notes": self.info.description,
                "files": [{"path": name, **record} for name, record in sorted(manifest.items()) if name in self.used_files]}


class WFSLayer(GeographySource):
    def __init__(self, root, key, layer, *, cql=None, sort="nome", offline=False, force=False):
        bdia = key == "ibge-dunes"
        title = "Dunas BDIA 2026" if bdia else "BC250 2025: " + key
        info = SourceInfo(key, title, "IBGE", WFS,
                          "Licença específica não identificada; atribuição ao IBGE",
                          "Escala 1:250.000, EPSG:4326 no serviço. Geometria física; não descreve o nível da água nem o solo exposto de hoje.")
        super().__init__(root, info, offline, force)
        self.layer, self.cql, self.sort = layer, cql, sort

    def url(self, offset, count):
        params = dict(service="WFS", version="2.0.0", request="GetFeature", typeNames=self.layer,
                      outputFormat="application/json", srsName="EPSG:4326", count=count,
                      startIndex=offset, sortBy=self.sort)
        if self.cql:
            params["cql_filter"] = self.cql
        return WFS + "?" + urlencode(params)

    def process(self, stream=False):
        if self.id == "ibge-water":
            return self.water_by_ids(stream)
        header = self.get(self.url(0, 0), "count.json")
        total = int(header.get("numberMatched", header.get("totalFeatures")))
        features = iterate_pages(lambda offset, count: self.get(self.url(offset, count), f"pages/{offset}.json"), total, 500)
        return {"features": features if stream else list(features), "originalCount": total}

    def water_by_ids(self, stream):
        params = dict(service="WFS", version="2.0.0", request="GetFeature", typeNames=self.layer,
                      outputFormat="application/json", srsName="EPSG:4326", propertyName="nome", count=50000)
        registry = self.get(WFS + "?" + urlencode(params), "ids.json")
        ids = sorted(feature["id"] for feature in registry["features"])
        total = int(registry["numberMatched"])
        if len(ids) != total or len(set(ids)) != total:
            raise ValueError("A contagem de IDs de água difere da fonte")
        params = dict(service="WFS", version="2.0.0", request="GetFeature", typeNames=self.layer,
                      outputFormat="application/json", srsName="EPSG:4326", count=50000)
        bulk = self.get_path(WFS + "?" + urlencode(params), "bulk-all.json")
        found = set()
        for feature in geojson_file_features(bulk):
            code = feature["id"]
            if code in found:
                raise ValueError("Código duplicado no arquivo completo de água")
            found.add(code)
        if found == set(ids):
            features = geojson_file_features(bulk)
            return {"features": features if stream else list(features), "originalCount": total}
        print(f"A consulta completa retornou {len(found)}/{total}; usando lotes de IDs verificados", flush=True)
        self.used_files.discard(str(bulk.relative_to(self.raw_dir)))
        def load(offset, count):
            batch = ids[offset:offset + count]
            params = dict(service="WFS", version="2.0.0", request="GetFeature", typeNames=self.layer,
                          outputFormat="application/json", srsName="EPSG:4326", resourceID=",".join(batch), count=count)
            page = self.get(WFS + "?" + urlencode(params), f"id-pages/{offset}.json")
            if {feature["id"] for feature in page["features"]} != set(batch):
                raise ValueError("A contagem de IDs no lote de água difere da consulta")
            return page
        features = iterate_pages(load, total, 20)
        return {"features": features if stream else list(features), "originalCount": total}


class ANARivers(GeographySource):
    def __init__(self, root, offline=False, force=False):
        super().__init__(root, SourceInfo("ana-rivers", "Rede de drenagem BHO 2017", "ANA/SNIRH", ANA,
                         "Licença específica não identificada; atribuição à ANA/SNIRH",
                         "BHO bho_2017_v_01_05_50k de 2018-06-22. A ordem é publicada; a largura desenhada é simbólica."), offline, force)

    def process(self, stream=False):
        total = int(self.get(ANA + "?" + urlencode(dict(where="1=1", returnCountOnly="true", f="json")), "count.json")["count"])
        def load(offset, count):
            params = dict(where="1=1", outFields="OBJECTID,COTRECHO,NORIOCOMP,NUSTRAHLER,NUAREAMONT,DSVERSAO",
                          orderByFields="OBJECTID", resultRecordCount=count, resultOffset=offset, outSR=4326, f="geojson")
            return self.get(ANA + "?" + urlencode(params), f"pages/{offset}.json")
        features = iterate_pages(load, total, 2000)
        return {"features": features if stream else list(features), "originalCount": total}


def physical_sources(root, offline=False, force=False):
    return [WFSLayer(root, "ibge-country", "CCAR:BC250_2025_lml_pais_a", cql="nome='Brasil'", offline=offline, force=force),
            WFSLayer(root, "ibge-water", "CCAR:BC250_2025_hid_massa_dagua_a", offline=offline, force=force),
            ANARivers(root, offline, force),
            WFSLayer(root, "ibge-dunes", "BDIA:geom_area", cql="forma='duna'", sort="id1", offline=offline, force=force),
            WFSLayer(root, "ibge-beaches", "CCAR:BC250_2025_rel_elemento_fisiografico_natural_a", cql="tipoelemnat='Praia'", offline=offline, force=force)]



def iter_geojson_features(stream, chunk_size=1048576):
    buffer = ""
    pattern = re.compile(r'"features"\s*:\s*\[')
    while True:
        chunk = stream.read(chunk_size)
        if not chunk:
            raise ValueError("GeoJSON incompleto: lista de feições ausente")
        buffer += chunk
        match = pattern.search(buffer)
        if match:
            buffer = buffer[match.end():]
            break
    decoder = json.JSONDecoder()
    while True:
        buffer = buffer.lstrip()
        if buffer.startswith(","):
            buffer = buffer[1:].lstrip()
        if buffer.startswith("]"):
            return
        try:
            feature, end = decoder.raw_decode(buffer)
        except json.JSONDecodeError:
            chunk = stream.read(chunk_size)
            if not chunk:
                raise ValueError("GeoJSON incompleto durante a leitura de uma feição")
            buffer += chunk
            continue
        yield feature
        buffer = buffer[end:]


def geojson_file_features(path):
    with Path(path).open(encoding="utf-8") as stream:
        yield from iter_geojson_features(stream)
