"""Normalização dos indicadores brasileiros."""

import math


def state_id(municipality):
    current = municipality.get("regiao-imediata")
    if current:
        return str(current["regiao-intermediaria"]["UF"]["id"])
    return str(municipality["microrregiao"]["mesorregiao"]["UF"]["id"])


def sidra_number(value, multiplier=1):
    if value is None or str(value).strip() in {"", "...", "..", "-", "X"}:
        return None
    number = float(str(value).replace(",", ".")) * multiplier
    if not math.isfinite(number):
        raise ValueError("Valor SIDRA não finito")
    return int(number) if number.is_integer() else number


def normalize_seats(rows):
    seats = {}
    for row in rows:
        if row["CT_LOCALIDADE"] not in {"Cidade", "Distrito Estadual de Fernando de Noronha"}:
            continue
        code = row["CD_MUN"]
        capital = row["SCT_LOCALIDADE"] in {"Capital Estadual", "Capital Federal"}
        point = {"lon": row["LONG_LOCALIDADE"], "lat": row["LAT_LOCALIDADE"], "capital": capital}
        if code in seats:
            if (point["lon"], point["lat"]) != (seats[code]["lon"], seats[code]["lat"]):
                raise ValueError(f"Sedes conflitantes para {code}")
            point["capital"] = capital or seats[code]["capital"]
        seats[code] = point
    return seats


def normalize_series(data, year):
    values = {}
    for variable in data:
        multiplier = 1000 if variable["unidade"].lower() == "mil reais" else 1
        series = {}
        for result in variable["resultados"]:
            for item in result["series"]:
                code = str(item["localidade"]["id"])
                series[code] = sidra_number(item["serie"].get(year), multiplier)
        values[variable["id"]] = series
    return values


def elevation_grid(samples, projection, grid, owner):
    count, total, squares = [0] * grid.size, [0] * grid.size, [0] * grid.size
    for lon, lat, altitude in samples:
        cell = grid.cell_at(*projection(lon, lat))
        if cell < 0 or not math.isfinite(altitude):
            continue
        if owner[cell] != -1 and altitude < 0:
            continue
        if owner[cell] == -1 and altitude >= 0:
            continue
        count[cell] += 1
        total[cell] += altitude
        squares[cell] += altitude * altitude
    elev, relief = [None] * grid.size, [0] * grid.size
    for i, n in enumerate(count):
        if not n:
            continue
        mean = total[i] / n
        elev[i] = round(mean)
        if owner[i] == -1:
            continue
        roughness = math.sqrt(max(0, squares[i] / n - mean * mean))
        relief[i] = 1 if roughness < 50 else 2 if roughness < 150 else 3 if roughness < 400 else 4
    return elev, relief


def biome_grid(biomes, projection, grid, owner):
    from .core.geo import Shape, ShapeIndex

    shapes, original_shapes, codes = [], [], []
    for biome in biomes:
        for ring in biome["rings"]:
            points = [projection(*point) for point in ring]
            simplified = [points[0]]
            for point in points[1:-1]:
                if math.dist(point, simplified[-1]) >= 2.5:
                    simplified.append(point)
            simplified.append(points[-1])
            if len(simplified) < 4:
                simplified = points
            shapes.append(Shape([simplified]))
            original_shapes.append(Shape([points]))
            codes.append(biome["id"])
    locator = ShapeIndex(shapes)
    original_locator = ShapeIndex(original_shapes)
    vector = [0] * grid.size
    for cell in range(grid.size):
        if owner[cell] < 0:
            continue
        x, y = grid.center(*grid.col_row(cell))
        inside = set()
        for spatial_index, polygons in ((locator, shapes), (original_locator, original_shapes)):
            bucket = (int(x // spatial_index.cell), int(y // spatial_index.cell))
            for index in spatial_index.buckets.get(bucket, ()):
                if polygons[index].contains(x, y):
                    code = codes[index]
                    if code in inside:
                        inside.remove(code)
                    else:
                        inside.add(code)
            if inside:
                break
        if inside:
            vector[cell] = min(inside)
    return vector
