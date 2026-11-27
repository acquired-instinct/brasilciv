function reportError(onError, resource, reason) {
  try { onError?.(resource, reason); } catch { /* Telemetry cannot replace the data result. */ }
}

export async function fetchMapJSON(name, onError) {
  const resource = name.startsWith("geography/") ? "geography" : name;
  const path = name === "geography" ? "geography/overview" : name;
  let reason = "network";
  try {
    const response = await fetch(`data/${path}.json`);
    reason = "http";
    if (!response.ok) throw new Error(`Falha no arquivo ${name}: ${response.status}`);
    reason = "decode";
    return await response.json();
  } catch (error) {
    reportError(onError, resource, reason);
    throw error;
  }
}

export async function loadMapData(fetchJSON, loadBitmap, onError) {
  const [meta, municipalities, states, world, boundaries] = await Promise.all(["meta", "municipalities", "states", "world", "boundaries"].map(fetchJSON));
  const incompatible = resource => {
    reportError(onError, resource, "other");
    throw new Error("Contrato de dados incompatível");
  };
  if (!["brasilciv-1", "brasilciv-2"].includes(meta?.schema) || !meta.metrics || !meta.sources || !meta.totals) incompatible("meta");
  if (!Array.isArray(municipalities)) incompatible("municipalities");
  if (!Array.isArray(states)) incompatible("states");
  let physicalGeography = null, sites = null, coverOverview = null, loadCoverTile = null, loadPhysicalTile = null;
  if (meta.schema === "brasilciv-2") {
    [physicalGeography, sites] = await Promise.all([fetchJSON("geography"), fetchJSON("sites")]);
    if (world.schema !== "brasilciv-2") incompatible("world");
    if (physicalGeography?.schema !== "brasilciv-geography-1") incompatible("geography");
    if (sites?.schema !== "brasilciv-sites-1") incompatible("sites");
    const detail = physicalGeography.detail;
    if (detail) {
      if (detail.schema !== "brasilciv-physical-tiles-1" || detail.tileKm !== 128 || detail.urlTemplate !== "data/geography/tiles/{col}-{row}.json" || !Array.isArray(detail.tiles) || !detail.tiles.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(value => Number.isInteger(value) && value >= 0))) incompatible("geography");
      const available = new Set(detail.tiles.map(([col, row]) => `${col},${row}`));
      loadPhysicalTile = async (col, row) => {
        if (!Number.isInteger(col) || !Number.isInteger(row) || !available.has(`${col},${row}`)) throw new Error("Bloco de geografia indisponível");
        const tile = await fetchJSON(`geography/tiles/${col}-${row}`);
        const expected = [col * 128, row * 128, (col + 1) * 128, (row + 1) * 128];
        const bounds = value => Array.isArray(value) && value.length === 4 && value.every(Number.isFinite);
        const lines = value => Array.isArray(value) && value.every(line => Array.isArray(line) && line.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)));
        const polygons = value => Array.isArray(value) && value.every(item => item && bounds(item.bounds) && lines(item.rings) && lines(item.outline));
        if (tile?.schema !== "brasilciv-geography-tile-1" || tile.col !== col || tile.row !== row || !bounds(tile.bounds) || !tile.bounds.every((value, i) => value === expected[i]) || !lines(tile.land) || !lines(tile.coast) || !polygons(tile.water) || !polygons(tile.dunes) || !polygons(tile.beaches) || !Array.isArray(tile.rivers) || !tile.rivers.every(item => item && bounds(item.bounds) && lines([item.points]))) incompatible("geography");
        return tile;
      };
    }
    const cover = physicalGeography.cover;
    coverOverview = await loadBitmap(cover.overviewUrl, "terrain_overview");
    const available = new Set(cover.tiles.map(([col, row]) => `${col},${row}`));
    loadCoverTile = async (col, row) => {
      if (!Number.isInteger(col) || !Number.isInteger(row) || !available.has(`${col},${row}`)) throw new Error("Bloco de cobertura indisponível");
      return loadBitmap(cover.tileUrlTemplate.replace("{col}", String(col)).replace("{row}", String(row)), "terrain_tile");
    };
  }
  return { ...meta, municipalities, states, world, boundaries, physicalGeography, sites, coverOverview, loadCoverTile, loadPhysicalTile };
}
