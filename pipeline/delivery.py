"""Generate bounded overview and exact physical tiles from the published gzip."""

import argparse
from collections import defaultdict
import gzip
import hashlib
import json
import math
from pathlib import Path

import shapely
from shapely.geometry import LineString, Point, Polygon, box
from shapely.strtree import STRtree

from .geography import geometry_rings, linear_parts

TILE_KM = 128
OVERVIEW_TOLERANCE_KM = 2
MAX_OVERVIEW_BYTES = 2_000_000
MAX_OVERVIEW_FEATURES = 2500
OVERVIEW_MIN_AREA_KM2 = 100
POLYGON_LAYERS = ("water", "dunes", "beaches")
LAYERS = ("land", "water", "rivers", "dunes", "beaches")


def encode(payload):
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def point_bounds(lines):
    points = [point for line in lines for point in line]
    return [min(p[0] for p in points), min(p[1] for p in points),
            max(p[0] for p in points), max(p[1] for p in points)]


def counts(payload):
    return {layer: len(payload.get(layer, [])) for layer in LAYERS}


def coordinate_count(payload):
    total = sum(len(ring) for ring in payload.get("land", []) + payload.get("coast", []))
    for layer in POLYGON_LAYERS:
        total += sum(len(ring) for feature in payload.get(layer, [])
                     for ring in feature.get("rings", []) + feature.get("outline", []))
    return total + sum(len(feature["points"]) for feature in payload.get("rivers", []))


def build_overview(geography, municipalities, source_sha256, tiles):
    """Retain geography visible nationally, including small inhabited islands."""
    seats = STRtree([Point(seat["x"], seat["y"]) for seat in municipalities])
    land = []
    protected = 0
    for ring in geography["land"]:
        polygon = Polygon(ring)
        inhabited = polygon.area < OVERVIEW_MIN_AREA_KM2 and len(seats.query(polygon, predicate="covers")) > 0
        if polygon.area < OVERVIEW_MIN_AREA_KM2 and not inhabited:
            continue
        # Keep the small seat-bearing ring intact so its seat cannot leave land.
        if inhabited:
            land.append(ring)
            protected += 1
        else:
            land.extend(geometry_rings(polygon.simplify(OVERVIEW_TOLERANCE_KM, preserve_topology=True)))
    overview = {**geography, "land": land, "bounds": point_bounds(geography["land"])}
    for layer in POLYGON_LAYERS:
        overview[layer] = []
        for feature in geography.get(layer, []):
            polygons = [Polygon(ring) for ring in feature["rings"]]
            if sum(polygon.area for polygon in polygons) < OVERVIEW_MIN_AREA_KM2:
                continue
            rings = []
            for original, polygon in zip(feature["rings"], polygons):
                if polygon.area < OVERVIEW_MIN_AREA_KM2:
                    if len(seats.query(polygon, predicate="covers")):
                        rings.append(original)
                else:
                    rings.extend(geometry_rings(polygon.simplify(OVERVIEW_TOLERANCE_KM, preserve_topology=True)))
            if rings:
                overview[layer].append({**feature, "rings": rings, "bounds": point_bounds(rings)})
    overview["rivers"] = []
    for feature in geography.get("rivers", []):
        if (feature.get("upstreamAreaKm2") or 0) < 500_000 and (feature.get("order") or 0) < 8:
            continue
        points = [[round(x, 3), round(y, 3)] for x, y in
                  LineString(feature["points"]).simplify(OVERVIEW_TOLERANCE_KM).coords]
        overview["rivers"].append({**feature, "points": points, "bounds": point_bounds([points])})
    overview["detail"] = {"schema": "brasilciv-physical-tiles-1", "tileKm": TILE_KM,
                          "urlTemplate": "data/geography/tiles/{col}-{row}.json", "tiles": tiles}
    overview["coverage"] = {**geography.get("coverage", {}), "delivery": {
        "sourceSha256": source_sha256, "simplificationKm": OVERVIEW_TOLERANCE_KM,
        "selection": {"landMinAreaKm2": OVERVIEW_MIN_AREA_KM2,
                      "polygonMinRingAreaSumKm2": OVERVIEW_MIN_AREA_KM2,
                      "polygonMinRingAreaKm2": OVERVIEW_MIN_AREA_KM2,
                      "riverMinUpstreamAreaKm2": 500_000, "riverMinOrder": 8,
                      "preserveMunicipalSeatIslands": True},
        "protectedSeatRings": protected, "sourceCounts": counts(geography),
        "overviewCounts": counts(overview), "overviewCoordinates": coordinate_count(overview),
    }}
    feature_count = sum(counts(overview).values())
    if feature_count > MAX_OVERVIEW_FEATURES:
        raise ValueError(f"Overview has {feature_count} features; limit is 2500")
    size = len(encode(overview))
    if size > MAX_OVERVIEW_BYTES:
        raise ValueError(f"Overview has {size} bytes; limit is 2000000")
    return overview


def clip_ring(ring, polygon, fill_polygon, tile_box):
    """Clip one flat even-odd ring without assigning national polygon ancestry."""
    if tile_box.covers(polygon):
        return [ring]
    return [part for part in geometry_rings(fill_polygon.intersection(tile_box)) if len(part) >= 4]


