import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMapModel, NO_DATA_COLOR, containsPoint } from "../../web/js/map-model.js";
import { createMap } from "../../web/js/map.js";
import { drawCityTile, clearCitySprites } from "../../web/js/render/art/city.js";
import { drawShore } from "../../web/js/render/art/water.js";
import { preparePhysical, drawPhysical } from "../../web/js/render/physical.js";
import { prepareWorld } from "../../web/js/world.js";
import { drawRelief, reliefKind } from "../../web/js/render/art/relief.js";
import { biomeDecoration, coverSymbols } from "../../web/js/render/art/biome.js";
import { layoutBanners } from "../../web/js/render/banners.js";

const municipalities = [
  { id: "3500001", name: "Primeira", stateId: "35", cell: 4, x: 12, y: 13, population: 500, gdp: null, density: 0 },
  { id: "3500002", name: "Segunda", stateId: "35", cell: 4, x: 14, y: 15, population: 1500, gdp: 100000, density: null },
  { id: "3500003", name: "Sem célula", stateId: "35", cell: 5, x: 30, y: 30, population: null, gdp: 200000, density: 100 },
];
const states = [{ id: "35", name: "São Paulo", bounds: [0, 0, 50, 50], x: 25, y: 25 }];
const square = (a, b, c, d) => [[a, b], [c, b], [c, d], [a, d], [a, b]];
const boundaries = {
  municipalities: { "3500001": [square(0, 0, 10, 10)], "3500002": [square(10, 0, 20, 10)], "3500003": [square(25, 25, 40, 40), square(28, 28, 32, 32)] },
  states: { "35": [square(0, 0, 50, 50)] },
};
const makeModel = () => createMapModel({ municipalities, states, boundaries, world: { width: 60, height: 60, municipality: [0, 1, -1] } });

test("two seats in one cell keep their exact coordinates and separate records", () => {
  const model = makeModel();
  assert.deepEqual(model.municipalitiesByCell.get(4).map((city) => city.id), ["3500001", "3500002"]);
  assert.equal(model.getMunicipality("3500001"), municipalities[0]);
  assert.deepEqual([model.getMunicipality("3500002").x, model.getMunicipality("3500002").y], [14, 15]);
});

test("every municipality can be selected by its code, including a territory without a predominant cell", () => {
  const model = makeModel();
  for (const city of municipalities) {
    model.selectMunicipality(city.id);
    assert.deepEqual(model.selection, { type: "municipality", id: city.id });
  }
  model.selectState("35");
  assert.deepEqual(model.selection, { type: "state", id: "35" });
  model.clearSelection();
  assert.equal(model.selection, null);
});

test("lens preserves null metrics and gives them a distinct color", () => {
  const model = makeModel();
  const legend = model.setLens("gdp");
  assert.equal(legend.minimum, 100000);
  assert.equal(legend.maximum, 200000);
  assert.equal(model.colorForMunicipality(municipalities[0]), NO_DATA_COLOR);
  assert.notEqual(model.colorForMunicipality(municipalities[1]), NO_DATA_COLOR);
  assert.equal(municipalities[0].gdp, null);
});

test("zero remains a measured value, and an empty lens has no invented limits", () => {
  const model = makeModel();
  assert.equal(model.setLens("density").minimum, 0);
  assert.notEqual(model.colorForMunicipality(municipalities[0]), NO_DATA_COLOR);
  const empty = createMapModel({ municipalities: [{ ...municipalities[0], gdp: null }], states, boundaries, world: { width: 60, height: 60 } });
  assert.deepEqual(empty.setLens("gdp"), { minimum: null, maximum: null, colors: [] });
  assert.equal(empty.setLens("base"), null);
});

test("territory hit uses supplied rings with holes and no-cell municipalities", () => {
  const model = makeModel();
  assert.deepEqual(model.hitTerritory(26, 26), { type: "municipality", id: "3500003" });
  assert.deepEqual(model.hitTerritory(30, 30), { type: "state", id: "35" });
  assert.equal(model.hitTerritory(55, 55), null);
});

class RecordingPath {
  points = [];
  rings = [];
  constructor(data) {
    if(typeof data !== "string") return;
    for(const match of data.matchAll(/([ML])([^MLZ]+)/g)) {
      const point=match[2].split(",").map(Number);
      if(match[1] === "M") this.rings.push([]);
      this.points.push(point); this.rings.at(-1).push(point);
    }
  }
  moveTo(x, y) { this.points.push([x, y]); }
  lineTo(x, y) { this.points.push([x, y]); }
  closePath() {}
  arc(x, y) { this.points.push([x, y]); }
  ellipse(x, y) { this.points.push([x, y]); }
  rect(x, y, w, h) { const ring = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; this.points.push(...ring); this.rings.push(ring); }
  roundRect(...values) { this.rect(...values); }
  bezierCurveTo(...values) { this.points.push(values.slice(-2)); }
  quadraticCurveTo(...values) { this.points.push(values.slice(-2)); }
}

function recordingContext(canvas) {
  let transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, path = new RecordingPath();
  const stack = []; let activeClips = [];
  const context = {
    canvas, fills: [], strokes: [], images: [], clips: [], texts: [], fillStyle: "", globalAlpha: 1,
    setTransform(a, b, c, d, e, f) { transform = { a, b, c, d, e, f }; },
    getTransform() { return { ...transform }; },
    translate(x, y) { transform.e += x * transform.a; transform.f += y * transform.d; },
    scale(x, y) { transform.a *= x; transform.d *= y; },
    save() { stack.push({ transform: { ...transform }, fillStyle: this.fillStyle, globalAlpha: this.globalAlpha, activeClips: activeClips.slice() }); },
    restore() { const saved = stack.pop(); if (saved) { transform = saved.transform; this.fillStyle = saved.fillStyle; this.globalAlpha = saved.globalAlpha; activeClips = saved.activeClips; } },
    beginPath() { path = new RecordingPath(); },
    fill(shape, rule) { this.fills.push({ points: (shape?.points || path.points).slice(), style: this.fillStyle, alpha: this.globalAlpha, rule, clips: activeClips.slice(), transform: { ...transform } }); },
    stroke(shape) { this.strokes.push({ points: (shape?.points || path.points).slice(), style: this.strokeStyle, rings: shape?.rings, clipCount: activeClips.length }); },
    clip(shape, rule) { if (typeof shape === "string") rule = shape; const item = { points: (shape?.points || path.points).slice(), rings: shape?.rings || path.rings, rule }; this.clips.push(item); activeClips.push(item); },
    drawImage(...args) { this.images.push(Object.assign(args,{transform:{...transform}})); },
    fillText(text) { this.texts.push(text); },
    measureText(text) { return { width: String(text).length * 6 }; },
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    createPattern() { return { setTransform() {} }; },
  };
  return new Proxy(context, { get(target, key) {
    if (key in target) return target[key];
    if (key in path && typeof path[key] === "function") return (...args) => path[key](...args);
    return () => {};
  } });
}

