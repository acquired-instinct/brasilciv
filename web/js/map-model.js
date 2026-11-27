import { parseHex, rampColor, css } from "./color.js";

export const NO_DATA_COLOR = "#66685e";
export const LENS_COLORS = ["#344f53", "#6f906d", "#b4b06d", "#dfb968", "#ffe1a1"];
const ramp = LENS_COLORS.map(parseHex);

export function ringBounds(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings || []) for (const [x, y] of ring) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}

export function containsPoint(rings, x, y) {
  let inside = false;
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export function createMapModel({ world, municipalities, states, boundaries, geography = null, sites = null }) {
  const municipalityById = new Map(municipalities.map((city) => [city.id, city]));
  const stateById = new Map(states.map((state) => [state.id, state]));
  const landmarks = new Map((sites?.landmarks || []).map(site => [site.id, site]));
  const platforms = new Map((sites?.platforms || []).map(site => [site.id, site]));
  const siteById = new Map([...landmarks, ...platforms]);
  const municipalitiesByCell = new Map();
  for (const city of municipalities) {
    if (!municipalitiesByCell.has(city.cell)) municipalitiesByCell.set(city.cell, []);
    municipalitiesByCell.get(city.cell).push(city);
  }
  const territories = [
    ...municipalities.map((city) => ({ type: "municipality", id: city.id, rings: boundaries.municipalities[city.id] || [] })),
    ...states.map((state) => ({ type: "state", id: state.id, rings: boundaries.states[state.id] || [] })),
  ].map((item) => ({ ...item, bounds: ringBounds(item.rings) }));
  const nationalRings = states.flatMap((state) => boundaries.states[state.id] || []);
  let selection = null, lens = "base", legend = null;
  const model = {
    municipalityById, stateById, municipalitiesByCell, siteById, landmarkById: landmarks, platformById: platforms,
    nationalBounds: geography?.bounds || ringBounds(geography?.land || nationalRings) || [0, 0, world.width, world.height],
    get selection() { return selection; },
    get lens() { return lens; },
    getMunicipality(id) { return municipalityById.get(id); },
    selectMunicipality(id) {
      if (municipalityById.has(id)) selection = { type: "municipality", id };
      return selection;
    },
    selectState(id) {
      if (stateById.has(id)) selection = { type: "state", id };
      return selection;
    },
    selectLandmark(id) { if (landmarks.has(id)) selection = {type:"landmark",id}; return selection; },
    selectPlatform(id) { if (platforms.has(id)) selection = {type:"platform",id}; return selection; },
    clearSelection() { selection = null; },
    setLens(id) {
      if (!["base", "population", "gdp", "density"].includes(id)) return legend;
      lens = id;
      if (id === "base") legend = null;
      else {
        const values = municipalities.map((city) => city[id]).filter((v) => Number.isFinite(v) && v >= 0);
        legend = values.length ? { minimum: Math.min(...values), maximum: Math.max(...values), colors: [...LENS_COLORS] }
          : { minimum: null, maximum: null, colors: [] };
      }
      return legend;
    },
    getLegend() { return legend; },
    colorForMunicipality(city) {
      const value = city?.[lens];
      if (!legend || !Number.isFinite(value) || value < 0) return NO_DATA_COLOR;
      const low = Math.log1p(legend.minimum), high = Math.log1p(legend.maximum);
      return css(rampColor(ramp, high === low ? 0.5 : (Math.log1p(value) - low) / (high - low)));
    },
    hitTerritory(x, y, stateOnly = false) {
      for (const item of territories) {
        if (stateOnly && item.type !== "state") continue;
        const b = item.bounds;
        if (b && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && containsPoint(item.rings, x, y)) return { type: item.type, id: item.id };
      }
      return null;
    },
  };
  return model;
}
