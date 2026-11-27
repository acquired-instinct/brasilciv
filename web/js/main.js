import { formatMetric, formatPercent, formatDate, formatTerrainNote, formatCoverConflicts, formatCoordinates, hasValue, UNAVAILABLE } from "./format.js";
import { createPlaces, searchPlaces, parseHash, buildHash, getComparison, getViewportInsets, LENSES } from "./app/model.js";
import { fetchMapJSON, loadMapData } from "./app/data.js";

const $ = id => document.getElementById(id);
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const lensNames = { base: "Território", population: "População", gdp: "PIB", density: "Densidade" };
let data, map, places = [], selection = null, lens = "base", labels = true;
let results = [], activeResult = -1, introDismissed = false, sharedPlace = null;
const metricsStartedAt = Date.now();
let analytics = null, firstDrawAt = null, pendingDeepLink = null, metricsResolved = false, pageEnded = false;
const pendingLoadErrors = new Map();

// Collection loads independently: blocking its module cannot prevent the map.
import("./app/analytics.js").then(({ createAnalytics }) => {
  if (pageEnded) return;
  analytics = createAnalytics(globalThis, { startedAt: metricsStartedAt });
  analytics.setPlaces(places);
  analytics.setFrameListener(observer => { map?.setFrameObserver(observer); updateMetricsControl(); });
  if (firstDrawAt !== null) analytics.loadReady(firstDrawAt);
  if (pendingDeepLink) analytics.placeOpen(pendingDeepLink.place, "deep_link", pendingDeepLink.lens, pendingDeepLink.time);
  for (const [resource, reason] of pendingLoadErrors.values()) analytics.loadError(resource, reason);
}).catch(() => {}).finally(() => {
  metricsResolved = true; pendingDeepLink = null; pendingLoadErrors.clear(); updateMetricsControl();
});

function loadError(resource, reason) {
  if (analytics) analytics.loadError(resource, reason);
  else if (!metricsResolved && pendingLoadErrors.size < 36) pendingLoadErrors.set(resource + ":" + reason, [resource, reason]);
}

function mapReady() {
  firstDrawAt ??= Date.now();
  analytics?.loadReady(firstDrawAt);
}

function updateMetricsControl() {
  const control = $("metrics-optout"), status = $("metrics-status");
  if (!control || !status) return;
  control.checked = !!analytics?.enabled;
  control.disabled = !analytics || analytics.preferenceLocked;
  status.textContent = !metricsResolved ? "Verificando preferência de métricas." : !analytics ? "Métricas indisponíveis nesta página." : analytics.enabled ? "Métricas ativadas neste navegador." : analytics.preferenceLocked ? "Métricas desativadas pela preferência de privacidade do navegador ou pelo link." : "Métricas desativadas neste navegador.";
}

function announce(message) {
  $("announcement").textContent = message;
}

function sourceFor(key) {
  return data.sources.find(source => source.id === data.metrics[key].sourceId);
}

function sourceLink(key) {
  const source = sourceFor(key);
  const fileNames = { population: "population_2026.json", censusPopulation: "census_2022.json", gdp: "gdp_2023.json", area: "census_2022.json", density: "census_2022.json" };
  const file = source?.files?.find(item => item.path === fileNames[key]);
  const tableNames = { population: "Tabela 6579", censusPopulation: "Censo 2022 · Tabela 4714", gdp: "Tabela 5938", area: "Censo 2022 · Tabela 4714", density: "Censo 2022 · Tabela 4714" };
  return source ? `<a href="${escape(file?.url ?? source.url)}" target="_blank" rel="noopener noreferrer">${escape(source.publisher)} · ${escape(file ? tableNames[key] : source.title)}</a>` : UNAVAILABLE;
}

