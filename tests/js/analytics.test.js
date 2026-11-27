import test from "node:test";
import assert from "node:assert/strict";
const analyticsModule = await import("../../web/js/app/analytics.js").catch(() => ({}));
const BROWSER_KEY = "brasilciv.analytics.browser";
const SESSION_KEY = "brasilciv.analytics.session";
const OPT_OUT = "brasilciv.analytics.optout";
const places = [{ type: "municipality", id: "3550308" }, { type: "state", id: "35" }, { type: "landmark", id: "iphan:113" }, { type: "platform", id: "anp:10622" }];

function storage(values = new Map()) {
  return { values, reads: [], writes: [], getItem(key) { this.reads.push(key); return values.get(key) ?? null; }, setItem(key, value) { this.writes.push(key); values.set(key, value); }, removeItem(key) { this.writes.push(key); values.delete(key); } };
}
function target(extra = {}) {
  const listeners = new Map();
  return { ...extra, listeners, addEventListener(type, callback) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(callback); }, removeEventListener(type, callback) { listeners.get(type)?.delete(callback); }, fire(type, event = {}) { for (const fn of [...(listeners.get(type) || [])]) fn(event); } };
}
function fixture(options = {}) {
  let time = options.time ?? 1000000, sequence = 0, timerId = 0;
  const timers = new Map(), requests = [], beacons = [];
  const env = target({
    Date: { now: () => time }, Math: { random: () => options.sample ?? 0.5 },
    crypto: { randomUUID: () => `00000000-0000-4000-8000-${String(++sequence + (options.sequence ?? 0)).padStart(12, "0")}` },
    localStorage: options.localStorage ?? storage(), sessionStorage: options.sessionStorage ?? storage(),
    location: new URL(options.url ?? "https://example.com/brasilciv/"),
    document: target({ visibilityState: "visible", referrer: options.referrer ?? "" }),
    navigator: { ...options.navigator, sendBeacon(url, body) { beacons.push({ url, body }); return options.beacon !== false; } },
    innerWidth: options.width ?? 1200, matchMedia: () => ({ matches: options.coarse ?? false }), Blob,
    setTimeout(fn, delay) { timers.set(++timerId, { fn, at: time + delay }); return timerId; }, clearTimeout(id) { timers.delete(id); },
    fetch(url, init) { requests.push({ url, ...init }); return options.fetch?.(url, init) ?? Promise.resolve({ ok: true }); },
  });
  return { env, timers, requests, beacons,
    advance(ms) { const end = time + ms; for (;;) { const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; time = next[1].at; timers.delete(next[0]); next[1].fn(); } time = end; },
    jump(ms) { time += ms; },
    events() { return requests.flatMap(request => JSON.parse(request.body).events); },
  };
}
function create(f) {
  assert.equal(typeof analyticsModule.createAnalytics, "function", "tracker module must exist");
  const tracker = analyticsModule.createAnalytics(f.env);
  tracker.setPlaces(places);
  return tracker;
}
const settled = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

for (const privacy of [ { navigator: { doNotTrack: "1" } }, { navigator: { doNotTrack: "yes" } }, { navigator: { globalPrivacyControl: true } }, { url: "https://example.com/brasilciv/?analytics=off" } ]) {
  test(`privacy signal ${JSON.stringify(privacy)} prevents storage, identity, listeners and requests`, () => {
    const f = fixture(privacy);
    Object.defineProperty(f.env, "localStorage", { get() { assert.fail("privacy must precede storage access"); } });
    Object.defineProperty(f.env, "sessionStorage", { get() { assert.fail("privacy must precede session access"); } });
    f.env.crypto.randomUUID = () => assert.fail("privacy must precede identity creation");
    const tracker = create(f);
    tracker.placeOpen(places[0], "map", "base"); tracker.loadReady(); tracker.flush();
    assert.equal(tracker.enabled, false); assert.equal(tracker.frameObserver, null);
    assert.equal(f.requests.length, 0); assert.equal(f.timers.size, 0); assert.equal(f.env.listeners.size, 0);
  });
}

test("persisted opt-out performs only the preference read", () => {
  const f = fixture({ localStorage: storage(new Map([[OPT_OUT, "1"]])) });
  const tracker = create(f);
  assert.equal(tracker.enabled, false);
  assert.deepEqual(f.env.localStorage.reads, [OPT_OUT]);
  assert.deepEqual(f.env.localStorage.writes, []); assert.deepEqual(f.env.sessionStorage.reads, []);
});

