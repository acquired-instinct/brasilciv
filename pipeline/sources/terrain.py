"""Public COG inputs with explicit range and derived-file provenance."""

from __future__ import annotations

import hashlib
import io
import json
import math
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from ..core.fetch import OfflineError, USER_AGENT, _retryable
from ..core.source import Source, SourceInfo
from ..core.store import atomic_write_text

COVER_BASE = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021"
DEM_BASE = "https://copernicus-dem-30m.s3.amazonaws.com"
COVER_CREDIT = ("© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) "
                "processed by ESA WorldCover consortium")
CREDIT = ("produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH "
          "2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.")
DISCLAIMER = ("As organizações responsáveis pelo programa Copernicus, por lei ou delegação, "
              "não assumem responsabilidade pelo uso do Copernicus WorldDEM-30.")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class RangeReader(io.RawIOBase):
    """Seekable COG stream whose byte requests use the source download method."""
    def __init__(self, source, chunk_size=262144):
        self.source, self.chunk_size, self.position = source, chunk_size, 0
        self.chunks = {}

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=0):
        position = offset if whence == 0 else self.position + offset if whence == 1 else self.source.size + offset
        if position < 0:
            raise ValueError("Posição negativa no raster")
        self.position = position
        return position

    def read(self, size=-1):
        stop = self.source.size if size < 0 else min(self.source.size, self.position + size)
        parts = []
        while self.position < stop:
            start = self.position // self.chunk_size * self.chunk_size
            if start not in self.chunks:
                self.chunks[start] = self.source.read_range(start, min(self.source.size - 1, start + self.chunk_size - 1))
            chunk = self.chunks[start]
            length = min(stop - self.position, len(chunk) - (self.position - start))
            if length <= 0:
                raise IOError("Resposta parcial incompleta do raster")
            parts.append(chunk[self.position - start:self.position - start + length])
            self.position += length
        return b"".join(parts)

    def readinto(self, buffer):
        data = self.read(len(buffer))
        buffer[:len(data)] = data
        return len(data)


