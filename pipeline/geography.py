"""Geografia física do Brasil, na projeção compartilhada."""

def water_regime(value):
    return {"permanente": "permanent", "temporário": "seasonal", "temporario": "seasonal", "sazonal": "seasonal"}.get(str(value).strip().lower(), "unknown")


def project_geometry(geometry, projection):
    import numpy as np
    import shapely
    albers = projection.albers
    def convert(points):
        lon, lat = np.radians(points[:, 0]), np.radians(points[:, 1])
        rho = 6371.0088 * np.sqrt(albers.c - 2 * albers.n * np.sin(lat)) / albers.n
        theta = albers.n * (lon - albers.lon0)
        return np.column_stack((rho * np.sin(theta) - projection.min_x + projection.margin,
                                projection.max_y - albers.rho0 + rho * np.cos(theta) + projection.margin))
    return shapely.transform(geometry, convert)

def dry_land_mask(footprint, water):
    import shapely
    permanent = [geometry for geometry, regime in water if regime == "permanent"]
    return footprint.difference(shapely.union_all(permanent)) if permanent else footprint

def reframe_world(world, municipalities, states, boundaries, footprint_rings):
    from .core.hexgrid import HexGrid
    points = [point for ring in footprint_rings for point in ring]
    margin = world["margin"]
    dx = max(0, margin - min(point[0] for point in points))
    dy = max(0, margin - min(point[1] for point in points))
    world["projection"]["min_x"] -= dx
    world["projection"]["max_y"] += dy
    world["width"] = round(max(world["width"] + dx, max(point[0] for point in points) + dx + margin), 3)
    world["height"] = round(max(world["height"] + dy, max(point[1] for point in points) + dy + margin), 3)
    for record in municipalities + states:
        record["x"], record["y"] = round(record["x"] + dx, 3), round(record["y"] + dy, 3)
        if "bounds" in record:
            a, b, c, d = record["bounds"]
            record["bounds"] = [a + dx, b + dy, c + dx, d + dy]
    for key, value in boundaries.items():
        collections = value.values() if isinstance(value, dict) else [value]
        for rings in collections:
            for ring in rings:
                for i, point in enumerate(ring):
                    ring[i] = [round(point[0] + dx, 3), round(point[1] + dy, 3)]
    grid = HexGrid.covering(world["width"], world["height"], world["grid"]["radius"])
    world["grid"] = grid.to_dict()
    for record in municipalities:
        record["cell"] = grid.cell_at(record["x"], record["y"])
    return world


def geometry_rings(geometry):
    if geometry.geom_type == "Polygon":
        return [[[round(x, 3), round(y, 3)] for x, y in ring.coords]
                for ring in [geometry.exterior, *geometry.interiors]]
    return [ring for part in getattr(geometry, "geoms", ()) for ring in geometry_rings(part)]


def linear_parts(geometry):
    if geometry.geom_type == "LineString":
        return [geometry]
    return [line for part in getattr(geometry, "geoms", ()) for line in linear_parts(part)]


