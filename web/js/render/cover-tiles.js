export function createCoverTiles({ cover, overview, loadTile, onChange = () => {} }) {
  const maxLoads = 6, maxBitmaps = 64;
  const tileKm = cover.tileSize * cover.displayResolutionM / 1000;
  const existing = new Set(cover.tiles.map(([col, row]) => `${col}:${row}`));
  const cached = new Map(), loading = new Set(), failed = new Set();
  let desired = new Set(), queue = [], destroyed = false;

  function pump() {
    if (destroyed || !loadTile) return;
    while (loading.size < maxLoads && queue.length) {
      const item = queue.shift(), { key, col, row } = item;
      if (!desired.has(key) || cached.has(key) || loading.has(key) || failed.has(key)) continue;
      loading.add(key);
      let pending;
      try { pending = loadTile(col, row); } catch (error) { pending = Promise.reject(error); }
      Promise.resolve(pending).then((bitmap) => {
        if (destroyed || !desired.has(key)) { bitmap.close(); return; }
        cached.set(key, { col, row, bitmap });
        while (cached.size > maxBitmaps) {
          const oldest = cached.keys().next().value;
          cached.get(oldest).bitmap.close(); cached.delete(oldest);
        }
        onChange();
      }, () => {
        if (!destroyed && desired.has(key)) failed.add(key);
      }).finally(() => { loading.delete(key); pump(); });
    }
  }

  return {
    updateView([x0, y0, x1, y1]) {
      if (destroyed) return;
      const columns = Math.ceil(cover.width / cover.tileSize), rows = Math.ceil(cover.height / cover.tileSize);
      const candidates = [], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      for (let row = Math.max(0, Math.floor(y0 / tileKm)); row <= Math.min(rows - 1, Math.floor(y1 / tileKm)); row++) {
        for (let col = Math.max(0, Math.floor(x0 / tileKm)); col <= Math.min(columns - 1, Math.floor(x1 / tileKm)); col++) {
          const key = `${col}:${row}`;
          if (existing.has(key)) candidates.push({ key, col, row, distance: Math.hypot((col + 0.5) * tileKm - cx, (row + 0.5) * tileKm - cy) });
        }
      }
      candidates.sort((a, b) => a.distance - b.distance);
      const active = candidates.slice(0, maxBitmaps);
      desired = new Set(active.map((item) => item.key));
      for (const key of failed) if (!desired.has(key)) failed.delete(key);
      for (const { key } of active) {
        if (cached.has(key)) { const tile = cached.get(key); cached.delete(key); cached.set(key, tile); }
      }
      queue = active.filter(({ key }) => !cached.has(key) && !loading.has(key) && !failed.has(key));
      pump();
    },
    getTiles() { return [...cached.entries()].filter(([key]) => desired.has(key)).map(([, tile]) => tile); },
    destroy() {
      if (destroyed) return;
      destroyed = true; queue = []; desired.clear();
      for (const { bitmap } of cached.values()) bitmap.close();
      cached.clear(); overview?.close();
    },
  };
}
