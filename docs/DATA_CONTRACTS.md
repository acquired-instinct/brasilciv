# Contratos do mapa brasileiro

Contrato `brasilciv-1`, para a primeira entrega navegável. JSON contém texto em português. Códigos territoriais são strings. Valores ausentes são `null`, nunca zero ou `NaN`. Coordenadas `x` e `y` usam quilômetros da projeção, com origem superior esquerda e `y` para baixo.

## Arquivos

`web/data/meta.json` contém `schema`, `generatedAt`, `geography`, `metrics`, `sources` e `totals`. `geography` registra as versões do cadastro, das malhas e das sedes, com contagens e limitações. `metrics` usa chaves `population`, `gdp`, `area`, `density` e `censusPopulation`. Cada entrada tem `label`, `year`, `unit`, `sourceId` e `description`. `sources` é uma lista de `{id,title,publisher,url,vintage,license,notes,files}`. Cada arquivo de origem registra URL, checksum e data. `totals` contém as mesmas métricas quando uma agregação válida existe.

`web/data/municipalities.json` é uma lista em ordem crescente de `id`. Cada registro tem:

```json
{
  "id": "3550308", "stateId": "35", "name": "São Paulo",
  "lon": -46.6333, "lat": -23.5505,
  "x": 0, "y": 0, "cell": 0, "capital": true,
  "population": null, "censusPopulation": null, "gdp": null,
  "area": null, "density": null
}
```

O exemplo define tipos; os valores reais vêm do pipeline. `lon` e `lat` são coordenadas verificadas da sede, nunca centroides. `capital` identifica capitais de UF. PIB usa reais, área usa km² e densidade usa habitantes/km². A densidade inicial é a publicada no Censo 2022, sem dividir a população atual por uma área histórica.

`web/data/states.json` é uma lista ordenada por `id`, com `id`, `abbr`, `name`, `region`, `capitalId`, `x`, `y`, `bounds` e as mesmas métricas municipais. `bounds` é `[minX,minY,maxX,maxY]`. Totais estaduais respeitam o ano de cada indicador.

`web/data/world.json` contém `schema`, `width`, `height`, `margin`, `projection`, `grid`, `owner`, `municipality`, `elev`, `water`, `relief`, `cover`, `states` e `terrainNote`.

- `grid` contém `radius`, `cols`, `rows`, conforme `HexGrid`.
- `projection` contém os parâmetros completos de Albers: `lat1`, `lat2`, `lat0`, `lon0`, `min_x`, `max_y`, `margin`.
- Cada vetor tem `cols * rows` entradas. `owner` indica o índice da UF, `-1` para água e `-2` para território estrangeiro.
- `municipality` indica o índice da lista municipal ou `-1`. Várias sedes podem compartilhar a célula; esse vetor descreve o território predominante, não a lista de cidades.
- `elev` contém metros, ou `null` sem fonte. `relief` e `cover` usam `0` para classificação desconhecida. `water` usa `0` para terra, `1` para oceano, `2` para costa e `3` para água interior.
- `states` repete apenas `{id,abbr,name}` na mesma ordem de `states.json`.
- `terrainNote` explica em português a cobertura do relevo e da vegetação. A primeira entrega pode ter textura ilustrativa, sem alegar medições inexistentes.

Para biomas, o mapa pode acrescentar `biome`, vetor de códigos oficiais do IBGE por célula, e `biomes`, lista de `{id,name}`. Códigos: `1` Amazônia, `2` Caatinga, `3` Cerrado, `4` Mata Atlântica, `5` Pampa e `6` Pantanal; `0` indica ausência. Esses polígonos descrevem biomas naturais, não a cobertura atual do solo. `cover` continua `0` até existir uma fonte específica de uso e cobertura. O renderizador pode usar a classificação para cores e arte ilustrativa, com a distinção explícita na nota do mapa e no Almanaque. No celular, essa nota pode ficar na abertura do Almanaque, acessível pelo cabeçalho, para preservar o espaço do mapa.

