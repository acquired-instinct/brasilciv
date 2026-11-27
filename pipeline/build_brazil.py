"""Geração do mapa estático a partir das fontes brasileiras verificadas."""

from collections import Counter
from datetime import datetime, timezone

from .brazil import state_id, elevation_grid, biome_grid
from .core.fetch import read_manifest
from .core.paths import ROOT
from .core.geo import Albers, MapProjection, Shape, ShapeIndex, geojson_rings
from .core.hexgrid import HexGrid
from .core.store import save_interim, write_web
from .sources.ibge import IBGE, IBGESeats
from .sources.natural_earth import NaturalEarth
from .sources.etopo import Etopo
from .sources.biomes import IBGEBiomes

METRICS = {
    "population": {"variable": "9324", "label": "População estimada", "year": 2026, "unit": "pessoas", "sourceId": "ibge", "description": "Estimativa municipal de população residente, tabela 6579 do IBGE."},
    "censusPopulation": {"variable": "93", "label": "População do Censo", "year": 2022, "unit": "pessoas", "sourceId": "ibge", "description": "População residente do Censo Demográfico 2022, tabela 4714 do IBGE."},
    "gdp": {"variable": "37", "label": "PIB", "year": 2023, "unit": "R$", "sourceId": "ibge", "description": "PIB a preços correntes, tabela 5938 do IBGE. O pipeline converte mil reais em reais."},
    "area": {"variable": "6318", "label": "Área territorial", "year": 2022, "unit": "km²", "sourceId": "ibge", "description": "Área territorial publicada com o Censo 2022, tabela 4714 do IBGE."},
    "density": {"variable": "614", "label": "Densidade do Censo", "year": 2022, "unit": "pessoas/km²", "sourceId": "ibge", "description": "Densidade publicada no Censo 2022, tabela 4714 do IBGE."},
}


def source_metadata(source, vintage):
    info = source.info
    return {"id": source.id, "title": info.title, "publisher": info.publisher, "url": info.homepage, "vintage": vintage, "license": info.license, "notes": info.description, "files": [{"path": path, **record} for path, record in sorted(read_manifest(source.id).items())]}


