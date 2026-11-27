import test from "node:test";
import assert from "node:assert/strict";
import * as format from "../../web/js/format.js";
import * as model from "../../web/js/app/model.js";
const loader = await import("../../web/js/app/data.js").catch(() => null);
const states = [
  { id: "35", abbr: "SP", name: "São Paulo", region: "Sudeste", population: 1000, gdp: 2000 },
  { id: "29", abbr: "BA", name: "Bahia", region: "Nordeste", population: 500, gdp: 1000 }
];
const municipalities = [
  { id: "3550308", stateId: "35", name: "São Paulo", population: 700, gdp: 1500 },
  { id: "3500105", stateId: "35", name: "Água Clara", population: 200, gdp: null },
  { id: "2900108", stateId: "29", name: "Água Clara", population: 100, gdp: 100 },
  { id: "3500204", stateId: "35", name: "Nova Cidade", population: null, gdp: null }
];

test("formats Brazilian decimals and reais without changing the currency scale", () => {
  assert.equal(format.formatMetric(1234567, "population"), "1.234.567");
  assert.equal(format.formatMetric(1234.5, "gdp"), "R$ 1.234,50");
  assert.equal(format.formatMetric(12.34, "density"), "12,34 hab./km²");
  assert.equal(format.formatMetric(1500.25, "area"), "1.500,25 km²");
});

test("missing metrics stay unavailable while zero remains a measured value", () => {
  for (const value of [null, undefined, NaN, Infinity]) {
    assert.equal(format.formatMetric(value, "gdp"), "Dados indisponíveis");
  }
  assert.equal(format.formatMetric(0, "population"), "0");
});

test("small positive shares remain distinguishable from an actual zero", () => {
  assert.equal(format.formatPercent(0.00279), "<0,01%");
  assert.equal(format.formatPercent(0.00999), "<0,01%");
  assert.equal(format.formatPercent(0), "0%");
  assert.equal(format.formatPercent(0.01), "0,01%");
});

test("terrain copy explains unknown land cover while preserving measured-source limitations", () => {
  const note = "Biomas naturais: IBGE 2025. A cobertura atual do solo não está representada: cover=0. Células sem amostras têm elevação nula. O relevo de Fernando de Noronha fica fora do recorte.";
  assert.equal(format.formatTerrainNote(note), "Biomas naturais: IBGE 2025. A cobertura atual do solo não está representada. Células sem amostras têm elevação nula. O relevo de Fernando de Noronha fica fora do recorte.");
});

test("coverage-conflict disclosure appears only for recorded conflicts", () => {
  const conflicts = [{ bounds: [-32.5, -4, -32.2, -3.7], count: 4, reason: "water-only-country-component" }];
  const original = structuredClone(conflicts);
  assert.equal(format.formatCoverConflicts(undefined), "");
  assert.equal(format.formatCoverConflicts([]), "");
  assert.equal(format.formatCoverConflicts(conflicts), "A fonte de cobertura indica água em alguns trechos de terra verificada. O mapa conserva o território e a elevação medida, com cobertura desconhecida.");
  assert.deepEqual(conflicts, original);
});

test("point coordinates use Brazilian decimals and missing dates do not become 1970", () => {
  assert.equal(typeof format.formatCoordinates, "function");
  assert.equal(format.formatCoordinates(-35.195, -5.7564), "-5,7564°, -35,195°");
  assert.equal(format.formatCoordinates(null, -5.7564), "Dados indisponíveis");
  assert.equal(format.formatDate(null), "Dados indisponíveis");
  assert.equal(format.formatDate("2026-11-26"), "26/11/2026");
});

test("search ignores accents and includes the UF for same-name municipalities", () => {
  const places = model.createPlaces(municipalities, states);
  assert.deepEqual(model.searchPlaces(places, "AGUA CLARA").map(p => p.label), ["Água Clara, BA", "Água Clara, SP"]);
  assert.deepEqual(model.searchPlaces(places, "sao paulo").map(p => [p.type, p.id]), [["state", "35"], ["municipality", "3550308"]]);
  assert.deepEqual(model.searchPlaces(places, "3550308").map(p => p.id), ["3550308"]);
  assert.deepEqual(model.searchPlaces(places, "   "), []);
});

test("valid URL restores stable territorial IDs and lens", () => {
  assert.deepEqual(model.parseHash("#municipio=3550308&lente=population", municipalities, states), { selection: { type: "municipality", id: "3550308" }, lens: "population" });
  assert.deepEqual(model.parseHash("#uf=35", municipalities, states), { selection: { type: "state", id: "35" }, lens: "base" });
  assert.equal(model.buildHash({ type: "municipality", id: "3550308" }, "gdp"), "#municipio=3550308&lente=gdp");
});

test("exact municipal name precedes places with a longer matching name", () => {
  const places = model.createPlaces([...municipalities, { id: "3500303", stateId: "35", name: "São Paulo do Norte", population: 50, gdp: 10 }], states);
  assert.deepEqual(model.searchPlaces(places, "sao paulo").map(p => p.id), ["35", "3550308", "3500303"]);
});

test("bad territorial IDs and malformed URLs cannot select absent data", () => {
  for (const hash of ["#municipio=0000000", "#municipio=%E0%A4%A", "#uf=3550308", "#municipio=3550308&uf=35"]) {
    assert.deepEqual(model.parseHash(hash, municipalities, states).selection, null);
  }
  assert.equal(model.parseHash("#uf=35&lente=unknown", municipalities, states).lens, "base");
});