`web/data/boundaries.json` contém `states` e `municipalities`. Cada objeto mapeia código IBGE para uma lista de anéis: `[[[x,y],...],...]`. Desenhar com preenchimento `evenodd` para preservar ilhas e furos. A seleção territorial usa esses polígonos, inclusive para municípios sem célula predominante.

O arquivo também pode conter `foreign`: uma lista de anéis projetados dos países vizinhos, com o mesmo formato de um valor de `states`. Esses anéis preservam a geometria completa da fonte Natural Earth, sem recorte na grade brasileira. O mapa usa esse fundo discreto para evitar que o limite retangular da grade pareça uma costa.

## Interface do mapa

`web/js/map.js` exporta `createMap(canvas, {world, municipalities, states, boundaries, onSelect, onViewChange})`.

`onSelect` recebe `{type: "municipality" | "state", id}` ou `null`. `onViewChange` recebe `{x,y,scale}`. O controlador devolve:

- `resize()` e `destroy()` para o ciclo de vida.
- `setLens(id)` para `base`, `population`, `gdp` ou `density`; retorna a legenda atual.
- `getLegend()` retorna `{minimum,maximum,colors}` ou `null` para o mapa-base. Municípios sem valor têm uma cor própria.
- `selectMunicipality(id, {focus = true} = {})`, `selectState(id, {focus = true} = {})` e `clearSelection()`.
- `resetView()`, `zoomBy(factor)`, `getView()` e `setView({x,y,scale})`.
- `setLabels(visible)` controla rótulos.
- `setViewportInsets({top = 0, right = 0, bottom = 0, left = 0})` informa, em pixels CSS do Canvas, as faixas cobertas por painéis. O foco programático usa a área livre. Se novas faixas cobrirem a seleção atual, o mapa desloca a câmera para mantê-la visível, sem alterar o zoom. Valores são finitos e não negativos; sempre deve restar uma área útil positiva.

Seleção programática não dispara `onSelect`; o callback corresponde à interação do usuário. A pesquisa continua sendo responsabilidade da interface. O mapa não cria painéis HTML nem altera a URL.

A interface mede os painéis depois de renderizar a ficha e informa as faixas antes de solicitar foco. Atualiza essas medidas no fechamento e na mudança de tamanho da janela. Assim o lugar selecionado permanece visível junto com seus dados, inclusive no celular.

## Responsabilidades

O responsável pelo projeto mantém este contrato. O pipeline produz os JSON. O renderizador consome os arquivos e controla o Canvas. A interface carrega os arquivos e cuida das fichas, pesquisa e URL. Alterações de contrato precisam passar pelo responsável antes de afetar outro módulo.

## Extensão de geografia e lugares

A próxima geração usa `schema: "brasilciv-2"` em `meta.json` e `world.json`. Os campos da primeira versão permanecem. O navegador aceita a primeira versão durante a migração; uma geração declarada como versão 2 exige os arquivos e as regras abaixo.

### Cobertura e relevo

`world.cover` passa a usar as classes ESA WorldCover: `0` desconhecido, `10` cobertura arbórea, `20` arbustiva, `30` herbácea, `40` cultivos, `50` construída, `60` solo exposto ou vegetação esparsa, `70` neve/gelo, `80` água permanente, `90` área úmida herbácea, `95` manguezal e `100` musgos/líquens. Nunca chamar a classe 10 de floresta nativa nem a classe 60 de duna.

Novos vetores têm `grid.cols * grid.rows` entradas:

- `coverCoverage`: fração das amostras terrestres esperadas com valor válido, de 0 a 1.
- `coverFractions`: objetos esparsos, como `{"10":0.7,"40":0.3}`, normalizados entre amostras válidas; `{}` sem amostras. São amostragem para desenho, não estatística oficial de área.
- `coverAnchors`: listas de até sete pontos `[x,y,code]` efetivamente amostrados. Não deslocar pontos entre classes para compor o desenho.
- `reliefAnchors`: `[x,y]` ou `null`, com posição derivada das amostras de elevação. `elev` e `relief` conservam suas definições e ausências.