def build_geography(root, world, municipalities, states, boundaries, *, offline=False, force=False):
    from pathlib import Path
    from collections import Counter
    import math
    import shapely
    from shapely.geometry import shape, Point
    from .core.geo import MapProjection, Shape, ShapeIndex
    from .core.hexgrid import HexGrid
    from .core.source import SourceInfo
    from .sources.geography import physical_sources, GeographySource

    root = Path(root)
    sources = physical_sources(root, offline, force)
    country_source = sources[0]
    country = country_source.process()["features"][0]
    footprint_ll = shapely.make_valid(shape(country["geometry"]))
    old_projection = MapProjection(**world["projection"])
    initial_footprint = project_geometry(footprint_ll, old_projection)
    reframe_world(world, municipalities, states, boundaries, geometry_rings(initial_footprint))
    projection = MapProjection(**world["projection"])
    footprint = project_geometry(footprint_ll, projection).simplify(.05, preserve_topology=True)
    shapely.prepare(footprint)

    natal_source = GeographySource(root, SourceInfo("ibge-natal-max", "Natal, malha máxima", "IBGE",
                                  "https://servicodados.ibge.gov.br/api/v4/malhas/municipios/2408102",
                                  "Dados abertos IBGE, com atribuição",
                                  "Geometria máxima de Natal. A coordenada costeira do Forte dos Reis Magos permanece na posição do IPHAN."), offline, force)
    natal = natal_source.get("https://servicodados.ibge.gov.br/api/v4/malhas/municipios/2408102?formato=application/vnd.geo+json&qualidade=maxima", "natal.json")
    boundaries["municipalities"]["2408102"] = geometry_rings(project_geometry(shape(natal["features"][0]["geometry"]), projection))

    water, rivers, dunes, beaches = [], [], [], []
    permanent_water = []
    layer_counts = {}
    regime_counts = Counter()
    for source, destination in zip(sources[1:], (water, rivers, dunes, beaches)):
        payload = source.process(stream=True)
        retained = 0
        for feature in payload["features"]:
            geometry = shapely.make_valid(project_geometry(shape(feature["geometry"]), projection))
            if not footprint.intersects(geometry):
                continue
            if not footprint.covers(geometry):
                geometry = geometry.intersection(footprint)
            if geometry.is_empty:
                continue
            geometry = geometry.simplify(.05, preserve_topology=True)
            props = feature["properties"]
            code = feature.get("id", props.get("OBJECTID"))
            name = props.get("NORIOCOMP") if source.id == "ana-rivers" else props.get("nome")
            retained += 1
            if source.id == "ana-rivers":
                for part_index, line in enumerate(linear_parts(geometry)):
                    points = [[round(x, 3), round(y, 3)] for x, y in line.coords]
                    order, area = props.get("NUSTRAHLER"), props.get("NUAREAMONT")
                    rivers.append({"id": f"ana:{code}:{part_index}", "name": name, "sourceId": source.id,
                                   "points": points, "bounds": list(line.bounds),
                                   "order": int(order) if order is not None and order > 0 else None,
                                   "upstreamAreaKm2": area if area is not None and math.isfinite(area) else None})
            else:
                rings = geometry_rings(geometry)
                if not rings:
                    continue
                record = {"id": f"{source.id}:{code}", "name": name, "sourceId": source.id,
                          "rings": rings, "bounds": list(geometry.bounds)}
                if source.id == "ibge-water":
                    regime = water_regime(props.get("regime"))
                    record.update(kind=props.get("tipomassadagua"), regime=regime)
                    regime_counts[regime] += 1
                    if regime == "permanent":
                        permanent_water.append(geometry)
                destination.append(record)
        layer_counts[source.id] = {"originalFeatureCount": payload["originalCount"],
                                   "retainedFeatureCount": retained, "outputPartCount": len(destination)}
        print(f"Geografia: {source.id}: {payload['originalCount']} registros, {retained} no território brasileiro", flush=True)
    land = dry_land_mask(footprint, [(geometry, "permanent") for geometry in permanent_water])
    land = land.simplify(.05, preserve_topology=True)
    shapely.prepare(land)
    grid = HexGrid(**world["grid"])
    state_index = {record["id"]: i for i, record in enumerate(states)}
    municipal_locator = ShapeIndex([Shape(boundaries["municipalities"][record["id"]]) for record in municipalities], 50)
    state_locator = ShapeIndex([Shape(boundaries["states"][record["id"]]) for record in states])
    foreign_locator = ShapeIndex([Shape([ring]) for ring in boundaries["foreign"]])
    owner, municipal, water_cells = [], [], []
    unassigned_land = 0
    for cell in range(grid.size):
        x, y = grid.center(*grid.col_row(cell))
        point = Point(x, y)
        city, state = municipal_locator.locate(x, y), state_locator.locate(x, y)
        if city >= 0:
            state = state_index[municipalities[city]["stateId"]]
        if footprint.covers(point) and not land.covers(point):
            owner.append(-1); municipal.append(-1); water_cells.append(3)
        elif footprint.covers(point):
            owner.append(state); municipal.append(city); water_cells.append(0)
            unassigned_land += state < 0
        elif foreign_locator.locate(x, y) >= 0:
            owner.append(-2); municipal.append(-1); water_cells.append(0)
        else:
            owner.append(-1); municipal.append(-1); water_cells.append(1)
    for cell, code in enumerate(water_cells.copy()):
        if code == 1 and any(water_cells[other] == 0 for other in grid.neighbours(cell)):
            water_cells[cell] = 2
    world.update(owner=owner, municipality=municipal, water=water_cells)
    from .brazil import biome_grid
    from .sources.biomes import IBGEBiomes
    class RootBiomes(IBGEBiomes):
        @property
        def raw_dir(self):
            return root / "data/raw" / self.id
    world["biome"] = biome_grid(RootBiomes().process(), projection, grid, owner)
    from .geography_rasters import build_terrain_assets
    terrain = build_terrain_assets(root, world, geometry_rings(footprint), offline=offline, force=force)
    world.update(terrain["world_updates"])
    world["schema"] = "brasilciv-2"
    world["terrainNote"] = "Cobertura observada: ESA WorldCover 2021, apresentada a 250 m; o mapa não informa a cobertura ou o nível da água de hoje. Relevo: modelo de superfície Copernicus GLO-30 de 2021, que inclui árvores e construções. Geografia física: BC250 2025; rios: ANA BHO 2017; dunas: BDIA 2026. Água permanente prevalece sobre a cobertura de 2021; regimes sazonal e desconhecido permanecem distintos. Dunas exigem polígonos explícitos; areia exposta exige cobertura compatível. Biomas naturais são contexto, não fonte de vegetação."
    metadata = [source.metadata("BDIA 2026" if source.id == "ibge-dunes" else "BHO 2017, edição de 2018" if source.id == "ana-rivers" else "BC250 2025") for source in sources]
    metadata.append(natal_source.metadata("API v4, consulta de malha máxima"))
    metadata.extend(terrain["sources"])
    geography = {"schema": "brasilciv-geography-1", "land": geometry_rings(land), "rivers": rivers,
                 "water": water, "dunes": dunes, "beaches": beaches, "cover": terrain["cover"],
                 "sources": [source["id"] for source in metadata],
                 "coverage": {"layers": layer_counts, "waterRegimes": dict(regime_counts),
                              "countryComponents": len(getattr(footprint_ll, "geoms", [footprint_ll])),
                              "landCellsWithoutTerritorialOwner": unassigned_land, "simplificationM": 50}}
    return {"world": world, "boundaries": boundaries, "geography": geography, "sources": metadata}


