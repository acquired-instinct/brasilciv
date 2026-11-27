import { normalize, LENSES } from "./model.js";

const PREFIX = "brasilciv.analytics.";
const SESSION_IDLE = 30 * 60000, ACTIVE_IDLE = 60000, DAY = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SOURCES = ["direct", "linkedin", "x", "search", "other"];
const RESOURCES = ["meta", "world", "municipalities", "states", "boundaries", "geography", "sites", "terrain_overview", "terrain_tile"];
const REASONS = ["http", "network", "decode", "other"];
const limit = (value, maximum = DAY) => Math.max(0, Math.min(maximum, Math.round(value)));
const safely = fn => (...args) => { try { return fn(...args); } catch { /* Metrics never stop the map. */ } };

function acquisition(location, referrer) {
  const params = new URLSearchParams(location.search);
  const raw = (params.get("utm_source") || "").trim().toLowerCase();
  const utm_source = !raw ? "none" : ["linkedin", "ln"].includes(raw) ? "linkedin" : ["x", "twitter", "t.co"].includes(raw) ? "x" : ["google", "bing", "duckduckgo", "search"].includes(raw) ? "search" : "other";
  const campaign = (params.get("utm_campaign") || "").trim().toLowerCase();
  let category = "direct";
  if (referrer) {
    try {
      const url = new URL(referrer), host = url.hostname;
      const matches = domains => domains.some(domain => host === domain || host.endsWith("." + domain));
      category = url.origin === location.origin ? "direct" : matches(["linkedin.com", "lnkd.in"]) ? "linkedin" : matches(["x.com", "twitter.com", "t.co"]) ? "x" : matches(["google.com", "google.com.br", "bing.com", "duckduckgo.com"]) ? "search" : "other";
    } catch { category = "other"; }
  }
  return { source: utm_source === "none" ? category : utm_source, referrer: category, utm_source, campaign: !campaign ? "none" : campaign === "launch" ? "launch" : "other" };
}