class FakeCanvas {
  width = 800; height = 600; clientWidth = 800; clientHeight = 600;
  style = {}; listeners = new Map();
  context = recordingContext(this);
  getContext() { return this.context; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  removeEventListener(type) { this.listeners.delete(type); }
  setPointerCapture() {}
  releasePointerCapture() {}
  fire(type, event) { this.listeners.get(type)?.({ pointerId: 1, button: 0, preventDefault() {}, stopPropagation() {}, ...event }); }
}

const frames = new Map();
let frameSequence = 0, frameTime = 0;
globalThis.requestAnimationFrame = (callback) => { frames.set(++frameSequence, callback); return frameSequence; };
globalThis.cancelAnimationFrame = (id) => frames.delete(id);
globalThis.Path2D = RecordingPath;
globalThis.DOMMatrix = class { scale() { return this; } };
globalThis.document = { createElement: () => new FakeCanvas() };
function drawFrames(count = 1) {
  for (let i = 0; i < count; i++) {
    frameTime += 100;
    const pending = [...frames.values()]; frames.clear();
    for (const frame of pending) frame(frameTime);
  }
}
const screenSeat = (map, canvas, city) => {
  const view = map.getView();
  return [(city.x - view.x) * view.scale + canvas.clientWidth / 2, (city.y - view.y) * view.scale + canvas.clientHeight / 2];
};
const controllerFixture = (onSelect = () => {}) => {
  const canvas = new FakeCanvas();
  const world = { width: 60, height: 60, grid: { radius: 10, cols: 4, rows: 4 }, owner: Array(16).fill(0), water: Array(16).fill(0), elev: Array(16).fill(null), municipality: Array(16).fill(0) };
  return { canvas, map: createMap(canvas, { world, municipalities, states, boundaries, onSelect }) };
};

test("controller selection is silent, while a canvas click emits a municipality callback", () => {
  const selected = [];
  const { canvas, map } = controllerFixture((value) => selected.push(value));
  for (const city of municipalities) map.selectMunicipality(city.id, { focus: false });
  map.selectState("35", { focus: false });
  map.clearSelection();
  assert.deepEqual(selected, []);
  map.setView({ x: 25, y: 25, scale: 10 });
  drawFrames();
  canvas.fire("pointerdown", { clientX: 270, clientY: 180 });
  canvas.fire("pointerup", { clientX: 270, clientY: 180 });
  assert.deepEqual(selected, [{ type: "municipality", id: "3500001" }]);
  map.destroy();
  assert.equal(canvas.listeners.size, 0);
});

test("home view fits national polygons again after a viewport resize", () => {
  const { canvas, map } = controllerFixture();
  const initial = map.getView();
  assert.equal(initial.x, 25);
  assert.equal(initial.y, 25);
  canvas.clientWidth = 400; canvas.clientHeight = 700;
  map.resize();
  const portrait = map.getView();
  assert.equal(portrait.x, 25);
  assert.ok(portrait.scale < initial.scale);
  map.setView({ x: 14, y: 15, scale: 5 });
  map.resize();
  assert.deepEqual(map.getView(), { x: 14, y: 15, scale: 5 });
  map.destroy();
});

test("relief symbols require measured elevation and a documented relief class", () => {
  const world = { elev: [null, 5103, 900, 1200, 0], relief: [3, 0, 2, 4, 1] };
  assert.equal(reliefKind(world, 0), null);
  assert.equal(reliefKind(world, 1), null);
  assert.equal(reliefKind(world, 2), "hill");
  assert.equal(reliefKind(world, 3), "mountain");
  assert.equal(reliefKind(world, 4), null);
});

test("canvas navigation keys do not also trigger the interface keyboard handler", () => {
  const { canvas, map } = controllerFixture();
  let stopped = false;
  canvas.fire("keydown", { key: "ArrowRight", stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
  map.destroy();
});

test("biome alone never supplies vegetation when observed cover is unknown", () => {
  const world = { owner: [0, 0, 0, 0, -2], water: [0, 0, 0, 1, 0], biome: [1, 2, 5, 6, 1], cover: [0, 0, 0, 0, 0] };
  assert.equal(biomeDecoration(world, 0), null);
  assert.equal(biomeDecoration(world, 1), null);
  assert.equal(biomeDecoration(world, 2), null);
  assert.equal(biomeDecoration(world, 3), null);
  assert.equal(biomeDecoration(world, 4), null);
  assert.equal(biomeDecoration({ owner: [0], water: [0], cover: [0] }, 0), null);
  assert.deepEqual(world.cover, [0, 0, 0, 0, 0]);
});

test("major-city banners separate close seats while preserving their actual anchors", () => {
  const camera = { w: 500, h: 400, toScreen: (x, y) => [x, y] };
  const cities = [{ ...municipalities[0], x: 230, y: 200 }, { ...municipalities[1], x: 245, y: 208 }];
  const banners = layoutBanners(cities, camera, () => 130, 12);
  assert.equal(banners.length, 2);
  const [a, b] = banners;
  assert.ok(a.x + a.width + 5 <= b.x || b.x + b.width + 5 <= a.x || a.y + a.height + 5 <= b.y || b.y + b.height + 5 <= a.y);
  assert.deepEqual(banners.map((banner) => banner.anchor), [[230, 200], [245, 208]]);
});

let realData;
function realController(width, height, onSelect = () => {}) {
  realData ||= Object.fromEntries(["world", "municipalities", "states", "boundaries"].map((name) => [name, JSON.parse(readFileSync(new URL(`../../web/data/${name}.json`, import.meta.url), "utf8"))]));
  const canvas = new FakeCanvas(); canvas.clientWidth = width; canvas.clientHeight = height;
  const map = createMap(canvas, { ...realData, onSelect });
  return { canvas, map };
}

test("a rendered national frame ignores the hidden Santarém seat, then selects its visible local marker", (t) => {
  const selected = [];
  const { canvas, map } = realController(1440, 842, (value) => selected.push(value));
  t.after(() => map.destroy());
  const city = realData.municipalities.find((place) => place.id === "1506807");
  map.setLabels(false);
  drawFrames();
  const home = map.getView(), [x, y] = screenSeat(map, canvas, city);
  canvas.fire("pointerdown", { clientX: x, clientY: y });
  canvas.fire("pointerup", { clientX: x, clientY: y });
  assert.deepEqual(selected.at(-1), { type: "state", id: "15" });
  map.setView({ x: city.x, y: city.y, scale: home.scale * 5 });
  drawFrames();
  const [localX, localY] = screenSeat(map, canvas, city);
  canvas.fire("pointerdown", { clientX: localX, clientY: localY });
  canvas.fire("pointerup", { clientX: localX, clientY: localY });
  assert.deepEqual(selected.at(-1), { type: "municipality", id: city.id });
  map.destroy();
});

test("programmatic municipal focus and changed insets keep the seat in the free mobile frame at stable zoom", (t) => {
  const { canvas, map } = realController(390, 739);
  t.after(() => map.destroy());
  const city = realData.municipalities.find((place) => place.id === "5101837");
  map.setLabels(false);
  map.setViewportInsets?.({ bottom: 430 });
  map.selectMunicipality(city.id);
  drawFrames(35);
  let [x, y] = screenSeat(map, canvas, city);
  assert.ok(x > 20 && x < 370 && y > 20 && y < 309 - 20, `seat ${x},${y} must clear the bottom ficha`);
  const scale = map.getView().scale;
  map.setViewportInsets({ bottom: 660 });
  drawFrames();
  [x, y] = screenSeat(map, canvas, city);
  assert.ok(y > 0 && y < 79, `seat ${x},${y} must clear the taller ficha`);
  assert.equal(map.getView().scale, scale);
  map.setViewportInsets({});
  drawFrames();
  [x, y] = screenSeat(map, canvas, city);
  assert.ok(x >= 0 && x <= 390 && y >= 0 && y <= 739);
  assert.equal(map.getView().scale, scale);
  map.destroy();
});

test("zoom controls and keyboard keep Noronha fixed in the uncovered map frame", () => {
  for (const [width,height,insets] of [[390,739,{bottom:430}],[1440,900,{right:400}]]) {
    const {canvas,map}=realController(width,height);
    const city=realData.municipalities.find(place=>place.id==="2605459");
    try {
      map.setLabels(false);map.setViewportInsets(insets);map.selectMunicipality(city.id);drawFrames(35);
      const [anchorX,anchorY]=screenSeat(map,canvas,city),initialScale=map.getView().scale;
      for (let step=0;step<6;step++) {
        if (step<3) map.zoomBy(1.4); else canvas.fire("keydown",{key:"+"});
        drawFrames(30);
        const [x,y]=screenSeat(map,canvas,city);
        assert.ok(Math.abs(x-anchorX)<.01 && Math.abs(y-anchorY)<.01,`zoom moved the island from ${anchorX},${anchorY} to ${x},${y}`);
      }
      assert.ok(map.getView().scale>initialScale*7);
      for (let step=0;step<6;step++) {map.zoomBy(1/1.4);drawFrames(30);}
      const [x,y]=screenSeat(map,canvas,city);
      assert.ok(Math.abs(x-anchorX)<.01 && Math.abs(y-anchorY)<.01,"zooming out keeps the same visible anchor");
    } finally {map.destroy();}
  }
});

test("base drawing paints true island rings over all-water cells without selection or invented terrain", (t) => {
  const canvas = new FakeCanvas();
  const island = [square(490, 490, 510, 510), square(495, 495, 505, 505)];
  const world = { width: 1000, height: 1000, margin: 100, grid: { radius: 25, cols: 24, rows: 28 }, owner: Array(672).fill(-1), water: Array(672).fill(1), municipality: Array(672).fill(-1), elev: Array(672).fill(null), relief: Array(672).fill(0), cover: Array(672).fill(0) };
  const place = { id: "3500004", stateId: "35", name: "Ilha", x: 500, y: 500, cell: 348, population: null };
  const mainland = [square(100, 100, 200, 200)];
  const map = createMap(canvas, { world, municipalities: [place], states: [{ id: "35", abbr: "UF", name: "Ilhas", x: 150, y: 150, bounds: [100, 100, 200, 200] }], boundaries: { states: { "35": mainland }, municipalities: { [place.id]: island } } });
  t.after(() => map.destroy());
  map.setLabels(false);
  map.setView({ x: 500, y: 500, scale: 6 });
  map.clearSelection();
  drawFrames();
  const land = canvas.context.fills.find((fill) => fill.rule === "evenodd" && JSON.stringify(fill.points) === JSON.stringify(island.flat()) && fill.alpha === 1);
  assert.ok(land, "actual island geometry must have opaque base land paint");
  assert.notEqual(land.style, "#132a3b");
  assert.ok(world.elev.every((value) => value === null));
  assert.ok(world.cover.every((value) => value === 0));
  map.destroy();
});

test("invalid and oversized insets leave a positive frame for an edge-of-world seat without changing zoom", (t) => {
  const { canvas, map } = realController(390, 739);
  t.after(() => map.destroy());
  const city = realData.municipalities.find((place) => place.id === "2605459"), scale = map.getView().scale;
  map.selectMunicipality(city.id, { focus: false });
  map.setView({ x: city.x, y: city.y, scale });
  map.setLabels(false);
  map.setViewportInsets({ left: -20, right: 1e6, top: 1e6, bottom: NaN });
  drawFrames();
  const [x, y] = screenSeat(map, canvas, city);
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  assert.ok(x > 0 && x < 1.01 && y > 737.99 && y < 739, `seat ${x},${y} must reach the positive free frame`);
  assert.equal(map.getView().scale, scale);
  map.setViewportInsets({});
  drawFrames();
  const [restoredX, restoredY] = screenSeat(map, canvas, city);
  assert.ok(restoredX > 20 && restoredX < 370 && restoredY > 20 && restoredY < 719);
  assert.equal(map.getView().scale, scale);
});

test("real Noronha municipal land paints in base mode even though Pernambuco's UF rings omit it", (t) => {
  const { canvas, map } = realController(800, 600);
  t.after(() => map.destroy());
  const city = realData.municipalities.find((place) => place.id === "2605459");
  const island = realData.boundaries.municipalities[city.id];
  assert.ok(realData.boundaries.states[city.stateId].flat().every(([x]) => x < 4700));
  assert.ok(island.flat().every(([x]) => x > 4700));
  map.setLabels(false);
  map.setView({ x: city.x, y: city.y, scale: 6 });
  map.clearSelection();
  drawFrames();
  const land = canvas.context.fills.find((fill) => fill.style === "#989f71" && fill.rule === "evenodd" && fill.alpha === 1 && JSON.stringify(fill.points) === JSON.stringify(island.flat()));
  assert.ok(land, "real municipal-only island geometry must receive base land paint before city artwork");
  assert.equal(realData.world.owner[city.cell], -1);
  assert.equal(realData.world.water[city.cell], 1);
  assert.ok(Number.isFinite(realData.world.elev[city.cell]));
  assert.equal(realData.world.cover[city.cell], 0);
  assert.equal(realData.world.biome[city.cell], 0);
});


test("city symbols never invent gardens, fields or churches", () => {
  clearCitySprites();
  const painted = [], original = document.createElement;
  document.createElement = () => { const c = new FakeCanvas(); painted.push(c); return c; };
  try {
    for (const population of [1000, 200000, 800000, 7000000]) {
      for (let seed = 1; seed <= 6; seed++) drawCityTile(new FakeCanvas().context, { population }, 0, 0, 10, { Rpx: 100, s: 10, seed, stateColor: [190,150,90] });
    }
    const styles = painted.flatMap(c => c.context.fills.map(f => f.style));
    assert.ok(styles.length > 20, "real city painter executed");
    for (const unsupported of ["rgb(60,108,50)", "rgb(82,132,60)", "rgb(128,170,82)", "rgb(96,146,70)", "rgb(244,240,230)"]) assert.ok(!styles.includes(unsupported), unsupported);
    assert.ok(!styles.some(s => typeof s === "string" && /^rgba\((214,186,104|176,178,86|196,160,92|150,172,80),/.test(s)), "no random fields");
  } finally { document.createElement = original; clearCitySprites(); }
});

test("legacy coastline draws no automatic sand band", () => {
  const world = { grid: {radius:10, cols:4, rows:4}, owner:Array(16).fill(0), water:Array(16).fill(0), elev:Array(16).fill(null) };
  world.water[5] = 1;
  const ctx = new FakeCanvas().context;
  drawShore(ctx, prepareWorld(world), Array.from({length:16},(_,i)=>i), {s:3,Rpx:30});
  assert.ok(ctx.strokes.length > 0);
  assert.ok(!ctx.strokes.some(s => ["rgba(226,208,156,.55)","rgba(246,232,190,.5)","rgba(214,206,160,.42)"].includes(s.style)));
});

test("physical controller clips measured cover to source land and draws water after restoring the clip", () => {
  const world = {width:60,height:60,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(1),elev:Array(16).fill(null),cover:Array(16).fill(0),municipality:Array(16).fill(0)};
  const land = [square(1,1,45,45),square(5,5,8,8),square(51,20,52,21)];
  const geography = {land,water:[],rivers:[{points:[[3,3],[4,4]],order:8}],dunes:[],beaches:[],cover:{tileSize:256,displayResolutionM:250,width:240,height:240,tiles:[]}};
  const overview = {width:240,height:240,close(){}};
  const canvas = new FakeCanvas(), map = createMap(canvas,{world,municipalities,states,boundaries,geography,coverOverview:overview});
  map.setView({...map.getView(),scale:map.getView().scale*2});drawFrames();
  assert.ok(canvas.context.clips.some(c => c.rule === "evenodd" && c.points.some(p=>p[0]===51) && JSON.stringify(c.rings)===JSON.stringify(land)), "source island and holes used as clip");
  assert.ok(canvas.context.images.some(args => args[0] === overview), "overview underneath hex styling");
  assert.ok(canvas.context.strokes.some(s => s.style === "#4c93ad" && s.points.length===2 && s.clipCount===0), "subhex river reaches painter");
  map.destroy();
});


test("landmark and offshore selection retain real anchors and focus above mobile panels silently", () => {
  const sites = {landmarks:[{id:"wikidata:fixture",name:"Marco",x:55,y:22,motif:"cristo-redentor"}],platforms:[{id:"anp:fixture",name:"Instalação",x:58,y:35,motif:"fpso"}],excludedFuturePlatforms:[{id:"future",x:20,y:20}]};
  const world = {width:60,height:60,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),municipality:Array(16).fill(0)};
  const selections=[], canvas=new FakeCanvas(); canvas.clientWidth=390;canvas.clientHeight=844;
  const map=createMap(canvas,{world,municipalities,states,boundaries,sites,onSelect:v=>selections.push(v)});
  map.setViewportInsets({top:64,bottom:470});
  map.selectLandmark("wikidata:fixture"); drawFrames(100);
  const [x,y]=screenSeat(map,canvas,sites.landmarks[0]);
  assert.ok(x>0 && x<390 && y>64 && y<374);
  map.selectPlatform("anp:fixture");drawFrames(100);
  const [px,py]=screenSeat(map,canvas,sites.platforms[0]);
  assert.ok(px>0 && px<390 && py>64 && py<374);
  assert.deepEqual(selections,[]);
  assert.deepEqual([sites.platforms[0].x,sites.platforms[0].y],[58,35]);
  map.setViewportInsets({});drawFrames();
  assert.ok(screenSeat(map,canvas,sites.platforms[0])[1]>0);
  map.destroy();
});

test("site model excludes future records and unknown IDs", () => {
  const sites={landmarks:[{id:"land:1",x:55,y:22}],platforms:[{id:"sea:1",x:58,y:35}],excludedFuturePlatforms:[{id:"future",x:20,y:20}]};
  const model=createMapModel({world:{width:60,height:60},municipalities,states,boundaries,sites});
  model.selectLandmark("land:1"); assert.deepEqual(model.selection,{type:"landmark",id:"land:1"});
  model.selectPlatform("sea:1");assert.deepEqual(model.selection,{type:"platform",id:"sea:1"});
  model.selectPlatform("future");assert.deepEqual(model.selection,{type:"platform",id:"sea:1"});
  assert.equal(model.siteById.has("future"),false);
});


test("cover decoration follows sampled coordinates and rejects unknown cover or unclassified bare ground", () => {
  const world={cover:[10,0,60],coverAnchors:[[[12.345,17.89,10],[20.1,22.2,40]],[[13,14,10]],[[30,30,60],[40,40,60]]]};
  const physical={dunes:[{rings:[square(28,28,32,32)],bounds:[28,28,32,32]}],beaches:[]};
  assert.deepEqual(coverSymbols(world,0,physical),[{x:12.345,y:17.89,code:10,kind:"tree"},{x:20.1,y:22.2,code:40,kind:"crop"}]);
  assert.deepEqual(coverSymbols(world,1,physical),[]);
  assert.deepEqual(coverSymbols(world,2,physical),[{x:30,y:30,code:60,kind:"dune"}]);
});

test("relief art requires a real anchor and never moves it to a random hex position", () => {
  const canvas=new FakeCanvas(), world={grid:{radius:10,cols:1,rows:1},owner:[0],water:[0],elev:[1400],relief:[3]};
  const prepared=prepareWorld(world);
  drawRelief(canvas.context,prepared,[0],{Rpx:30});
  assert.equal(canvas.context.images.length,0);
  world.reliefAnchors=[[12.345,18.901]];
  drawRelief(canvas.context,prepared,[0],{Rpx:30});
  assert.equal(canvas.context.images.length,1);
  const [,x,y,width,height]=canvas.context.images[0];
  // The sprite's declared [-1,-1.25,1.1,.3] box stays centred on the source anchor.
  assert.ok(Math.abs(x+6.5-12.345)<.2);
  assert.ok(Math.abs(y+8.125-18.901)<.2);
  assert.ok(width>0 && height>0);
});


test("real controller clicks rendered landmark art and selected offshore art, while hidden platforms fall through to territory", () => {
  const sites={landmarks:[{id:"land:1",name:"Museu",x:42,y:20,motif:"masp"}],platforms:[{id:"sea:1",name:"FPSO",x:46,y:42,motif:"offshore-fpso"}],excludedFuturePlatforms:[]};
  const world={width:60,height:60,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),municipality:Array(16).fill(0)};
  const canvas=new FakeCanvas(), selected=[],map=createMap(canvas,{world,municipalities,states,boundaries,sites,onSelect:v=>selected.push(v)});
  const clickPlace=(place)=>{const [clientX,clientY]=screenSeat(map,canvas,place);canvas.fire("pointerdown",{clientX,clientY});canvas.fire("pointerup",{clientX,clientY});};
  drawFrames();clickPlace(sites.landmarks[0]);
  assert.deepEqual(selected.pop(),{type:"landmark",id:"land:1"});
  map.clearSelection();drawFrames();clickPlace(sites.platforms[0]);
  assert.deepEqual(selected.pop(),{type:"state",id:"35"});
  map.selectPlatform("sea:1",{focus:false});drawFrames();clickPlace(sites.platforms[0]);
  assert.deepEqual(selected.pop(),{type:"platform",id:"sea:1"});
  map.destroy();
});


test("physical water with unknown or seasonal regime remains a translucent overlay over measured cover", () => {
  const world={width:60,height:60,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),cover:Array(16).fill(30),municipality:Array(16).fill(0)};
  const geography={land:[square(0,0,60,60)],water:[{rings:[square(5,5,15,15)],regime:"seasonal"},{rings:[square(20,20,25,25)],regime:"unknown"}],rivers:[],dunes:[],beaches:[],cover:{tileSize:256,displayResolutionM:250,width:240,height:240,tiles:[]}};
  const overview={width:240,height:240,close(){}};
  const canvas=new FakeCanvas(),map=createMap(canvas,{world,municipalities,states,boundaries,geography,coverOverview:overview});
  map.setView({...map.getView(),scale:map.getView().scale*2});drawFrames();
  assert.ok(canvas.context.images.some(args=>args[0]===overview));
  assert.ok(canvas.context.fills.some(f=>f.style==="#5c92a1" && f.alpha===.18 && f.rule==="evenodd"));
  assert.ok(canvas.context.fills.some(f=>f.style==="#7b9aa5" && f.alpha===.07));
  map.destroy();
});

test("controller destruction closes the overview and an in-flight tile without another frame", async () => {
  const world={width:128,height:128,grid:{radius:32,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),cover:Array(16).fill(0),municipality:Array(16).fill(0)};
  const geography={land:[square(0,0,128,128)],water:[],rivers:[],dunes:[],beaches:[],cover:{tileSize:256,displayResolutionM:250,width:512,height:512,tiles:[[0,0],[1,0],[0,1],[1,1]]}};
  let closeOverview=0, closeTile=0,resolveTile;const loads=[];
  const canvas=new FakeCanvas();canvas.clientWidth=64;canvas.clientHeight=64;
  const map=createMap(canvas,{world,municipalities,states,boundaries,geography,coverOverview:{width:256,height:256,close(){closeOverview++;}},loadCoverTile:(col,row)=>{loads.push([col,row]);return new Promise(resolve=>{resolveTile=resolve;});}});
  drawFrames();assert.equal(loads.length,0);
  map.setView({x:32,y:32,scale:10});drawFrames();assert.deepEqual(loads,[[0,0]]);
  map.destroy();assert.equal(closeOverview,1);
  const before=frames.size;resolveTile({width:256,height:256,close(){closeTile++;}});
  await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert.equal(closeTile,1);assert.equal(frames.size,before);
});


test("physical drawing retains dune and beach polygon outlines and holes without exposing unknown or vegetated sand", () => {
  const dune={id:"dune",rings:[square(10,10,30,30),square(15,15,20,20)]};
  const beach={id:"beach",rings:[square(35,10,38,30),square(36,15,37,17)]};
  const physical=preparePhysical({land:[square(0,0,60,60)],dunes:[dune],beaches:[beach],rivers:[],water:[]});
  const canvas=new FakeCanvas();drawPhysical(canvas.context,physical,{x0:0,y0:0,x1:60,y1:60},{scale:4,fitScale:1});
  for(const feature of [dune,beach]) {
    assert.ok(canvas.context.strokes.some(s=>JSON.stringify(s.points)===JSON.stringify(feature.rings.flat()) && JSON.stringify(s.rings)===JSON.stringify(feature.rings)),feature.id+" source geometry and hole");
    assert.ok(!canvas.context.fills.some(f=>JSON.stringify(f.points)===JSON.stringify(feature.rings.flat())),feature.id+" has no unsupported blanket sand fill");
  }
});

test("selected city plaque stays readable and wins a click where site artwork overlaps it", () => {
  const city={id:"3500001",name:"Primeira",stateId:"35",cell:4,x:20,y:20,population:500};
  const world={width:60,height:60,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),municipality:Array(16).fill(0)};
  const canvas=new FakeCanvas(),events=[];
  const sites={landmarks:[{id:"overlap",name:"Museu",x:20,y:16,motif:"masp"}],platforms:[]};
  const map=createMap(canvas,{world,municipalities:[city],states,boundaries,sites,onSelect:v=>events.push(v)});
  map.selectMunicipality(city.id,{focus:false});drawFrames();
  const [sx,sy]=screenSeat(map,canvas,city),clientX=sx,clientY=sy-23;
  assert.ok(canvas.context.texts.includes(city.name));
  canvas.fire("pointerdown",{clientX,clientY});canvas.fire("pointerup",{clientX,clientY});
  assert.deepEqual(events.pop(),{type:"municipality",id:city.id});
  map.destroy();
});


