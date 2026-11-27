"""Measured cover and surface elevation, processed in bounded raster tiles."""

from __future__ import annotations

import math
import struct
import zlib
from functools import lru_cache
from pathlib import Path

from .core.geo import R_EARTH_KM
from .core.hexgrid import HexGrid

RESOLUTION_KM = 0.25
TILE_SIZE = 256
WORLD_COVER_ID = "esa-worldcover-2021"
COPERNICUS_ID = "copernicus-glo30-2021"
PALETTE = {
    "10": {"name": "Cobertura arbórea", "color": "#578155"},
    "20": {"name": "Vegetação arbustiva", "color": "#97a968"},
    "30": {"name": "Vegetação herbácea", "color": "#b5bb78"},
    "40": {"name": "Cultivos", "color": "#d0c786"},
    "50": {"name": "Área construída", "color": "#c29d88"},
    "60": {"name": "Solo exposto ou vegetação esparsa", "color": "#cabe9b"},
    "70": {"name": "Neve ou gelo", "color": "#edf0e7"},
    "80": {"name": "Água permanente", "color": "#83aeb6"},
    "90": {"name": "Área úmida herbácea", "color": "#90aaa0"},
    "95": {"name": "Manguezal", "color": "#4e877b"},
    "100": {"name": "Musgos e líquens", "color": "#aaa97e"},
}


def projected_grid(params):
    from affine import Affine
    from rasterio.crs import CRS
    crs = CRS.from_proj4(
        f"+proj=aea +lat_1={params['lat1']} +lat_2={params['lat2']} "
        f"+lat_0={params['lat0']} +lon_0={params['lon0']} "
        f"+R={R_EARTH_KM * 1000} +units=m +no_defs")
    transform = Affine(250, 0, (params["min_x"] - params["margin"]) * 1000,
                       0, -250, (params["max_y"] + params["margin"]) * 1000)
    return crs, transform


def reduce_raster(source, destination, *, factor, categorical, opener=None):
    """Cache one reduced source tile; never interpolate categorical labels."""
    import rasterio
    from affine import Affine
    from rasterio.enums import Resampling
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(source, opener=opener) as dataset:
        width, height = math.ceil(dataset.width / factor), math.ceil(dataset.height / factor)
        values = dataset.read(1, out_shape=(height, width), masked=True,
                              resampling=Resampling.nearest if categorical else Resampling.average)
        nodata = 0 if categorical else float("nan")
        profile = dict(driver="GTiff", width=width, height=height, count=1,
                       dtype="uint8" if categorical else "float32", crs=dataset.crs,
                       transform=dataset.transform * Affine.scale(dataset.width / width, dataset.height / height),
                       nodata=nodata, tiled=True, blockxsize=256, blockysize=256, compress="deflate")
        with rasterio.open(destination, "w", **profile) as output:
            output.write(values.filled(nodata).astype(profile["dtype"]), 1)
        return {"sourceWidth": dataset.width, "sourceHeight": dataset.height,
                "width": width, "height": height, "factor": factor,
                "resampling": "nearest" if categorical else "average",
                "bounds": list(dataset.bounds), "crs": str(dataset.crs)}


class Footprint:
    """Even-odd physical mask, including components without a hex owner."""
    def __init__(self, rings):
        from shapely import Polygon, STRtree
        self.polygons = [Polygon(ring) for ring in rings if len(ring) >= 3]
        self.tree = STRtree(self.polygons)

    def components(self):
        """Recover shells and their immediate holes from the even-odd rings."""
        from shapely import Polygon
        parents = []
        for i, polygon in enumerate(self.polygons):
            containers = [int(j) for j in self.tree.query(polygon, predicate="within")
                          if j != i and self.polygons[j].area > polygon.area]
            parents.append(min(containers, key=lambda j: self.polygons[j].area) if containers else None)
        depths = []
        for parent in parents:
            depth = 0
            while parent is not None:
                depth += 1
                parent = parents[parent]
            depths.append(depth)
        return [Polygon(polygon.exterior.coords,
                        [self.polygons[j].exterior.coords for j, parent in enumerate(parents) if parent == i])
                for i, polygon in enumerate(self.polygons) if depths[i] % 2 == 0]

    def mask(self, col, row, *, width=TILE_SIZE, height=TILE_SIZE):
        import numpy as np
        from affine import Affine
        from rasterio.features import rasterize
        from shapely import box
        x, y = col * TILE_SIZE * RESOLUTION_KM, row * TILE_SIZE * RESOLUTION_KM
        extent = box(x, y, x + width * RESOLUTION_KM, y + height * RESOLUTION_KM)
        transform = Affine(RESOLUTION_KM, 0, x, 0, RESOLUTION_KM, y)
        mask = np.zeros((height, width), dtype="bool")
        for index in self.tree.query(extent, predicate="intersects"):
            clipped = self.polygons[index].intersection(extent)
            if clipped.is_empty or clipped.area == 0:
                continue
            mask ^= rasterize([(clipped, 1)], out_shape=(height, width),
                              transform=transform, dtype="uint8").astype(bool)
        return mask