class TerrainTile(Source):
    """One source tile owns its cache, including concurrent source downloads."""
    def __init__(self, root, kind, key, url, *, offline=False, force=False):
        self.root, self.kind, self.key, self.url = Path(root), kind, key, url
        self._offline = offline
        self.force = force
        self.info = SourceInfo("esa-worldcover-2021" if kind == "cover" else "copernicus-glo30-2021",
                               "ESA WorldCover 2021 v200" if kind == "cover" else "Copernicus GLO-30 2021",
                               "ESA" if kind == "cover" else "União Europeia e ESA", url,
                               "CC BY 4.0" if kind == "cover" else "Copernicus DEM License", "")
        self.directory = self.root / "data/raw" / self.id / "tiles" / key
        self.derived = self.directory / "overview.tif"
        self.record_path = self.directory / "derived.json"
        self.ranges = {}
        self.size = 0
        self.etag = None

    @property
    def offline(self):
        return self._offline

    def download(self, url, rel_path, *, headers=None, force=False, expect_binary=True):
        """Root-scoped Source.download; manifests avoid shared mutable fetch globals."""
        destination = self.directory / rel_path
        metadata = destination.with_suffix(destination.suffix + ".json")
        if destination.exists() and metadata.exists() and not force:
            record = json.loads(metadata.read_text())
            if digest(destination) != record["sha256"]:
                raise ValueError(f"Cache com checksum inválido: {destination}")
            return destination
        if self.offline:
            raise OfflineError(f"--offline: raster ausente no cache: {destination}")
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(destination.suffix + ".part")
        request_headers = {"User-Agent": USER_AGENT, **(headers or {})}
        for attempt in range(3):
            try:
                request = urllib.request.Request(url, headers=request_headers)
                with urllib.request.urlopen(request, timeout=90) as response:
                    if "Range" in request_headers and response.status != 206:
                        raise IOError(f"O servidor não respeitou HTTP Range: {url}")
                    received = 0
                    checksum = hashlib.sha256()
                    with temporary.open("wb") as output:
                        while block := response.read(1 << 20):
                            output.write(block)
                            checksum.update(block)
                            received += len(block)
                    expected = response.headers.get("Content-Length")
                    if expected and received != int(expected):
                        raise ConnectionError("Download de raster incompleto")
                    record = {"url": url, "sha256": checksum.hexdigest(), "bytes": received,
                              "retrieved": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                              "sourceEtag": response.headers.get("ETag"),
                              "contentRange": response.headers.get("Content-Range")}
                temporary.replace(destination)
                atomic_write_text(metadata, json.dumps(record, ensure_ascii=False))
                return destination
            except BaseException as error:
                temporary.unlink(missing_ok=True)
                if attempt == 2 or not _retryable(error):
                    raise
                time.sleep(2 ** attempt)

    def read_range(self, start, end):
        path = self.download(self.url, f"ranges/{start}-{end}.bin", headers={"Range": f"bytes={start}-{end}"}, force=self.force and (start, end) not in self.ranges)
        record = json.loads(path.with_suffix(".bin.json").read_text())
        if self.etag and record["sourceEtag"] != self.etag:
            raise ValueError(f"O ETag mudou durante a leitura: {self.url}")
        if record["contentRange"] != f"bytes {start}-{end}/{self.size}":
            raise ValueError(f"Intervalo HTTP inesperado: {record['contentRange']}")
        self.ranges[(start, end)] = record["sha256"]
        return path.read_bytes()

    def prepare(self):
        from ..geography_rasters import reduce_raster
        if self.record_path.exists() and not self.force:
            record = json.loads(self.record_path.read_text())
            if record.get("missing"):
                return record
            if self.derived.exists():
                if digest(self.derived) != record["sha256"]:
                    raise ValueError(f"Raster com checksum inválido: {self.derived}")
                return {**record, "path": str(self.derived)}
        if self.offline:
            raise OfflineError(f"--offline: raster reduzido ausente: {self.derived}")
        self.directory.mkdir(parents=True, exist_ok=True)
        try:
            request = urllib.request.Request(self.url, method="HEAD", headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=60) as response:
                self.size, self.etag = int(response.headers["Content-Length"]), response.headers.get("ETag")
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise
            record = {"url": self.url, "missing": True, "status": 404,
                      "retrieved": datetime.now(timezone.utc).isoformat(timespec="seconds")}
            atomic_write_text(self.record_path, json.dumps(record))
            return record
        factor = 16 if self.kind == "cover" else 8
        filename = self.key + ".tif"
        def opener(path, mode="rb"):
            if Path(path).name != filename:
                raise FileNotFoundError(path)
            return RangeReader(self)
        temporary = self.derived.with_suffix(".part.tif")
        metadata = reduce_raster(filename, temporary, factor=factor, categorical=self.kind == "cover", opener=opener)
        temporary.replace(self.derived)
        record = {"path": str(self.derived), "url": self.url, "sourceEtag": self.etag, "sourceBytes": self.size,
                  "sha256": digest(self.derived), "bytes": self.derived.stat().st_size,
                  "partial": "Checksum e tamanho descrevem o GeoTIFF reduzido local; não o arquivo completo de origem.",
                  "retrieved": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                  "byteRanges": [{"start": start, "end": end, "sha256": sha} for (start, end), sha in sorted(self.ranges.items())],
                  **metadata}
        atomic_write_text(self.record_path, json.dumps(record, ensure_ascii=False, indent=2))
        return record


def _coordinate_key(lat, lon):
    return f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}{'E' if lon >= 0 else 'W'}{abs(lon):03d}"


