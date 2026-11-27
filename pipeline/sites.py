"""Catálogo editorial de marcos e cadastro de instalações marítimas."""

import json
import math
import re
from datetime import date
from pathlib import Path
from urllib.parse import quote

from .core.geo import MapProjection
from .sources.sites import ANP_URL, fetch_site_sources

LANDMARK_MOTIFS = {
    "masp", "cristo-redentor", "congresso-nacional", "teatro-amazonas", "ver-o-peso",
    "elevador-lacerda", "teatro-jose-de-alencar", "forte-reis-magos", "sao-francisco-ouro-preto",
    "sao-miguel-arcanjo", "rosario-cuiaba", "jardim-botanico-curitiba", "usina-gasometro", "palacio-leoes"
}
PLATFORM_MOTIFS = {
    "FIXA": "offshore-fixed", "FIXA (CONCRETO)": "offshore-fixed", "FPSO": "offshore-fpso",
    "SEMI SUBMERSÍVEL": "offshore-semisub", "Navio Sonda": "offshore-drillship", "FSO": "offshore-fso",
    "BOIA": "offshore-buoy", "FPU": "offshore-fpu", "TLWP": "offshore-tlwp", "Navio Tanque": "offshore-tanker"
}


def point_coordinates(geometry):
    if not geometry or geometry.get("type") != "Point":
        raise ValueError("Lugar sem geometria pontual")
    point = geometry.get("coordinates", [])
    if len(point) < 2 or any(not isinstance(v, (int, float)) or not math.isfinite(v) for v in point[:2]):
        raise ValueError("Coordenadas pontuais ausentes ou inválidas")
    lon, lat = point[:2]
    if not -180 <= lon <= 180 or not -90 <= lat <= 90:
        raise ValueError("Coordenadas fora dos limites geográficos")
    return lon, lat


def normalize_landmarks(catalog, iphan, wikidata, municipalities, projection):
    municipal_ids = {row["id"] for row in municipalities}
    iphan_by_id = {str(feature["properties"]["id_bem"]): feature for feature in iphan["features"]}
    result, ids = [], set()
    for item in catalog["landmarks"]:
        identifier, municipality = item["id"], item["municipalityId"]
        source_id = item["sourceId"]
        if identifier in ids or identifier != ("iphan:" if source_id == "iphan-sicg" else "wikidata:") + item["sourceRecordId"]:
            raise ValueError("Identificador de marco duplicado ou incompatível com a fonte")
        if municipality not in municipal_ids or not re.fullmatch(r"\d{7}", municipality):
            raise ValueError("Município de marco não existe no cadastro")
        if item["motif"] not in LANDMARK_MOTIFS:
            raise ValueError("Marco sem motivo próprio conhecido")
        source_record = item["sourceRecordId"]
        expected_url = ("https://sicg.iphan.gov.br/sicg/bem/visualizar/" if source_id == "iphan-sicg" else "https://www.wikidata.org/wiki/") + source_record
        if item["sourceUrl"] != expected_url:
            raise ValueError("URL da fonte de marco inválida")
        if source_id == "iphan-sicg":
            feature = iphan_by_id.get(item["sourceRecordId"])
            if not feature:
                raise ValueError("Marco selecionado ausente na resposta IPHAN")
            properties = feature["properties"]
            code = re.match(r"[A-Z]{2}(\d{7})", properties.get("co_iphan") or "")
            if not code or code.group(1) != municipality:
                raise ValueError("Código municipal não corresponde ao registro IPHAN")
            lon, lat = point_coordinates(feature["geometry"])
            source_name = properties["identificacao_bem"]
        elif source_id == "wikidata":
            entity = wikidata["entities"].get(item["sourceRecordId"])
            claims = entity.get("claims", {}).get("P625", []) if entity else []
            if not claims:
                raise ValueError("Marco Wikidata sem coordenadas verificáveis")
            coordinate = claims[0]["mainsnak"]["datavalue"]["value"]
            if coordinate.get("globe") != "http://www.wikidata.org/entity/Q2":
                raise ValueError("Coordenada Wikidata não corresponde à Terra")
            lon, lat = point_coordinates({"type": "Point", "coordinates": [coordinate["longitude"], coordinate["latitude"]]})
            source_name = entity["labels"]["pt"]["value"]
        else:
            raise ValueError("Fonte de marco desconhecida")
        x, y = projection(lon, lat)
        result.append({"id": identifier, "name": item["name"], "sourceName": source_name,
                       "municipalityId": municipality, "lon": lon, "lat": lat, "x": round(x, 3), "y": round(y, 3),
                       "motif": item["motif"], "sourceId": source_id, "sourceUrl": item["sourceUrl"]})
        ids.add(identifier)
    return result


def normalize_platforms(payload, projection, as_of):
    cutoff = date.fromisoformat(as_of)
    features = payload["features"]
    if int(payload["numberMatched"]) != len(features):
        raise ValueError("Resposta ANP incompleta")
    result, excluded, ids = [], [], set()
    for feature in features:
        props = feature["properties"]
        code = str(props["COD_INSTALACAO"])
        if not re.fullmatch(r"\d+", code) or code in ids:
            raise ValueError("Código ANP ausente ou duplicado")
        ids.add(code)
        lon, lat = point_coordinates(feature["geometry"])
        installation_type = props["DESC_TIPO_UEP"].strip()
        if installation_type not in PLATFORM_MOTIFS:
            raise ValueError("Tipo de instalação ANP sem motivo explícito")
        raw_date = props.get("DAT_INICIO_VIGENCIA")
        valid_from = date.fromisoformat(raw_date[:10]).isoformat() if raw_date else None
        name = props["NOM_INSTALACAO"].strip()
        identifier = "anp:" + code
        if valid_from and date.fromisoformat(valid_from) > cutoff:
            excluded.append({"id": identifier, "name": name, "validFrom": valid_from})
            continue
        x, y = projection(lon, lat)
        result.append({"id": identifier, "name": name, "shortName": (props.get("SIG_INSTALACAO") or name).strip(),
                       "installationType": installation_type, "lon": lon, "lat": lat, "x": round(x, 3), "y": round(y, 3),
                       "motif": PLATFORM_MOTIFS[installation_type], "sourceId": "anp-sites",
                       "sourceUrl": ANP_URL + "&cql_filter=" + quote("COD_INSTALACAO=" + code),
                       "validFrom": valid_from, "operatingStatus": None, "municipalityId": None})
    return sorted(result, key=lambda row: int(row["id"].split(":")[1])), sorted(excluded, key=lambda row: row["id"])


def build_sites(root, world, municipalities, *, offline=False, force=False):
    root = Path(root)
    catalog = json.loads((root / "data/curated/landmarks.json").read_text())
    payloads = fetch_site_sources(root, offline=offline, as_of=catalog["asOf"], force=force)
    projection = MapProjection(**world["projection"])
    landmarks = normalize_landmarks(catalog, payloads["iphan"], payloads["wikidata"], municipalities, projection)
    platforms, excluded = normalize_platforms(payloads["anp"], projection, catalog["asOf"])
    return {"sites": {"schema": "brasilciv-sites-1", "asOf": catalog["asOf"], "selectionRule": catalog["selectionRule"],
                      "landmarks": landmarks, "platforms": platforms, "excludedFuturePlatforms": excluded}, "sources": payloads["sources"]}
