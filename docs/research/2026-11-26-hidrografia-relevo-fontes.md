# Hidrografia e relevo: fontes verificadas

Consulta em 26 de novembro de 2026. A combinação recomendada usa a rede fluvial da ANA, os polígonos da BC250 2025 do IBGE e o Copernicus GLO-30 para relevo. Todos os acessos abaixo funcionaram sem credenciais. A pesquisa não alterou o aplicativo nem instalou dependências.

## Seleção para a implementação

| Uso | Fonte selecionada | Acesso e evidência |
| --- | --- | --- |
| Rios com ordem da rede | [ANA, BHO 2017, camada 56](https://www.snirh.gov.br/arcgis/rest/services/INDE/Camadas/MapServer/56) | 113.923 trechos; GeoJSON e paginação confirmados. A camada cobre parte da América do Sul, portanto o gerador deve recortar o resultado ao mapa. |
| Lagos, reservatórios e rios largos | [IBGE, BC250 2025](https://geoftp.ibge.gov.br/cartas_e_mapas/bases_cartograficas_continuas/bc250/versao2025/) | WFS público: 46.533 polígonos de água. O Rio Negro consultado tem 897 anéis e 40.590 vértices. |
| Máscara terrestre do Brasil | IBGE, `CCAR:BC250_2025_lml_pais_a`, registro `nome='Brasil'` | MultiPolygon de 381 componentes; resposta de 8.225.345 bytes. Exclui o mar testado em Copacabana e a Baía de Guanabara; inclui Fernando de Noronha, Ilha Grande e Marajó. |
| Relevo | [Copernicus GLO-30, distribuição pública em COG](https://copernicus-dem-30m.s3.amazonaws.com/readme.html) | TIFF de 30 m, com níveis reduzidos e HTTP Range. Uma amostra real de São Paulo exigiu 647 kB de cabeçalho e bloco, sem baixar o arquivo de 42 MB. |

A máscara de país contém rios e lagos interiores. O teste inclui água no Rio Negro e na Lagoa dos Patos. O renderizador precisa retirar ou sobrepor os polígonos de água, preservando seus furos e ilhas. Usar apenas o contorno nacional deixaria essas águas como terra.

## ANA: consulta de rios

Endpoint:

```text
https://www.snirh.gov.br/arcgis/rest/services/INDE/Camadas/MapServer/56/query
```

Use `where=1=1`, `outFields=OBJECTID,COTRECHO,NORIOCOMP,NUSTRAHLER,NUAREAMONT,DSVERSAO`, `orderByFields=OBJECTID`, `resultRecordCount=2000`, `resultOffset`, `outSR=4326` e `f=geojson`. A API informa limite de 2.000 registros por página. A pesquisa conferiu a página com deslocamento 1: os `OBJECTID` retornados foram 2 e 3. O gerador deve conferir IDs únicos e a contagem total antes de gravar o conjunto.

`returnCountOnly=true` retornou 113.923. O filtro `NUSTRAHLER >= 4` retornou 15.305, útil para uma visão nacional. A fonte oferece uma ordem real da rede para controlar a visibilidade; o gerador pode manter os trechos menores para aproximações locais.

Uma consulta por `NORIOCOMP` retornou dois trechos do Rio Amazonas, ambos com `NUSTRAHLER=9`. A propriedade `DSVERSAO` informa `BHO bho_2017_v_01_05_50k de 2018-06-22`. Registre essa versão. O nome "50K" pertence ao serviço; esta pesquisa não comprovou uma escala uniforme de 1:50.000 para todos os trechos.

O serviço usa SIRGAS 2000, EPSG:4674. `outSR=4326` devolveu longitude e latitude no GeoJSON. Nomes podem ser nulos. A largura desenhada deve ser uma convenção visual baseada na ordem, sem alegar largura medida.

A camada [140, Massa d'água](https://www.snirh.gov.br/arcgis/rest/services/INDE/Camadas/MapServer/140), tem 240.899 polígonos e pode complementar reservatórios ausentes. Uma amostra trouxe "Barragem José Custódio", tipo "Artificial", área `0.16858856 km²` e versão `FBDS (2017)`. Ela mistura versões por registro; não deve substituir automaticamente os polígonos da BC250. Os metadados ArcGIS consultados deixam `copyrightText` vazio. Atribua ANA/SNIRH e preserve o catálogo da fonte; não invente uma licença Creative Commons.

## IBGE: água, costa e dunas

Endpoint WFS confirmado:

```text
https://geoservicos.ibge.gov.br/geoserver/ows
```

Parâmetros comuns: `service=WFS`, `version=2.0.0`, `request=GetFeature`, `outputFormat=application/json`, `srsName=EPSG:4326`. Use `typeNames`, `count` e `startIndex`. A consulta com deslocamento 1 devolveu os registros seguintes. Para recortes, `bbox=-60.4,-3.4,-59.7,-2.9,EPSG:4326` encontrou 114 massas d'água perto de Manaus.

| `typeNames` | Registros observados | Campos úteis |
| --- | ---: | --- |
| `CCAR:BC250_2025_hid_massa_dagua_a` | 46.533 | `nome`, `tipomassadagua`, `regime`, `salgada`, `artificial`, `possuitrechodrenagem` |
| `CCAR:BC250_2025_lml_pais_a` com `cql_filter=nome='Brasil'` | 1 | `nome`, `sigla`, `codiso3166` |
| `CCAR:BC250_2025_hid_ilha_a` | 13.211 | `nome`, `tipoilha` |
| `CCAR:BC250_2025_hid_banco_areia_a` | 3.196 | `tipobanco`, `situacaoemagua`, `materialpredominante` |
| `CCAR:BC250_2025_rel_elemento_fisiografico_natural_a` com `cql_filter=tipoelemnat='Duna'` | 78 | `tipoelemnat`, `nome`, `geometriaaproximada` |

O censo do campo `tipomassadagua` retornou 8.457 registros "Rio", 20.265 "Lago/Lagoa" e 10.760 "Represa/açude". Há categorias adicionais, inclusive desconhecidas. Preserve água com tipo desconhecido: o grande polígono do Rio Negro usa essa classificação. Os três registros "Oceano" são canais ou enseadas locais, portanto não fornecem uma máscara do oceano inteiro.

O download completo das 78 dunas ocupou 231.312 bytes. O censo da camada fisiográfica também encontrou 22 praias. Bancos de areia fluviais pertencem a outra camada; não devem receber o desenho de dunas. A fonte de dunas BDIA investigada pelo outro especialista pode ampliar a cobertura, com sua própria classificação e versão.

A BC250 também publica 1.552.635 linhas em `CCAR:BC250_2025_hid_trecho_drenagem_l`. Essa quantidade excede a necessidade inicial do navegador. O campo `larguramedia` apareceu como zero ou nulo; nenhum trecho passou no filtro `larguramedia > 100`. Use a ANA para a rede inicial com ordem documentada. A BC250 pode fornecer detalhe local em arquivos separados, sem carregar todas as linhas na abertura.

A [documentação técnica da BC250 2025](https://geoftp.ibge.gov.br/cartas_e_mapas/bases_cartograficas_continuas/bc250/versao2025/informacoes_tecnicas/documentacao_tecnica__bc250_2025_12_04.pdf) confirma SIRGAS 2000 e escala 1:250.000. O IBGE usou tolerância de 125 m nas validações geométricas. A base omite elementos menores que sua escala. O diretório oficial declara os arquivos públicos; esta pesquisa não identificou uma licença SPDX separada. Atribua IBGE e a versão 2025.

## Copernicus: relevo por blocos

A [coleção STAC](https://copernicus-dem-30m-stac.s3.amazonaws.com/dem_cop_30.json) identifica a edição de 2021. O produto é um modelo de superfície: inclui vegetação e construções. Não descreva seus valores como altitude exclusiva do solo descoberto.

O [item de São Paulo](https://copernicus-dem-30m-stac.s3.amazonaws.com/items/Copernicus_DSM_COG_10_S24_00_W047_00.json) confirma EPSG:4326 e fornece os endereços de elevação e máscaras de qualidade. O [TIFF de elevação](https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S24_00_W047_00_DEM/Copernicus_DSM_COG_10_S24_00_W047_00_DEM.tif) respondeu HTTP 206:

- `Range: bytes=0-65535` devolveu o cabeçalho; o objeto inteiro tem 42.276.212 bytes.
- O arquivo contém Float32, compressão DEFLATE e blocos de 1.024 pixels. As dimensões são 3.600², com níveis reduzidos de 1.800², 900² e 450².
- O nível 450² aproxima a amostragem de 250 m. Seu bloco ocupa os bytes `1260-583094`, total de 581.835 bytes.
- A decodificação desse bloco retornou `757.776 m` perto de `-46.6333,-23.5505`; a amostra costeira em `-46.4,-23.9` retornou `1.191 m`.

Os itens `S04_00_W061_00` e `S04_00_W033_00` também responderam, cobrindo a região de Manaus e Fernando de Noronha. O gerador ainda deve conferir todos os tiles necessários e manter ausências explícitas.

Para produção, use rasterio/GDAL para ler janelas e níveis reduzidos por HTTP. Gere um raster de relevo projetado e cacheado; não faça milhares de leituras remotas no navegador. A pesquisa decodificou um bloco com a biblioteca padrão apenas para provar o acesso e os valores. Um decodificador TIFF próprio acrescentaria manutenção desnecessária.

A [licença do tile](https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S24_00_W047_00_DEM/INFO/eula_F.pdf), artigos 4 e 5, permite reprodução, distribuição e adaptação sem cobrança. O artigo 6 exige atribuição e aviso de responsabilidade. Para dados derivados, preserve o texto:

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

O aviso de responsabilidade pode usar tradução.

> As organizações responsáveis pelo programa Copernicus, por lei ou delegação, não assumem responsabilidade pelo uso do Copernicus WorldDEM-30.

## Geração e verificações propostas

Mantenha as geometrias originais no cache. Converta suas coordenadas para a projeção do aplicativo sem deslocar rios para centros de hexágonos. Gere versões visuais com tolerância menor que um pixel. Use, por exemplo, 50 m no detalhe e até 1 km na visão nacional, conforme a escala corrente. Preserve componentes pequenos e furos durante a simplificação.

A máscara deve passar nos testes de Copacabana, Baía de Guanabara e sede oficial de Fernando de Noronha (`-32.4109001,-3.8413000`). A camada de água deve preservar as ilhas do Rio Negro e retirar água interior da terra. Um rio estreito deve permanecer disponível mesmo sem dominar um hexágono. Dunas exigem a classe explícita da fonte.

Cada cache deve registrar a URL com parâmetros, data e checksum. Para COGs, registre também o ETag do objeto e os intervalos obtidos. O checksum de um bloco representa aquele bloco, não o TIFF completo. No tile de São Paulo, o ETag observado foi `6cc391d3ef3bce5c4f1aaa3eba6fde91`.