def isolated_water_conflicts(footprint, cover_sources, crs, transform, width, height):
    """Only wholly water-classified separate land components become unknown."""
    import numpy as np
    components = footprint.components()
    mainland = max(range(len(components)), key=lambda i: components[i].area)
    records, conflict_rings = [], []
    valid_codes = [int(code) for code in PALETTE]
    tile_span = TILE_SIZE * RESOLUTION_KM

    @lru_cache(maxsize=8)
    def cover_tile(col, row):
        return read_projected_tile(cover_sources, crs, transform, col, row, categorical=True)

    for i, component in enumerate(components):
        if i == mainland:
            continue
        rings = [list(component.exterior.coords)] + [list(ring.coords) for ring in component.interiors]
        island = Footprint(rings)
        x0, y0, x1, y1 = component.bounds
        col0, row0 = max(0, math.floor(x0 / tile_span)), max(0, math.floor(y0 / tile_span))
        col1 = min(math.ceil(width / TILE_SIZE) - 1, math.floor(x1 / tile_span))
        row1 = min(math.ceil(height / TILE_SIZE) - 1, math.floor(y1 / tile_span))
        expected, valid, water = 0, 0, 0
        for row in range(row0, row1 + 1):
            for col in range(col0, col1 + 1):
                mask = island.mask(col, row)
                mask[min(TILE_SIZE, height - row * TILE_SIZE):, :] = False
                mask[:, min(TILE_SIZE, width - col * TILE_SIZE):] = False
                if not mask.any():
                    continue
                values = cover_tile(col, row)[mask]
                expected += len(values)
                valid += int(np.count_nonzero(np.isin(values, valid_codes)))
                water += int(np.count_nonzero(values == 80))
        if valid and valid == water:
            records.append({"bounds": [round(value, 4) for value in component.bounds],
                            "sampleCount": expected, "validSampleCount": valid, "waterSampleCount": water,
                            "reason": "isolated-land-component-classified-as-water"})
            conflict_rings.extend(rings)
    return Footprint(conflict_rings), records