test("reload retains browser, session start, sample and acquisition but changes page identity", async () => {
  const first = fixture({ sample: 0.01, url: "https://example.com/brasilciv/?utm_source=LN&utm_campaign=launch" });
  const tracker = create(first); tracker.flush(); await settled(); tracker.destroy();
  const a = JSON.parse(first.requests[0].body);
  const expiry = JSON.parse(first.env.localStorage.values.get(BROWSER_KEY)).expires;
  const second = fixture({ time: 1005000, sequence: 100, localStorage: first.env.localStorage, sessionStorage: first.env.sessionStorage, referrer: "https://bing.com/query?private=yes" });
  const next = create(second); next.placeOpen(places[0], "search", "gdp"); next.flush(); await settled();
  const b = JSON.parse(second.requests[0].body);
  assert.equal(b.browser_id, a.browser_id); assert.equal(b.session_id, a.session_id); assert.notEqual(b.page_id, a.page_id);
  assert.equal(JSON.parse(second.env.localStorage.values.get(BROWSER_KEY)).expires, expiry);
  assert.deepEqual(b.events[0].data, { source: "linkedin", referrer: "direct", utm_source: "linkedin", campaign: "launch", perf_sampled: true, navigation: true });
  assert.deepEqual(b.events.find(e => e.type === "place_open").data, { place_type: "municipality", place_id: "3550308", source: "search", lens: "gdp", elapsed_ms: 5000 });
  next.destroy();
});

test("browser expiry is fixed at 90 days and an expired browser starts a fresh visit", async () => {
  const f = fixture(), tracker = create(f); tracker.flush(); await settled(); tracker.destroy();
  const a = JSON.parse(f.requests[0].body), stored = JSON.parse(f.env.localStorage.values.get(BROWSER_KEY));
  assert.equal(stored.expires, 1000000 + 90 * 86400000);
  const expired = fixture({ time: stored.expires, sequence: 100, localStorage: f.env.localStorage, sessionStorage: f.env.sessionStorage });
  const next = create(expired); next.flush(); await settled();
  const b = JSON.parse(expired.requests[0].body);
  assert.notEqual(a.browser_id, b.browser_id); assert.notEqual(a.session_id, b.session_id); next.destroy();
});

test("blocked storage and failed fetch still allow real event generation with memory identity", async () => {
  const f = fixture({ fetch: () => Promise.reject(new Error("private network URL")) });
  for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(f.env, name, { get() { throw new Error("blocked"); } });
  const tracker = create(f);
  tracker.placeOpen(places[0], "map", "population"); tracker.flush(); await settled();
  assert.equal(tracker.enabled, true); assert.equal(f.events().filter(e => e.type === "place_open").length, 1);
  tracker.destroy(); assert.equal(f.timers.size, 0);
});

test("idle renewal resets page counters, preserves browser and changes the optional frame observer", async () => {
  const f = fixture({ sample: 0.01 }), tracker = create(f), observers = [];
  tracker.setFrameListener(observer => observers.push(observer));
  tracker.frameObserver({ phase: "motion", duration: 40.4 });
  f.advance(5000); tracker.flush(); await settled();
  const first = JSON.parse(f.requests[0].body);
  f.env.Math.random = () => 0.9;
  f.jump(30 * 60000); f.env.fire("pointerdown"); tracker.loadReady(); tracker.placeOpen(places[1], "panel", "base"); tracker.flush(); await settled();
  const last = JSON.parse(f.requests.at(-1).body);
  assert.equal(first.browser_id, last.browser_id); assert.notEqual(first.session_id, last.session_id); assert.notEqual(first.page_id, last.page_id);
  assert.equal(last.events.find(e => e.type === "page_view").data.navigation, false);
  assert.equal(last.events.some(e => e.type === "load_ready"), false);
  assert.equal(last.events.find(e => e.type === "place_open").data.elapsed_ms, 0);
  assert.equal(last.events.find(e => e.type === "page_summary").data.motion_frames, 0);
  assert.equal(typeof observers[0], "function"); assert.equal(observers.at(-1), null); tracker.destroy();
});