test("selected landmark art and plaque reserve space before colocated city names on desktop and mobile", () => {
  for(const [width,height,insets] of [[1600,1000,{top:57,right:408,bottom:68}],[390,844,{top:106,bottom:501}]]) {
    const city={id:"3500001",name:"São Paulo",stateId:"35",cell:4,x:20,y:20,population:12000000,capital:true};
    const site={id:"selected",name:"MASP",x:20,y:20,motif:"masp"};
    const world={width:60,height:60,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),municipality:Array(16).fill(0)};
    const canvas=new FakeCanvas();canvas.clientWidth=width;canvas.clientHeight=height;
    const events=[], map=createMap(canvas,{world,municipalities:[city],states,boundaries,sites:{landmarks:[site],platforms:[]},onSelect:v=>events.push(v)});
    map.setViewportInsets(insets);map.selectLandmark(site.id);drawFrames(100);
    canvas.context.clips=[];canvas.context.texts=[];canvas.context.fills=[];
    map.setLabels(true);drawFrames();
    const [x,y]=screenSeat(map,canvas,site), art=[x-34,y-47.6,x+34,y+34];
    const excluded=canvas.context.clips.filter(c=>c.rule==="evenodd" && c.points.length===8).map(c=>[c.points[4][0],c.points[4][1],c.points[6][0],c.points[6][1]]);
    assert.ok(!excluded.some(b=>b[0]<art[2] && b[2]>art[0] && b[1]<art[3] && b[3]>art[1]), width+" selected art stays unclipped");
    assert.ok(canvas.context.texts.includes(site.name),width+" selected plaque appears");
    const plate=canvas.context.fills.find(f=>f.style==="#182b35");
    assert.ok(plate, "selected plaque reaches the painter");
    const [left,top]=plate.points[0], [right,bottom]=plate.points[2];
    assert.ok(left>=7 && right<=width-(insets.right||0)-7 && top>=insets.top+7 && bottom<=height-insets.bottom-7, "selected plaque fits the free frame");
    assert.ok(canvas.context.texts.some(text=>text.includes(city.name)),width+" city name remains visible");
    canvas.fire("pointerdown",{clientX:x,clientY:y-15});canvas.fire("pointerup",{clientX:x,clientY:y-15});
    assert.deepEqual(events.pop(),{type:"landmark",id:site.id});
    canvas.fire("pointerdown",{clientX:(left+right)/2,clientY:(top+bottom)/2});canvas.fire("pointerup",{clientX:(left+right)/2,clientY:(top+bottom)/2});
    assert.deepEqual(events.pop(),{type:"landmark",id:site.id});
    assert.deepEqual([site.x,site.y,city.x,city.y],[20,20,20,20]);
    map.destroy();
  }
});