def package_geography(root):
    """Publica gzip idêntico ao JSON gerado e só depois retira o arquivo grande."""
    from pathlib import Path
    import gzip
    import hashlib
    import os
    source = Path(root) / "web/data/geography.json"
    destination = source.with_suffix(".json.gz")
    temporary = destination.with_name(f".{destination.name}.{os.getpid()}.tmp")
    expected = hashlib.sha256()
    original_bytes = 0
    try:
        with source.open("rb") as input_stream, temporary.open("wb") as output_stream:
            with gzip.GzipFile(filename="", mode="wb", fileobj=output_stream, compresslevel=6, mtime=0) as compressed:
                while chunk := input_stream.read(1 << 20):
                    expected.update(chunk)
                    original_bytes += len(chunk)
                    compressed.write(chunk)
        actual = hashlib.sha256()
        with gzip.open(temporary, "rb") as verified:
            while chunk := verified.read(1 << 20):
                actual.update(chunk)
        if actual.digest() != expected.digest():
            raise ValueError("O gzip alterou os bytes da geografia")
        compressed_sha = hashlib.sha256()
        with temporary.open("rb") as stream:
            while chunk := stream.read(1 << 20):
                compressed_sha.update(chunk)
        size = temporary.stat().st_size
        temporary.replace(destination)
        source.unlink()
        return {"url": "data/geography.json.gz", "compression": "gzip", "bytes": size,
                "sha256": compressed_sha.hexdigest(), "uncompressedBytes": original_bytes,
                "uncompressedSha256": expected.hexdigest()}
    finally:
        temporary.unlink(missing_ok=True)
