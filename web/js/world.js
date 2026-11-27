import { makeGrid } from "./hex.js";
import { terrainColor } from "./terrain.js";

export function prepareWorld(raw) {
  const grid = makeGrid(raw.grid);
  return { raw, grid, water: raw.water, colors: Array.from({ length: grid.size }, (_, i) => terrainColor(raw, grid, i)) };
}