test("distant off-frame city cannot detour to the selected MASP reservation", () => {
  const camera={w:1600,h:1000,toScreen:(x,y)=>[x,y]},frame={left:0,top:57,right:1192,bottom:932};
  const distant={id:"3304557",name:"Rio de Janeiro",x:1400,y:450};
  const reserved=[[565,423,634,505],[575,395,624,417]];
  assert.deepEqual(layoutBanners([distant],camera,()=>141,1,reserved,frame),[]);
  assert.deepEqual([distant.x,distant.y],[1400,450]);
});

test("real Cristo retains a clickable Rio name with selected art and plaque in the 360 by 640 free frame", () => {
  if(!realData) realController(360,535).map.destroy();
  const site=JSON.parse(readFileSync(new URL("../../web/data/sites.json",import.meta.url))).landmarks.find(s=>s.id==="iphan:4015");
  const city=realData.municipalities.find(c=>c.id===site.municipalityId), canvas=new FakeCanvas();
  canvas.clientWidth=1600;canvas.clientHeight=943;
  const events=[], map=createMap(canvas,{...realData,municipalities:[city],sites:{landmarks:[site],platforms:[]},onSelect:v=>events.push(v)});
  map.selectLandmark(site.id);drawFrames(100);
  canvas.clientWidth=360;canvas.clientHeight=535;map.setViewportInsets({bottom:399});map.resize();map.selectLandmark(site.id);drawFrames(100);
  canvas.context.clips=[];canvas.context.texts=[];canvas.context.fills=[];map.setLabels(true);drawFrames();
  assert.ok(canvas.context.texts.some(text=>text.includes(city.name)),"associated Rio name remains visible");
  assert.ok(canvas.context.texts.includes(site.name),"selected Cristo plaque remains visible");
  const [x,y]=screenSeat(map,canvas,site),art=[x-34,y-47.6,x+34,y+34];
  const excluded=canvas.context.clips.filter(c=>c.rule==="evenodd" && c.points.length===8).map(c=>[c.points[4][0],c.points[4][1],c.points[6][0],c.points[6][1]]);
  assert.ok(!excluded.some(b=>b[0]<art[2] && b[2]>art[0] && b[1]<art[3] && b[3]>art[1]));
  const cityLabel=excluded.find(b=>b[2]-b[0]<130 && b[3]-b[1]>=19);
  assert.ok(cityLabel,"compact city-name region is recorded");
  const clientX=(cityLabel[0]+cityLabel[2])/2,clientY=(cityLabel[1]+cityLabel[3])/2;
  canvas.fire("pointerdown",{clientX,clientY});canvas.fire("pointerup",{clientX,clientY});
  assert.deepEqual(events.pop(),{type:"municipality",id:city.id});
  map.destroy();
});