def clip_line(line, tile_box):
    """Keep source traversal order when a line enters a tile more than once."""
    if tile_box.covers(line):
        return [[[round(x, 3), round(y, 3)] for x, y in line.coords]]
    parts = []
    for part in linear_parts(line.intersection(tile_box)):
        if part.is_empty:
            continue
        points = list(part.coords)
        start, end = line.project(Point(points[0])), line.project(Point(points[-1]))
        if start > end:
            points.reverse()
        rounded = [[round(x, 3), round(y, 3)] for x, y in points]
        if len(set(map(tuple, rounded))) >= 2:
            parts.append((min(start, end), rounded))
    return [points for _, points in sorted(parts, key=lambda part: part[0])]


def build_delivery(root):
    """Read the existing source once; write only web/data/geography assets."""
    data_dir = Path(root) / "web/data"
    compressed = (data_dir / "geography.json.gz").read_bytes()
    source_sha256 = hashlib.sha256(compressed).hexdigest()
    geography = json.loads(gzip.decompress(compressed))
    municipalities = json.loads((data_dir / "municipalities.json").read_text())
    index = defaultdict(list)
    invalid_rings = set()
    repaired_rings = set()

    def add(layer, source_index, feature, rings):
        shapes = [Polygon(ring) for ring in rings] if rings is not None else []
        fills = []
        for ring_index, shape in enumerate(shapes):
            if shape.is_valid:
                fills.append(shape)
            else:
                invalid_rings.add((layer, source_index, ring_index))
                fills.append(shapely.make_valid(shape))
        lines = [LineString(ring if ring[0] == ring[-1] else ring + [ring[0]]) for ring in rings] if rings is not None else [LineString(feature["points"])]
        bounds = point_bounds(rings if rings is not None else [feature["points"]])
        entry = (layer, source_index, feature, rings, shapes, fills, lines)
        for row in range(max(0, math.floor(bounds[1] / TILE_KM)), math.floor(bounds[3] / TILE_KM) + 1):
            for col in range(max(0, math.floor(bounds[0] / TILE_KM)), math.floor(bounds[2] / TILE_KM) + 1):
                index[col, row].append(entry)

    for i, ring in enumerate(geography["land"]):
        add("land", i, None, [ring])
    for layer in POLYGON_LAYERS + ("rivers",):
        for i, feature in enumerate(geography.get(layer, [])):
            add(layer, i, feature, feature.get("rings"))

    # Validate startup budgets before writing any asset.
    overview = build_overview(geography, municipalities, source_sha256, [])
    destination = data_dir / "geography"
    tile_dir = destination / "tiles"
    tile_dir.mkdir(parents=True, exist_ok=True)
    # A complete usable overview is available while detail generation continues.
    (destination / "overview.json").write_bytes(encode(overview))
    tiles = []
    total_bytes = total_coordinates = max_bytes = max_coordinates = 0
    largest_tile = None
    for col, row in sorted(index, key=lambda pair: (pair[1], pair[0])):
        bounds = [col * TILE_KM, row * TILE_KM, (col + 1) * TILE_KM, (row + 1) * TILE_KM]
        tile_box = box(*bounds)
        tile = {"schema": "brasilciv-geography-tile-1", "col": col, "row": row, "bounds": bounds,
                "land": [], "coast": [], "water": [], "rivers": [], "dunes": [], "beaches": []}
        for layer, source_index, feature, rings, shapes, fills, lines in index[col, row]:
            if layer == "rivers":
                for points in clip_line(lines[0], tile_box):
                    tile[layer].append({**feature, "points": points, "bounds": point_bounds([points])})
                continue
            clipped = []
            for ring_index, (ring, shape, fill) in enumerate(zip(rings, shapes, fills)):
                if shape is not fill and not tile_box.covers(shape) and tile_box.intersects(shape):
                    repaired_rings.add((layer, source_index, ring_index))
                clipped.extend(clip_ring(ring, shape, fill, tile_box))
            outlines = [part for line in lines for part in clip_line(line, tile_box)]
            if layer == "land":
                tile["land"].extend(clipped)
                tile["coast"].extend(outlines)
            elif clipped:
                tile[layer].append({**feature, "rings": clipped, "bounds": point_bounds(clipped), "outline": outlines})
        if not any(tile[layer] for layer in LAYERS):
            continue
        payload = encode(tile)
        (tile_dir / f"{col}-{row}.json").write_bytes(payload)
        tiles.append([col, row])
        total_bytes += len(payload)
        coordinates = coordinate_count(tile)
        total_coordinates += coordinates
        max_coordinates = max(max_coordinates, coordinates)
        if len(payload) > max_bytes:
            max_bytes, largest_tile = len(payload), [col, row]
    overview = build_overview(geography, municipalities, source_sha256, tiles)
    record = overview["coverage"]["delivery"]
    record.update(tileCount=len(tiles), tileBytes=total_bytes, maxTileBytes=max_bytes,
                  largestTile=largest_tile, tileCoordinates=total_coordinates, maxTileCoordinates=max_coordinates)
    record["sourceCoordinates"] = coordinate_count(geography)
    record["fillRepair"] = {"method": "shapely.make_valid for invalid clipped fill; original boundary lines retained",
                            "invalidSourceRings": len(invalid_rings), "repairedSourceRings": len(repaired_rings)}
    payload = encode(overview)
    if len(payload) > MAX_OVERVIEW_BYTES:
        raise ValueError(f"Overview has {len(payload)} bytes; limit is 2000000")
    (destination / "overview.json").write_bytes(payload)
    return {**record, "overviewBytes": len(payload), "overviewFeatureCount": sum(counts(overview).values())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    print(json.dumps(build_delivery(args.root), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