test("active time stops at 60 idle seconds and BFcache pauses without renewing a live session", async () => {
  const f = fixture(), tracker = create(f);
  f.jump(70000); tracker.flush(); await settled();
  assert.equal(f.events().filter(e => e.type === "page_summary").at(-1).data.active_ms, 60000);
  f.env.fire("keydown"); f.jump(5000); f.env.fire("pagehide", { persisted: true });
  const hidden = JSON.parse(await f.beacons.at(-1).body.text());
  assert.equal(hidden.events.find(e => e.type === "page_summary").data.active_ms, 65000);
  f.jump(120000); f.env.fire("pageshow", { persisted: true }); f.env.fire("wheel"); f.jump(2000);
  tracker.flush(); await settled();
  const last = JSON.parse(f.requests.at(-1).body);
  assert.equal(last.session_id, hidden.session_id); assert.equal(last.page_id, hidden.page_id);
  assert.equal(last.events.find(e => e.type === "page_summary").data.active_ms, 67000); tracker.destroy();
});

test("search debounce emits coarse counts and discards blank and repeated normalized input", async () => {
  const f = fixture(), tracker = create(f);
  tracker.search("São Paulo secret", 0); f.advance(399); tracker.flush(); await settled();
  assert.equal(f.events().some(e => e.type === "search"), false);
  f.advance(1); tracker.search("  sao paulo secret ", 0); f.advance(400);
  tracker.search(" ", 0); f.advance(400);
  tracker.search("alpha", 5); f.advance(400); tracker.search("beta", 11); f.advance(400); tracker.search("gamma", 12); f.advance(400); tracker.flush(); await settled();
  assert.deepEqual(f.events().filter(e => e.type === "search").map(e => e.data), [{ results: "0" }, { results: "1-5" }, { results: "6-11" }, { results: "12+" }]);
  assert.equal(JSON.stringify(f.requests).includes("secret"), false); tracker.destroy();
});

test("place, lens, readiness and errors emit exact allowed fields and reject invalid enum data", async () => {
  const f = fixture(), tracker = create(f);
  tracker.placeOpen(places[0], "deep_link", "density"); tracker.placeOpen(places[0], "panel", "density");
  tracker.placeOpen({ type: "municipality", id: "unknown" }, "map", "base");
  tracker.lensChange("gdp"); tracker.lensChange("invalid");
  tracker.loadReady(); tracker.loadReady(); tracker.loadError("world", "network"); tracker.loadError("world", "network"); tracker.loadError("https://secret", "my error");
  tracker.shareCopy(places[2]); tracker.flush(); await settled();
  const events = f.events();
  assert.equal(events.filter(e => e.type === "place_open").length, 2);
  assert.deepEqual(events.filter(e => e.type === "lens_change").map(e => e.data), [{ lens: "gdp" }]);
  assert.deepEqual(events.filter(e => e.type === "load_ready").map(e => e.data), [{ duration_ms: 0 }]);
  assert.deepEqual(events.filter(e => e.type === "load_error").map(e => e.data), [{ resource: "world", reason: "network" }]);
  assert.deepEqual(events.find(e => e.type === "share_copy").data, { place_type: "landmark", place_id: "iphan:113" });
  for (const event of events) assert.deepEqual(Object.keys(event).sort(), ["data", "id", "type"]);
  tracker.destroy();
});

test("sampled summaries accumulate fractional draw time and use the exact slow threshold", async () => {
  const f = fixture({ sample: 0.01 }), tracker = create(f);
  tracker.frameObserver({ phase: "motion", duration: 33.34 }); tracker.frameObserver({ phase: "motion", duration: 33.35 });
  tracker.frameObserver({ phase: "settled", duration: 0.4 }); tracker.frameObserver({ phase: "settled", duration: 0.4 });
  tracker.flush(); await settled();
  assert.deepEqual(f.events().find(e => e.type === "page_summary").data, { active_ms: 0, motion_frames: 2, motion_slow_frames: 1, motion_draw_ms: 67, settled_frames: 2, settled_slow_frames: 0, settled_draw_ms: 1 }); tracker.destroy();
});