test("closer zoom reaches 80 px per km through controls, wheel and pinch and survives resizing", () => {
  const {map,canvas}=realController(1600,943),city=realData.municipalities.find(c=>c.id==="1506807");
  map.selectMunicipality(city.id,{focus:false});map.setLabels(false);
  const start=()=>map.setView({x:city.x,y:city.y,scale:6});
  start();map.zoomBy(1000);drawFrames(100);assert.ok(Math.abs(map.getView().scale-80)<1e-9);
  start();for(let i=0;i<25;i++)canvas.fire("keydown",{key:"+"});drawFrames(100);assert.ok(Math.abs(map.getView().scale-80)<1e-9);
  start();for(let i=0;i<25;i++)canvas.fire("wheel",{clientX:800,clientY:470,deltaY:-180});drawFrames(100);assert.ok(Math.abs(map.getView().scale-80)<1e-9);
  start();canvas.fire("pointerdown",{pointerId:1,clientX:750,clientY:470});canvas.fire("pointerdown",{pointerId:2,clientX:850,clientY:470});
  canvas.fire("pointermove",{pointerId:2,clientX:4000,clientY:470});canvas.fire("pointerup",{pointerId:2,clientX:4000,clientY:470});canvas.fire("pointerup",{pointerId:1,clientX:750,clientY:470});drawFrames();assert.ok(Math.abs(map.getView().scale-80)<1e-9);
  map.setView({x:city.x,y:city.y,scale:80});canvas.clientWidth=390;canvas.clientHeight=739;map.resize();map.setViewportInsets({bottom:430});drawFrames();
  assert.ok(Math.abs(map.getView().scale-80)<1e-9);const [x,y]=screenSeat(map,canvas,city);assert.ok(x>0 && x<390 && y>0 && y<309);
  map.destroy();
});

test("close-zoom city paint and hit regions remain bounded around the actual seat", () => {
  const {map,canvas}=realController(1600,943),city=realData.municipalities.find(c=>c.id==="1506807"),events=[];
  map.destroy();
  const hitBoundaries={...realData.boundaries,municipalities:{...realData.boundaries.municipalities,[city.id]:[]}};
  const controlled=createMap(canvas,{...realData,boundaries:hitBoundaries,onSelect:v=>events.push(v)});
  controlled.selectMunicipality(city.id,{focus:false});controlled.setLabels(false);controlled.setView({x:city.x,y:city.y,scale:80});drawFrames();
  const sprites=canvas.context.images.filter(args=>args.length===5 && Math.abs(args[4]/args[3]-1.275)<.03);
  assert.ok(sprites.length>0,"city sprite reaches the real controller painter");
  assert.ok(sprites.every(args=>args[3]*args.transform.a<=100 && args[4]*args.transform.d<=126),"city art has a bounded screen footprint");
  const [x,y]=screenSeat(controlled,canvas,city);
  canvas.fire("pointerdown",{clientX:x,clientY:y});canvas.fire("pointerup",{clientX:x,clientY:y});assert.deepEqual(events.pop(),{type:"municipality",id:city.id});
  canvas.fire("pointerdown",{clientX:x+125,clientY:y});canvas.fire("pointerup",{clientX:x+125,clientY:y});
  assert.notDeepEqual(events.pop(),{type:"municipality",id:city.id},"a distant pixel outside the symbol does not hit its seat");
  assert.deepEqual([city.x,city.y],[realData.municipalities.find(c=>c.id===city.id).x,realData.municipalities.find(c=>c.id===city.id).y]);
  controlled.destroy();
});


test("an inset change preserves the requested close zoom while easing is still active", () => {
  const {map,canvas}=realController(1600,943),city=realData.municipalities.find(c=>c.id==="1506807");
  map.selectMunicipality(city.id,{focus:false});map.setLabels(false);map.setView({x:city.x,y:city.y,scale:6});map.zoomBy(1000);
  canvas.clientWidth=390;canvas.clientHeight=739;map.resize();map.setViewportInsets({bottom:430});drawFrames(100);
  assert.ok(Math.abs(map.getView().scale-80)<1e-9);const [x,y]=screenSeat(map,canvas,city);assert.ok(x>0 && x<390 && y>0 && y<309);map.destroy();
});