function renderNational() {
  $("national-yields").innerHTML = [
    ["population", "♟", "População"], ["gdp", "◈", "PIB"]
  ].map(([key, icon, label]) => `<button class="yield" data-national="${key}" title="${escape(label)}: ${escape(formatMetric(data.totals[key], key))}. ${escape(data.metrics[key].year)}. Abrir definição e fonte.">
    <span class="yield-icon" aria-hidden="true">${icon}</span>
    <span class="yield-value">${escape(formatMetric(data.totals[key], key, { short: true }))}</span>
    <span class="yield-label">${key === "population" ? `<span class="yield-kind">${label} · </span>${escape(data.metrics[key].unit)}` : label} · ${escape(data.metrics[key].year)}</span>
  </button>`).join("");
}

function renderPlace() {
  const panel = $("place-panel");
  panel.hidden = !selection;
  document.body.classList.toggle("has-selection", !!selection);
  $("intro").hidden = !!selection || introDismissed;
  if (!selection) return;
  if (selection.type === "landmark" || selection.type === "platform") { renderSite(); return; }
  const city = selection.type === "municipality";
  const place = (city ? data.municipalities : data.states).find(item => item.id === selection.id);
  const state = city ? data.states.find(item => item.id === place.stateId) : place;
  const kind = city ? (place.id === "5300108" ? "Unidade estatística do DF" : place.id === "2605459" ? "Distrito estadual" : place.capital ? "Capital · Município" : "Município") : (place.id === "53" ? "Distrito Federal" : "Unidade da federação");
  const keys = ["population", "gdp", "density", "area"];
  panel.innerHTML = `<div class="place-header"><div class="place-titles">
    <p class="eyebrow">${kind}</p><h2 tabindex="-1" id="place-title">${escape(place.name)}</h2>
    <p class="place-subtitle">${city ? `${escape(state.name)} (${escape(state.abbr)}) · ` : ""}${escape(state.region)}</p>
    </div><button class="close-button" data-place-close aria-label="Fechar ficha de ${escape(place.name)}">×</button></div>
    <p class="place-code">Código IBGE ${escape(place.id)}${city ? ` · <button class="text-button" data-state="${escape(state.id)}">Ver ${escape(state.abbr)}</button>` : ""}</p>
    <dl class="metrics">${keys.map(key => {
      const metric = data.metrics[key];
      return `<div class="metric"><dt><span>${escape(metric.label)}</span><span>${escape(metric.year)}</span></dt>
        <dd class="${hasValue(place[key]) ? "" : "unavailable"}">${escape(formatMetric(place[key], key))}${key === "population" && hasValue(place[key]) ? ` <small class="metric-unit">${escape(metric.unit)}</small>` : ""}</dd>
        <span class="metric-source">${sourceLink(key)}</span></div>`;
    }).join("")}</dl>
    <section class="comparison"><h3>Posição no Brasil</h3>${["population", "gdp"].map(key => {
      const comparison = getComparison(place, city ? data.municipalities : data.states, key, data.totals[key]);
      if (!comparison) return `<p>${escape(data.metrics[key].label)} · ${escape(data.metrics[key].year)}: ${UNAVAILABLE}.</p>`;
      return `<p>${escape(data.metrics[key].label)} · ${escape(data.metrics[key].year)}: <span class="rank-number">${comparison.rank}º</span> entre ${formatMetric(comparison.count, "population")} ${city ? "municípios" : "UFs"} com dados.${comparison.share === null ? "" : ` Participação no total nacional: <span class="rank-number">${formatPercent(comparison.share)}</span>.`}</p>`;
    }).join("")}<p>O ranking compara o mesmo indicador e ano. A densidade usa os dados do Censo ${escape(data.metrics.density.year)}.</p>${place.id === "5300108" ? "<p>Brasília é a unidade estatística usada pelo IBGE para o Distrito Federal.</p>" : place.id === "2605459" ? "<p>Fernando de Noronha é um distrito estadual de Pernambuco. O IBGE o inclui nesta base municipal.</p>" : ""}</section>
    ${city && data.sites ? `<section class="municipal-landmarks"><h3>Marcos do município</h3>${data.sites.landmarks.filter(site => site.municipalityId === place.id).map(site => `<button class="site-row" data-landmark="${escape(site.id)}"><span>${escape(site.name)}</span><span>Ver no mapa ↗</span></button>`).join("") || "<p>Marcos ainda não cadastrados.</p>"}<p>A coleção é uma seleção editorial. Consulte as fontes no Almanaque.</p></section>` : ""}
    <div class="place-actions"><button class="text-button" data-share>Compartilhar lugar ↗</button><button class="text-button" data-almanac>Fontes e limites</button></div>`;
  announce(`Ficha de ${place.name}. ${city ? state.abbr + ". " : ""}População: ${formatMetric(place.population, "population")}, referência ${data.metrics.population.year}.`);
}

