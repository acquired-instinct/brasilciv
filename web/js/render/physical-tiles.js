import { preparePhysical } from "./physical.js";

function coordinateCount(tile) {
  const lines = items => items.reduce((sum, points) => sum + points.length, 0);
  let count = lines(tile.land) + lines(tile.coast);
  for (const features of [tile.water, tile.dunes, tile.beaches]) for (const feature of features) count += lines(feature.rings) + lines(feature.outline);
  for (const river of tile.rivers) count += river.points.length;
  return count;
}

export function createPhysicalTiles({ detail, loadTile, onChange = () => {} }) {
  const maxLoads = 2, maxTiles = 32, maxCoordinates = 300000;
  const cached = new Map(), loading = new Set(), failed = new Set(), deferred = new Set();
  let desired = new Set(), queue = [], coordinates = 0, destroyed = false;

  function evict(key) {
    coordinates -= cached.get(key).coordinates;
    cached.delete(key);
  }

  function pump() {
    if (destroyed || !loadTile) return;
    while (loading.size < maxLoads && queue.length) {
      const { key, col, row } = queue.shift();
      if (!desired.has(key) || cached.has(key) || loading.has(key) || failed.has(key) || deferred.has(key)) continue;
      loading.add(key);
      let pending;
      try { pending = loadTile(col, row); } catch (error) { pending = Promise.reject(error); }
      Promise.resolve(pending).then(tile => {
        if (destroyed || !desired.has(key)) return;
        const count = coordinateCount(tile);
        if (count > maxCoordinates) { failed.add(key); return; }
        // Keep already-visible detail stable when this view exceeds the budget.
        for (const old of cached.keys()) {
          if (cached.size < maxTiles && coordinates + count <= maxCoordinates) break;
          if (!desired.has(old)) evict(old);
        }
        if (cached.size >= maxTiles || coordinates + count > maxCoordinates) { deferred.add(key); return; }
        cached.set(key, { col, row, bounds: tile.bounds, physical: preparePhysical(tile), coordinates: count });
        coordinates += count;
        onChange();
      }, () => {
        if (!destroyed && desired.has(key)) failed.add(key);
      }).finally(() => { loading.delete(key); pump(); });
    }
  }

  return {
    updateView([x0, y0, x1, y1]) {
      if (destroyed) return;
      const size = detail.tileKm, candidates = [], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      for (const [col, row] of detail.tiles) {
        if (col * size >= x1 || (col + 1) * size <= x0 || row * size >= y1 || (row + 1) * size <= y0) continue;
        candidates.push({ key: `${col}:${row}`, col, row, distance: Math.hypot((col + 0.5) * size - cx, (row + 0.5) * size - cy) });
        if (candidates.length > 16) break;
      }
      const active = candidates.length <= 16 ? candidates.sort((a, b) => a.distance - b.distance) : [];
      const nextDesired = new Set(active.map(item => item.key));
      // A smaller visible set can free budget without leaving the pending tile.
      if (nextDesired.size !== desired.size || [...nextDesired].some(key => !desired.has(key))) deferred.clear();
      desired = nextDesired;
      for (const key of failed) if (!desired.has(key)) failed.delete(key);
      for (const { key } of active) {
        if (cached.has(key)) { const tile = cached.get(key); cached.delete(key); cached.set(key, tile); }
      }
      queue = active.filter(({ key }) => !cached.has(key) && !loading.has(key) && !failed.has(key) && !deferred.has(key));
      pump();
    },
    getTiles() { return [...cached.entries()].filter(([key]) => desired.has(key)).map(([, tile]) => tile); },
    destroy() { destroyed = true; queue = []; desired.clear(); cached.clear(); failed.clear(); deferred.clear(); coordinates = 0; },
  };
}