test("vegetation and relief stay bounded at 80 px per km without moving their sampled anchors", () => {
  const anchor=[21.123,25.456],world={width:600,height:600,grid:{radius:25,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(1400),relief:[3,...Array(15).fill(0)],cover:[10,...Array(15).fill(0)],coverAnchors:[[[...anchor,10]],...Array(15).fill([])],reliefAnchors:[anchor,...Array(15).fill(null)],municipality:Array(16).fill(-1)};
  const geography={land:[square(0,0,600,600)],water:[],rivers:[],dunes:[],beaches:[]},canvas=new FakeCanvas();
  const map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{municipalities:{},states:{}},geography});map.setView({x:anchor[0],y:anchor[1],scale:80});drawFrames();
  const glyphs=canvas.context.images.filter(args=>args[0].context?.fills.some(f=>f.style==="#2f542d") || args[0].context?.strokes.some(s=>s.style==="#2a2119"));
  assert.ok(glyphs.length>=2,"observed vegetation and measured relief reach the painter");
  assert.ok(glyphs.every(args=>args[3]*args.transform.a<72 && args[4]*args.transform.d<60),"illustrative glyph screen footprints are bounded");
  assert.deepEqual(world.coverAnchors[0][0],[...anchor,10]);assert.deepEqual(world.reliefAnchors[0],anchor);
  map.destroy();
});


test("drag reuses measured imagery and restores full physical detail after release", () => {
  const world={width:600,height:600,grid:{radius:25,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),cover:Array(16).fill(0),municipality:Array(16).fill(-1)};
  const geography={land:[square(0,0,600,600)],water:[{rings:[square(10,10,20,20)],regime:"permanent"}],rivers:[{points:[[20,20],[30,30]],order:8}],dunes:[],beaches:[]},canvas=new FakeCanvas();
  const map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{municipalities:{},states:{}},geography});map.setView({x:25,y:25,scale:2});drawFrames();canvas.context.strokes=[];
  canvas.fire("pointerdown",{clientX:400,clientY:300});
  for(let i=1;i<=12;i++){canvas.fire("pointermove",{clientX:400+i*3,clientY:300});drawFrames();}
  assert.equal(canvas.context.strokes.filter(s=>s.style==="#4c93ad").length,0,"full river geometry is not replayed on drag frames");
  assert.ok(canvas.context.images.length>0,"motion paints cached measured imagery");
  canvas.fire("pointermove",{clientX:1700,clientY:300});drawFrames();
  assert.ok(canvas.context.images.some(args=>args[1]===0 && args[2]===0 && args[3]===world.width && args[4]===world.height),"world fallback covers newly exposed regions during long pan");
  canvas.fire("pointerup",{clientX:1700,clientY:300});drawFrames();
  assert.ok(canvas.context.strokes.some(s=>s.style==="#4c93ad"),"settled frame restores exact physical detail");map.destroy();
});

test("detail tile arrivals invalidate settled imagery without rebuilding full detail during drag", async () => {
  const world={width:600,height:600,grid:{radius:25,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),cover:Array(16).fill(0),municipality:Array(16).fill(-1)};
  const geography={land:[square(0,0,600,600)],water:[],rivers:[],dunes:[],beaches:[],cover:{width:2400,height:2400,tileSize:256,displayResolutionM:250,tiles:[[0,0]]}};
  let resolve;const overview={width:1024,height:1024,close(){}},bitmap={width:256,height:256,close(){}},canvas=new FakeCanvas();
  const map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{municipalities:{},states:{}},geography,coverOverview:overview,loadCoverTile:()=>new Promise(yes=>resolve=yes)});
  map.setView({x:25,y:25,scale:10});drawFrames();canvas.context.images=[];
  canvas.fire("pointerdown",{clientX:400,clientY:300});canvas.fire("pointermove",{clientX:420,clientY:300});drawFrames();
  resolve(bitmap);await Promise.resolve();await Promise.resolve();await Promise.resolve();drawFrames();
  assert.ok(!canvas.context.images.some(args=>args[0]===bitmap),"arrival waits for settled full-detail redraw");
  canvas.context.images=[];canvas.fire("pointerup",{clientX:420,clientY:300});drawFrames();
  assert.ok(canvas.context.images.some(args=>args[0]===bitmap),"settled imagery includes the arrived tile");map.destroy();
});


test("motion avoids city sprite painting and restores source-anchored capped artwork after release", () => {
  const {map,canvas}=realController(1600,943),city=realData.municipalities.find(c=>c.id==="1506807");
  map.selectMunicipality(city.id,{focus:false});map.setLabels(false);map.setView({x:city.x,y:city.y,scale:6});drawFrames();canvas.context.images=[];
  canvas.fire("pointerdown",{clientX:800,clientY:470});canvas.fire("pointermove",{clientX:820,clientY:480});drawFrames();
  const citySprite=args=>args.length===5 && Math.abs(args[4]/args[3]-1.275)<.03;
  assert.ok(!canvas.context.images.some(citySprite),"gesture paints dots rather than regenerating city sprites");
  canvas.context.images=[];canvas.fire("pointerup",{clientX:820,clientY:480});drawFrames();
  assert.ok(canvas.context.images.some(citySprite),"settled city artwork is restored");
  const [x,y]=screenSeat(map,canvas,city);assert.ok(Math.abs(x-820)<1e-9 && Math.abs(y-481.5)<1e-9);map.destroy();
});

test("motion caches invalidate for lenses, resize at DPR2 and release their canvases on destroy", () => {
  const previousDpr=globalThis.devicePixelRatio;globalThis.devicePixelRatio=2;
  const city={id:"3500001",name:"Teste",stateId:"35",cell:0,x:25,y:25,population:500};
  const world={width:600,height:600,grid:{radius:25,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),cover:Array(16).fill(0),municipality:Array(16).fill(0)};
  const bounds={municipalities:{[city.id]:[square(0,0,600,600)]},states:{}},geography={land:[square(0,0,600,600)],water:[],rivers:[],dunes:[],beaches:[]},canvas=new FakeCanvas();
  const map=createMap(canvas,{world,municipalities:[city],states:[],boundaries:bounds,geography});map.setLabels(false);map.setView({x:25,y:25,scale:2});drawFrames();canvas.context.images=[];
  canvas.fire("pointerdown",{clientX:400,clientY:300});canvas.fire("pointermove",{clientX:420,clientY:300});drawFrames();
  const oldCaches=canvas.context.images.map(args=>args[0]).filter(surface=>surface instanceof FakeCanvas && surface!==canvas);
  assert.ok(oldCaches.length>=2);assert.ok(oldCaches.every(surface=>surface.width<=4096 && surface.height<=4096));
  canvas.context.images=[];map.setLens("population");drawFrames();
  assert.ok(oldCaches.every(surface=>surface.width===0 && surface.height===0),"old lens cache canvases are released");
  const model=createMapModel({world,municipalities:[city],states:[],boundaries:bounds});model.setLens("population");
  assert.ok(canvas.context.images.some(args=>args[0].context?.fills.some(f=>f.style===model.colorForMunicipality(city))),"motion overview uses the new lens");
  canvas.fire("pointerup",{clientX:420,clientY:300});drawFrames();canvas.clientWidth=1000;canvas.clientHeight=700;map.resize();drawFrames();canvas.context.images=[];
  canvas.fire("pointerdown",{clientX:500,clientY:350});canvas.fire("pointermove",{clientX:520,clientY:350});drawFrames();
  const currentCaches=canvas.context.images.map(args=>args[0]).filter(surface=>surface instanceof FakeCanvas && surface!==canvas);
  assert.ok(currentCaches.some(surface=>surface.width===2000 && surface.height===1400),"viewport cache matches resized DPR2 canvas");
  map.destroy();assert.ok(currentCaches.every(surface=>surface.width===0 && surface.height===0));assert.equal(canvas.listeners.size,0);globalThis.devicePixelRatio=previousDpr;
});

test("illustrated river strokes keep the supplied path and symbolic width cap", () => {
  const canvas=new FakeCanvas(),points=[[1,2],[3,4],[8,5]];
  const physical=preparePhysical({land:[square(0,0,10,10)],water:[],dunes:[],beaches:[],rivers:[{points,order:8}]});
  drawPhysical(canvas.context,physical,{x0:0,y0:0,x1:10,y1:10},{scale:80,fitScale:.2});
  const highlight=canvas.context.strokes.find(s=>s.style==="#9bc9d5");
  assert.ok(highlight,"actual river gets a light illustrated centerline");
  assert.deepEqual(highlight.points,points);
  assert.equal(highlight.clipCount,0,"river remains outside dry-land clipping");
});

