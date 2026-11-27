"""Validação dos cinco arquivos do navegador."""

import json
import math

from .core.paths import WEB_DATA

METRICS = ("population", "censusPopulation", "gdp", "area", "density")
VECTORS = ("owner", "municipality", "elev", "water", "relief", "cover")


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def validate(world, municipalities, states, boundaries, meta):
    errors = []
    size = world.get("grid", {}).get("cols", 0) * world.get("grid", {}).get("rows", 0)
    for name in VECTORS:
        vector = world.get(name, [])
        if len(vector) != size:
            errors.append(f"Vetor {name}: {len(vector)} entradas, esperado {size}")
    if "biome" in world or "biomes" in world:
        biomes = world.get("biome", [])
        if len(biomes) != size or any(not isinstance(code, int) or isinstance(code, bool) or not 0 <= code <= 6 for code in biomes):
            errors.append("Vetor de biomas inválido")
        if [row.get("id") for row in world.get("biomes", [])] != [1, 2, 3, 4, 5, 6]:
            errors.append("Catálogo de biomas difere dos seis códigos oficiais")
        if len(biomes) == len(world.get("owner", [])) and any(code != 0 and owner < 0 for code, owner in zip(biomes, world.get("owner", []))):
            errors.append("Bioma atribuído a oceano ou território estrangeiro")
    if not size:
        errors.append("Grade vazia")
    if len(states) != 27:
        errors.append(f"UFs: {len(states)}, esperado 27")
    state_ids = {row["id"] for row in states}
    city_ids = {row["id"] for row in municipalities}
    for name, rows, digits in (("UF", states, 2), ("município", municipalities, 7)):
        ids = [row["id"] for row in rows]
        if ids != sorted(set(ids)):
            errors.append(f"Códigos de {name} duplicados ou fora de ordem")
        for row in rows:
            if not isinstance(row["id"], str) or len(row["id"]) != digits or not row["id"].isdigit():
                errors.append(f"Código inválido: {row['id']}")
            for key in ("x", "y"):
                if not finite(row.get(key)):
                    errors.append(f"Coordenada {key} inválida: {row['id']}")
            for key in METRICS:
                if key not in row or row[key] is not None and (not finite(row[key]) or row[key] < 0):
                    errors.append(f"Métrica {key} inválida: {row['id']}")
    for row in municipalities:
        if row.get("stateId") not in state_ids:
            errors.append(f"UF ausente: {row['id']}")
        if not finite(row.get("lon")) or not -180 <= row["lon"] <= 180 or not finite(row.get("lat")) or not -90 <= row["lat"] <= 90:
            errors.append(f"Sede inválida: {row['id']}")
        if not isinstance(row.get("cell"), int) or not 0 <= row["cell"] < size:
            errors.append(f"Célula da sede inválida: {row['id']}")
    if sum(row.get("capital") is True for row in municipalities) != 27:
        errors.append("O cadastro precisa identificar 27 capitais")
    for state in states:
        capital = next((row for row in municipalities if row["id"] == state.get("capitalId")), None)
        if not capital or not capital["capital"] or capital["stateId"] != state["id"]:
            errors.append(f"Capital inválida: {state['id']}")
    for name, ids in (("states", state_ids), ("municipalities", city_ids)):
        shapes = boundaries.get(name, {})
        if set(shapes) != ids:
            errors.append(f"Cobertura de limites {name} difere do cadastro")
        for code, rings in shapes.items():
            if not rings or any(len(ring) < 3 or any(len(point) != 2 or not all(finite(v) for v in point) for point in ring) for ring in rings):
                errors.append(f"Limite inválido: {code}")
    foreign_rings = boundaries.get("foreign", [])
    if not foreign_rings or any(len(ring) < 3 or any(len(point) != 2 or not all(finite(v) for v in point) for point in ring) for ring in foreign_rings):
        errors.append("Limite estrangeiro ausente ou inválido")
    for name, low, high in (("owner", -2, len(states) - 1), ("municipality", -1, len(municipalities) - 1), ("water", 0, 3), ("relief", 0, 4), ("cover", 0, 100)):
        if any(not isinstance(v, int) or isinstance(v, bool) or not low <= v <= high for v in world.get(name, [])):
            errors.append(f"Índice inválido no vetor {name}")
    if any(v is not None and not finite(v) for v in world.get("elev", [])):
        errors.append("Elevação inválida")
    if any(code not in {0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100} for code in world.get("cover", [])):
        errors.append("Classe desconhecida no vetor cover")
    if world.get("schema") not in {"brasilciv-1", "brasilciv-2"} or meta.get("schema") != world.get("schema"):
        errors.append("Contrato desconhecido")
    count = meta.get("geography", {}).get("registry", {}).get("municipalityCount")
    if count != len(municipalities):
        errors.append("Contagem territorial não documentada")
    if world.get("states") != [{k: row[k] for k in ("id", "abbr", "name")} for row in states]:
        errors.append("Ordem das UFs no mundo difere do cadastro")
    if size and all(len(world.get(name, [])) == size for name in VECTORS):
        state_index = {row["id"]: i for i, row in enumerate(states)}
        for i, municipal_index in enumerate(world["municipality"]):
            if 0 <= municipal_index < len(municipalities) and world["owner"][i] != state_index.get(municipalities[municipal_index]["stateId"]):
                errors.append(f"Dono da célula {i} difere da UF municipal")
                break
        if -2 not in world["owner"]:
            errors.append("Terra estrangeira ausente")
    return errors