test("ranking excludes missing metrics and compares only the selected geography", () => {
  assert.deepEqual(model.getComparison(municipalities[1], municipalities, "population", 1000), { rank: 2, count: 3, share: 20 });
  assert.equal(model.getComparison(municipalities[1], municipalities, "gdp", 2000), null);
  assert.deepEqual(model.getComparison(states[0], states, "gdp", 3000), { rank: 1, count: 2, share: 2000 / 3000 * 100 });
});

test("panel measurement reserves the bottom sheet area on a narrow canvas", () => {
  const canvas = { left: 0, top: 105, right: 390, bottom: 844, width: 390, height: 739 };
  const panel = { left: 43, top: 343, right: 375, bottom: 765, width: 332, height: 422 };
  assert.deepEqual(model.getViewportInsets(canvas, panel), { top: 0, right: 0, bottom: 501, left: 0 });
});

test("panel measurement reserves the right card area on a wide canvas", () => {
  const canvas = { left: 0, top: 58, right: 1440, bottom: 900, width: 1440, height: 842 };
  const panel = { left: 1039, top: 78, right: 1371, bottom: 758, width: 332, height: 680 };
  assert.deepEqual(model.getViewportInsets(canvas, panel), { top: 0, right: 401, bottom: 0, left: 0 });
});

test("closing a panel or moving it outside the canvas clears covered-area insets", () => {
  const canvas = { left: 0, top: 105, right: 390, bottom: 844, width: 390, height: 739 };
  assert.deepEqual(model.getViewportInsets(canvas, null), { top: 0, right: 0, bottom: 0, left: 0 });
  assert.deepEqual(model.getViewportInsets(canvas, { left: 0, top: 0, right: 390, bottom: 100, width: 390, height: 100 }), { top: 0, right: 0, bottom: 0, left: 0 });
});

const sites = { landmarks: [{ id: "iphan:113", name: "MASP", sourceName: "Museu de Arte de São Paulo", municipalityId: "3550308", motif: "masp" }], platforms: [{ id: "anp:10622", name: "FPSO Cidade de Maricá", shortName: "CDM", installationType: "FPSO", municipalityId: null, operatingStatus: null }] };

test("search includes verified landmarks and vessels without creating a municipal relationship", () => {
  const places = model.createPlaces(municipalities, states, sites);
  assert.deepEqual(model.searchPlaces(places, "masp").map(p => [p.type, p.id, p.label]), [["landmark", "iphan:113", "MASP · São Paulo, SP"]]);
  const platform = model.searchPlaces(places, "cidade de marica")[0];
  assert.equal(platform.type, "platform");
  assert.equal(platform.municipalityId, null);
  assert.equal(platform.detail, "Instalação cadastrada na ANP · FPSO");
  assert.deepEqual(model.searchPlaces(places, "CDM").map(p => p.id), ["anp:10622"]);
});

test("site URLs restore only known points and preserve v1 territorial URLs", () => {
  assert.deepEqual(model.parseHash("#marco=iphan%3A113&lente=gdp", municipalities, states, sites), { selection: { type: "landmark", id: "iphan:113" }, lens: "gdp" });
  assert.deepEqual(model.parseHash("#plataforma=anp%3A10622", municipalities, states, sites).selection, { type: "platform", id: "anp:10622" });
  assert.equal(model.buildHash({ type: "landmark", id: "iphan:113" }, "base"), "#marco=iphan%3A113");
  assert.equal(model.buildHash({ type: "platform", id: "anp:10622" }, "population"), "#plataforma=anp%3A10622&lente=population");
  for (const hash of ["#marco=iphan:999", "#plataforma=anp:71430", "#marco=iphan:113&uf=35", "#plataforma=%E0%A4%A"]) {
    assert.equal(model.parseHash(hash, municipalities, states, sites).selection, null);
  }
  assert.equal(model.parseHash("#marco=iphan:113", municipalities, states).selection, null);
});

const baseFiles = {
  "meta": { schema: "brasilciv-1", metrics: {}, sources: [], totals: {}, geography: {} },
  "municipalities": municipalities, "states": states,
  "world": { schema: "brasilciv-1" }, "boundaries": { municipalities: {}, states: {} }
};

test("v1 loading remains usable without new geography files or images", async () => {
  assert.ok(loader, "data loader must preserve version one during migration");
  const loaded = await loader.loadMapData(async name => {
    assert.ok(Object.hasOwn(baseFiles, name), `v1 must not request ${name}`);
    return baseFiles[name];
  }, async () => { throw new Error("v1 cannot request a cover image"); });
  assert.equal(loaded.physicalGeography, null);
  assert.equal(loaded.sites, null);
  assert.equal(loaded.coverOverview, null);
});

test("v2 requires physical geography and sites and loads only advertised raster paths", async () => {
  assert.ok(loader);
  const files = { ...baseFiles, meta: { ...baseFiles.meta, schema: "brasilciv-2" }, world: { schema: "brasilciv-2" },
    geography: { schema: "brasilciv-geography-1", cover: { overviewUrl: "data/terrain/overview.png", tileUrlTemplate: "data/terrain/{col}_{row}.png", tiles: [[3, 4]] } },
    sites: { ...sites, schema: "brasilciv-sites-1" }
  };
  const loaded = await loader.loadMapData(async name => files[name], async url => ({ url, width: 256, height: 256 }));
  assert.equal(loaded.coverOverview.url, "data/terrain/overview.png");
  assert.equal((await loaded.loadCoverTile(3, 4)).url, "data/terrain/3_4.png");
  await assert.rejects(() => loaded.loadCoverTile(99, 99));
  await assert.rejects(() => loader.loadMapData(async name => name === "sites" ? undefined : files[name], async url => ({ url })));
});
