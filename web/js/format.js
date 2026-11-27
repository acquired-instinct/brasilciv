const integer = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

export const UNAVAILABLE = "Dados indisponíveis";
export const hasValue = value => typeof value === "number" && Number.isFinite(value);

export function formatMetric(value, key, { short = false } = {}) {
  if (!hasValue(value)) return UNAVAILABLE;
  if (short) return (key === "gdp" ? "R$ " : "") + compact.format(value);
  if (key === "gdp") return currency.format(value);
  if (key === "area") return decimal.format(value) + " km²";
  if (key === "density") return decimal.format(value) + " hab./km²";
  return integer.format(value);
}

export function formatPercent(value) {
  if (hasValue(value) && value > 0 && value < 0.01) return "<0,01%";
  return hasValue(value) ? decimal.format(value) + "%" : UNAVAILABLE;
}

export function formatDate(value) {
  if (!value) return UNAVAILABLE;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? UNAVAILABLE : date.toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

export function formatTerrainNote(note) {
  return note.replace(/:\s*cover=0\b\.?/g, ".");
}

export function formatCoverConflicts(conflicts) {
  return conflicts?.length ? "A fonte de cobertura indica água em alguns trechos de terra verificada. O mapa conserva o território e a elevação medida, com cobertura desconhecida." : "";
}

const coordinate = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });

export function formatCoordinates(lon, lat) {
  return hasValue(lon) && hasValue(lat) ? `${coordinate.format(lat)}°, ${coordinate.format(lon)}°` : UNAVAILABLE;
}