function selectedRecord() {
  if (!selection) return null;
  const lists = { municipality: data.municipalities, state: data.states, landmark: data.sites?.landmarks, platform: data.sites?.platforms };
  return lists[selection.type]?.find(item => item.id === selection.id);
}

function renderSite() {
  const site = selectedRecord();
  const platform = selection.type === "platform";
  const city = !platform && data.municipalities.find(item => item.id === site.municipalityId);
  const state = city && data.states.find(item => item.id === city.stateId);
  const source = data.sources.find(item => item.id === site.sourceId);
  $("place-panel").innerHTML = `<div class="place-header"><div class="place-titles"><p class="eyebrow">${platform ? "Instalação cadastrada na ANP" : "Marco do município"}</p><h2 tabindex="-1" id="place-title">${escape(site.name)}</h2><p class="place-subtitle">${platform ? escape(site.installationType) : `${escape(city.name)}, ${escape(state.abbr)}`}</p></div><button class="close-button" data-place-close aria-label="Fechar ficha de ${escape(site.name)}">×</button></div>
    <p class="place-code">${platform ? "Código ANP " + escape(site.id.slice(4)) : "Identificador " + escape(site.id)}</p>
    <dl class="metrics site-metrics"><div class="metric"><dt>Latitude e longitude da fonte</dt><dd>${escape(formatCoordinates(site.lon, site.lat))}</dd></div>
    ${platform ? `<div class="metric"><dt>Início da vigência cadastral</dt><dd>${escape(formatDate(site.validFrom))}</dd></div>` : `<div class="metric"><dt>Município</dt><dd><button class="text-button" data-municipality="${escape(city.id)}">${escape(city.name)} · ${escape(state.abbr)} ↗</button></dd></div>`}
    <div class="metric"><dt>Referência do catálogo</dt><dd>${escape(formatDate(data.sites.asOf))}</dd></div></dl>
    <section class="site-context"><h3>Fonte e limites</h3><p><a href="${escape(site.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escape(source?.publisher ?? site.sourceId)} · Ver registro de origem ↗</a></p>
    ${platform ? `<p>${escape(site.operatingStatus ?? "Situação operacional não informada no cadastro")}.</p><p>A posição é cadastral. Embarcações podem mudar de local. O cadastro não informa vínculo municipal.</p><p>A data de vigência não comprova operação atual. A ficha preserva o tipo publicado pela ANP.</p>` : `<p>Nome na fonte: ${escape(site.sourceName)}.</p><p>A coleção contém ${data.sites.landmarks.length} marcos selecionados. O desenho tem tamanho simbólico e conserva a posição publicada.</p>`}</section>
    <div class="place-actions"><button class="text-button" data-share>Compartilhar lugar ↗</button><button class="text-button" data-almanac>Fontes e limites</button></div>`;
  announce(`Ficha de ${site.name}. ${platform ? "Instalação cadastrada na ANP. Situação operacional não informada no cadastro." : `Marco de ${city.name}, ${state.abbr}.`}`);
}

