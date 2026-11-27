import test from "node:test";
import assert from "node:assert/strict";
import { createCoverTiles } from "../../web/js/render/cover-tiles.js";
import { physicalSymbol, waterTreatment, preparePhysical, drawPhysical } from "../../web/js/render/physical.js";

globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };

test("cover symbols require observed classes and explicit dune or beach classification", () => {
  assert.equal(physicalSymbol(0, { dune: true }), null);
  assert.equal(physicalSymbol(60), null);
  assert.equal(physicalSymbol(20, { dune: true }), "shrub");
  assert.equal(physicalSymbol(10), "tree");
  assert.equal(physicalSymbol(40), "crop");
  assert.equal(physicalSymbol(60, { dune: true }), "dune");
  assert.equal(physicalSymbol(60, { beach: true }), "beach");
});

test("seasonal and unknown water retain cover instead of becoming permanent masks", () => {
  assert.equal(waterTreatment({ regime: "permanent" }).permanent, true);
  assert.equal(waterTreatment({ regime: "seasonal" }).permanent, false);
  assert.equal(waterTreatment({ regime: "unknown" }).permanent, false);
  assert.equal(waterTreatment({}).permanent, false);
  assert.ok(waterTreatment({ regime: "seasonal" }).opacity < 0.3);
  assert.equal(waterTreatment({ regime: "seasonal" }).dashed, true);
});

test("physical preparation preserves island holes and rivers narrower than a hexagon", () => {
  const land = [[[0, 0], [20, 0], [20, 20], [0, 20]], [[5, 5], [8, 5], [8, 8], [5, 8]]];
  const river = { id: "ana:1", points: [[1, 10], [2, 10.5]], bounds: [1, 10, 2, 10.5], order: 2 };
  const physical = preparePhysical({ land, rivers: [river], water: [], dunes: [], beaches: [] });
  assert.equal(physical.landRings, land);
  assert.deepEqual(physical.rivers[0].points, river.points);
  assert.equal(physical.rivers[0].order, 2);
});

test("large physical paths retain every vertex without per-vertex Canvas calls", () => {
  const OriginalPath = globalThis.Path2D, paths = [];
  globalThis.Path2D = class {
    constructor(data) { this.data = data; paths.push(data); }
    moveTo() { assert.fail("national geometry must use native path parsing"); }
    lineTo() { assert.fail("national geometry must use native path parsing"); }
    closePath() { assert.fail("national geometry must use native path parsing"); }
  };
  try {
    const points = Array.from({ length: 10000 }, (_, i) => [(i + 1) / 1000, -(i + 1) / 2000]);
    const land = [[[0, 0], [20, 0], [20, 20]], [[5, 5], [8, 5], [8, 8]]];
    const physical = preparePhysical({ land, rivers: [{ points }], water: [], dunes: [], beaches: [] });
    assert.equal(physical.landPath.data, "M0,0L20,0L20,20ZM5,5L8,5L8,8Z");
    const parsed = physical.rivers[0].path.data.slice(1).split("L").map(pair => pair.split(",").map(Number));
    assert.deepEqual(parsed, points);
    assert.equal(paths.length, 2);
  } finally { globalThis.Path2D = OriginalPath; }
});

const bitmap = (id) => ({ id, width: 256, height: 256, closed: 0, close() { this.closed++; } });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const tick = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
const cover = (tiles) => ({ displayResolutionM: 250, tileSize: 256, width: (Math.max(...tiles.map(([col]) => col)) + 1) * 256, height: 256, tiles });

test("detail requests stay at six during rapid views and ignore nonexistent tiles", async () => {
  const loads = [];
  const cache = createCoverTiles({ cover: cover(Array.from({ length: 20 }, (_, col) => [col, 0])), loadTile(col, row) {
    const pending = deferred(); loads.push({ col, row, pending }); return pending.promise;
  } });
  cache.updateView([0, 0, 800, 63]);
  assert.equal(loads.length, 6);
  cache.updateView([900, 0, 1600, 63]);
  assert.equal(loads.length, 6, "old requests count until they settle");
  const late = bitmap("old"); loads[0].pending.resolve(late); await tick();
  assert.equal(late.closed, 1);
  assert.equal(loads.length, 7);
  assert.ok(loads[6].col >= 14 && loads[6].col < 20);
  cache.destroy();
});

