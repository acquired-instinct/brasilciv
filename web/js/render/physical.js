import { containsPoint, ringBounds } from "../map-model.js";

function lineData(points) {
  return points.length ? `M${points.map(point => point.join(",")).join("L")}` : "";
}

function pathFor(rings) {
  // Native parsing avoids millions of JS-to-Canvas calls without dropping vertices.
  return new Path2D(rings.filter(ring => ring.length).map(ring => `${lineData(ring)}Z`).join(""));
}

export function physicalSymbol(code, { dune = false, beach = false } = {}) {
  if (code === 60) return dune ? "dune" : beach ? "beach" : null;
  return ({ 10: "tree", 20: "shrub", 30: "grass", 40: "crop", 90: "wetland", 95: "mangrove" })[code] || null;
}

export function waterTreatment({ regime }) {
  const permanent = regime === "permanent";
  return { permanent, opacity: permanent ? 1 : regime === "seasonal" ? 0.18 : 0.07, dashed: !permanent };
}
function lazyPath(item, name, build) {
  let path;
  Object.defineProperty(item, name, { get() { return path ??= build(); } });
  return item;
}

export function preparePhysical(geography) {
  const polygons = (items) => items.map((source) => {
    const item = lazyPath({ ...source, bounds: source.bounds || ringBounds(source.rings) }, "path", () => pathFor(source.rings));
    return lazyPath(item, "outlinePath", () => source.outline ? new Path2D(source.outline.map(lineData).join("")) : item.path);
  });
  const physical = {
    landRings: geography.land,
    water: polygons(geography.water), dunes: polygons(geography.dunes), beaches: polygons(geography.beaches),
    rivers: geography.rivers.map(river => lazyPath({ ...river }, "path", () => new Path2D(lineData(river.points)))),
  };
  lazyPath(physical, "landPath", () => pathFor(geography.land));
  return lazyPath(physical, "coastPath", () => geography.coast ? new Path2D(geography.coast.map(lineData).join("")) : physical.landPath);
}

export function featureAt(items, x, y) {
  return items.some(({ bounds, rings }) => bounds && x >= bounds[0] && x <= bounds[2] && y >= bounds[1] && y <= bounds[3] && containsPoint(rings, x, y));
}

export function drawPhysical(ctx, physical, view, { scale, fitScale, fillWater = true }) {
  const visible = (bounds) => !bounds || bounds[2] >= view.x0 && bounds[0] <= view.x1 && bounds[3] >= view.y0 && bounds[1] <= view.y1;
  ctx.save();
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  for (const item of physical.water) {
    if (!visible(item.bounds)) continue;
    const treatment = waterTreatment(item);
    ctx.fillStyle = treatment.permanent ? "#285b72" : item.regime === "seasonal" ? "#5c92a1" : "#7b9aa5";
    if (fillWater) { ctx.globalAlpha = treatment.opacity; ctx.fill(item.path, "evenodd"); ctx.globalAlpha = 1; }
    ctx.setLineDash(treatment.dashed ? [3 / scale, 3 / scale] : []);
    ctx.strokeStyle = treatment.permanent ? "rgba(137,187,201,.65)" : "rgba(139,181,190,.48)";
    ctx.lineWidth = 0.8 / scale; ctx.stroke(item.outlinePath);
  }
  ctx.setLineDash([]);
  const minimumOrder = scale < fitScale * 2 ? 6 : scale < fitScale * 5 ? 3 : 1;
  for (const river of physical.rivers) {
    if (!visible(river.bounds) || (river.order == null ? scale < fitScale * 5 : river.order < minimumOrder)) continue;
    const pixels = Math.min(4.2, 0.75 + (river.order || 1) * 0.28);
    ctx.strokeStyle = "rgba(22,52,59,.9)"; ctx.lineWidth = (pixels + 1.6) / scale; ctx.stroke(river.path);
    ctx.strokeStyle = "#93885b"; ctx.lineWidth = (pixels + 0.8) / scale; ctx.stroke(river.path);
    ctx.strokeStyle = "#4c93ad"; ctx.lineWidth = pixels / scale; ctx.stroke(river.path);
    ctx.strokeStyle = "#9bc9d5"; ctx.lineWidth = Math.max(0.5,pixels * 0.36) / scale; ctx.stroke(river.path);
  }
  // Source contours retain classified extents and holes. Observed cover,
  // rather than the polygon category, controls any exposed-sand symbols.
  for (const [features, color, dash] of [[physical.dunes, "rgba(118,106,85,.75)", [4 / scale, 3 / scale]], [physical.beaches, "rgba(168,168,153,.85)", []]]) {
    ctx.strokeStyle = color; ctx.lineWidth = 0.9 / scale; ctx.setLineDash(dash);
    for (const feature of features) if (visible(feature.bounds)) ctx.stroke(feature.outlinePath);
  }
  ctx.setLineDash([]);
  // The source coastline also contains inland-water holes. Its light edge is
  // a cartographic outline, without an invented band of sand.
  ctx.strokeStyle = "rgba(182,205,202,.55)"; ctx.lineWidth = 0.9 / scale; ctx.stroke(physical.coastPath);
  ctx.restore();
}