def check():
    try:
        data = {key: json.loads((WEB_DATA / f"{key}.json").read_text()) for key in ("world", "municipalities", "states", "boundaries", "meta")}
    except (OSError, ValueError) as exc:
        print(f"FAIL: Arquivo de dados ausente ou inválido: {exc}")
        return False
    errors = validate(**data)
    if data["world"].get("schema") == "brasilciv-2":
        try:
            geography = load_geography(WEB_DATA)
            sites = json.loads((WEB_DATA / "sites.json").read_text())
        except (OSError, ValueError) as exc:
            errors.append(f"Arquivo físico ausente ou inválido: {exc}")
        else:
            errors.extend(validate_physical(data["world"], geography, data["meta"], WEB_DATA.parent))
            errors.extend(validate_delivery(WEB_DATA, geography))
            errors.extend(validate_sites(sites, data["municipalities"], data["world"], data["meta"]))
    for error in errors:
        print(f"FAIL: {error}")
    if not errors:
        print(f"OK: {len(data['states'])} UFs, {len(data['municipalities'])} municípios; {len(data['world']['owner'])} células válidas")
    return not errors


def validate_physical(world, geography, meta, root=None):
    from pathlib import Path
    import struct
    errors = []
    size = world.get("grid", {}).get("cols", 0) * world.get("grid", {}).get("rows", 0)
    codes = {0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100}
    for name in ("coverCoverage", "coverFractions", "coverAnchors", "reliefAnchors"):
        if len(world.get(name, [])) != size:
            errors.append(f"Vetor físico {name} com tamanho incorreto")
    if any(not finite(v) or not 0 <= v <= 1 for v in world.get("coverCoverage", [])):
        errors.append("coverCoverage fora do intervalo 0 a 1")
    for fractions in world.get("coverFractions", []):
        if not isinstance(fractions, dict) or any(key not in {str(code) for code in codes if code} or not finite(value) or not 0 <= value <= 1 for key, value in fractions.items()):
            errors.append("coverFractions inválido")
            break
        if fractions and abs(sum(fractions.values()) - 1) > 1e-6:
            errors.append("coverFractions não normalizado")
            break
    def point_valid(point, count=2):
        return isinstance(point, (list, tuple)) and len(point) == count and all(finite(v) for v in point[:2])
    for anchors in world.get("coverAnchors", []):
        if not isinstance(anchors, list) or len(anchors) > 7 or any(not point_valid(point, 3) or point[2] not in codes - {0} for point in anchors):
            errors.append("coverAnchors inválido")
            break
    if any(point is not None and not point_valid(point) for point in world.get("reliefAnchors", [])):
        errors.append("reliefAnchors inválido")
    if geography.get("schema") != "brasilciv-geography-1":
        errors.append("Contrato de geografia desconhecido")
    def rings_valid(rings):
        return bool(rings) and all(len(ring) >= 3 and all(point_valid(point) for point in ring) for ring in rings)
    if not rings_valid(geography.get("land", [])):
        errors.append("Máscara terrestre inválida")
    source_ids = {source["id"] for source in meta.get("sources", [])}
    if any(source_id not in source_ids for source_id in geography.get("sources", [])):
        errors.append("Fonte física ausente do catálogo")
    for layer in ("rivers", "water", "dunes", "beaches"):
        features = geography.get(layer, [])
        ids = [feature["id"] for feature in features]
        if len(set(ids)) != len(ids):
            errors.append(f"ID duplicado na camada {layer}")
        for feature in features:
            if feature.get("sourceId") not in source_ids:
                errors.append(f"Fonte ausente em {layer}: {feature['id']}")
                break
            if layer == "rivers":
                if len(feature.get("points", [])) < 2 or not all(point_valid(point) for point in feature["points"]):
                    errors.append(f"Linha inválida: {feature['id']}")
            elif not rings_valid(feature.get("rings", [])):
                errors.append(f"Polígono inválido: {feature['id']}")
            if layer == "water" and feature.get("regime") not in {"permanent", "seasonal", "unknown"}:
                errors.append(f"regime de água inválido: {feature['id']}")
    cover = geography.get("cover", {})
    if cover.get("displayResolutionM") != 250 or cover.get("tileSize") != 256 or cover.get("year") != 2021:
        errors.append("Resolução ou ano do raster incorreto")
    if cover.get("sourceId") not in source_ids:
        errors.append("Fonte do raster ausente do catálogo")
    if root is not None:
        def png_dimensions(url):
            path = Path(root) / url
            try:
                with path.open("rb") as stream:
                    header = stream.read(24)
                if header[:8] != b"\x89PNG\r\n\x1a\n":
                    return None
                return struct.unpack(">2I", header[16:24])
            except OSError:
                return None
        dimensions = png_dimensions(cover.get("overviewUrl", ""))
        if dimensions is None or max(dimensions) > 2048:
            errors.append("Visão geral PNG ausente ou com dimensões inválidas")
        tiles = cover.get("tiles", [])
        if len({tuple(tile) for tile in tiles}) != len(tiles):
            errors.append("Blocos de terreno duplicados")
        for col, row in tiles:
            if col < 0 or row < 0 or col * 256 >= cover.get("width", 0) or row * 256 >= cover.get("height", 0):
                errors.append("Índice de bloco fora do raster")
                break
            if png_dimensions(cover["tileUrlTemplate"].format(col=col, row=row)) != (256, 256):
                errors.append(f"Bloco PNG ausente ou inválido: {col}_{row}")
                break
    return errors