def build(force=False):
    sources = [IBGE(), IBGESeats(), NaturalEarth(), Etopo(), IBGEBiomes()]
    for source in sources:
        source.fetch(force)
    ibge, seats, countries, elevations, biomes = [source.process() for source in sources]
    for source, data in zip(sources, (ibge, seats, countries, elevations, biomes)):
        save_interim(source.id, {"payload": data})
    registry = sorted(ibge["municipalities"], key=lambda row: row["id"])
    ids = {str(row["id"]) for row in registry}
    if ids != set(seats):
        raise ValueError(f"Cobertura de sedes difere do cadastro: ausentes={sorted(ids - set(seats))}; extras={sorted(set(seats) - ids)}")
    if ids != set(ibge["municipalShapes"]):
        raise ValueError(f"Cobertura de malhas difere do cadastro: ausentes={sorted(ids - set(ibge['municipalShapes']))}")
    state_rings = {str(feature["properties"]["codarea"]): geojson_rings(feature["geometry"]) for feature in ibge["stateShapes"]["features"]}
    albers = Albers()
    points = [albers(*point) for rings in state_rings.values() for ring in rings for point in ring]
    points.extend(albers(seat["lon"], seat["lat"]) for seat in seats.values())
    min_x, max_x = min(p[0] for p in points), max(p[0] for p in points)
    min_y, max_y = min(p[1] for p in points), max(p[1] for p in points)
    margin = 220
    projection = MapProjection(min_x, max_y, margin)
    width, height = max_x - min_x + 2 * margin, max_y - min_y + 2 * margin
    grid = HexGrid.covering(width, height, 25)

    def project_rings(rings):
        return [[tuple(round(v, 3) for v in projection(*point)) for point in ring] for ring in rings]

    boundaries = {"states": {code: project_rings(rings) for code, rings in state_rings.items()}, "municipalities": {code: project_rings(geojson_rings(geometry)) for code, geometry in sorted(ibge["municipalShapes"].items())}}
    boundaries["foreign"] = [ring for country in countries for ring in project_rings(country)]
    values = ibge["values"]

    def metrics(code):
        return {key: values[metric["variable"]].get(code) for key, metric in METRICS.items()}

    municipalities = []
    for row in registry:
        code = str(row["id"])
        point = seats[code]
        x, y = projection(point["lon"], point["lat"])
        municipalities.append({"id": code, "stateId": state_id(row), "name": row["nome"], **point, "x": round(x, 3), "y": round(y, 3), "cell": grid.cell_at(x, y), **metrics(code)})
    capitals = {row["stateId"]: row for row in municipalities if row["capital"]}
    states = []
    for row in sorted(ibge["states"], key=lambda row: row["id"]):
        code = str(row["id"])
        capital = capitals[code]
        states.append({"id": code, "abbr": row["sigla"], "name": row["nome"], "region": row["regiao"]["nome"], "capitalId": capital["id"], "x": capital["x"], "y": capital["y"], "bounds": Shape(boundaries["states"][code]).bbox, **metrics(code)})
    state_index = {row["id"]: i for i, row in enumerate(states)}
    states_locator = ShapeIndex([Shape(boundaries["states"][row["id"]]) for row in states])
    municipal_locator = ShapeIndex([Shape(boundaries["municipalities"][row["id"]]) for row in municipalities], cell_km=50)
    foreign_locator = ShapeIndex([Shape(project_rings(rings)) for rings in countries])
    owner, municipal, water = [], [], []
    for i in range(grid.size):
        x, y = grid.center(*grid.col_row(i))
        city = municipal_locator.locate(x, y)
        state = state_index[municipalities[city]["stateId"]] if city >= 0 else states_locator.locate(x, y)
        foreign = state < 0 and foreign_locator.locate(x, y) >= 0
        owner.append(state if state >= 0 else -2 if foreign else -1)
        municipal.append(city)
        water.append(0 if state >= 0 or foreign else 1)
    for i, value in enumerate(water.copy()):
        if value == 1 and any(water[j] == 0 for j in grid.neighbours(i)):
            water[i] = 2
    elev, relief = elevation_grid(elevations, projection, grid, owner)
    biome = biome_grid(biomes, projection, grid, owner)
    world = {"schema": "brasilciv-1", "width": round(width, 3), "height": round(height, 3), "margin": margin, "projection": projection.to_dict(), "grid": grid.to_dict(), "owner": owner, "municipality": municipal, "elev": elev, "water": water, "relief": relief, "cover": [0] * grid.size, "biome": biome, "biomes": [{"id": entry["id"], "name": entry["name"]} for entry in biomes], "states": [{key: row[key] for key in ("id", "abbr", "name")} for row in states], "terrainNote": "Elevação média por célula: NOAA ETOPO1 de 2009, amostrado a cada cinco minutos (cerca de 9 km). A classe de relevo usa o desvio padrão das amostras: 1 abaixo de 50 m, 2 abaixo de 150 m, 3 abaixo de 400 m e 4 a partir de 400 m; 0 indica ausência. Biomas naturais: IBGE 2025. A cobertura atual do solo não está representada: cover=0. Células sem amostras têm elevação nula. O relevo de Fernando de Noronha fica fora do recorte. Limites: IBGE; terra estrangeira: Natural Earth."}
    generated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    coverage = {key: {"available": sum(row[key] is not None for row in municipalities), "missingIds": [row["id"] for row in municipalities if row[key] is None]} for key in METRICS}
    meta = {"schema": "brasilciv-1", "generatedAt": generated_at, "geography": {"biomes": {"sourceId": "ibge_biomes", "version": "IBGE 2025, camada v20250911, escala 1:250.000", "count": len(biomes), "sourceVertexCount": sum(len(ring) for entry in biomes for ring in entry["rings"]), "cellsByBiome": {str(code): biome.count(code) for code in range(7)}, "unclassifiedBrazilCells": sum(o >= 0 and b == 0 for o, b in zip(owner, biome)), "notes": "Biomas naturais, com anéis simplificados por distância mínima de 2,5 km para a grade de 25 km. Células brasileiras sem correspondência passam pelos polígonos completos antes de receber zero. A cobertura atual do solo não está representada. Zero indica ausência."}, "registry": {"version": "IBGE Localidades API v1, consulta em " + generated_at[:10], "stateCount": len(states), "municipalityCount": len(municipalities)}, "boundaries": {"version": "IBGE Malhas API v4, qualidade mínima, consulta em " + generated_at[:10], "stateCount": len(boundaries["states"]), "municipalityCount": len(boundaries["municipalities"]), "missingIds": [], "notes": "A API não informa o ano da edição na resposta. A malha inclui Boa Esperança do Norte. A qualidade mínima generaliza os limites para visualização."}, "elevation": {"sourceId": "etopo", "version": "ETOPO1 2009", "sampleCount": len(elevations), "cellsWithElevation": sum(value is not None for value in elev), "brazilCellsWithElevation": sum(o >= 0 and e is not None for o, e in zip(owner, elev)), "brazilCellCount": sum(o >= 0 for o in owner)}, "seats": {"version": "Localidades do Brasil 2022, arquivo publicado em novembro de 2025", "count": len(seats), "missingIds": [], "notes": "Coordenadas oficiais de Cidade e Distrito Estadual de Fernando de Noronha. As 26 capitais estaduais têm registros duplicados idênticos, consolidados por código. Inclui Boa Esperança do Norte."}, "metricCoverage": coverage, "limitations": ["As séries do Censo 2022 e do PIB 2023 não contêm Boa Esperança do Norte; os valores permanecem nulos.", "Uma célula pode conter várias sedes. A seleção usa limites municipais para preservar o acesso a todos os municípios.", "Biomas naturais do IBGE 2025. A cobertura atual do solo não está representada. O recorte de relevo cobre 74°O a 34°O e 34°S a 6°N; Fernando de Noronha não tem elevação nesta grade.", "A grade distingue terra, oceano e costa. Esta versão ainda não classifica corpos d'água interiores."]}, "metrics": {key: {field: value for field, value in metric.items() if field != "variable"} for key, metric in METRICS.items()}, "sources": [source_metadata(sources[0], "Cadastro e malhas consultados em " + generated_at[:10] + "; indicadores de 2022, 2023 e 2026"), source_metadata(sources[1], "2022, publicação de novembro de 2025"), source_metadata(sources[2], "v5.1.2"), source_metadata(sources[3], "ETOPO1 2009, amostra a cada cinco minutos"), source_metadata(sources[4], "2025, camada v20250911")], "totals": metrics("1")}
    from .core import fetch
    from .geography import build_geography, package_geography
    from .sites import build_sites
    physical = build_geography(ROOT, world, municipalities, states, boundaries, offline=fetch.OFFLINE, force=force)
    world, boundaries, geography = physical["world"], physical["boundaries"], physical["geography"]
    places = build_sites(ROOT, world, municipalities, offline=fetch.OFFLINE, force=force)
    meta["schema"] = "brasilciv-2"
    meta["sources"] = [source for source in meta["sources"] if source["id"] != "etopo"]
    meta["sources"].extend(physical["sources"] + places["sources"])
    meta["geography"]["physical"] = geography["coverage"]
    meta["geography"]["cover"] = {key: geography["cover"][key] for key in ("sourceId", "year", "sourceResolutionM", "displayResolutionM", "sampling")}
    meta["geography"]["elevation"] = {"sourceId": "copernicus-glo30-2021", "version": "Copernicus GLO-30 2021", "sourceResolutionM": 30, "displayResolutionM": 250, "cellsWithElevation": sum(value is not None for value in world["elev"]), "notes": "Modelo de superfície, incluindo árvores e construções. Amostras médias no fator 8; reprojeção bilinear."}
    meta["geography"]["biomes"]["notes"] = "Biomas naturais do IBGE 2025 fornecem contexto. O desenho da cobertura usa amostras ESA WorldCover 2021."
    meta["geography"]["biomes"]["cellsByBiome"] = {str(code): world["biome"].count(code) for code in range(7)}
    meta["geography"]["biomes"]["unclassifiedBrazilCells"] = sum(o >= 0 and b == 0 for o, b in zip(world["owner"], world["biome"]))
    meta["geography"]["boundaries"]["notes"] += " Natal usa a malha máxima, incluindo a coordenada IPHAN do Forte dos Reis Magos. O contorno físico nacional usa BC250 2025 e inclui ilhas oceânicas."
    meta["geography"]["limitations"] = ["As séries do Censo 2022 e do PIB 2023 não contêm Boa Esperança do Norte; os valores permanecem nulos.", "A cobertura WorldCover descreve 2021, em amostragem para desenho, sem estatística oficial de área.", "Geometrias físicas têm escala 1:250.000 e simplificação de 50 m. Regimes de água desconhecidos permanecem desconhecidos; o mapa não mede o nível atual.", "Os 14 marcos formam uma seleção editorial. Instalações da ANP são um cadastro, sem comprovação de operação atual; datas futuras ficam excluídas."]
    for name, data in (("municipalities.json", municipalities), ("states.json", states), ("boundaries.json", boundaries), ("world.json", world), ("geography.json", geography), ("sites.json", places["sites"]), ("meta.json", meta)):
        write_web(name, data)
        if name == "geography.json":
            meta["geography"]["delivery"] = package_geography(ROOT)
            from .delivery import build_delivery
            build_delivery(ROOT)
    print(f"Cobertura: {len(municipalities)} municípios, {len(states)} UFs, {Counter(world['owner'])[-2]} células estrangeiras")