test("visible tile reuse and a 64-bitmap cap prevent repeated downloads and unbounded retention", async () => {
  const loads = [], images = [];
  const cache = createCoverTiles({ cover: cover(Array.from({ length: 80 }, (_, col) => [col, 0])), loadTile(col) {
    loads.push(col); const image = bitmap(col); images.push(image); return Promise.resolve(image);
  } });
  cache.updateView([0, 0, 4095, 63]);
  for (let i = 0; i < 30; i++) await tick();
  assert.equal(cache.getTiles().length, 64);
  const count = loads.length;
  cache.updateView([0, 0, 4095, 63]); await tick();
  assert.equal(loads.length, count);
  cache.updateView([1024, 0, 5119, 63]);
  for (let i = 0; i < 30; i++) await tick();
  assert.ok(cache.getTiles().length <= 64);
  assert.ok(images.some((image) => image.closed === 1));
  cache.destroy();
  assert.ok(images.every((image) => image.closed === 1));
});

test("tile failures leave the overview usable and destruction closes late responses without redraw", async () => {
  const loads = [], overview = bitmap("overview"); let changes = 0;
  const cache = createCoverTiles({ cover: cover([[0, 0], [1, 0]]), overview, onChange() { changes++; }, loadTile(col) {
    const pending = deferred(); loads.push({ col, pending }); return pending.promise;
  } });
  cache.updateView([0, 0, 128, 63]);
  assert.equal(loads.length, 2);
  loads[0].pending.reject(new Error("tile unavailable")); await tick();
  assert.equal(overview.closed, 0);
  const beforeDestroy = changes;
  cache.destroy();
  const late = bitmap("late"); loads[1].pending.resolve(late); await tick();
  assert.equal(late.closed, 1);
  assert.equal(overview.closed, 1);
  assert.equal(changes, beforeDestroy);
});


test("physical preparation allocates paths only for features actually drawn", () => {
  const OriginalPath=globalThis.Path2D, paths=[];
  globalThis.Path2D=class { constructor(data) { this.data=data;paths.push(data); } };
  try {
    const physical=preparePhysical({land:[[[0,0],[5,0],[0,5]]],water:[],dunes:[],beaches:[],rivers:[{bounds:[0,0,1,1],order:8,points:[[0,0],[1,1]]},{bounds:[100,100,101,101],order:8,points:[[100,100],[101,101]]}]});
    assert.equal(paths.length,0);
    const ctx=new Proxy({}, {get:(_target,key)=>key === "stroke" ? ()=>{} : ()=>{},set:()=>true});
    drawPhysical(ctx,physical,{x0:0,y0:0,x1:5,y1:5},{scale:10,fitScale:1});
    assert.equal(paths.length,2,"only visible river and land paths exist");
  } finally {globalThis.Path2D=OriginalPath;}
});

test("clipped detail fills holes with evenodd and strokes only original coastline and outlines", () => {
  const OriginalPath=globalThis.Path2D;
  globalThis.Path2D=class {constructor(data){this.data=data;}};
  try {
    const rings=[[[0,0],[128,0],[128,128],[0,128]],[[10,10],[20,10],[20,20],[10,20]]], coast=[[[0,0],[0,128]]], outline=[[[10,10],[20,10],[20,20]]];
    const physical=preparePhysical({land:rings,coast,water:[{rings,outline,regime:"seasonal"}],rivers:[],dunes:[],beaches:[]});
    const fills=[],strokes=[],ctx=new Proxy({fill(path,rule){fills.push({data:path.data,rule});},stroke(path){strokes.push(path.data);}}, {get:(target,key)=>target[key]||(()=>{}),set:(target,key,value)=>(target[key]=value,true)});
    drawPhysical(ctx,physical,{x0:0,y0:0,x1:128,y1:128},{scale:10,fitScale:1});
    assert.equal(fills[0].rule,"evenodd"); assert.ok(fills[0].data.includes("ZM10,10"));
    assert.deepEqual(strokes,["M10,10L20,10L20,20","M0,0L0,128"]);
  } finally {globalThis.Path2D=OriginalPath;}
});


test("overview raster water receives source outlines without a second translucent fill", () => {
  const physical=preparePhysical({land:[],water:[{regime:"seasonal",rings:[[[0,0],[1,0],[1,1]]]}],rivers:[],dunes:[],beaches:[]});
  let fills=0,strokes=0;const ctx=new Proxy({fill(){fills++;},stroke(){strokes++;}},{get:(target,key)=>target[key]||(()=>{}),set:()=>true});
  drawPhysical(ctx,physical,{x0:0,y0:0,x1:1,y1:1},{scale:1,fitScale:1,fillWater:false});
  assert.equal(fills,0);assert.equal(strokes,2,"water and coast outlines remain");
});