def validate_sites(sites, municipalities, world, meta):
    from .core.geo import MapProjection
    errors = []
    if sites.get("schema") != "brasilciv-sites-1":
        errors.append("Contrato de lugares desconhecido")
    municipal_ids = {row["id"] for row in municipalities}
    source_ids = {source["id"] for source in meta["sources"]}
    projection = MapProjection(**world["projection"])
    all_sites = sites.get("landmarks", []) + sites.get("platforms", [])
    if len({site["id"] for site in all_sites}) != len(all_sites):
        errors.append("IDs de lugares duplicados")
    for site in all_sites:
        if not all(finite(site.get(key)) for key in ("lon", "lat", "x", "y")):
            errors.append(f"Coordenada de lugar inválida: {site['id']}")
            continue
        x, y = projection(site["lon"], site["lat"])
        if abs(x - site["x"]) > .001 or abs(y - site["y"]) > .001:
            errors.append(f"Coordenada de lugar deslocada: {site['id']}")
        if site["sourceId"] not in source_ids:
            errors.append(f"Fonte de lugar ausente: {site['id']}")
        if site in sites.get("landmarks", []) and site.get("municipalityId") not in municipal_ids:
            errors.append(f"Município de marco ausente: {site['id']}")
    return errors


def load_geography(data_dir):
    from pathlib import Path
    import gzip
    import zlib
    try:
        with gzip.open(Path(data_dir) / "geography.json.gz", "rt", encoding="utf-8") as stream:
            return json.load(stream)
    except (EOFError, zlib.error) as exc:
        raise OSError("Gzip de geografia incompleto ou corrompido") from exc