test("settled tile arrivals coalesce for 80 ms quiet and at most 200 ms, cancel on motion and destroy", async () => {
  const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout,originalNow=Date.now;
  let now=0,sequence=0;const timers=new Map();
  globalThis.setTimeout=(callback,delay)=>{timers.set(++sequence,{callback,deadline:now+delay});return sequence;};
  globalThis.clearTimeout=id=>timers.delete(id);Date.now=()=>now;
  const advance=ms=>{now+=ms;for(const [id,timer]of [...timers])if(timer.deadline<=now){timers.delete(id);timer.callback();}};
  const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const make=()=>{
    const world={width:600,height:600,grid:{radius:25,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),cover:Array(16).fill(0),municipality:Array(16).fill(-1)};
    const geography={land:[square(0,0,600,600)],water:[],rivers:[],dunes:[],beaches:[],cover:{width:2400,height:2400,tileSize:256,displayResolutionM:250,tiles:Array.from({length:8},(_,col)=>[col,0])}};
    const pending=[],canvas=new FakeCanvas(),map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{municipalities:{},states:{}},geography,coverOverview:{width:256,height:256,close(){}},loadCoverTile:col=>new Promise(resolve=>pending.push({col,resolve}))});
    map.setView({x:230,y:25,scale:2});drawFrames();canvas.context.images=[];return {map,canvas,pending};
  };
  try {
    let fixture=make(),image={width:256,height:256,close(){}};
    fixture.pending[0].resolve(image);await flush();drawFrames();
    assert.ok(!fixture.canvas.context.images.some(args=>args[0]===image),"arrival does not request immediate full repaint");
    advance(79);drawFrames();assert.ok(!fixture.canvas.context.images.some(args=>args[0]===image));
    advance(1);drawFrames();assert.ok(fixture.canvas.context.images.some(args=>args[0]===image),"quiet deadline paints current tiles");fixture.map.destroy();
    fixture=make();const images=[];
    for(let i=0;i<7;i++) {
      const tile={width:256,height:256,close(){}};images.push(tile);fixture.pending[i].resolve(tile);await flush();
      if(i<6)advance(30);
    }
    drawFrames();assert.ok(!fixture.canvas.context.images.some(args=>images.includes(args[0])),"continuous arrivals remain batched before maximum wait");
    advance(20);drawFrames();assert.ok(fixture.canvas.context.images.some(args=>images.includes(args[0])),"200 ms maximum prevents starvation");fixture.map.destroy();
    fixture=make();fixture.pending[0].resolve(image);await flush();assert.equal(timers.size,1);
    fixture.canvas.fire("wheel",{clientX:400,clientY:300,deltaY:-80,deltaMode:0});drawFrames();assert.equal(timers.size,0,"motion cancels delayed detail work");
    drawFrames(60);assert.ok(fixture.canvas.context.images.some(args=>args[0]===image),"settle restores tiles after cancelled batch");
    fixture.pending[1].resolve(image);await flush();assert.equal(timers.size,1);fixture.map.destroy();assert.equal(timers.size,0);
    const scheduled=frames.size;advance(300);assert.equal(frames.size,scheduled,"destroy leaves no delayed redraw");
  } finally {globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear;Date.now=originalNow;}
});

test("map readiness follows its first completed draw, and sampled timing excludes callbacks", t => {
  let clock = 0, calls = 0, ready = 0;
  t.mock.method(performance, "now", () => { calls++; return clock; });
  const canvas = new FakeCanvas();
  const world = { width: 60, height: 60, grid: { radius: 10, cols: 4, rows: 4 }, owner: Array(16).fill(0), water: Array(16).fill(0), elev: Array(16).fill(null), municipality: Array(16).fill(0) };
  const observations = [];
  const map = createMap(canvas, { world, municipalities, states, boundaries, onReady() { ready++; clock += 999; }, onFrame(frame) { observations.push(frame); clock += 999; }, onViewChange() { clock += 999; } });
  assert.equal(ready, 0);
  const paint = canvas.context.fillRect;
  let painted = false;
  canvas.context.fillRect = (...args) => { if (!painted) clock += 40; painted = true; return paint(...args); };
  drawFrames();
  assert.equal(ready, 1); assert.deepEqual(observations, [{ phase: "settled", duration: 40 }]); assert.equal(calls, 2);
  map.setLabels(false); drawFrames(); assert.equal(ready, 1); assert.equal(observations.length, 2);
  map.destroy();
});

test("frame sampling changes during a visit without timing unsampled frames or leaking animation work", t => {
  let calls = 0;
  t.mock.method(performance, "now", () => ++calls);
  const { map, canvas } = controllerFixture();
  drawFrames(); assert.equal(calls, 0);
  assert.equal(typeof map.setFrameObserver, "function");
  const observations = [];
  map.setFrameObserver(frame => observations.push(frame));
  canvas.fire("wheel", { clientX: 300, clientY: 300, deltaY: -100 }); drawFrames();
  assert.equal(observations[0].phase, "motion"); assert.equal(calls, 2);
  map.setFrameObserver(null); map.setView({ x: 25, y: 25, scale: 10 }); drawFrames();
  assert.equal(calls, 2); assert.equal(frames.size, 0);
  map.setFrameObserver(() => { throw new Error("telemetry failure"); }); map.setLabels(false);
  assert.doesNotThrow(() => drawFrames());
  map.destroy(); assert.equal(frames.size, 0);
});

test("throwing readiness callback leaves map interaction and future drawing usable", () => {
  const canvas = new FakeCanvas();
  const world = { width: 60, height: 60, grid: { radius: 10, cols: 4, rows: 4 }, owner: Array(16).fill(0), water: Array(16).fill(0), elev: Array(16).fill(null), municipality: Array(16).fill(0) };
  const map = createMap(canvas, { world, municipalities, states, boundaries, onReady() { throw new Error("metrics unavailable"); } });
  assert.doesNotThrow(() => drawFrames());
  map.selectMunicipality("3500001", { focus: false }); map.setLabels(false);
  assert.doesNotThrow(() => drawFrames()); map.destroy();
});


test("overview framing retains the exact declared bounds, including omitted tiny extrema", () => {
  const model=createMapModel({world:{width:500,height:500},municipalities:[],states:[],boundaries:{municipalities:{},states:{}},geography:{land:[square(10,10,400,400)],bounds:[1,2,490,495]}});
  assert.deepEqual(model.nationalBounds,[1,2,490,495]);
});

test("first-frame drawing failure reports retry without claiming readiness or leaving work scheduled", () => {
  const canvas=new FakeCanvas(), world={width:60,height:60,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),municipality:Array(16).fill(0)};
  const failure=new Error("Canvas first draw failed"), errors=[];let ready=0;
  canvas.context.fillRect=()=>{throw failure;};
  const map=createMap(canvas,{world,municipalities,states,boundaries,onReady(){ready++;},onError(error){errors.push(error);}});
  assert.doesNotThrow(()=>drawFrames());assert.deepEqual(errors,[failure]);assert.equal(ready,0);assert.equal(frames.size,0);assert.equal(canvas.listeners.size,0);
  map.destroy();
});

