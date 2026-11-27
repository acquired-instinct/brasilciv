# Licenças e créditos dos dados

Os dados do Brasilciv seguem os termos de seus editores. A [licença MIT](../LICENSE) cobre o código e a arte procedural original do projeto; ela não substitui as licenças das fontes.

Este registro reúne a evidência disponível em 27 de novembro de 2026. O [catálogo de fontes](FONTES.md) descreve os conjuntos e suas limitações. Os metadados de [web/data/meta.json](../web/data/meta.json) preservam URLs e checksums dos arquivos usados, com as datas de download.

## ESA WorldCover 2021 v200

A [ESA publica o WorldCover](https://esa-worldcover.org/en/data-access) sob [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Preserve o crédito solicitado para o mapa de 2021:

> © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium

Referência: Zanaga, Daniele, et al. (2022). *ESA WorldCover 10 m 2021 v200*. Zenodo. [doi:10.5281/zenodo.7254221](https://doi.org/10.5281/zenodo.7254221).

O Brasilciv amostra as classes de cobertura por vizinho mais próximo, reprojeta os dados para Albers e apresenta pixels de 250 m. Essas transformações reduzem o detalhe da resolução nominal de 10 m. A máscara geográfica do IBGE delimita terra e água; os conflitos conhecidos permanecem registrados nos metadados.

## Copernicus GLO-30

O relevo deriva do Copernicus GLO-30, edição pública de 2021. Consulte a [página do distribuidor](https://copernicus-dem-30m.s3.amazonaws.com/readme.html) e a [licença Copernicus DEM](https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S24_00_W047_00_DEM/INFO/eula_F.pdf). Os artigos 4 e 5 tratam de reprodução, distribuição e adaptação; o artigo 6 exige crédito e aviso de responsabilidade.

O pipeline reduz as amostras por média e preserva valores ausentes. O modelo mede a superfície, que inclui árvores e construções. Preserve o crédito do produto derivado:

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

> As organizações responsáveis pelo programa Copernicus, por lei ou delegação, não assumem responsabilidade pelo uso do Copernicus WorldDEM-30.

## Demais fontes

| Fonte | Dados usados | Termos e evidência |
| --- | --- | --- |
| [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) | Limites de países vizinhos, v5.1.2, escala 1:50 milhões. | Domínio público, conforme os termos do Natural Earth. |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) | Nomes e coordenadas de três marcos do catálogo. | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) para dados estruturados. Fotografias vinculadas têm termos próprios. |
| [IBGE](https://www.ibge.gov.br/) | Cadastro e malhas territoriais, sedes municipais, indicadores e biomas. | Os adaptadores registram atribuição ao IBGE. A verificação de uma licença específica e de seus termos de redistribuição permanece pendente. |
| [IBGE BC250 e BDIA](https://geoservicos.ibge.gov.br/geoserver/ows) | Costa e massas d'água da BC250 2025; praias e dunas da BC250 e da BDIA 2026. | A pesquisa registrou acesso público e atribuição ao IBGE. A licença específica permanece não verificada. |
| [ANA/SNIRH](https://www.snirh.gov.br/arcgis/rest/services/INDE/Camadas/MapServer/56) | Rede de drenagem BHO 2017, edição de 2018. | O serviço consultado deixa o campo de copyright vazio. Preserve a atribuição à ANA/SNIRH; os termos de redistribuição permanecem não verificados. |
| [IPHAN SICG](https://sicg.iphan.gov.br/) | Onze registros de bens materiais no catálogo de marcos. | O serviço WFS consultado não especifica licença. Preserve a atribuição ao IPHAN; os termos de redistribuição permanecem não verificados. |
| [ANP GeoMaps](https://www.gov.br/anp/pt-br/assuntos/exploracao-e-producao-de-oleo-e-gas/dados-tecnicos/geomapsanp) | Cadastro de instalações marítimas, com corte em 26/11/2026. | O WFS declara ausência de restrições de acesso. A pesquisa ainda precisa verificar os termos de redistribuição. Preserve a atribuição à ANP. |

O direito de redistribuição depende dos termos de cada fonte. As pendências acima registram falta de evidência de licença, sem concluir autorização geral ou proibição de uso. Uma atualização deve acrescentar o documento primário e sua data de consulta, com o alcance da permissão verificada.

## Desenhos e fotografias de referência

O [catálogo de marcos](../data/curated/landmarks.json) registra referências visuais para os desenhos em código. O projeto mantém links para essas fotografias, sem incorporá-las ao catálogo. Para adicionar uma fotografia ao repositório, registre seu autor e uma licença que autorize a distribuição, com o crédito exigido.
