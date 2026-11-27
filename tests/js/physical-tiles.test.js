import test from "node:test";
import assert from "node:assert/strict";
const module = await import("../../web/js/render/physical-tiles.js").catch(() => ({}));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const manifest = n => ({ tileKm: 128, tiles: Array.from({length:n}, (_, col) => [col, 0]) });
const tile = (col, coordinates = 4) => ({ col, row: 0, bounds: [col * 128, 0, (col + 1) * 128, 128], land: [Array.from({length:coordinates}, (_, i) => [col * 128 + i % 128, i % 128])], coast: [], water: [], rivers: [], dunes: [], beaches: [] });
function manager(options) { assert.equal(typeof module.createPhysicalTiles, "function"); return module.createPhysicalTiles(options); }

test("national views request no detail, then at most two existing visible tiles load", async () => {
  const loads = [], cache = manager({ detail: manifest(40), loadTile(col, row) { const pending = deferred(); loads.push({col,row,...pending}); return pending.promise; } });
  cache.updateView([0, 0, 40*128, 128]); assert.equal(loads.length, 0);
  cache.updateView([0, 0, 16*128, 128]); assert.equal(loads.length, 2);
  assert.equal(cache.getTiles().length, 0, "pending detail leaves overview active");
  cache.updateView([128*30, 0, 128*45, 128]); assert.equal(loads.length, 2);
  loads[0].resolve(tile(loads[0].col)); await tick();
  assert.equal(cache.getTiles().length, 0, "outdated response is discarded");
  assert.equal(loads.length, 3); assert.ok(loads[2].col >= 30 && loads[2].col < 40);
  loads[2].reject(new Error("offline")); await tick();
  assert.equal(cache.getTiles().length, 0);
  cache.destroy();
});

test("geography cache evicts after 32 tiles and reuses recent visible detail", async () => {
  const loads = [], cache = manager({ detail: manifest(48), loadTile(col) { loads.push(col); return Promise.resolve(tile(col)); } });
  for (let group = 0; group < 3; group++) { cache.updateView([group*2048, 0, (group+1)*2048, 128]); for (let i = 0; i < 10; i++) await tick(); }
  assert.equal(loads.length, 48);
  cache.updateView([4096,0,6144,128]); await tick(); assert.equal(loads.length,48);
  cache.updateView([0,0,128,128]); await tick(); assert.equal(loads.length,49,"oldest tile was evicted");
  cache.destroy(); assert.equal(cache.getTiles().length,0);
});

test("coordinate budget excludes oversized tiles and evicts geometry including outline vertices", async () => {
  const loads = [], cache = manager({ detail: manifest(5), loadTile(col) {
    loads.push(col); const data=tile(col, col === 4 ? 300001 : 80000); data.coast=data.land; return Promise.resolve(data);
  } });
  cache.updateView([0,0,128,128]); await tick(); assert.equal(cache.getTiles().length,1);
  cache.updateView([128,0,256,128]); await tick(); assert.equal(cache.getTiles().length,1);
  cache.updateView([0,0,128,128]); await tick(); assert.deepEqual(loads,[0,1,0],"160k-pair tiles cannot both stay cached");
  cache.updateView([512,0,640,128]); await tick(); assert.equal(cache.getTiles().length,0,"oversized response keeps overview");
  const count=loads.length; cache.updateView([512,0,640,128]); await tick(); assert.equal(loads.length,count,"rejected tile does not reload every frame");
  cache.destroy();
});

test("destroy discards late geometry and never schedules another draw", async () => {
  const pending=deferred(); let changes=0;
  const cache=manager({detail:manifest(1),loadTile:()=>pending.promise,onChange(){changes++;}});
  cache.updateView([0,0,128,128]);cache.destroy();pending.resolve(tile(0));await tick();
  assert.equal(cache.getTiles().length,0);assert.equal(changes,0);
});


test("a dense visible area does not evict and reload itself on each settled frame", async () => {
  const loads=[],cache=manager({detail:manifest(3),loadTile(col){loads.push(col);return Promise.resolve(tile(col,160000));}});
  cache.updateView([0,0,384,128]);await tick();
  assert.equal(cache.getTiles().length,1);
  for(let i=0;i<3;i++){cache.updateView([0,0,384,128]);await tick();}
  assert.equal(loads.length,3,"budget fallback does not cause a request loop");
  cache.updateView([10000,0,10128,128]);await tick();assert.equal(loads.length,3,"ocean has no tiles");
  cache.updateView([0,0,128,128]);await tick();assert.equal(cache.getTiles().length,1,"returning to one tile recovers detail");cache.destroy();
});

test("narrowing directly to a budget-deferred tile retries it when old detail can be evicted", async () => {
  const loads=[],cache=manager({detail:manifest(2),loadTile(col){loads.push(col);return Promise.resolve(tile(col,160000));}});
  cache.updateView([0,0,256,128]);await tick();
  assert.deepEqual(cache.getTiles().map(item=>item.col),[0]);
  cache.updateView([0,0,256,128]);await tick();assert.deepEqual(loads,[0,1],"unchanged view does not retry");
  cache.updateView([128,0,256,128]);await tick();
  assert.deepEqual(loads,[0,1,1]);
  assert.deepEqual(cache.getTiles().map(item=>item.col),[1]);
  cache.destroy();
});