test("flush uses at most 20 events and 16 KiB, drops oldest above 100 and does not retry a stuck request", async () => {
  let finish;
  const f = fixture({ fetch: () => new Promise(resolve => { finish = resolve; }) }), tracker = create(f);
  for (let i = 0; i < 150; i++) tracker.placeOpen(places[0], "map", "base");
  assert.equal(f.requests.length, 1);
  f.env.fetch = (url, init) => { f.requests.push({ url, ...init }); return Promise.resolve({ ok: true }); };
  finish({ ok: true }); await settled(); tracker.flush(); await settled();
  for (const request of f.requests) {
    const body = JSON.parse(request.body); assert.ok(body.events.length <= 20); assert.ok(Buffer.byteLength(request.body) <= 16384);
    assert.deepEqual(Object.keys(body).sort(), ["browser_id", "device", "events", "page_id", "schema", "session_id"]);
    assert.equal(request.headers["Content-Type"], "application/json");
  }
  assert.ok(f.events().filter(e => e.type === "place_open").length <= 119); tracker.destroy();
});

test("pending events flush at ten seconds and hidden beacon fallback remains nonblocking", async () => {
  const f = fixture({ beacon: false, fetch: () => Promise.reject(new Error("offline")) }), tracker = create(f);
  f.advance(9999); assert.equal(f.requests.length, 0); f.advance(1); await settled(); assert.equal(f.requests.length, 1);
  tracker.placeOpen(places[0], "map", "base"); f.env.document.visibilityState = "hidden"; f.env.document.fire("visibilitychange"); await settled();
  assert.equal(f.beacons.length, 1); assert.equal(f.beacons[0].body.type, "application/json"); assert.equal(f.requests.length, 2);
  tracker.destroy(); assert.equal(f.timers.size, 0);
  for (const set of [...f.env.listeners.values(), ...f.env.document.listeners.values()]) assert.equal(set.size, 0);
});

test("explicit opt-out cancels pending work immediately", async () => {
  const f = fixture(), tracker = create(f), observers = [];
  tracker.setFrameListener(observer => observers.push(observer)); tracker.search("private", 1); tracker.setOptOut(true);
  f.advance(100000); tracker.placeOpen(places[0], "map", "base"); tracker.flush(); await settled();
  assert.equal(tracker.enabled, false); assert.equal(f.env.localStorage.values.get(OPT_OUT), "1"); assert.equal(f.requests.length, 0); assert.equal(f.timers.size, 0); assert.equal(observers.at(-1), null);
});

for (const [options, expected] of [
  [{ referrer: "https://evil-linkedin.com/private?q=x" }, ["other", "other", "none", "none", "desktop"]],
  [{ referrer: "https://www.linkedin.com/private", coarse: true, width: 390 }, ["linkedin", "linkedin", "none", "none", "mobile"]],
  [{ referrer: "https://example.com/secret", url: "https://example.com/brasilciv/?utm_source=%20Twitter%20&utm_campaign=secret", coarse: true, width: 900 }, ["x", "direct", "x", "other", "tablet"]],
]) test("acquisition uses only coarse enums with hostname boundary matching", async () => {
  const f = fixture(options), tracker = create(f); tracker.flush(); await settled();
  const batch = JSON.parse(f.requests[0].body), page = batch.events[0].data;
  assert.deepEqual([page.source, page.referrer, page.utm_source, page.campaign, batch.device], expected);
  assert.equal(f.requests[0].body.includes("private"), false); assert.equal(f.requests[0].body.includes("secret"), false); tracker.destroy();
});

