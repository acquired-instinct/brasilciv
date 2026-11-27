import test from "node:test";
import assert from "node:assert/strict";
import * as data from "../../web/js/app/data.js";

test("geography startup loads the small overview without a decompression API", async t => {
  t.mock.method(globalThis, "DecompressionStream", () => { throw new Error("unavailable"); });
  const expected = { schema: "brasilciv-geography-1", land: [[[0.001, -23.456], [10.987, 0]]] };
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "data/geography/overview.json");
    return new Response(JSON.stringify(expected));
  });
  assert.equal(typeof data.fetchMapJSON, "function");
  assert.deepEqual(await data.fetchMapJSON("geography"), expected);
});

test("ordinary JSON and geography overview use JSON responses", async t => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async url => {
    requests.push(url);
    return new Response('{"ok":true}', { headers: url.endsWith(".gz") ? { "Content-Encoding": "gzip" } : {} });
  });
  assert.deepEqual(await data.fetchMapJSON("meta"), { ok: true });
  assert.deepEqual(await data.fetchMapJSON("geography"), { ok: true });
  assert.deepEqual(requests, ["data/meta.json", "data/geography/overview.json"]);
});

test("missing and corrupt geography reject loading for the existing retry flow", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("missing", { status: 404 }));
  await assert.rejects(() => data.fetchMapJSON("geography"), /404/);
  globalThis.fetch.mock.mockImplementation(async () => new Response("not gzip"));
  await assert.rejects(() => data.fetchMapJSON("geography"));
});

for (const [failure, reason] of [
  [async () => new Response("missing", { status: 404 }), "http"],
  [async () => { throw new TypeError("https://secret.invalid/network-token"); }, "network"],
  [async () => new Response("not json"), "decode"],
]) test(`data failures report only resource and ${reason} classification`, async t => {
  t.mock.method(globalThis, "fetch", failure);
  const reported = [];
  await assert.rejects(() => data.fetchMapJSON("world", (...args) => reported.push(args)));
  assert.deepEqual(reported, [["world", reason]]);
});

test("telemetry failure cannot replace the data response or original loading error", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("missing", { status: 404 }));
  await assert.rejects(() => data.fetchMapJSON("world", () => { throw new Error("tracker failed"); }), /404/);
  globalThis.fetch.mock.mockImplementation(async () => new Response('{"ok":true}'));
  assert.deepEqual(await data.fetchMapJSON("world", () => { throw new Error("tracker failed"); }), { ok: true });
});

const detail = { schema: "brasilciv-physical-tiles-1", tileKm: 128, urlTemplate: "data/geography/tiles/{col}-{row}.json", tiles: [[3, 4]] };
const tile = { schema: "brasilciv-geography-tile-1", col: 3, row: 4, bounds: [384, 512, 512, 640], land: [], coast: [], water: [], rivers: [], dunes: [], beaches: [] };
const mapFiles = { meta: { schema: "brasilciv-2", metrics: {}, sources: [], totals: {} }, municipalities: [], states: [], world: { schema: "brasilciv-2" }, boundaries: {}, geography: { schema: "brasilciv-geography-1", detail, cover: { overviewUrl: "data/terrain/overview.png", tiles: [] } }, sites: { schema: "brasilciv-sites-1" } };

test("tile loading stays lazy, checks availability, and reports malformed detail as geography", async () => {
  const requests = [], errors = [];
  let response = tile;
  const loaded = await data.loadMapData(async name => { requests.push(name); return name === "geography/tiles/3-4" ? response : mapFiles[name]; }, async () => ({}), (...args) => errors.push(args));
  assert.equal(typeof loaded.loadPhysicalTile, "function");
  assert.equal(requests.some(name => name.includes("tiles")), false);
  await assert.rejects(() => loaded.loadPhysicalTile(-1, 4));
  await assert.rejects(() => loaded.loadPhysicalTile(3.1, 4));
  assert.equal(requests.some(name => name.includes("tiles")), false);
  assert.deepEqual(await loaded.loadPhysicalTile(3, 4), tile);
  for (const invalid of [{ ...tile, row: 5 }, { ...tile, bounds: [0, 0, 128, 128] }, { ...tile, land: [[["bad", 0], [1, 2], [3, 4]]] }, { ...tile, water: [{ rings: [] }] }]) {
    response = invalid;
    await assert.rejects(() => loaded.loadPhysicalTile(3, 4), /incompatível/);
    assert.deepEqual(errors.at(-1), ["geography", "other"]);
  }
});

test("physical manifests cannot supply arbitrary download URLs", async () => {
  await assert.rejects(() => data.loadMapData(async name => name === "geography" ? { ...mapFiles.geography, detail: { ...detail, urlTemplate: "https://elsewhere.invalid/{col}-{row}.json" } } : mapFiles[name], async () => ({})), /incompatível/);
});

test("tile fetch failures use the geography metric category", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("missing", { status: 404 }));
  const errors = [];
  await assert.rejects(() => data.fetchMapJSON("geography/tiles/3-4", (...args) => errors.push(args)));
  assert.deepEqual(errors, [["geography", "http"]]);
});