def validate_delivery(data_dir, geography):
    """Check the published overview and every tile without GIS dependencies."""
    import hashlib
    from pathlib import Path
    data_dir = Path(data_dir)
    errors = []
    try:
        raw = (data_dir / "geography/overview.json").read_bytes()
        overview = json.loads(raw)
        source_hash = hashlib.sha256((data_dir / "geography.json.gz").read_bytes()).hexdigest()
    except (OSError, ValueError) as exc:
        return [f"Visão geral física ausente ou inválida: {exc}"]
    layers = ("land", "water", "rivers", "dunes", "beaches")
    if overview.get("schema") != "brasilciv-geography-1":
        errors.append("Contrato da visão geral desconhecido")
    if len(raw) > 2_000_000 or sum(len(overview.get(layer, [])) for layer in layers) > 2500:
        errors.append("Visão geral excede o limite de bytes ou feições")
    delivery = overview.get("coverage", {}).get("delivery", {})
    if delivery.get("sourceSha256") != source_hash:
        errors.append("Geografia de origem difere do hash da entrega")
    points = [point for ring in geography["land"] for point in ring]
    expected = [min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)]
    if overview.get("bounds") != expected:
        errors.append("Visão geral mudou os limites exatos da origem")
    if overview.get("cover") != geography.get("cover"):
        errors.append("Visão geral mudou o contrato da cobertura raster")
    detail = overview.get("detail", {})
    if (detail.get("schema") != "brasilciv-physical-tiles-1" or detail.get("tileKm") != 128
            or detail.get("urlTemplate") != "data/geography/tiles/{col}-{row}.json"):
        errors.append("Contrato dos blocos físicos inválido")
    pairs = detail.get("tiles")
    if not isinstance(pairs, list) or any(not isinstance(pair, list) or len(pair) != 2
                                        or any(type(value) is not int or value < 0 for value in pair) for pair in pairs):
        return errors + ["Índices dos blocos físicos inválidos"]
    if pairs != [list(pair) for pair in sorted(set(map(tuple, pairs)), key=lambda pair: (pair[1], pair[0]))]:
        errors.append("Blocos físicos duplicados ou fora de ordem")
    total_bytes = 0
    for col, row in pairs:
        name = f"{col}-{row}"
        try:
            payload = (data_dir / f"geography/tiles/{name}.json").read_bytes()
            tile = json.loads(payload)
        except (OSError, ValueError) as exc:
            errors.append(f"Bloco físico {name} ausente ou inválido: {exc}")
            continue
        total_bytes += len(payload)
        bounds = [col * 128, row * 128, (col + 1) * 128, (row + 1) * 128]
        if tile.get("schema") != "brasilciv-geography-tile-1" or tile.get("col") != col or tile.get("row") != row or tile.get("bounds") != bounds:
            errors.append(f"Contrato ou limites do bloco físico {name} inválidos")
        if any(not isinstance(tile.get(layer), list) for layer in layers + ("coast",)):
            errors.append(f"Camada ausente no bloco físico {name}")
            continue
        lines = [(line, 3) for line in tile["land"]] + [(line, 2) for line in tile["coast"]]
        for layer in ("water", "dunes", "beaches", "rivers"):
            for feature in tile[layer]:
                if layer == "rivers":
                    lines.append((feature.get("points", []), 2))
                else:
                    rings = feature.get("rings", [])
                    if not rings or not isinstance(feature.get("outline"), list):
                        errors.append(f"Polígono sem anéis ou margem no bloco físico {name}")
                    lines.extend((line, 3) for line in rings)
                    lines.extend((line, 2) for line in feature.get("outline", []))
                if layer == "water" and feature.get("regime") not in {"permanent", "seasonal", "unknown"}:
                    errors.append(f"regime de água inválido no bloco físico {name}")
        if any(len(line) < minimum or any(len(point) != 2 or not all(finite(value) for value in point)
                                         or not bounds[0] <= point[0] <= bounds[2]
                                         or not bounds[1] <= point[1] <= bounds[3] for point in line)
               for line, minimum in lines):
            errors.append(f"Anel, linha ou coordenada inválida no bloco físico {name}")
    if delivery.get("tileCount") != len(pairs) or delivery.get("tileBytes") != total_bytes:
        errors.append("Contagem ou bytes dos blocos físicos difere do registro")
    return errors