// Run the actual entry module and map controller. Canvas and RAF are the platform boundary.
async function application(t, options = {}) {
  const invocation = application.count = (application.count || 0) + 1;
  const { readFileSync } = await import("node:fs");
  const f = fixture({ url: "https://example.com/brasilciv/?utm_source=ln&private=abc#municipio=3550308&lente=gdp", ...options });
  const { createMap } = await import("../../web/js/map.js");
  const frames = new Map(); let frameId = 0, drawFailure = options.drawFailure || null;
  const noop = () => {};
  const context = canvas => new Proxy({ canvas, getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), measureText: text => ({ width: String(text).length * 6 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }), createPattern: () => ({ setTransform: noop }), fillRect() { if (drawFailure) throw drawFailure; } }, {get:(target,key)=>key in target ? target[key] : noop});
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, target({
      id, width: 1200, height: 800, clientWidth: 1200, clientHeight: 800, style: {}, getContext() { return this.context ||= context(this); }, value: "", hidden: false, disabled: false, dataset: {}, attributes: {}, innerHTML: "", textContent: "",
      setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }),
      querySelector: selector => element(id + selector), focus() {}, blur() {}, select() {}, scrollIntoView() {}, showModal() { this.open = true; }, close() { this.open = false; },
    }));
    return elements.get(id);
  };
  f.env.document.createElement = () => ({ width: 1200, height: 800, getContext() { return this.context ||= context(this); } });
  f.env.document.getElementById = element;
  f.env.document.querySelectorAll = () => [];
  f.env.document.querySelector = () => null;
  f.env.document.body = { classList: { toggle() {} } };
  f.env.navigator.clipboard = { writeText: async () => {} };
  const mapProbe = { options: null, observer: null, controller: null };
  const bounds = [0, 0, 60, 60], rings = [[[0,0],[60,0],[60,60],[0,60]]];
  const files = { meta: { schema: "brasilciv-1", sources: [], totals: {}, geography: {}, metrics: Object.fromEntries(["population", "gdp", "density", "area"].map(key => [key, { label: key, year: 2026, unit: "x" }])) }, municipalities: [{ id: "3550308", stateId: "35", name: "São Paulo", x: 30, y: 30, cell: 0, bounds }], states: [{ id: "35", abbr: "SP", name: "São Paulo", x: 30, y: 30, bounds }], world: { terrainNote: "Cobertura observada.", width: 60, height: 60, grid: { radius: 10, cols: 4, rows: 4 }, owner: Array(16).fill(0), water: Array(16).fill(0), elev: Array(16).fill(null), municipality: Array(16).fill(0) }, boundaries: { states: { "35": rings }, municipalities: { "3550308": rings } } };
  if (options.physical) {
    files.meta.schema = files.world.schema = "brasilciv-2";
    files.geography = { schema: "brasilciv-geography-1", land: rings, water: [], rivers: [], dunes: [], beaches: [], cover: { year: 2021, overviewUrl: "data/terrain/overview.png", tileUrlTemplate: "data/terrain/{col}_{row}.png", displayResolutionM: 250, tileSize: 256, width: 1024, height: 1280, tiles: [[3, 4]] } };
    files.sites = { schema: "brasilciv-sites-1", landmarks: [], platforms: [], excludedFuturePlatforms: [] };
  }
  const fetcher = f.env.fetch;
  f.env.fetch = (url, init) => {
    if (String(url).startsWith("data/terrain/")) return Promise.resolve(options.bitmapFetch?.(url) ?? new Response("bitmap"));
    if (String(url).startsWith("data/")) return Promise.resolve(new Response(JSON.stringify(files[String(url).match(/data\/(\w+)/)[1]]), { headers: String(url).endsWith(".gz") ? { "Content-Encoding": "gzip" } : {} }));
    return fetcher(url, init);
  };
  const originalDate = Date;
  const globals = { ...f.env, requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; }, cancelAnimationFrame(id) { frames.delete(id); }, Path2D: class {moveTo() {} lineTo() {} closePath() {} rect() {}}, DOMMatrix: class {}, window: f.env, createImageBitmap: async () => ({ width: 256, height: 256, close() {} }), Date: class extends originalDate { static now() { return f.env.Date.now(); } }, Math: Object.assign(Object.create(Math), f.env.Math), history: { replaceState(_state, _title, url) { f.env.location.href = new URL(url, f.env.location).href; } }, __analyticsMapFixture: (canvas, config) => {
    mapProbe.options = config; mapProbe.observer = config.onFrame || null;
    const controller = createMap(canvas, config); mapProbe.controller = controller;
    const setObserver = controller.setFrameObserver;
    controller.setFrameObserver = observer => { mapProbe.observer = observer; setObserver(observer); };
    return controller;
  } };
  const originals = new Map();
  for (const [key, value] of Object.entries(globals)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  t.after(() => { f.env.fire("pagehide", { persisted: false }); for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const encode = code => "data:text/javascript;base64," + Buffer.from(code).toString("base64");
  const mapURL = encode("export const createMap = (...args) => globalThis.__analyticsMapFixture(...args);");
  const analyticsURL = new URL("../../web/js/app/analytics.js", import.meta.url).href;
  let release;
  if (options.delayed) {
    globalThis.__releaseAnalytics = new Promise(resolve => { release = resolve; });
    t.after(() => { delete globalThis.__releaseAnalytics; });
  }
  const trackerURL = options.blocked ? encode("throw new Error('blocked by client');") : options.delayed ? encode(`await globalThis.__releaseAnalytics; export { createAnalytics } from ${JSON.stringify(analyticsURL)}; // ${invocation}`) : analyticsURL;
  let source = readFileSync(new URL("../../web/js/main.js", import.meta.url), "utf8");
  source = source.replaceAll('"./map.js"', JSON.stringify(mapURL)).replaceAll('"./app/analytics.js"', JSON.stringify(trackerURL));
  source = source.replace(/from "(\.\/[^\"]+)"/g, (_match, path) => `from ${JSON.stringify(new URL("../../web/js/" + path.slice(2), import.meta.url).href)}`);
  await import(encode(source + `\n// Fixture ${invocation}`));
  for (let i = 0; i < 4; i++) await new Promise(setImmediate);
  const fire = async (id, type, selector, dataset = {}) => {
    const event = { target: { closest: match => match === selector ? { dataset } : null }, preventDefault() {}, stopPropagation() {} };
    for (const callback of element(id).listeners.get(type) || []) await callback(event);
  };
  const draw = async () => { const pending=[...frames.values()];frames.clear();for(const frame of pending) frame(f.env.Date.now());await settled(); };
  if (!options.manualDraw) await draw();
  const flush = async () => { f.advance(10000); await settled(); };
  return { ...f, element, map: mapProbe, fire, flush, release, draw, repairDrawing() {drawFailure=null;} };
}

test("actual app counts explicit selections once and only emits a changed user lens", async t => {
  const app = await application(t, { manualDraw: true });
  assert.equal(app.element("loading").hidden, false);
  assert.equal(app.element("map").attributes["aria-busy"], "true");
  await app.flush();
  assert.equal(app.events().some(e => e.type === "load_ready"), false);
  await app.draw();
  assert.equal(app.element("loading").hidden, true);
  assert.equal(app.element("map").attributes["aria-busy"], "false");
  app.env.fire("hashchange"); app.env.fire("resize");
  app.map.options.onSelect({ type: "municipality", id: "3550308" });
  await app.fire("place-panel", "click", "[data-state]", { state: "35" });
  await app.fire("lens-dock", "click", "[data-lens]", { lens: "gdp" });
  await app.fire("lens-dock", "click", "[data-lens]", { lens: "population" });
  await app.fire("lens-dock", "click", "[data-lens]", { lens: "population" });
  app.element("search-input").value = "3550308"; app.element("search-input").fire("input"); app.advance(400);
  await app.fire("search-results", "click", "[data-result]", { result: "0" });
  await app.flush();
  assert.deepEqual(app.events().filter(e => e.type === "place_open").map(e => [e.data.source, e.data.place_type, e.data.lens]), [["deep_link", "municipality", "gdp"], ["map", "municipality", "gdp"], ["panel", "state", "gdp"], ["search", "municipality", "population"]]);
  assert.deepEqual(app.events().filter(e => e.type === "lens_change").map(e => e.data), [{ lens: "population" }]);
  assert.equal(app.events().filter(e => e.type === "load_ready").length, 1);
});

test("actual app copies a clean link and counts only a successful selected-place clipboard write", async t => {
  const app = await application(t);
  await app.fire("share-button", "click");
  assert.equal(app.element("share-url").value, "https://example.com/brasilciv/#municipio=3550308&lente=gdp");
  app.env.navigator.clipboard.writeText = async () => { throw new Error("clipboard blocked"); };
  await app.fire("copy-link", "click"); await app.flush(); assert.equal(app.events().some(e => e.type === "share_copy"), false);
  assert.equal(app.element("copy-status").textContent, "Selecione e copie o link acima.");
  app.env.navigator.clipboard.writeText = async () => {};
  await app.fire("copy-link", "click"); await app.flush();
  assert.deepEqual(app.events().filter(e => e.type === "share_copy").map(e => e.data), [{ place_type: "municipality", place_id: "3550308" }]);
  await app.fire("brand", "click"); await app.fire("share-button", "click"); await app.fire("copy-link", "click"); await app.flush();
  assert.equal(app.events().filter(e => e.type === "share_copy").length, 1);
});

test("blocked optional analytics module leaves the actual map startup and selection usable", async t => {
  const app = await application(t, { blocked: true });
  assert.equal(app.element("loading").hidden, true); assert.equal(app.element("search-input").disabled, false);
  assert.equal(app.map.observer, null);
  app.map.options.onSelect({ type: "municipality", id: "3550308" });
  assert.equal(app.element("place-panel").hidden, false);
  await app.flush(); assert.equal(app.requests.length, 0);
});

test("late optional analytics records the original ready duration and initial deep link", async t => {
  const app = await application(t, { delayed: true, manualDraw: true });
  assert.equal(app.element("loading").hidden, false); assert.equal(app.map.observer, null);
  app.jump(500); await app.draw(); app.jump(2000); app.release();
  for (let i = 0; i < 4; i++) await new Promise(setImmediate);
  await app.flush();
  assert.deepEqual(app.events().filter(e => e.type === "load_ready").map(e => e.data), [{ duration_ms: 500 }]);
  assert.equal(app.events().filter(e => e.type === "place_open" && e.data.source === "deep_link").length, 1);
});

test("sharing keeps the place encoded in the dialog URL if the hash changes before copying", async t => {
  const app = await application(t);
  await app.fire("share-button", "click");
  app.env.location.hash = "#uf=35"; app.env.fire("hashchange");
  await app.fire("copy-link", "click"); await app.flush();
  assert.deepEqual(app.events().filter(e => e.type === "share_copy").map(e => e.data), [{ place_type: "municipality", place_id: "3550308" }]);
});

test("actual app privacy-off mode retains selection and copy with no identity or collection", async t => {
  const app = await application(t, { url: "https://example.com/brasilciv/?analytics=off#uf=35" });
  app.map.options.onSelect({ type: "municipality", id: "3550308" });
  await app.fire("share-button", "click"); await app.fire("copy-link", "click"); await app.flush();
  assert.equal(app.element("copy-status").textContent, "Link copiado.");
  assert.equal(app.element("place-panel").hidden, false);
  assert.equal(app.requests.length, 0); assert.equal(app.beacons.length, 0);
  assert.deepEqual(app.env.localStorage.reads, []); assert.deepEqual(app.env.localStorage.writes, []); assert.deepEqual(app.env.sessionStorage.reads, []);
  assert.equal(app.map.observer, null); assert.equal(app.timers.size, 0);
});

test("actual app opt-out control removes a sampled observer and cancels queued analytics", async t => {
  const app = await application(t, { sample: 0.01 });
  assert.equal(typeof app.map.options.onFrame, "function");
  for (const callback of app.element("almanac-content").listeners.get("change") || []) callback({ target: { id: "metrics-optout", checked: false } });
  await app.flush();
  assert.equal(app.map.observer, null); assert.equal(app.requests.length, 0); assert.equal(app.timers.size, 0);
  assert.equal(app.env.localStorage.values.get(OPT_OUT), "1");
});

test("actual app reports terrain tile failures after successful initial loading", async t => {
  const app = await application(t, { physical: true, bitmapFetch: url => new Response("image", { status: url.endsWith("overview.png") ? 200 : 404 }) });
  assert.equal(app.element("loading").hidden, true);
  await assert.rejects(() => app.map.options.loadCoverTile(3, 4));
  await assert.rejects(() => app.map.options.loadCoverTile(3, 4));
  await app.flush();
  assert.deepEqual(app.events().filter(e => e.type === "load_error").map(e => e.data), [{ resource: "terrain_tile", reason: "http" }]);
});

test("late tracker retains only the coarse overview failure and leaves retry available", async t => {
  t.mock.method(console, "error", () => {});
  const app = await application(t, { delayed: true, physical: true, bitmapFetch: () => new Response("image", { status: 404 }) });
  assert.equal(app.element("retry-button").hidden, false);
  assert.deepEqual(app.env.localStorage.reads, [], "delayed module has not initialized identity");
  app.release(); for (let i = 0; i < 4; i++) await new Promise(setImmediate);
  await app.flush();
  assert.deepEqual(app.events().filter(e => e.type === "load_error").map(e => e.data), [{ resource: "terrain_overview", reason: "http" }]);
  assert.equal(app.events().some(e => e.type === "load_ready"), false);
});

test("opt-out in another tab cancels existing collection and never auto-enables it again", async () => {
  const shared = storage(), first = fixture({ localStorage: shared }), second = fixture({ localStorage: shared, sample: 0.01, sequence: 100 });
  const a = create(first), b = create(second), observers = [];
  b.setFrameListener(observer => observers.push(observer));
  b.placeOpen(places[0], "map", "base"); b.search("rio", 5);
  const readsBefore = shared.reads.length;
  a.setOptOut(true);
  second.env.fire("storage", { key: OPT_OUT, oldValue: null, newValue: "1", storageArea: shared });
  assert.equal(b.enabled, false); assert.equal(observers.at(-1), null); assert.equal(second.timers.size, 0);
  assert.equal(shared.reads.length, readsBefore, "storage notification needs no identity or preference reread");
  shared.removeItem(OPT_OUT);
  second.env.fire("storage", { key: OPT_OUT, oldValue: "1", newValue: null, storageArea: shared });
  second.advance(10000); b.placeOpen(places[1], "panel", "base"); b.flush(); await settled();
  assert.equal(b.enabled, false); assert.equal(second.requests.length, 0); assert.equal(second.beacons.length, 0);
  a.destroy(); b.destroy();
});

test("BFcache restore checks opt-out before identity renewal or pending collection", async () => {
  const f = fixture({ sample: 0.01 }), tracker = create(f), observers = [];
  tracker.setFrameListener(observer => observers.push(observer)); tracker.search("rio", 5);
  f.env.fire("pagehide", { persisted: true });
  const sentBefore = f.requests.length + f.beacons.length;
  const storedBefore = f.env.sessionStorage.writes.length;
  f.env.localStorage.values.set(OPT_OUT, "1");
  f.jump(31 * 60000);
  const readsBefore = f.env.localStorage.reads.length;
  f.env.fire("pageshow", { persisted: true });
  assert.equal(tracker.enabled, false); assert.equal(observers.at(-1), null); assert.equal(f.timers.size, 0);
  assert.deepEqual(f.env.localStorage.reads.slice(readsBefore), [OPT_OUT]);
  assert.equal(f.env.sessionStorage.writes.length, storedBefore);
  f.advance(10000); tracker.flush(); await settled();
  assert.equal(f.requests.length + f.beacons.length, sentBefore); tracker.destroy();
});

test("normalized-equivalent typing restarts pending debounce before an intermediate search can emit", async () => {
  const f = fixture(), tracker = create(f);
  tracker.search("rio", 5); f.advance(300);
  tracker.search("río ", 5); f.advance(200);
  tracker.search("rio de", 1); f.advance(399); tracker.flush(); await settled();
  assert.deepEqual(f.events().filter(e => e.type === "search"), []);
  f.advance(1); tracker.flush(); await settled();
  assert.deepEqual(f.events().filter(e => e.type === "search").map(e => e.data), [{ results: "1-5" }]);
  tracker.search(" RIO DE ", 1); f.advance(1000); tracker.flush(); await settled();
  assert.equal(f.events().filter(e => e.type === "search").length, 1); tracker.destroy();
});

test("changing a query after emission permits its later return after a fresh pause", async () => {
  const f = fixture(), tracker = create(f);
  tracker.search("rio", 5); f.advance(400);
  tracker.search("sao", 0); f.advance(200);
  tracker.search("rio", 5); f.advance(400); tracker.flush(); await settled();
  assert.deepEqual(f.events().filter(e => e.type === "search").map(e => e.data), [{ results: "1-5" }, { results: "1-5" }]);
  tracker.destroy();
});

test("actual app reflects cross-tab opt-out in the existing Almanaque preference", async t => {
  const app = await application(t, { sample: 0.01 });
  assert.equal(app.element("metrics-optout").checked, true);
  app.env.localStorage.values.set(OPT_OUT, "1");
  app.env.fire("storage", { key: OPT_OUT, oldValue: null, newValue: "1", storageArea: app.env.localStorage });
  assert.equal(app.element("metrics-optout").checked, false);
  assert.equal(app.map.observer, null);
  await app.flush(); assert.equal(app.requests.length, 0);
});


test("first real Canvas frame failure retains retry, and retry completes a new controller frame", async t => {
  t.mock.method(console,"error",()=>{});
  const app=await application(t,{drawFailure:new Error("InvalidStateError"),manualDraw:true});
  assert.equal(app.element("loading").hidden,false);
  await app.draw();
  assert.equal(app.element("loading").hidden,false);
  assert.equal(app.element("retry-button").hidden,false);
  assert.equal(app.element("loading-title").textContent,"O mapa não carregou");
  await app.flush();assert.equal(app.events().some(e=>e.type==="load_ready"),false);
  app.repairDrawing();const retry=app.fire("retry-button","click");
  for(let i=0;i<4;i++)await new Promise(setImmediate);
  assert.equal(app.element("loading").hidden,false);await app.draw();await retry;
  assert.equal(app.element("loading").hidden,true);await app.flush();
  assert.equal(app.events().filter(e=>e.type==="load_ready").length,1);
});
