import { hasValue } from "../format.js";

export const LENSES = ["base", "population", "gdp", "density"];
export const normalize = text => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();

export function createPlaces(municipalities, states, sites = null) {
  const stateById = new Map(states.map(state => [state.id, state]));
  const municipalityById = new Map(municipalities.map(city => [city.id, city]));
  const places = states.map(state => ({ ...state, type: "state", label: `${state.name} (${state.abbr})`, detail: state.id === "53" ? "Distrito Federal" : "Unidade da federação" }));
  for (const city of municipalities) {
    const state = stateById.get(city.stateId);
    const detail = city.id === "5300108" ? "Distrito Federal · Unidade estatística" : city.id === "2605459" ? "Distrito Estadual de Fernando de Noronha" : city.capital ? "Capital · Município" : "Município";
    places.push({ ...city, type: "municipality", label: `${city.name}, ${state.abbr}`, detail });
  }
  for (const landmark of sites?.landmarks || []) {
    const city = municipalityById.get(landmark.municipalityId);
    const state = stateById.get(city.stateId);
    places.push({ ...landmark, type: "landmark", label: `${landmark.name} · ${city.name}, ${state.abbr}`, detail: "Marco do município" });
  }
  for (const platform of sites?.platforms || []) {
    places.push({ ...platform, type: "platform", label: platform.name, detail: `Instalação cadastrada na ANP · ${platform.installationType}` });
  }
  return places.map(place => ({ ...place, searchable: normalize(`${place.label} ${place.shortName || ""} ${place.sourceName || ""} ${place.id}`) }));
}

export function searchPlaces(places, text, limit = 12) {
  const query = normalize(text);
  if (!query) return [];
  const terms = query.split(/\s+/);
  return places.filter(place => terms.every(term => place.searchable.includes(term)))
    .sort((a, b) => Number(normalize(a.name) !== query) - Number(normalize(b.name) !== query) ||
      Number(!a.searchable.startsWith(query)) - Number(!b.searchable.startsWith(query)) ||
      Number(a.type === "municipality") - Number(b.type === "municipality") ||
      a.label.localeCompare(b.label, "pt-BR"))
    .slice(0, limit);
}

export function parseHash(hash, municipalities, states, sites = null) {
  const params = new URLSearchParams(String(hash).replace(/^#/, ""));
  const cityId = params.get("municipio");
  const stateId = params.get("uf");
  const landmarkId = params.get("marco");
  const platformId = params.get("plataforma");
  const singleSelection = [cityId, stateId, landmarkId, platformId].filter(Boolean).length === 1;
  let selection = null;
  if (singleSelection && cityId && /^\d{7}$/.test(cityId) && municipalities.some(city => city.id === cityId)) {
    selection = { type: "municipality", id: cityId };
  } else if (singleSelection && stateId && /^\d{2}$/.test(stateId) && states.some(state => state.id === stateId)) {
    selection = { type: "state", id: stateId };
  } else if (singleSelection && landmarkId && /^(iphan:\d+|wikidata:Q\d+)$/.test(landmarkId) && sites?.landmarks.some(site => site.id === landmarkId)) {
    selection = { type: "landmark", id: landmarkId };
  } else if (singleSelection && platformId && /^anp:\d+$/.test(platformId) && sites?.platforms.some(site => site.id === platformId)) {
    selection = { type: "platform", id: platformId };
  }
  return { selection, lens: LENSES.includes(params.get("lente")) ? params.get("lente") : "base" };
}

export function buildHash(selection, lens) {
  const params = new URLSearchParams();
  if (selection) params.set({ municipality: "municipio", state: "uf", landmark: "marco", platform: "plataforma" }[selection.type], selection.id);
  if (lens !== "base" && LENSES.includes(lens)) params.set("lente", lens);
  return params.size ? "#" + params.toString() : "";
}

export function getComparison(place, peers, key, total) {
  if (!hasValue(place[key])) return null;
  const measured = peers.filter(peer => hasValue(peer[key]));
  return {
    rank: 1 + measured.filter(peer => peer[key] > place[key]).length,
    count: measured.length,
    share: hasValue(total) && total > 0 ? place[key] / total * 100 : null
  };
}

export function getViewportInsets(canvas, panel) {
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  if (!panel || panel.right <= canvas.left || panel.left >= canvas.right || panel.bottom <= canvas.top || panel.top >= canvas.bottom) return insets;
  const leftSpace = Math.max(0, Math.min(canvas.width, panel.left - canvas.left));
  const topSpace = Math.max(0, Math.min(canvas.height, panel.top - canvas.top));
  if (topSpace / canvas.height >= leftSpace / canvas.width) insets.bottom = canvas.height - topSpace;
  else insets.right = canvas.width - leftSpace;
  return insets;
}