test("detail replaces overview within its bounds, preserves land holes and leaves failed areas interactive", async () => {
  const world={width:512,height:256,grid:{radius:32,cols:10,rows:6},owner:Array(60).fill(0),water:Array(60).fill(0),elev:Array(60).fill(null),municipality:Array(60).fill(-1)};
  const geography={land:[square(0,0,512,256)],bounds:[0,0,512,256],water:[],rivers:[],dunes:[],beaches:[],detail:{tileKm:128,tiles:[[0,0],[1,0]]}};
  const requests=[],canvas=new FakeCanvas();let ready=0;
  const map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{municipalities:{},states:{}},geography,onReady(){ready++;},loadPhysicalTile(col,row){return new Promise((resolve,reject)=>requests.push({col,row,resolve,reject}));}});
  map.setView({x:128,y:64,scale:4});drawFrames();assert.equal(ready,1);assert.equal(requests.length,2);
  assert.ok(canvas.context.strokes.some(stroke=>stroke.points.some(([x])=>x===512)),"overview remains while requests are pending");
  requests.find(item=>item.col===0).resolve({col:0,row:0,bounds:[0,0,128,128],land:[square(0,0,128,128),square(40,40,60,60)],coast:[[[0,0],[0,128]]],water:[],rivers:[],dunes:[],beaches:[]});
  requests.find(item=>item.col===1).reject(new Error("missing"));
  await new Promise(resolve=>setTimeout(resolve,120));canvas.context.fills=[];canvas.context.strokes=[];drawFrames();
  const bases=canvas.context.fills.filter(fill=>fill.style==="#919183");
  assert.equal(bases.length,2,"overview and loaded detail have separate land passes");
  const overviewMask=bases[0].clips.find(clip=>clip.rule==="evenodd" && clip.rings?.length===2 && clip.rings[1][1][0]===128);
  assert.ok(overviewMask,"overview excludes the loaded tile rectangle");assert.equal(containsPoint(overviewMask.rings,50,50),false);assert.equal(containsPoint(overviewMask.rings,150,50),true);
  assert.ok(bases[1].clips.some(clip=>clip.rule==="evenodd" && clip.rings?.length===2 && !containsPoint(clip.rings,50,50)),"detail dry-land clip preserves lake hole");
  assert.ok(canvas.context.strokes.some(stroke=>stroke.points.length===2 && stroke.points[1][1]===128),"tile strokes use original coast only");
  canvas.context.images=[];
  canvas.fire("pointerdown",{clientX:400,clientY:300});canvas.fire("pointermove",{clientX:450,clientY:300});drawFrames();
  const panorama=canvas.context.images.find(args=>args[1]===0 && args[2]===0 && args[3]===512 && args[4]===256)?.[0];
  assert.ok(panorama,"motion still uses the national overview cache");
  assert.equal(panorama.context.fills.some(fill=>fill.points.some(([x,y])=>x===40 && y===40)),false,"detail lake geometry never enters the national cache");
  canvas.fire("pointerup",{clientX:450,clientY:300});
  map.setView({x:300,y:180,scale:4});drawFrames();assert.equal(ready,1);map.destroy();
});


test("national physical LOD paints the measured overview and source outlines without tiny cell detail", () => {
  const world={width:6000,height:6000,grid:{radius:10,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),municipality:Array(16).fill(-1)};
  const geography={land:[square(0,0,6000,6000)],water:[{rings:[square(10,10,100,100)],regime:"seasonal"}],rivers:[{points:[[10,10],[300,300]],order:8}],dunes:[],beaches:[]};
  const overview={width:512,height:512,close(){}},canvas=new FakeCanvas();
  const map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{states:{},municipalities:{}},geography,coverOverview:overview});drawFrames();
  assert.ok(map.getView().scale*10<3.5);
  assert.equal(canvas.context.strokes.some(stroke=>stroke.style==="rgba(53,54,31,.15)"),false,"national frame omits subpixel hex detail");
  const raster=canvas.context.images.find(args=>args[1]===0 && args[2]===0 && args[3]===6000 && args[4]===6000)?.[0];
  assert.ok(raster?.context.images.some(args=>args[0]===overview),"national frame uses the measured raster cache");
  assert.ok(canvas.context.strokes.some(stroke=>stroke.style==="#4c93ad"),"source river strokes remain visible");
  assert.equal(canvas.context.fills.some(fill=>fill.style==="#5c92a1"),false,"cached seasonal water is not filled a second time");
  map.setView({x:100,y:100,scale:1});canvas.context.strokes=[];drawFrames();
  assert.ok(canvas.context.strokes.some(stroke=>stroke.style==="rgba(53,54,31,.15)"),"closer zoom restores cell detail");map.destroy();
});

test("settled tile areas reuse one projected cover texture and retain separate land clips", async t => {
  const surfaces=[];
  t.mock.method(document,"createElement",()=>{
    const surface=new FakeCanvas();surface.maskWrites=0;
    surface.context.getImageData=()=>({data:Uint8ClampedArray.from({length:surface.width*surface.height*4},(_,i)=>[208,199,134,255][i%4])});
    surface.context.createImageData=(width,height)=>({data:new Uint8ClampedArray(width*height*4)});
    surface.context.putImageData=()=>{surface.maskWrites++;};surfaces.push(surface);return surface;
  });
  const world={width:256,height:256,grid:{radius:10,cols:16,rows:18},owner:Array(288).fill(0),water:Array(288).fill(0),elev:Array(288).fill(null),cover:Array(288).fill(0),municipality:Array(288).fill(-1)};
  const geography={land:[square(0,0,256,256)],water:[],rivers:[],dunes:[],beaches:[],detail:{tileKm:128,tiles:[[0,0],[0,1]]},cover:{palette:{40:{color:"#d0c786"}},tileSize:256,displayResolutionM:250,width:1024,height:1024,tiles:[]}};
  const pending=[],canvas=new FakeCanvas();canvas.clientWidth=128;canvas.clientHeight=128;
  const map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{states:{},municipalities:{}},geography,coverOverview:{width:2,height:2,close(){}},loadPhysicalTile(col,row){return new Promise(resolve=>pending.push({col,row,resolve}));}});
  map.setView({x:128,y:128,scale:1});drawFrames();assert.equal(pending.length,2);
  for(const {col,row,resolve} of pending)resolve({col,row,bounds:[col*128,row*128,(col+1)*128,(row+1)*128],land:[square(col*128,row*128,(col+1)*128,(row+1)*128)],coast:[],water:[],rivers:[],dunes:[],beaches:[]});
  await new Promise(resolve=>setTimeout(resolve,120));
  for(const surface of surfaces)surface.maskWrites=0;
  canvas.context.fills=[];drawFrames();
  assert.equal(surfaces.reduce((sum,surface)=>sum+surface.maskWrites,0),1,"one crop mask projection serves overview and both tiles");
  assert.equal(canvas.context.fills.filter(fill=>fill.style==="#919183").length,3,"land geometry still uses separate overview and detail clips");
  map.destroy();
});


test("desktop national fit and small zoom reuse overview before higher zoom restores terrain and masks", t => {
  const surfaces=[];
  t.mock.method(document,"createElement",()=>{
    const surface=new FakeCanvas();surface.maskWrites=0;
    surface.context.getImageData=()=>({data:Uint8ClampedArray.from({length:surface.width*surface.height*4},(_,i)=>[208,199,134,255][i%4])});
    surface.context.createImageData=(width,height)=>({data:new Uint8ClampedArray(width*height*4)});
    surface.context.putImageData=()=>{surface.maskWrites++;};surfaces.push(surface);return surface;
  });
  const world={width:6000,height:5000,grid:{radius:25,cols:4,rows:4},owner:Array(16).fill(0),water:Array(16).fill(0),elev:Array(16).fill(null),cover:Array(16).fill(0),municipality:Array(16).fill(-1)};
  const geography={land:[square(0,0,6000,5000)],water:[],rivers:[],dunes:[],beaches:[],cover:{palette:{40:{color:"#d0c786"}},tileSize:256,displayResolutionM:250,width:24000,height:20000,tiles:[]}};
  const canvas=new FakeCanvas();canvas.clientWidth=1440;canvas.clientHeight=1000;
  const map=createMap(canvas,{world,municipalities:[],states:[],boundaries:{states:{},municipalities:{}},geography,coverOverview:{width:2,height:2,close(){}}});t.after(()=>map.destroy());
  const fit=map.getView();assert.ok(fit.scale*world.grid.radius>3.5,"desktop fit crosses the old pixel-only threshold");
  for(const factor of [1,1.2]) {
    for(const surface of surfaces)surface.maskWrites=0;
    canvas.context.strokes=[];map.setView({...fit,scale:fit.scale*factor});drawFrames();
    assert.equal(canvas.context.strokes.some(stroke=>stroke.style==="rgba(53,54,31,.15)"),false,"national fit and small zoom omit per-cell terrain");
    assert.equal(surfaces.reduce((sum,surface)=>sum+surface.maskWrites,0),0,"national fit and small zoom omit texture preparation");
  }
  map.setView({x:100,y:100,scale:fit.scale*3});canvas.context.strokes=[];drawFrames();
  assert.ok(canvas.context.strokes.some(stroke=>stroke.style==="rgba(53,54,31,.15)"),"higher zoom restores terrain");
  assert.equal(surfaces.reduce((sum,surface)=>sum+surface.maskWrites,0),1,"higher zoom prepares its cover texture once");
});
