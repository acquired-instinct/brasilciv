# Entrega da geografia por área

Este contrato adiciona entrega progressiva. As coordenadas usam a projeção em quilômetros já publicada. O arquivo `web/data/geography.json.gz` permanece idêntico à fonte gerada existente.

## Visão geral

`data/geography/overview.json` usa `schema: "brasilciv-geography-1"` e os campos existentes `land`, `water`, `rivers`, `dunes`, `beaches`, `cover`, `sources`, `coverage`. Acrescenta `bounds`, com os limites exatos da geografia original, e `detail`:

```json
{"schema":"brasilciv-physical-tiles-1","tileKm":128,"urlTemplate":"data/geography/tiles/{col}-{row}.json","tiles":[[0,0]]}
```

Os índices são inteiros não negativos. Apenas pares publicados podem ser pedidos. O gerador ordena os pares por linha e coluna. O navegador não usa URLs arbitrárias.

A visão geral simplifica por até 2 km e omite elementos abaixo de sua escala de exibição. As ilhas que contêm sedes, como Fernando de Noronha, permanecem. Rios menores entram pelos blocos. Meta: até 2 MB de JSON e 2.500 feições, com limites verificados pelo gerador. `coverage.delivery` registra tolerância, critérios de seleção, contagens e hash da fonte. Os rasters de cobertura e suas classes não mudam.

## Blocos de detalhe

Cada arquivo usa `schema: "brasilciv-geography-tile-1"`, `col`, `row`, `bounds: [col*128,row*128,(col+1)*128,(row+1)*128]` e os arrays `land`, `coast`, `water`, `rivers`, `dunes`, `beaches`.

`land` contém anéis recortados para preenchimento par-ímpar. Furos continuam sendo furos. `coast` contém linhas da margem original recortadas ao bloco; não inclui bordas artificiais do recorte. `rivers` mantém os campos e a ordem da fonte, com `points` e `bounds` recortados. Feições poligonais mantêm metadados, `rings` e `bounds`; acrescentam `outline`, uma lista de linhas das margens originais recortadas. Use `outline` para o traço e `rings` para o preenchimento. Dunas e praias seguem a mesma regra.

O recorte não aplica simplificação adicional ao detalhe. Vértices de interseção podem ser acrescentados; as coordenadas são arredondadas a 0,001 km. IDs conservam a relação com a fonte. Campos inexistentes não são inferidos. Os limites dos blocos não devem produzir linhas no mapa.

## Interface do navegador

`fetchMapJSON("geography")` passa a carregar a visão geral em JSON normal. A abertura não depende de `DecompressionStream`. `loadMapData` retorna também `loadPhysicalTile(col,row)`, que valida disponibilidade e esquema. Falhas desse carregador usam a categoria de métrica `geography` e deixam a visão geral utilizável.

`createMap` recebe o callback opcional `loadPhysicalTile`. O gerenciador de detalhe permite dois pedidos simultâneos e retém no máximo 32 blocos ou 300 mil pares de coordenadas, o que ocorrer primeiro. Só ativa detalhe quando a visão cruza no máximo 16 blocos existentes. Respostas fora da visão atual são descartadas. Aproximações no mar não pedem blocos inexistentes.

O callback opcional `onError(error)` comunica falha do primeiro desenho. A interface só encerra o carregamento após `onReady()` confirmar um quadro completo; uma falha usa o estado existente de nova tentativa. A notificação não cria um segundo fluxo de métricas.

O panorama em cache sempre usa a visão geral. Em repouso, os blocos carregados substituem a visão geral apenas dentro de seus retângulos; blocos pendentes mantêm a visão geral. Dentro do detalhe, água não perde seu regime e as máscaras de cobertura continuam reais. A mudança de câmera não baixa a geografia nacional inteira.

Até 1,25 vez a escala de enquadramento nacional, ou quando o raio do hexágono mede menos de 3,5 pixels, o desenho usa o raster da visão geral e os traços da geografia. No detalhe, o navegador prepara a textura de cobertura uma vez por quadro e a reutiliza sob cada recorte de terra. A classificação de um símbolo de areia usa o bloco que contém sua coordenada, mesmo quando a arte cruza a borda desse bloco.

O desenho prepara caminhos somente quando necessários. A destruição do controlador libera cache e canvases. A reutilização de arte deve respeitar dimensões finitas e os limites do WebKit.