Cobertura desconhecida não desenha vegetação. Bioma, altitude ou identificador aleatório não fornecem árvores, cultivos, dunas, neve ou coníferas. A arte urbana não acrescenta campos, árvores ou monumentos como características geográficas sem dados.

### geography.json.gz

`web/data/geography.json.gz` contém JSON comprimido sem perda, com `schema: "brasilciv-geography-1"`, `land`, `rivers`, `water`, `dunes`, `beaches`, `cover` e `sources`. As geometrias usam a projeção do mapa. `bounds` é `[minX,minY,maxX,maxY]`; listas de anéis preservam componentes e furos com `evenodd`.

O arquivo nacional permanece como fonte da entrega progressiva descrita em [PHYSICAL_DELIVERY.md](PHYSICAL_DELIVERY.md). `fetchMapJSON("geography")` carrega `geography/overview.json`; blocos locais entram conforme a área visível. A abertura não usa `DecompressionStream`. O pipeline confere o checksum da fonte. `meta.geography.delivery` registra os tamanhos e checksums do arquivo nacional. Os caminhos Canvas são preparados sob demanda pelo parser nativo de SVG, preservando os vértices e o fechamento dos anéis.

- `land`: anéis do território físico brasileiro após retirar água de regime permanente. Inclui ilhas sem hexágono predominante.
- `rivers`: `{id,name,sourceId,points,bounds,order,upstreamAreaKm2}`. `points` é uma linha; nomes, ordem e área podem ser `null`. Trechos multipartes recebem sufixos estáveis. A largura é simbólica; a ordem publicada controla a visibilidade.
- `water`: `{id,name,sourceId,rings,bounds,kind,regime}`. `regime` é `permanent`, `seasonal` ou `unknown`; a tradução vem dos atributos publicados. Regime ausente não vira permanente. Água sazonal usa tratamento distinto e não apaga a cobertura como lago permanente.
- `dunes` e `beaches`: `{id,name,sourceId,rings,bounds}`. A classe explícita da fonte autoriza a categoria. Areia exposta exige também cobertura compatível na posição. Bancos de areia não viram dunas.
- `cover`: `{sourceId,year,sourceResolutionM,displayResolutionM,tileSize,width,height,overviewUrl,tileUrlTemplate,tiles,palette,sampling,conflicts}`. `displayResolutionM` é 250, `tileSize` é 256; `width` e `height` são pixels do raster projetado com origem `[0,0]`. `tiles` contém pares `[col,row]` existentes. A visão geral cobre todo o retângulo do mundo e tem dimensão máxima de 2.048 pixels. `palette` liga códigos aos nomes e às cores. O relevo medido pode sombrear as imagens; a amostragem de cobertura permanece separada.
- `sources`: referências aos IDs presentes no catálogo de `meta.json`.

URLs dos rasters são relativas a `web/`: `data/terrain/overview.png` e `data/terrain/{col}_{row}.png`. PNGs transparentes fora dos dados. O pipeline registra o método, a resolução usada e a procedência dos rasters derivados, sem atribuir seu checksum ao arquivo completo de origem. Simplificação geométrica no detalhe tem tolerância máxima de 100 m e conserva ilhas, furos e extremos.

Componentes isolados de terra cujas amostras válidas sejam todas classe 80 recebem cobertura desconhecida no desenho. A regra não se aplica ao maior componente continental. Preserva os pixels de origem no cache e o relevo medido. `cover.conflicts` registra `{bounds,sampleCount,validSampleCount,waterSampleCount,reason}`; a razão é `isolated-land-component-classified-as-water`. Isso impede que uma classificação conflitante transforme uma ilha oficial em oceano, sem criar vegetação. Lagos interiores do componente continental continuam representados.

### sites.json