function renderLegend(legend) {
  $("legend").hidden = !legend;
  if (!legend) return;
  const metric = data.metrics[lens];
  const colors = legend.colors.filter(color => /^#[0-9a-f]{3,8}$/i.test(color));
  $("legend").innerHTML = `<h2>${escape(metric.label)} · ${escape(metric.year)}</h2>
    <div class="legend-ramp" style="background:linear-gradient(90deg,${colors.join(",")})"></div>
    <div class="legend-range"><span>${escape(formatMetric(legend.minimum, lens, { short: true }))}</span><span>${escape(formatMetric(legend.maximum, lens, { short: true }))}</span></div>
    <p class="legend-caption">Escala logarítmica · valores municipais em ${escape(metric.unit)}</p>
    <div class="no-data"><i aria-hidden="true"></i>${UNAVAILABLE}</div>`;
}

function updateHash() {
  history.replaceState(null, "", location.pathname + location.search + buildHash(selection, lens));
}

function setLens(next, writeHash = true, fromUser = false) {
  const previous = lens;
  lens = LENSES.includes(next) ? next : "base";
  renderLegend(map.setLens(lens));
  document.querySelectorAll("[data-lens]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.lens === lens)));
  if (writeHash) updateHash();
  if (fromUser && lens !== previous) analytics?.lensChange(lens);
}

function updateViewportInsets() {
  if (!map) return;
  const panel = $("place-panel");
  map.setViewportInsets(getViewportInsets($("map").getBoundingClientRect(), panel.hidden ? null : panel.getBoundingClientRect()));
}

function select(next, { focus = true, writeHash = true, fromMap = false, source = null } = {}) {
  selection = next;
  renderPlace();
  $("place-panel").scrollTop = 0;
  updateViewportInsets();
  if (!fromMap) {
    if (!next) map.clearSelection();
    else if (next.type === "municipality") map.selectMunicipality(next.id, { focus });
    else if (next.type === "state") map.selectState(next.id, { focus });
    else if (next.type === "landmark") map.selectLandmark(next.id, { focus });
    else map.selectPlatform(next.id, { focus });
  }
  if (writeHash) updateHash();
  if (next && source) {
    if (analytics) analytics.placeOpen(next, source, lens);
    else if (source === "deep_link" && !metricsResolved && !pendingDeepLink) pendingDeepLink = { place: { type: next.type, id: next.id }, lens, time: Date.now() };
  }
}

function restoreHash() {
  if (!map) return;
  const restored = parseHash(location.hash, data.municipalities, data.states, data.sites);
  const changed = restored.selection?.id !== selection?.id || restored.selection?.type !== selection?.type;
  setLens(restored.lens, false);
  select(restored.selection, { writeHash: false, source: changed ? "deep_link" : null });
}

function closeSearch() {
  $("search-results").hidden = true;
  $("search-input").setAttribute("aria-expanded", "false");
  $("search-input").removeAttribute("aria-activedescendant");
  activeResult = -1;
}

function highlightResult() {
  document.querySelectorAll(".search-result").forEach((button, index) => button.setAttribute("aria-selected", String(index === activeResult)));
  if (activeResult >= 0) {
    $("search-input").setAttribute("aria-activedescendant", "result-" + activeResult);
    $("result-" + activeResult)?.scrollIntoView({ block: "nearest" });
  }
}

function renderSearch() {
  results = searchPlaces(places, $("search-input").value);
  analytics?.search($("search-input").value, results.length);
  const visible = !!$("search-input").value.trim();
  $("search-results").hidden = !visible;
  $("search-input").setAttribute("aria-expanded", String(visible));
  activeResult = -1;
  $("search-input").removeAttribute("aria-activedescendant");
  $("search-results").innerHTML = results.length ? results.map((place, index) => `<button id="result-${index}" class="search-result" role="option" aria-selected="false" tabindex="-1" data-result="${index}">
    <span class="result-name">${escape(place.label)}</span><span class="result-detail">${escape(place.detail)} · ${place.type === "state" || place.type === "municipality" ? "IBGE" : "Registro"} ${escape(place.id)}</span></button>`).join("") : `<p class="search-empty">Nenhum lugar encontrado. Tente outro nome ou código IBGE.</p>`;
  if (visible) announce(`${results.length} ${results.length === 1 ? "lugar encontrado" : "lugares encontrados"}. Use as setas para escolher.`);
}

function chooseResult(index) {
  const place = results[index];
  if (!place) return;
  select({ type: place.type, id: place.id }, { source: "search" });
  closeSearch();
  $("search-input").value = "";
  $("search-input").blur();
  $("place-title").focus({ preventScroll: true });
}

function openDialog(id) {
  closeSearch();
  if (!$(id).open) $(id).showModal();
}

function openShare() {
  sharedPlace = selection ? { ...selection } : null;
  $("share-url").value = location.origin + location.pathname + location.hash;
  $("copy-status").textContent = "";
  const place = selectedRecord();
  $("share-description").textContent = place ? `O link abre ${place.name} com a lente ${lensNames[lens].toLocaleLowerCase("pt-BR")}.` : "O link abre o Brasil com a lente escolhida.";
  openDialog("share");
}

function renderAlmanac() {
  const physical = data.physicalGeography;
  const sites = data.sites;
  $("almanac-content").innerHTML = `<p>O Brasilciv mostra as unidades da federação e os municípios do cadastro do IBGE em um mapa de estratégia. Cada ficha identifica o ano e a fonte de seus números.</p><p id="biome-disclosure">${physical ? `A cobertura observada tem referência ${escape(physical.cover.year)}. Biomas naturais e cobertura atual do solo têm definições próprias.` : "Biomas naturais; não representam a cobertura atual do solo."}</p>
    <section><h3>Indicadores e anos</h3>${Object.entries(data.metrics).map(([key, metric]) => `<div id="definition-${key}"><h4>${escape(metric.label)} · ${escape(metric.year)}</h4><p>${escape(key === "gdp" ? "O PIB a preços correntes mede a produção econômica. A fonte publica valores em mil reais; as fichas e lentes mostram esses valores em reais." : metric.description)}</p><p>Unidade: ${escape(metric.unit)}. Fonte: ${sourceLink(key)}.</p></div>`).join("")}</section>
    <section><h3>Leitura do mapa</h3><p>Os hexágonos compõem o desenho do território. Os contornos estaduais e municipais definem a seleção. Os símbolos de cidade marcam as sedes municipais.</p><p>As lentes mostram valores municipais com uma escala logarítmica, para tornar visíveis diferenças entre lugares de tamanhos distintos. A legenda mostra os extremos de cada indicador. A cor cinza identifica ${UNAVAILABLE.toLocaleLowerCase("pt-BR")}.</p><p>${escape(formatTerrainNote(data.world.terrainNote))}</p></section>
    <section><h3>Limites e cobertura</h3><p>População, PIB e densidade têm anos de referência próprios. O PIB mede a produção econômica em reais correntes do seu ano. A comparação entre lugares usa o mesmo indicador e ano.</p><p>Os rankings incluem apenas registros com dados e preservam empates. Municípios criados depois do ano de um indicador podem ter valores ausentes. O IBGE usa Brasília como unidade estatística do Distrito Federal e inclui o Distrito Estadual de Fernando de Noronha na base municipal.</p><p>${escape(typeof data.geography.limitations === "string" ? data.geography.limitations : (data.geography.limitations || []).join(" "))}</p><p>Cadastro: ${escape(data.geography.registry?.version)}.</p><p>Malhas: ${escape(data.geography.boundaries?.version)}. ${escape(data.geography.boundaries?.notes)}</p><p>Sedes: ${escape(data.geography.seats?.version)}. ${escape(data.geography.seats?.notes)}</p></section>
    ${physical ? `<section><h3>Cobertura, relevo e água</h3><p>A ESA WorldCover informa a cobertura de ${escape(physical.cover.year)}, com resolução de origem de ${escape(physical.cover.sourceResolutionM)} m. O mapa usa imagens generalizadas a ${escape(physical.cover.displayResolutionM)} m. As amostras para o desenho não são estatísticas oficiais de área.</p>${physical.cover.conflicts?.length ? `<p>${escape(formatCoverConflicts(physical.cover.conflicts))}</p>` : ""}<p>A classe arbórea inclui plantações. Solo exposto não determina a presença de dunas. Cobertura desconhecida permanece sem símbolos de vegetação.</p><p>Água sazonal usa desenho próprio e preserva a cobertura. O mapa não informa a estação ou o nível da água de hoje. Regime ausente permanece desconhecido. Rios mantêm a geometria da fonte e têm largura simbólica.</p><p>O Copernicus GLO-30 é um modelo de superfície; árvores e construções podem afetar a elevação. As fontes abaixo identificam a edição e a resolução usada.</p><h4>Crédito do relevo derivado</h4><blockquote class="license-notice" lang="en">produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.</blockquote><p>As organizações responsáveis pelo programa Copernicus, por lei ou delegação, não assumem responsabilidade pelo uso do Copernicus WorldDEM-30.</p><h4>Crédito da cobertura do solo</h4><blockquote class="license-notice" lang="en">© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium</blockquote><p>Licença: <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>. Referência: <a href="https://doi.org/10.5281/zenodo.7254221" target="_blank" rel="noopener noreferrer">ESA WorldCover 2021 v200 (DOI)</a>.</p></section>` : ""}
    ${sites ? `<section><h3>Marcos e instalações no mar</h3><p>${escape(sites.selectionRule)} A coleção contém ${sites.landmarks.length} marcos. Cada desenho próprio conserva sua coordenada publicada e tem tamanho simbólico.</p><p>O cadastro da ANP tem ${sites.platforms.length} instalações disponíveis no mapa, com referência em ${escape(formatDate(sites.asOf))}. A situação operacional não é informada pela camada. A posição cadastral não equivale a rastreamento de embarcações.</p><p>A data de vigência foi comparada à data fixa do catálogo. ${sites.excludedFuturePlatforms.length} registros futuros ficaram fora da camada corrente.</p>${sites.excludedFuturePlatforms.map(site => `<p>${escape(site.name)} · Código ${escape(site.id.slice(4))} · Vigência ${escape(formatDate(site.validFrom))}</p>`).join("")}<p>Os nomes de embarcações não definem vínculos municipais. A ficha omite quantidades de processamento sem unidade publicada.</p></section>` : ""}
    <section><h3>Métricas de uso</h3><p>O Brasilciv registra visitas e lugares abertos para entender o uso do mapa. As métricas usam identificadores aleatórios de navegador e visita. O texto das buscas fica no navegador. Os registros permanecem por até 90 dias.</p><label><input id="metrics-optout" type="checkbox"> Permitir métricas de uso neste navegador</label><p id="metrics-status" role="status"></p></section>
    <section><h3>Fontes públicas</h3>${data.sources.map(source => `<div class="source-entry"><h4><a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${escape(source.title)}</a></h4><p>${escape(source.publisher)} · Referência: ${escape(source.vintage)}</p><p>${escape(source.notes)}</p><p>Licença: ${escape(source.license)}</p>${source.files?.length ? `<details><summary>Arquivos usados (${source.files.length})</summary>${source.files.map(file => `<p><a href="${escape(file.url)}" target="_blank" rel="noopener noreferrer">${escape(file.path ?? "Arquivo de origem")}</a> · ${escape(formatDate(file.retrieved ?? file.downloadedAt ?? file.date))}<br>Identificador SHA-256: ${escape(file.sha256 ?? file.checksum)}</p>`).join("")}</details>` : ""}</div>`).join("")}</section>
    <p>Dados preparados em ${escape(formatDate(data.generatedAt))}. O código do Brasilciv reaproveita módulos do usaciv sob licença MIT.</p>`;
  updateMetricsControl();
}

async function start() {
  $("retry-button").hidden = true;
  $("loading-title").textContent = "Preparando o mapa do Brasil";
  $("loading-text").textContent = "Carregando territórios e indicadores do IBGE.";
  $("loading").hidden = false;
  $("map").setAttribute("aria-busy", "true");
  $("share-button").disabled = $("almanac-button").disabled = true;
  try {
    const loaded = await loadMapData(name => fetchMapJSON(name, loadError), async (url, resource) => {
      let reason = "network";
      try {
        const response = await fetch(url);
        reason = "http";
        if (!response.ok) throw new Error(`Imagem de cobertura indisponível: ${response.status}`);
        reason = "decode";
        return await createImageBitmap(await response.blob());
      } catch (error) { loadError(resource, reason); throw error; }
    }, loadError);
    const { municipalities, states, world, boundaries } = loaded;
    const { createMap } = await import("./map.js");
    data = loaded;
    places = createPlaces(municipalities, states, data.sites);
    analytics?.setPlaces(places);
    map?.destroy();
    let resolveFrame, rejectFrame;
    const firstFrame = new Promise((resolve, reject) => { resolveFrame = resolve; rejectFrame = reject; });
    map = createMap($("map"), { world, municipalities, states, boundaries, geography: data.physicalGeography, sites: data.sites, coverOverview: data.coverOverview, loadCoverTile: data.loadCoverTile, loadPhysicalTile: data.loadPhysicalTile, onSelect: next => select(next, { fromMap: true, source: "map" }), onReady: () => { resolveFrame(); mapReady(); }, onError: rejectFrame, onFrame: analytics?.frameObserver });
    renderNational();
    renderAlmanac();
    restoreHash();
    await firstFrame;
    $("intro").querySelector(".eyebrow").textContent = `${states.length} UFs · ${formatMetric(municipalities.length, "population")} registros municipais`;
    $("map-note").textContent = data.physicalGeography ? `Cobertura observada ${data.physicalGeography.cover.year}. Fontes e limites no Almanaque.` : "Biomas naturais; não representam a cobertura atual do solo. Fontes no Almanaque.";
    $("map-note").hidden = false;
    $("search-input").disabled = false;
    $("share-button").disabled = $("almanac-button").disabled = false;
    $("loading").hidden = true;
    announce("Mapa do Brasil carregado. Pesquise um município ou estado para abrir sua ficha.");
  } catch (error) {
    console.error(error);
    $("loading-title").textContent = "O mapa não carregou";
    $("loading-text").textContent = "Não foi possível abrir os arquivos do mapa. Verifique sua conexão e tente novamente.";
    $("retry-button").hidden = false;
  } finally {
    $("map").setAttribute("aria-busy", "false");
  }
}

$("retry-button").addEventListener("click", start);
$("search-input").addEventListener("input", renderSearch);
$("search-input").addEventListener("focus", () => { if (data) renderSearch(); });
$("search-input").addEventListener("keydown", event => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!results.length) return;
    event.preventDefault();
    activeResult = (activeResult + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
    highlightResult();
  } else if (event.key === "Enter") {
    event.preventDefault();
    chooseResult(activeResult < 0 ? 0 : activeResult);
  } else if (event.key === "Escape") {
    event.stopPropagation();
    closeSearch();
    $("search-input").blur();
    $("map").focus();
  }
});
$("search-results").addEventListener("click", event => {
  const result = event.target.closest("[data-result]");
  if (result) chooseResult(Number(result.dataset.result));
});
$("lens-dock").addEventListener("click", event => {
  const button = event.target.closest("[data-lens]");
  if (map && button) setLens(button.dataset.lens, true, true);
});
$("place-panel").addEventListener("click", event => {
  if (event.target.closest("[data-place-close]")) { select(null); $("map").focus(); }
  if (event.target.closest("[data-share]")) openShare();
  if (event.target.closest("[data-almanac]")) openDialog("almanac");
  const stateButton = event.target.closest("[data-state]");
  if (stateButton) select({ type: "state", id: stateButton.dataset.state }, { source: "panel" });
  const municipalButton = event.target.closest("[data-municipality]");
  if (municipalButton) select({ type: "municipality", id: municipalButton.dataset.municipality }, { source: "panel" });
  const landmarkButton = event.target.closest("[data-landmark]");
  if (landmarkButton) select({ type: "landmark", id: landmarkButton.dataset.landmark }, { source: "panel" });
});
$("national-yields").addEventListener("click", event => {
  const button = event.target.closest("[data-national]");
  if (!button) return;
  openDialog("almanac");
  $("definition-" + button.dataset.national).scrollIntoView({ block: "start" });
});
$("intro-close").addEventListener("click", () => { introDismissed = true; $("intro").hidden = true; });
$("explore-button").addEventListener("click", () => $("search-input").focus());
$("brand").addEventListener("click", () => { if (map) { select(null); map.resetView(); } });
$("zoom-in").addEventListener("click", () => map?.zoomBy(1.4));
$("zoom-out").addEventListener("click", () => map?.zoomBy(1 / 1.4));
$("reset-view").addEventListener("click", () => map?.resetView());
$("labels-button").addEventListener("click", () => {
  if (!map) return;
  labels = !labels;
  map.setLabels(labels);
  $("labels-button").setAttribute("aria-pressed", String(labels));
});
$("help-button").addEventListener("click", () => openDialog("help"));
$("almanac-button").addEventListener("click", () => openDialog("almanac"));
$("share-button").addEventListener("click", openShare);
$("copy-link").addEventListener("click", async () => {
  const copiedPlace = sharedPlace;
  try {
    await navigator.clipboard.writeText($("share-url").value);
    $("copy-status").textContent = "Link copiado.";
    analytics?.shareCopy(copiedPlace);
  } catch {
    $("share-url").focus();
    $("share-url").select();
    $("copy-status").textContent = "Selecione e copie o link acima.";
  }
});
$("almanac-content").addEventListener("change", event => {
  if (event.target.id !== "metrics-optout" || !analytics) return;
  analytics.setOptOut(!event.target.checked);
  if (event.target.checked) location.reload();
  else updateMetricsControl();
});
document.querySelectorAll("dialog").forEach(dialog => {
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } });
});
document.addEventListener("click", event => { if (!event.target.closest(".search")) closeSearch(); });
document.addEventListener("keydown", event => {
  if (document.querySelector("dialog[open]")) return;
  const typing = event.target instanceof HTMLElement && (event.target.matches("input, textarea") || event.target.isContentEditable);
  if ((event.key === "/" && !typing) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")) {
    event.preventDefault();
    $("search-input").focus();
    return;
  }
  if (typing || !map) return;
  if (event.key === "Escape") { closeSearch(); select(null); }
  else if (event.key === "+" || event.key === "=") { event.preventDefault(); map.zoomBy(1.4); }
  else if (event.key === "-" || event.key === "_") { event.preventDefault(); map.zoomBy(1 / 1.4); }
  else if (event.key === "0") map.resetView();
  else if (event.key.toLowerCase() === "n") $("labels-button").click();
  else if (event.key === "?") openDialog("help");
  else if (event.target === $("map") && event.key.startsWith("Arrow")) {
    event.preventDefault();
    const view = map.getView();
    const shift = 80 / view.scale;
    map.setView({ ...view, x: view.x + (event.key === "ArrowRight" ? shift : event.key === "ArrowLeft" ? -shift : 0), y: view.y + (event.key === "ArrowDown" ? shift : event.key === "ArrowUp" ? -shift : 0) });
  }
});
window.addEventListener("hashchange", restoreHash);
window.addEventListener("resize", () => { map?.resize(); updateViewportInsets(); });
window.addEventListener("pagehide", event => { if (!event.persisted) { pageEnded = true; map?.destroy(); } });
start();
