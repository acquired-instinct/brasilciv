const NUMBER = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const INTEGER = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const PERCENT = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const DATE = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });
const FULL_DATE = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const COLORS = ["#293e4e", "#566e64", "#889469", "#bea66a", "#f0ce89"];
const MISSING_COLOR = "#757782";
const SOURCE_NAMES = { direct: "Direto", linkedin: "LinkedIn", x: "X", search: "Buscadores", other: "Outros", none: "Sem marcação" };
const PLACE_NAMES = { map: "Mapa", search: "Busca", deep_link: "Link direto", panel: "Ficha de lugar" };
const LENS_NAMES = { base: "Mapa-base", population: "População", gdp: "PIB", density: "Densidade" };
const DEVICE_NAMES = { mobile: "Celular", tablet: "Tablet", desktop: "Computador" };
const RESOURCE_NAMES = { meta: "Indicadores", world: "Mapa-base", municipalities: "Municípios", states: "Estados", boundaries: "Limites", geography: "Geografia", sites: "Lugares", terrain_overview: "Cobertura geral", terrain_tile: "Trecho da cobertura" };
const REASON_NAMES = { http: "Resposta do servidor", network: "Conexão", decode: "Leitura dos dados", other: "Outra falha" };

export function formatNumber(value, decimals = false) {
  return value == null || !Number.isFinite(value) ? "Sem dados" : (decimals ? NUMBER : INTEGER).format(value);
}

export function formatPercent(value) {
  return value == null || !Number.isFinite(value) ? "Sem dados" : PERCENT.format(value);
}

export function formatDuration(value) {
  if (value == null || !Number.isFinite(value)) return "Sem dados";
  if (value < 60000) return `${NUMBER.format(value / 1000)} s`;
  const seconds = Math.round(value / 1000);
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  return `${INTEGER.format(Math.floor(seconds / 3600))} h ${Math.floor(seconds % 3600 / 60)} min`;
}

export function interestBand(value, maximum) {
  if (value == null || !Number.isFinite(value)) return -1;
  if (value === 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil(value / maximum * 4)));
}

export function interestMaximum(rows, metric) {
  return rows.reduce((maximum, row) => Math.max(maximum, row[metric] ?? 0), 0);
}

export function groupAcquisition(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.source)) groups.set(row.source, { source: row.source, visits: 0, exploring_visits: 0 });
    const group = groups.get(row.source);
    group.visits += row.visits;
    group.exploring_visits += row.exploring_visits;
  }
  return [...groups.values()].map(row => ({ ...row, exploration_rate: row.visits ? row.exploring_visits / row.visits : null }))
    .sort((a, b) => b.visits - a.visits || a.source.localeCompare(b.source));
}

export function placeHref(type, id) {
  const keys = { municipality: "municipio", state: "uf", landmark: "marco", platform: "plataforma" };
  return `../?analytics=off#${keys[type]}=${encodeURIComponent(id)}`;
}

export function sortMunicipalities(rows, metric) {
  return [...rows].sort((a, b) => (b[metric] ?? -1) - (a[metric] ?? -1) || a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id));
}

export function ringBounds(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings) for (const [x, y] of ring) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}