class HexSamples:
    """Accumulate projected 250 m pixels without retaining national arrays."""
    def __init__(self, grid):
        import numpy as np
        self.grid = grid
        self.expected = np.zeros(grid.size, dtype="int64")
        self.counts = np.zeros((grid.size, 101), dtype="int64")
        self.elev_count = np.zeros(grid.size, dtype="int64")
        self.elev_sum = np.zeros(grid.size)
        self.elev_squares = np.zeros(grid.size)
        self.peaks = np.full(grid.size, -np.inf)
        self.peak_points = [None] * grid.size
        self.anchors = [[] for _ in range(grid.size)]

    def add(self, x, y, cover, elevation):
        import numpy as np
        q = (math.sqrt(3) / 3 * x - y / 3) / self.grid.radius
        r = (2 / 3 * y) / self.grid.radius
        cube_y = -q - r
        rx, ry, rz = np.floor(q + .5), np.floor(cube_y + .5), np.floor(r + .5)
        dx, dy, dz = abs(rx - q), abs(ry - cube_y), abs(rz - r)
        change_x = (dx > dy) & (dx > dz)
        change_z = ~change_x & (dy <= dz)
        rx[change_x] = -ry[change_x] - rz[change_x]
        rz[change_z] = -rx[change_z] - ry[change_z]
        rows = rz.astype("int64")
        cols = (rx + (rows - (rows & 1)) // 2).astype("int64")
        inside = (cols >= 0) & (cols < self.grid.cols) & (rows >= 0) & (rows < self.grid.rows)
        cells = rows[inside] * self.grid.cols + cols[inside]
        x, y, cover, elevation = x[inside], y[inside], cover[inside], elevation[inside]
        valid_cover = np.isin(cover, [int(code) for code in PALETTE])
        self.expected += np.bincount(cells, minlength=self.grid.size)
        encoded = cells[valid_cover] * 101 + cover[valid_cover]
        self.counts += np.bincount(encoded, minlength=self.grid.size * 101).reshape((-1, 101))
        measured = np.isfinite(elevation)
        self.elev_count += np.bincount(cells[measured], minlength=self.grid.size)
        self.elev_sum += np.bincount(cells[measured], weights=elevation[measured], minlength=self.grid.size)
        self.elev_squares += np.bincount(cells[measured], weights=elevation[measured].astype("float64") ** 2,
                                       minlength=self.grid.size)
        # Hash ranks select already measured pixels; they never move an anchor.
        ranks = ((np.rint(x * 4000).astype("uint64") * 73856093) ^
                 (np.rint(y * 4000).astype("uint64") * 19349663)) % 4294967291
        for cell in np.unique(cells):
            candidates = np.flatnonzero((cells == cell) & valid_cover)
            if len(candidates) > 7:
                candidates = candidates[np.argpartition(ranks[candidates], 6)[:7]]
            anchors = self.anchors[cell] + [(int(ranks[i]), float(x[i]), float(y[i]), int(cover[i])) for i in candidates]
            self.anchors[cell] = sorted(anchors)[:7]
            measured_here = np.flatnonzero((cells == cell) & measured)
            if len(measured_here):
                peak = measured_here[np.argmax(elevation[measured_here])]
                if elevation[peak] > self.peaks[cell]:
                    self.peaks[cell] = elevation[peak]
                    self.peak_points[cell] = [round(float(x[peak]), 4), round(float(y[peak]), 4)]

    def finish(self):
        result = {"cover": [], "coverCoverage": [], "coverFractions": [], "coverAnchors": [],
                  "elev": [], "relief": [], "reliefAnchors": self.peak_points}
        for i in range(self.grid.size):
            counts = self.counts[i]
            valid = int(counts.sum())
            result["cover"].append(int(counts.argmax()) if valid else 0)
            result["coverCoverage"].append(valid / int(self.expected[i]) if self.expected[i] else 0)
            result["coverFractions"].append({str(code): int(counts[code]) / valid for code in range(101) if counts[code]})
            result["coverAnchors"].append([[round(x, 4), round(y, 4), code] for _, x, y, code in self.anchors[i]])
            count = int(self.elev_count[i])
            mean = self.elev_sum[i] / count if count else None
            roughness = math.sqrt(max(0, self.elev_squares[i] / count - mean ** 2)) if count else None
            result["elev"].append(round(mean) if count else None)
            result["relief"].append(0 if not count else 1 if roughness < 50 else 2 if roughness < 150 else 3 if roughness < 400 else 4)
        return result


def prepare_sources(root, world, footprint_rings, *, offline=False, force=False):
    from .sources.terrain import prepare_terrain_sources
    return prepare_terrain_sources(root, world, footprint_rings, offline=offline, force=force)


def read_projected_tile(paths, crs, transform, col, row, *, categorical):
    import numpy as np
    import rasterio
    from affine import Affine
    from rasterio.enums import Resampling
    from rasterio.warp import reproject, transform_bounds
    from rasterio.windows import Window, bounds
    dst_transform = transform * Affine.translation(col * TILE_SIZE, row * TILE_SIZE)
    dst_bounds = bounds(Window(0, 0, TILE_SIZE, TILE_SIZE), dst_transform)
    geographic_bounds = transform_bounds(crs, "EPSG:4326", *dst_bounds, densify_pts=9)
    nodata = 0 if categorical else float("nan")
    output = np.full((TILE_SIZE, TILE_SIZE), nodata, dtype="uint8" if categorical else "float32")
    for entry in paths:
        x0, y0, x1, y1 = entry["bounds"]
        a, b, c, d = geographic_bounds
        if x1 <= a or x0 >= c or y1 <= b or y0 >= d:
            continue
        with rasterio.open(entry["path"]) as source:
            reproject(rasterio.band(source, 1), output, src_nodata=source.nodata,
                      dst_transform=dst_transform, dst_crs=crs, dst_nodata=nodata,
                      resampling=Resampling.nearest if categorical else Resampling.bilinear,
                      init_dest_nodata=False, warp_mem_limit=16, num_threads=1)
    return output


def write_png(path, values):
    """Write an RGBA PNG with no georeferencing sidecar or extra dependency."""
    height, width, _ = values.shape
    def chunk(kind, payload):
        return struct.pack("!I", len(payload)) + kind + payload + struct.pack("!I", zlib.crc32(kind + payload))
    body = b"".join(b"\0" + row.tobytes() for row in values)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack("!2I5B", width, height, 8, 6, 0, 0, 0)) +
                     chunk(b"IDAT", zlib.compress(body, 6)) + chunk(b"IEND", b""))