export function createAnalytics(env = globalThis, { startedAt: entryStartedAt } = {}) {
  let enabled = false, preferenceLocked = false, frameListener = null;
  let session, browser, context, counters, accountedAt, startedAt, navigation = true, ready = false;
  let visible = false, suspended = false, pending = false, timer = null, searchTimer = null;
  let lastQuery = "", lastSummary = "", lastStored = 0;
  const queue = [], listeners = [], errors = new Set(), validPlaces = new Set();
  const now = () => env.Date.now();
  const uuid = () => {
    if (env.crypto.randomUUID) return env.crypto.randomUUID();
    const bytes = env.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const read = (area, key) => { try { return JSON.parse(env[area].getItem(PREFIX + key)); } catch { return null; } };
  const write = (area, key, value) => { try { env[area].setItem(PREFIX + key, JSON.stringify(value)); } catch { /* Memory-only visit. */ } };
  const observer = safely(({ phase, duration }) => {
    if (!enabled || !session.sampled || !["motion", "settled"].includes(phase) || !Number.isFinite(duration) || duration < 0) return;
    counters[phase + "_frames"] = Math.min(10000000, counters[phase + "_frames"] + 1);
    if (duration > 33.34) counters[phase + "_slow_frames"] = Math.min(counters[phase + "_frames"], counters[phase + "_slow_frames"] + 1);
    counters[phase + "_draw_ms"] = Math.min(DAY, counters[phase + "_draw_ms"] + duration);
    schedule();
  });
  const notifyFrame = () => { if (frameListener) safely(frameListener)(enabled && session?.sampled ? observer : null); };

  function persistSession(force = false) {
    if (force || now() - lastStored >= 1000) { write("sessionStorage", "session", session); lastStored = now(); }
  }

  function schedule() {
    if (enabled && timer === null && !suspended) timer = env.setTimeout(safely(() => { timer = null; flush(); }), 10000);
  }

  function emit(type, data) {
    if (!enabled) return;
    queue.push({ context, event: { id: uuid(), type, data } });
    if (queue.length > 100) queue.shift();
    schedule();
    if (queue.length >= 20) drain(false);
  }

  function drain(beacon) {
    if (!enabled || (!beacon && pending)) return;
    while (queue.length) {
      const batchContext = queue[0].context;
      let count = 0, body;
      while (count < 20 && count < queue.length && queue[count].context === batchContext) {
        const next = JSON.stringify({ ...batchContext, events: queue.slice(0, count + 1).map(item => item.event) });
        if (new env.Blob([next]).size > 16384) break;
        body = next; count++;
      }
      if (!count) { queue.shift(); continue; }
      queue.splice(0, count);
      if (beacon) {
        try { if (env.navigator.sendBeacon("events", new env.Blob([body], { type: "application/json" }))) continue; } catch { /* Try keepalive fetch. */ }
      }
      const options = { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true, credentials: "same-origin" };
      try {
        if (beacon) { Promise.resolve(env.fetch("events", options)).catch(() => {}); continue; }
        pending = true;
        Promise.resolve(env.fetch("events", options)).catch(() => {}).finally(safely(() => { pending = false; drain(false); }));
        return;
      } catch { pending = false; }
    }
  }

  function account(time) {
    if (visible && !suspended) counters.active_ms = Math.min(DAY, counters.active_ms + Math.max(0, Math.min(time, session.lastActive + ACTIVE_IDLE) - accountedAt));
    accountedAt = time;
  }

  function flush(beacon = false) {
    if (!enabled) return;
    account(now()); persistSession(true);
    const summary = Object.fromEntries(Object.entries(counters).map(([key, value]) => [key, limit(value, key.endsWith("frames") ? 10000000 : DAY)]));
    const serialized = JSON.stringify(summary);
    // Summaries are cumulative. Repeated pagehide/hidden events need no extra copy.
    if (serialized !== lastSummary) { lastSummary = serialized; emit("page_summary", summary); }
    drain(beacon);
    if (timer !== null) env.clearTimeout(timer);
    timer = null;
    if (!suspended && (queue.length || (visible && now() < session.lastActive + ACTIVE_IDLE))) schedule();
  }

  function newSession(time) {
    session = { id: uuid(), browserId: browser.id, started: time, lastActive: time, sampled: env.Math.random() < 0.1, acquisition: acquisition(env.location, env.document.referrer) };
  }

  function newPage(isNavigation) {
    navigation = isNavigation; ready = false; lastSummary = ""; lastQuery = ""; errors.clear();
    if (searchTimer !== null) env.clearTimeout(searchTimer);
    searchTimer = null;
    context = { schema: "brasilciv-analytics-1", browser_id: browser.id, session_id: session.id, page_id: uuid(), device: env.matchMedia?.("(pointer: coarse)").matches ? env.innerWidth < 768 ? "mobile" : "tablet" : "desktop" };
    counters = { active_ms: 0, motion_frames: 0, motion_slow_frames: 0, motion_draw_ms: 0, settled_frames: 0, settled_slow_frames: 0, settled_draw_ms: 0 };
    accountedAt = navigation ? startedAt : now();
    emit("page_view", { ...session.acquisition, perf_sampled: session.sampled, navigation });
    notifyFrame();
  }

  function activity() {
    if (!enabled) return;
    const time = now();
    account(time);
    if (time - session.lastActive >= SESSION_IDLE) {
      flush(); newSession(time); newPage(false);
    }
    session.lastActive = time;
    persistSession(); schedule();
  }

  function listen(surface, type, fn) {
    const callback = safely(fn);
    surface.addEventListener(type, callback, { passive: true, capture: true });
    listeners.push([surface, type, callback]);
  }

  function stop() {
    enabled = false;
    if (timer !== null) env.clearTimeout(timer);
    if (searchTimer !== null) env.clearTimeout(searchTimer);
    timer = searchTimer = null; queue.length = 0;
    for (const [surface, type, fn] of listeners) surface.removeEventListener(type, fn, { capture: true });
    listeners.length = 0; notifyFrame();
  }

  const validPlace = place => place && validPlaces.has(place.type + ":" + place.id);
  const tracker = {
    get enabled() { return enabled; },
    get preferenceLocked() { return preferenceLocked; },
    get frameObserver() { return enabled && session?.sampled ? observer : null; },
    setFrameListener: safely(listener => { frameListener = listener; notifyFrame(); }),
    setPlaces: safely(places => { validPlaces.clear(); for (const place of places) if (["municipality", "state", "landmark", "platform"].includes(place.type) && typeof place.id === "string" && place.id.length <= 80) validPlaces.add(place.type + ":" + place.id); }),
    placeOpen: safely((place, source, lens, openedAt = now()) => { if (enabled && validPlace(place) && ["map", "search", "deep_link", "panel"].includes(source) && LENSES.includes(lens)) emit("place_open", { place_type: place.type, place_id: place.id, source, lens, elapsed_ms: limit(openedAt - session.started) }); }),
    lensChange: safely(lens => { if (LENSES.includes(lens)) emit("lens_change", { lens }); }),
    shareCopy: safely(place => { if (validPlace(place)) emit("share_copy", { place_type: place.type, place_id: place.id }); }),
    search: safely((text, count) => {
      if (!enabled) return;
      const query = normalize(text);
      if (query === lastQuery && searchTimer === null) return;
      lastQuery = query;
      if (searchTimer !== null) env.clearTimeout(searchTimer);
      searchTimer = null;
      if (query) searchTimer = env.setTimeout(safely(() => { searchTimer = null; emit("search", { results: count === 0 ? "0" : count <= 5 ? "1-5" : count <= 11 ? "6-11" : "12+" }); }), 400);
    }),
    loadReady: safely((readyAt = now()) => { if (enabled && navigation && !ready) { ready = true; emit("load_ready", { duration_ms: limit(readyAt - startedAt, 300000) }); } }),
    loadError: safely((resource, reason) => { const key = resource + ":" + reason; if (RESOURCES.includes(resource) && REASONS.includes(reason) && !errors.has(key)) { errors.add(key); emit("load_error", { resource, reason }); } }),
    flush: safely(flush),
    setOptOut: safely(value => {
      if (preferenceLocked) return;
      if (value) stop();
      try { if (value) env.localStorage.setItem(PREFIX + "optout", "1"); else env.localStorage.removeItem(PREFIX + "optout"); } catch { /* Preference applies to this page when storage is blocked. */ }
    }),
    destroy: safely(stop),
  };

  try {
    preferenceLocked = ["1", "yes"].includes(String(env.navigator.doNotTrack || env.doNotTrack).toLowerCase()) || env.navigator.globalPrivacyControl === true || new URLSearchParams(env.location.search).getAll("analytics").includes("off");
    if (preferenceLocked) return tracker;
    try { if (env.localStorage.getItem(PREFIX + "optout") === "1") return tracker; } catch { /* Memory-only visit. */ }
    const initializedAt = now();
    startedAt = Number.isFinite(entryStartedAt) ? Math.min(entryStartedAt, initializedAt) : initializedAt;
    browser = read("localStorage", "browser");
    if (!UUID.test(browser?.id) || !Number.isFinite(browser?.expires) || browser.expires <= initializedAt || browser.expires > initializedAt + 90 * DAY) {
      browser = { id: uuid(), expires: initializedAt + 90 * DAY }; write("localStorage", "browser", browser);
    }
    session = read("sessionStorage", "session");
    const a = session?.acquisition;
    if (!UUID.test(session?.id) || session.browserId !== browser.id || !Number.isFinite(session.started) || !Number.isFinite(session.lastActive) || session.started > initializedAt || session.lastActive > initializedAt || initializedAt - session.lastActive >= SESSION_IDLE || typeof session.sampled !== "boolean" || !a || !SOURCES.includes(a.source) || !SOURCES.includes(a.referrer) || !["none", "linkedin", "x", "search", "other"].includes(a.utm_source) || !["none", "launch", "other"].includes(a.campaign)) newSession(startedAt);
    // Copy the allowlist, so old or modified storage cannot add payload fields.
    session.acquisition = { source: session.acquisition.source, referrer: session.acquisition.referrer, utm_source: session.acquisition.utm_source, campaign: session.acquisition.campaign };
    session.lastActive = initializedAt; persistSession(true);
    visible = env.document.visibilityState !== "hidden"; enabled = true; newPage(true);
    for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "touchmove"]) listen(env, type, activity);
    listen(env, "storage", event => {
      if (event.key === PREFIX + "optout" && event.newValue === "1") stop();
    });
    listen(env.document, "visibilitychange", () => {
      account(now()); visible = env.document.visibilityState !== "hidden";
      if (!visible) flush(true); else { accountedAt = now(); schedule(); }
    });
    listen(env, "pagehide", event => { account(now()); suspended = true; flush(true); if (!event.persisted) stop(); });
    listen(env, "pageshow", event => {
      if (!event.persisted) return;
      try { if (env.localStorage.getItem(PREFIX + "optout") === "1") { stop(); return; } } catch { /* Memory-only visit. */ }
      suspended = false; visible = env.document.visibilityState !== "hidden"; accountedAt = now();
      if (now() - session.lastActive >= SESSION_IDLE) { flush(); newSession(now()); persistSession(true); newPage(false); }
      schedule();
    });
  } catch { stop(); preferenceLocked = true; }
  return tracker;
}