`web/data/sites.json` contém `schema: "brasilciv-sites-1"`, `asOf`, `selectionRule`, `landmarks`, `platforms` e `excludedFuturePlatforms`. `asOf` usa `YYYY-MM-DD`; a exclusão futura usa essa data, sem depender do relógio do navegador.

Um marco contém `{id,name,sourceName,municipalityId,lon,lat,x,y,motif,sourceId,sourceUrl}`. IDs conservam o prefixo da fonte, como `iphan:113`. O catálogo editorial inicial e seus motivos são os 14 registros de `docs/research/2026-11-26-marcos-candidatos.json`. A posição vem da fonte, não da sede nem do centro de um hexágono.

Uma instalação contém `{id,name,shortName,installationType,lon,lat,x,y,motif,sourceId,sourceUrl,validFrom,operatingStatus,municipalityId}`. ID: `anp:` seguido de `COD_INSTALACAO`. `validFrom` é data ou `null`; `operatingStatus` e `municipalityId` permanecem `null` enquanto a fonte não os informar. Nomes de embarcações não fornecem vínculo municipal. Quantidades sem unidade não aparecem como produção.

Motivos marítimos: `offshore-fixed`, `offshore-fpso`, `offshore-semisub`, `offshore-drillship`, `offshore-fso`, `offshore-buoy`, `offshore-fpu`, `offshore-tlwp` e `offshore-tanker`. FIXA e FIXA (CONCRETO) usam `offshore-fixed`; demais tipos publicados têm correspondência explícita. Um tipo desconhecido não recebe sorteio de arte. Datas futuras ficam em `excludedFuturePlatforms` com `{id,name,validFrom}` e não são desenhadas na camada corrente.

### Integração no navegador

`createMap` recebe também `geography`, `sites`, `coverOverview` e `loadCoverTile`. Os dois últimos são um `ImageBitmap` já carregado e uma função `(col,row) => Promise<ImageBitmap>`, fornecidos pela interface. O mapa não monta URLs nem faz `fetch`. Ele solicita somente blocos existentes e visíveis, limita pedidos simultâneos a seis e conserva no máximo 64 bitmaps de detalhe. Descarta bitmaps e respostas tardias ao destruir o controlador.

Os callbacks opcionais `onReady()` e `onFrame({phase, duration})` permitem medir a primeira renderização e o tempo de desenho. `phase` admite `motion` ou `settled`; `duration` usa milissegundos. O controlador oferece `setFrameObserver(fn | null)` para mudar a amostragem após uma nova visita. Sem observador, o mapa não mede quadros para as métricas. Os eventos e seus limites estão em [ANALYTICS_CONTRACT.md](ANALYTICS_CONTRACT.md).

`onError(error)` comunica falhas no primeiro quadro para o estado de nova tentativa. `loadPhysicalTile(col,row)` fornece geometria por área conforme [PHYSICAL_DELIVERY.md](PHYSICAL_DELIVERY.md). A interface só considera a abertura concluída após `onReady()`.

`onSelect` admite também `{type: "landmark" | "platform", id}`. O controlador acrescenta `selectLandmark(id, {focus = true})` e `selectPlatform(id, {focus = true})`, silenciosos como as seleções territoriais. A seleção usa a área livre dos painéis e a posição real do lugar. Geometrias físicas não viram estatísticas municipais.

Links aceitam `#marco=<id>` e `#plataforma=<id>`, combinados com a lente. A pesquisa inclui os nomes dos lugares. A ficha municipal lista seus marcos. Fichas dos pontos mostram fonte e categoria; instalações dizem "Situação operacional não informada no cadastro". O Almanaque declara a cobertura editorial, os anos das fontes e a exclusão de registros futuros.

O módulo `web/js/render/art/landmarks.js` exporta `drawSite(ctx, site, x, y, size, {scale, selected})` e `hasSiteMotif(motif)`. Desenha em coordenadas do mundo, com tamanho simbólico. O dono do mapa desenha rótulos, calcula as áreas de clique e resolve sobreposição sem mudar a âncora.