export function containsPoint(rings, x, y) {
  let inside = false;
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function escape(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function table(headers, rows, empty = "Ainda não há registros neste período.") {
  if (!rows.length) return `<p class="empty-small">${escape(empty)}</p>`;
  return `<table><thead><tr>${headers.map(header => `<th scope="col">${header}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((cell, index) => index === 0 ? `<th scope="row">${cell}</th>` : `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function normalized(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function rateNumber(value) {
  if (value == null) return "Sem dados";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(value);
}

function pathFor(rings) {
  const path = new Path2D();
  for (const ring of rings) {
    if (!ring.length) continue;
    path.moveTo(...ring[0]);
    for (let i = 1; i < ring.length; i++) path.lineTo(...ring[i]);
    path.closePath();
  }
  return path;
}

function mountDashboard() {
  const $ = id => document.getElementById(id);
  const canvas = $("interest-map"), context = canvas.getContext("2d");
  let summary = null, geometry = null, geometryLoading = false, municipalityById = new Map();
  let metric = "visits", rankingType = "municipality", page = 0, selectedId = null, hoveredId = null;
  let mapTransform = null, maximum = 0;
  const pageSize = 12;

  async function fetchJSON(url) {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      const error = new Error("request_failed");
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  function stateName(id) {
    return geometry?.states.get(id)?.abbr || id || "";
  }

  function municipalityName(row) {
    return `${row.name}${row.state_id ? ` · ${stateName(row.state_id)}` : ""}`;
  }

  function metricCard(label, value, note, featured = false) {
    return `<article class="metric-card${featured ? " featured" : ""}"><h2>${label}</h2><p class="metric-value${value === "Sem dados" ? " unavailable" : ""}">${value}</p><p class="metric-note">${note}</p></article>`;
  }

  function renderOverview() {
    const totals = summary.totals;
    $("metrics").innerHTML = [
      metricCard("Visitas", formatNumber(totals.visits), `${formatNumber(totals.page_views)} carregamentos de página`),
      metricCard("Navegadores observados", formatNumber(totals.browsers), "Identificadores anônimos por navegador"),
      metricCard("Visitas com 3 ou mais lugares", formatPercent(totals.exploration_rate), `${formatNumber(totals.exploring_visits)} de ${formatNumber(totals.visits)} visitas`, true),
      metricCard("Até o primeiro lugar", formatDuration(totals.first_place_p50_ms), `Mediana entre ${formatNumber(totals.opened_visits)} visitas com abertura; p95: ${formatDuration(totals.first_place_p95_ms)}`),
      metricCard("Tempo ativo", formatDuration(totals.active_ms), `Média de ${formatDuration(totals.avg_active_ms)} por visita`),
      metricCard("Retornos em outro dia", formatNumber(totals.returning_visits), `${formatPercent(totals.returning_visit_rate)} das visitas · ${formatNumber(totals.returning_browsers)} navegadores`),
    ].join("");
    $("activity-totals").innerHTML = `<span><strong>${formatNumber(totals.place_opens)}</strong> aberturas de lugares</span><span><strong>${formatNumber(totals.share_copies)}</strong> cópias de links</span><span><strong>${formatNumber(totals.avg_distinct_places, true)}</strong> lugares distintos por visita</span>`;
    $("empty-state").hidden = totals.visits !== 0;
    const start = new Date(summary.window.start), end = new Date(summary.window.end);
    $("window-label").textContent = `${FULL_DATE.format(start)} a ${FULL_DATE.format(end)} · UTC`;
    $("updated-label").textContent = `Atualizado às ${TIME.format(end)} UTC. O dia de hoje está parcial.`;
    $("coverage-label").textContent = summary.coverage.earliest_receipt
      ? `Primeiro registro disponível: ${FULL_DATE.format(new Date(summary.coverage.earliest_receipt))}. Histórico limitado a ${summary.coverage.retention_days} dias.`
      : `Histórico de até ${summary.coverage.retention_days} dias. Aguardando o primeiro registro.`;
  }

  function renderDaily() {
    const rows = summary.daily, peak = Math.max(1, ...rows.map(row => row.visits));
    const width = 720, height = 170, step = width / Math.max(1, rows.length);
    const bars = rows.map((row, index) => {
      const x = index * step + 1, barWidth = Math.max(1, step - 3);
      const visitsHeight = row.visits / peak * (height - 16), exploringHeight = row.exploring_visits / peak * (height - 16);
      return `<g><title>${escape(DATE.format(new Date(`${row.date}T00:00:00Z`)))}: ${formatNumber(row.visits)} visitas; ${formatNumber(row.exploring_visits)} com 3 ou mais lugares</title><rect class="daily-total" x="${x}" y="${height - visitsHeight}" width="${barWidth}" height="${visitsHeight}"/><rect class="daily-exploring" x="${x}" y="${height - exploringHeight}" width="${barWidth}" height="${exploringHeight}"/></g>`;
    }).join("");
    $("daily-chart").innerHTML = `<div class="chart-scale"><span>${formatNumber(peak === 1 && summary.totals.visits === 0 ? 0 : peak)} visitas</span><span>Hoje: parcial</span></div><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Visitas por dia em UTC. Os valores estão na tabela abaixo."><line x1="0" y1="${height}" x2="${width}" y2="${height}" class="chart-baseline"/>${bars}</svg><div class="chart-dates"><span>${rows.length ? DATE.format(new Date(`${rows[0].date}T00:00:00Z`)) : ""}</span><span>${rows.length ? DATE.format(new Date(`${rows.at(-1).date}T00:00:00Z`)) : ""}</span></div>`;
    $("daily-table").innerHTML = table(["Dia (UTC)", "Visitas", "Navegadores", "3+ lugares"], rows.map(row => [escape(DATE.format(new Date(`${row.date}T00:00:00Z`))), formatNumber(row.visits), formatNumber(row.browsers), `${formatNumber(row.exploring_visits)}<small>${formatPercent(row.exploration_rate)}</small>`]));
    const max = Math.max(1, ...summary.distinct_places.map(row => row.visits));
    $("places-distribution").innerHTML = summary.distinct_places.map(row => `<div class="distribution-row"><span>${escape(row.bucket === "0" ? "Nenhum" : row.bucket.replace("-", " a ").replace("+", " ou mais"))}</span><svg viewBox="0 0 180 12" aria-hidden="true" preserveAspectRatio="none"><rect class="distribution-track" width="180" height="12" rx="2"/><rect class="distribution-fill" width="${row.visits / max * 180}" height="12" rx="2"/></svg><strong>${formatNumber(row.visits)}</strong></div>`).join("");
  }

  function renderAcquisition() {
    const rows = groupAcquisition(summary.acquisition);
    $("acquisition-table").innerHTML = table(["Origem", "Visitas", "3+ lugares"], rows.map(row => [SOURCE_NAMES[row.source], formatNumber(row.visits), `${formatPercent(row.exploration_rate)}<small>${formatNumber(row.exploring_visits)} visitas</small>`]));
    $("acquisition-details").innerHTML = table(["Origem e marcação", "Visitas", "3+ lugares"], summary.acquisition.map(row => [
      `${SOURCE_NAMES[row.source]}<small>Referência: ${SOURCE_NAMES[row.referrer]}<br>UTM: ${SOURCE_NAMES[row.utm_source]} · Campanha: ${{ none: "Sem marcação", launch: "Lançamento", other: "Outra" }[row.campaign]}</small>`,
      `${formatNumber(row.visits)}<small>${formatNumber(row.browsers)} navegadores</small>`, formatPercent(row.exploration_rate),
    ]));
    $("place-sources").innerHTML = table(["Entrada", "Aberturas", "Visitas"], summary.place_sources.map(row => [PLACE_NAMES[row.source], formatNumber(row.opens), formatNumber(row.visits)]));
    $("lens-table").innerHTML = table(["Lente", "Trocas", "Visitas", "Aberturas"], summary.lenses.map(row => [LENS_NAMES[row.lens], formatNumber(row.changes), formatNumber(row.visits), formatNumber(row.place_opens)]));
    $("search-value").textContent = formatPercent(summary.search.no_result_rate);
    $("search-note").textContent = `${formatNumber(summary.search.no_result_evaluations)} de ${formatNumber(summary.search.evaluations)} buscas avaliadas`;
    $("search-buckets").innerHTML = table(["Resultados", "Buscas"], summary.search.result_buckets.map(row => [escape(row.bucket.replace("-", " a ").replace("+", " ou mais")), formatNumber(row.evaluations)]));
  }

  function renderRankings() {
    const rows = summary.popular_places.filter(row => row.place_type === rankingType);
    $("ranking-table").innerHTML = table(["Lugar", "Visitas", "Aberturas", "Cópias"], rows.map(row => [
      `<a href="${escape(placeHref(row.place_type, row.place_id))}">${escape(row.name)}</a>${row.state_id ? `<small>${escape(stateName(row.state_id))}</small>` : ""}`,
      `${formatNumber(row.visits)}<small>${formatNumber(row.browsers)} navegadores</small>`, formatNumber(row.opens), formatNumber(row.share_copies),
    ]), "Nenhuma abertura deste tipo de lugar no período.");
  }

  function renderPerformance() {
    $("performance-cards").innerHTML = summary.performance.map(row => `<article class="device-card"><h3>${DEVICE_NAMES[row.device]}</h3><p class="device-count">${formatNumber(row.visits)} visitas · ${formatNumber(row.navigation_pages)} páginas</p><dl><div><dt>Primeiro desenho · p50</dt><dd>${formatDuration(row.ready_p50_ms)}</dd></div><div><dt>Primeiro desenho · p95</dt><dd>${formatDuration(row.ready_p95_ms)}</dd></div><div><dt>Páginas prontas</dt><dd>${formatNumber(row.ready_pages)}</dd></div><div><dt>Páginas com falha</dt><dd>${formatNumber(row.load_error_pages)}<small>${formatPercent(row.load_error_rate)}</small></dd></div></dl><div class="drawing"><p>${formatNumber(row.sampled_visits)} visitas e ${formatNumber(row.sampled_pages)} páginas com quadros medidos</p>${table(["Desenho", "Média", "Lentos"], [
      ["Em movimento", row.motion.avg_draw_ms == null ? "Sem dados" : `${formatNumber(row.motion.avg_draw_ms, true)} ms`, `${formatPercent(row.motion.slow_rate)}<small>${formatNumber(row.motion.frames)} quadros</small>`],
      ["Parado", row.settled.avg_draw_ms == null ? "Sem dados" : `${formatNumber(row.settled.avg_draw_ms, true)} ms`, `${formatPercent(row.settled.slow_rate)}<small>${formatNumber(row.settled.frames)} quadros</small>`],
    ])}</div></article>`).join("");
    $("load-errors").innerHTML = table(["Recurso e falha", "Dispositivo", "Eventos", "Páginas"], summary.load_errors.map(row => [`${RESOURCE_NAMES[row.resource]}<small>${REASON_NAMES[row.reason]}</small>`, DEVICE_NAMES[row.device], formatNumber(row.events), formatNumber(row.pages)]), "Nenhuma falha de carregamento recebida no período.");
  }

  function renderMunicipalities() {
    maximum = interestMaximum(summary.municipalities, metric);
    const query = normalized($("municipality-search").value.trim());
    const rows = sortMunicipalities(summary.municipalities.filter(row => normalized(`${municipalityName(row)} ${row.id}`).includes(query)), metric);
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    page = Math.min(page, pages - 1);
    $("municipality-table").innerHTML = table(["Município", "Visitas", "Por 100 mil"], rows.slice(page * pageSize, (page + 1) * pageSize).map(row => [
      `<button class="city-button" type="button" data-city="${escape(row.id)}" aria-pressed="${row.id === selectedId}">${escape(municipalityName(row))}</button>`, formatNumber(row.visits), rateNumber(row.visits_per_100k),
    ]), "Nenhum município corresponde à busca.");
    $("municipality-count").textContent = `${formatNumber(rows.length)} municípios · Página ${formatNumber(page + 1)} de ${formatNumber(pages)}`;
    $("previous-cities").disabled = page === 0;
    $("next-cities").disabled = page >= pages - 1;
    $("map-unit").textContent = metric === "visits" ? "Visitas únicas por município" : "Visitas por 100 mil habitantes";
    $("population-note").textContent = `População: estimativa do IBGE de ${summary.coverage.population_year}. A taxa compara o interesse com a população residente; não indica onde os visitantes moram.`;
    const intervals = maximum > 0 ? [1, 2, 3, 4].map(band => `<span><i class="band-${band}"></i>&gt; ${rateNumber(maximum * (band - 1) / 4)} a ${rateNumber(maximum * band / 4)}</span>`).join("") : "";
    $("map-legend").innerHTML = `<span><i class="band-0"></i>0</span>${intervals}<span><i class="band-missing"></i>Sem dados</span>`;
    $("map-scale-note").textContent = maximum > 0 ? "Quatro intervalos iguais entre 0 e o maior valor do período." : "Nenhum valor positivo neste período. Zero e ausência de dados têm cores distintas.";
    drawMap();
    renderSelection(selectedId);
  }

  function renderSelection(id) {
    const row = municipalityById.get(id);
    if (!row) {
      $("map-selection").innerHTML = '<p class="selection-hint">Toque em um município no mapa ou escolha seu nome na tabela.</p>';
      return;
    }
    $("map-selection").innerHTML = `<div class="selection-heading"><h3>${escape(municipalityName(row))}</h3><a href="${escape(placeHref("municipality", row.id))}">Abrir no mapa ↗</a></div><dl class="selection-metrics"><div><dt>Visitas únicas</dt><dd>${formatNumber(row.visits)}</dd></div><div><dt>Por 100 mil habitantes</dt><dd>${rateNumber(row.visits_per_100k)}</dd></div><div><dt>Navegadores</dt><dd>${formatNumber(row.browsers)}</dd></div><div><dt>Aberturas</dt><dd>${formatNumber(row.opens)}</dd></div><div><dt>População · ${summary.coverage.population_year}</dt><dd>${formatNumber(row.population)}</dd></div></dl>`;
  }

  function drawMap() {
    if (!geometry || !summary || !context || canvas.clientWidth === 0) return;
    const width = canvas.clientWidth, height = canvas.clientHeight, ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const [x0, y0, x1, y1] = geometry.bounds;
    const scale = Math.min((width - 32) / (x1 - x0), (height - 32) / (y1 - y0));
    const dx = (width - (x1 - x0) * scale) / 2 - x0 * scale, dy = (height - (y1 - y0) * scale) / 2 - y0 * scale;
    mapTransform = { scale, dx, dy };
    context.translate(dx, dy);
    context.scale(scale, scale);
    context.lineWidth = 0.25 / scale;
    context.strokeStyle = "#142333";
    for (const item of geometry.municipalities) {
      const band = interestBand(municipalityById.get(item.id)?.[metric] ?? null, maximum);
      context.fillStyle = band < 0 ? MISSING_COLOR : COLORS[band];
      context.fill(item.path, "evenodd");
      context.stroke(item.path);
    }
    context.strokeStyle = "#a8b5aa";
    context.lineWidth = 0.65 / scale;
    for (const path of geometry.statePaths) context.stroke(path);
    for (const id of [selectedId, hoveredId]) {
      const item = geometry.byId.get(id);
      if (!item) continue;
      context.strokeStyle = "#fff3cf";
      context.lineWidth = 2 / scale;
      context.stroke(item.path);
    }
  }

  function hitMap(event) {
    if (!geometry || !mapTransform) return null;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left - mapTransform.dx) / mapTransform.scale;
    const y = (event.clientY - rect.top - mapTransform.dy) / mapTransform.scale;
    return geometry.municipalities.find(item => item.bounds && x >= item.bounds[0] && x <= item.bounds[2] && y >= item.bounds[1] && y <= item.bounds[3] && containsPoint(item.rings, x, y))?.id || null;
  }

  function selectCity(id) {
    selectedId = id;
    renderMunicipalities();
    const row = municipalityById.get(id);
    $("selection-status").textContent = row ? `${municipalityName(row)}: ${formatNumber(row.visits)} visitas únicas; ${rateNumber(row.visits_per_100k)} por 100 mil habitantes.` : "";
  }

  async function loadGeometry() {
    if (geometry || geometryLoading) return;
    geometryLoading = true;
    $("retry-map").hidden = true;
    $("map-status").hidden = false;
    $("map-status").textContent = "Carregando os limites municipais...";
    try {
      const [boundaries, states] = await Promise.all([fetchJSON("../data/boundaries.json"), fetchJSON("../data/states.json")]);
      const municipalities = Object.entries(boundaries.municipalities).map(([id, rings]) => ({ id, rings, bounds: ringBounds(rings), path: pathFor(rings) }));
      geometry = { municipalities, byId: new Map(municipalities.map(item => [item.id, item])), states: new Map(states.map(state => [state.id, state])), statePaths: Object.values(boundaries.states).map(pathFor), bounds: ringBounds(Object.values(boundaries.states).flat()) };
      $("map-status").hidden = true;
      if (summary) {
        renderMunicipalities();
        renderRankings();
      }
    } catch {
      $("map-status").textContent = "Não foi possível carregar os limites do mapa. Os valores continuam disponíveis na tabela.";
      $("retry-map").hidden = false;
    } finally {
      geometryLoading = false;
    }
  }

  async function loadSummary() {
    const days = document.querySelector('input[name="days"]:checked').value;
    for (const input of document.querySelectorAll('input[name="days"]')) input.disabled = true;
    $("refresh").disabled = true;
    $("error-state").hidden = true;
    $("dashboard").setAttribute("aria-busy", "true");
    $("load-status").textContent = "Buscando as métricas...";
    try {
      const result = await fetchJSON(`./api/summary?days=${days}`);
      if (result.schema !== "brasilciv-analytics-summary-1") throw new Error("invalid_summary");
      summary = result;
      municipalityById = new Map(summary.municipalities.map(row => [row.id, row]));
      page = 0;
      $("dashboard").hidden = false;
      renderOverview();
      renderDaily();
      renderAcquisition();
      renderRankings();
      renderPerformance();
      renderMunicipalities();
      $("load-status").textContent = `${formatNumber(summary.totals.visits)} visitas recebidas nos últimos ${days} dias. Painel atualizado.`;
      void loadGeometry();
    } catch (error) {
      $("dashboard").hidden = true;
      $("window-label").textContent = "Período indisponível";
      $("updated-label").textContent = "";
      $("error-state").hidden = false;
      $("error-message").textContent = error.status === 401
        ? "A autenticação expirou ou foi recusada. Recarregue a página e informe a credencial do painel."
        : error.status >= 500
          ? "O serviço de métricas está indisponível. Tente atualizar o painel em alguns instantes."
          : "Não foi possível receber as métricas. Confira a conexão e tente atualizar o painel.";
      $("load-status").textContent = "O painel não foi atualizado.";
    } finally {
      $("dashboard").setAttribute("aria-busy", "false");
      for (const input of document.querySelectorAll('input[name="days"]')) input.disabled = false;
      $("refresh").disabled = false;
    }
  }

  document.querySelectorAll('input[name="days"]').forEach(input => input.addEventListener("change", loadSummary));
  $("refresh").addEventListener("click", loadSummary);
  $("retry-summary").addEventListener("click", loadSummary);
  $("retry-map").addEventListener("click", loadGeometry);
  document.querySelectorAll('input[name="map-metric"]').forEach(input => input.addEventListener("change", () => {
    metric = input.value;
    page = 0;
    if (summary) renderMunicipalities();
  }));
  const rankingTabs = [...document.querySelectorAll("[data-ranking]")];
  rankingTabs.forEach((button, index) => {
    button.addEventListener("click", () => {
      rankingType = button.dataset.ranking;
      for (const tab of rankingTabs) {
        tab.setAttribute("aria-selected", String(tab === button));
        tab.tabIndex = tab === button ? 0 : -1;
      }
      $("ranking-table").setAttribute("aria-labelledby", button.id);
      if (summary) renderRankings();
    });
    button.addEventListener("keydown", event => {
      const next = event.key === "ArrowRight" ? (index + 1) % rankingTabs.length : event.key === "ArrowLeft" ? (index + rankingTabs.length - 1) % rankingTabs.length : event.key === "Home" ? 0 : event.key === "End" ? rankingTabs.length - 1 : null;
      if (next == null) return;
      event.preventDefault();
      rankingTabs[next].focus();
      rankingTabs[next].click();
    });
  });
  $("municipality-search").addEventListener("input", () => { page = 0; if (summary) renderMunicipalities(); });
  $("previous-cities").addEventListener("click", () => { page--; renderMunicipalities(); });
  $("next-cities").addEventListener("click", () => { page++; renderMunicipalities(); });
  $("municipality-table").addEventListener("click", event => {
    const button = event.target.closest("[data-city]");
    if (!button) return;
    const id = button.dataset.city;
    selectCity(id);
    $("municipality-table").querySelector(`[data-city="${CSS.escape(id)}"]`)?.focus();
  });
  canvas.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    const id = hitMap(event);
    if (id === hoveredId) return;
    hoveredId = id;
    canvas.classList.toggle("over-city", Boolean(id));
    renderSelection(id || selectedId);
    drawMap();
  });
  canvas.addEventListener("pointerleave", () => { hoveredId = null; renderSelection(selectedId); drawMap(); });
  canvas.addEventListener("click", event => { const id = hitMap(event); if (id) selectCity(id); });
  new ResizeObserver(drawMap).observe(canvas);
  void loadSummary();
}

if (typeof document !== "undefined") mountDashboard();