def build_terrain_assets(root, world, footprint_rings, *, offline=False, force=False):
    import numpy as np
    cover_sources, dem_sources, sources = prepare_sources(root, world, footprint_rings, offline=offline, force=force)
    crs, transform = projected_grid(world["projection"])
    width, height = math.ceil(world["width"] / RESOLUTION_KM), math.ceil(world["height"] / RESOLUTION_KM)
    footprint = Footprint(footprint_rings)
    conflict_mask, conflicts = isolated_water_conflicts(footprint, cover_sources, crs, transform, width, height)
    samples = HexSamples(HexGrid(**world["grid"]))
    colors = np.zeros((256, 4), dtype="uint8")
    for code, entry in PALETTE.items():
        colors[int(code)] = [int(entry["color"][i:i + 2], 16) for i in (1, 3, 5)] + [255]
    overview_scale = max(width, height) / min(2048, max(width, height))
    ow, oh = math.ceil(width / overview_scale), math.ceil(height / overview_scale)
    overview = np.zeros((oh, ow, 4), dtype="uint8")
    overview_x = np.minimum(width - 1, ((np.arange(ow) + .5) * width / ow).astype(int))
    overview_y = np.minimum(height - 1, ((np.arange(oh) + .5) * height / oh).astype(int))
    output = Path(root) / "web/data/terrain"
    output.mkdir(parents=True, exist_ok=True)
    tiles = []
    for row in range(math.ceil(height / TILE_SIZE)):
        for col in range(math.ceil(width / TILE_SIZE)):
            mask = footprint.mask(col, row)
            h, w = min(TILE_SIZE, height - row * TILE_SIZE), min(TILE_SIZE, width - col * TILE_SIZE)
            mask[h:, :] = False
            mask[:, w:] = False
            if not mask.any():
                continue
            cover = read_projected_tile(cover_sources, crs, transform, col, row, categorical=True)
            dem = read_projected_tile(dem_sources, crs, transform, col, row, categorical=False)
            cover[~mask] = 0
            if conflicts:
                cover[conflict_mask.mask(col, row)] = 0
            rgba = colors[cover]
            py, px = np.nonzero(mask)
            samples.add((px + col * TILE_SIZE + .5) * RESOLUTION_KM,
                        (py + row * TILE_SIZE + .5) * RESOLUTION_KM, cover[mask], dem[mask])
            if np.any(rgba[:, :, 3]):
                write_png(output / f"{col}_{row}.png", rgba)
                tiles.append([col, row])
                oi = np.flatnonzero((overview_y >= row * TILE_SIZE) & (overview_y < (row + 1) * TILE_SIZE))
                oj = np.flatnonzero((overview_x >= col * TILE_SIZE) & (overview_x < (col + 1) * TILE_SIZE))
                overview[np.ix_(oi, oj)] = rgba[np.ix_(overview_y[oi] - row * TILE_SIZE, overview_x[oj] - col * TILE_SIZE)]
            else:
                (output / f"{col}_{row}.png").unlink(missing_ok=True)
        if row % 10 == 0:
            print(f"    Terreno: faixa {row + 1}/{math.ceil(height / TILE_SIZE)}, {len(tiles)} blocos", flush=True)
    write_png(output / "overview.png", overview)
    cover = {"sourceId": WORLD_COVER_ID, "year": 2021, "sourceResolutionM": 10,
             "displayResolutionM": 250, "tileSize": TILE_SIZE, "width": width, "height": height,
             "overviewUrl": "data/terrain/overview.png", "tileUrlTemplate": "data/terrain/{col}_{row}.png",
             "tiles": tiles, "palette": PALETTE, "conflicts": conflicts,
             "sampling": "Centros dos pixels projetados de 250 m dentro do contorno BC250, antes de retirar água permanente. "
                         "WorldCover 2021 reduzido por vizinho mais próximo, fator 16; frações entre classes válidas. "
                         "Até sete âncoras por célula, escolhidas por hash das coordenadas já amostradas. "
                         "Elevação média e desvio padrão do Copernicus GLO-30, redução média no fator 8 e reprojeção bilinear. "
                         "A âncora de relevo é o maior valor amostrado da célula. A amostragem orienta o desenho; não mede área oficial."}
    return {"world_updates": samples.finish(), "cover": cover, "sources": sources}