def _tiles_for_footprint(world, rings):
    from shapely import Polygon, STRtree, box
    from ..core.geo import MapProjection
    projection = MapProjection(**world["projection"])
    polygons = [Polygon([projection.inverse(x, y) for x, y in ring]) for ring in rings if len(ring) >= 3]
    tree = STRtree(polygons)
    min_lon = min(p.bounds[0] for p in polygons)
    min_lat = min(p.bounds[1] for p in polygons)
    max_lon = max(p.bounds[2] for p in polygons)
    max_lat = max(p.bounds[3] for p in polygons)
    result = {"cover": [], "dem": []}
    for kind, step in (("cover", 3), ("dem", 1)):
        for lat in range(math.floor(min_lat / step) * step, math.ceil(max_lat), step):
            for lon in range(math.floor(min_lon / step) * step, math.ceil(max_lon), step):
                if not len(tree.query(box(lon, lat, lon + step, lat + step), predicate="intersects")):
                    continue
                key = _coordinate_key(lat, lon)
                if kind == "cover":
                    url = f"{COVER_BASE}/map/ESA_WorldCover_10m_2021_v200_{key}_Map.tif"
                else:
                    name = f"Copernicus_DSM_COG_10_{key[:3]}_00_{key[3:]}_00_DEM"
                    url = f"{DEM_BASE}/{name}/{name}.tif"
                result[kind].append((key, url))
    return result


def prepare_terrain_sources(root, world, footprint_rings, *, offline=False, force=False):
    selections = _tiles_for_footprint(world, footprint_rings)
    prepared, metadata = {}, []
    for kind in ("cover", "dem"):
        selected = selections[kind]
        print(f"    {'WorldCover' if kind == 'cover' else 'Copernicus'}: {len(selected)} blocos de origem", flush=True)
        def prepare(pair):
            key, url = pair
            return TerrainTile(root, kind, key, url, offline=offline, force=force).prepare()
        with ThreadPoolExecutor(max_workers=4) as workers:
            records = []
            for number, record in enumerate(workers.map(prepare, selected), 1):
                records.append(record)
                if number % 25 == 0 or number == len(selected):
                    print(f"      {kind}: {number}/{len(selected)}", flush=True)
        prepared[kind] = [record for record in records if not record.get("missing")]
        files = []
        source_id = "esa-worldcover-2021" if kind == "cover" else "copernicus-glo30-2021"
        for record in prepared[kind]:
            entry = dict(record)
            entry["path"] = str(Path(entry["path"]).relative_to(Path(root) / "data/raw" / source_id))
            files.append(entry)
        metadata.append({"id": source_id,
                         "title": "ESA WorldCover 2021 v200" if kind == "cover" else "Copernicus GLO-30, edição 2021",
                         "publisher": "ESA WorldCover" if kind == "cover" else "União Europeia e ESA",
                         "url": COVER_BASE + "/docs/WorldCover_PUM_V2.0.pdf" if kind == "cover" else DEM_BASE + "/readme.html",
                         "vintage": "2021 v200" if kind == "cover" else "Edição pública de 2021",
                         "sourceResolutionM": 10 if kind == "cover" else 30,
                         "reductionFactor": 16 if kind == "cover" else 8,
                         "license": "CC BY 4.0" if kind == "cover" else "Copernicus DEM License",
                         "attribution": COVER_CREDIT if kind == "cover" else CREDIT,
                         "disclaimer": None if kind == "cover" else DISCLAIMER,
                         "notes": ("Cobertura nominal de 10 m. A redução usa vizinho mais próximo no fator 16, cerca de 160 m. "
                                   "Cobertura arbórea inclui plantações. Solo exposto não identifica dunas."
                                   if kind == "cover" else
                                   "Modelo de superfície nominal de 30 m; inclui árvores e construções. Redução média no fator 8, cerca de 250 m. "
                                   "Elevação média e desvio padrão das amostras válidas; ausência permanece nula."),
                         "files": files, "unavailableTiles": [r for r in records if r.get("missing")]})
    return prepared["cover"], prepared["dem"], metadata
