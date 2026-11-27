# Fontes para cobertura do solo e dunas

Consulta em 26 de novembro de 2026. Esta pesquisa verificou respostas reais dos serviços e arquivos. Nenhum dado novo foi integrado ao aplicativo.

## Decisão recomendada

Usar ESA WorldCover 2021 v200 como fonte espacial disponível para a primeira correção da cobertura do solo. Mostrar o ano de 2021. O arquivo aceita leitura por partes e dispensa conta. Manter MapBiomas Coleção 11 como fonte preferida para uma integração posterior. Sua legenda distingue usos relevantes no Brasil, mas o GeoTIFF publicado retornou acesso negado.

Usar os polígonos de dunas do IBGE BDIA para identificar essa forma de relevo. Cruzar a geometria com a cobertura observada antes de desenhar areia exposta. Uma duna pode ter vegetação; seu polígono não justifica pintar toda a área de amarelo.

O raster de cobertura deve comandar a vegetação visível. Os biomas naturais do IBGE podem continuar como contexto regional. Cada fonte conserva seu ano e sua definição.

## ESA WorldCover: acesso verificado

O produto v200 descreve 2021 com resolução nominal de 10 m. O manual registra precisão global de 76,7%, sem garantir acerto em cada pixel. A licença é CC BY 4.0; o produto requer crédito à ESA WorldCover e aos dados Copernicus Sentinel.

- [Grade oficial GeoJSON](https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/esa_worldcover_grid.geojson): 543.674 bytes, com identificadores de blocos de 3 por 3 graus.
- [Bloco S03W045](https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_S03W045_Map.tif): 24.281.501 bytes; inclui a região dos Lençóis Maranhenses e São Luís.
- [Manual v2.0](https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/docs/WorldCover_PUM_V2.0.pdf): formato, legenda e termos de uso.

O HEAD do bloco retornou `200`, `Accept-Ranges: bytes` e o tamanho acima. Um GET dos bytes `0-65535` retornou somente 65.536 bytes. A leitura do TIFF confirmou EPSG:4326, 36.000 por 36.000 pixels, compressão DEFLATE e blocos internos de 1.024 pixels. O arquivo tem versões reduzidas nos fatores 2, 4, 8, 16, 32 e 64. O valor zero indica ausência.

A amostra inclui uma versão reduzida de 562 por 562 pixels. Foi possível descompactar seu bloco apenas com os bytes já recebidos. Ele contém valores válidos para água, vegetação e área construída, além de ausência. Isso comprova a leitura espacial por partes. A pesquisa não baixou o raster completo nem verificou a classificação contra observação de campo.

| Código | Significado que a interface pode apresentar | Limite relevante |
| --- | --- | --- |
| 10 | Cobertura arbórea | Inclui plantações, árvores e florestas inundáveis. Não autoriza o rótulo "floresta nativa". |
| 20 | Vegetação arbustiva | Não identifica um bioma brasileiro. |
| 30 | Vegetação herbácea | Pode incluir áreas manejadas ou pastoreadas. |
| 40 | Cultivos | Culturas lenhosas perenes podem aparecer como árvores ou arbustos. |
| 50 | Área construída | Não cobre todos os usos de uma área urbana. |
| 60 | Solo exposto ou vegetação esparsa | Inclui areia, solo e rocha. Não identifica dunas nem praias. |
| 70 | Neve ou gelo | Preservar a classe se existir; não gerar neve por altitude. |
| 80 | Água permanente | Áreas sem dados no oceano permanecem zero. |
| 90 | Área úmida herbácea | Florestas inundáveis ficam na classe 10. |
| 95 | Manguezal | Classe específica do produto. |
| 100 | Musgos e líquens | Classe específica do produto. |

Para a ingestão, rasterio/GDAL evita implementar um leitor GeoTIFF. A biblioteca pode ler janelas e versões reduzidas por HTTP Range. O pipeline deve guardar o identificador de cada bloco e sua origem, além da resolução usada. A versão reduzida serve ao desenho regional; suas contagens não devem virar estatísticas oficiais de área. Para frações por hexágono, registrar se o cálculo usa todos os pixels ou uma amostragem espacial reproduzível. A ausência não entra como vegetação nem como terra nua.

## MapBiomas: legenda verificada, raster bloqueado

A [página de cobertura e uso da terra](https://brasil.mapbiomas.org/iniciativas-e-produtos/cobertura-e-uso-da-terra/) informa Coleção 11, resolução de 30 m e série de 1985 a 2025. O site declara dados públicos, abertos e gratuitos mediante referência, sob CC BY 4.0.

O asset anunciado é `projects/mapbiomas-public/assets/brazil/lulc/collection11/mapbiomas_brazil_collection11_coverage_v3`, com banda `classification_2025`.

A página publica este [GeoTIFF de 2025](https://storage.googleapis.com/mapbiomas-public/initiatives/brasil/collection11/lulc/coverage/brazil_coverage/brazil_coverage-col11_2025.tif). HEAD e GET parcial retornaram `403 AccessDenied`. A resposta informa que o usuário anônimo não tem `storage.objects.get`, ou que o objeto pode não existir. A listagem pública do prefixo também exige autorização. A pesquisa não comprovou acesso, tamanho ou estrutura interna desse raster.

O [toolkit oficial de exportação](https://brasil.mapbiomas.org/downloads/baixe-mapas-recortados-geotiff-via-google-earth-engine/) exige uma conta no Google Earth Engine. Essa rota depende de uma conta e de um projeto habilitado; ela não foi executada nesta pesquisa.

A legenda pública distingue formação florestal (3), floresta alagável (6), formação savânica (4) e mangue (5). Ela separa silvicultura (9), pastagem (15) e classes agrícolas. Também identifica campo alagado/área pantanosa (11), área urbanizada (24) e água (33). A classe 23 combina "Praia, Duna e Areal"; a classe 25 inclui outras áreas não vegetadas. Nenhuma das duas, sozinha, comprova uma duna específica.

## IBGE BDIA: dunas verificadas

O [catálogo de geomorfologia 2026](https://geoftp.ibge.gov.br/informacoes_ambientais/geomorfologia/vetores/escala_250_mil/versao_2026/) publica o mapeamento na escala 1:250.000. O ZIP nacional `geom_area.zip` tem 533.905.276 bytes. Para conferir os atributos, a pesquisa leu somente o diretório do ZIP e a entrada DBF comprimida de 3.946.044 bytes. A tabela contém 120.218 registros, dos quais 217 têm `forma=duna`.

O mesmo conjunto está disponível em um [GetFeature WFS com filtro de dunas](https://geoservicos.ibge.gov.br/geoserver/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=BDIA%3Ageom_area&CQL_FILTER=forma%3D%27duna%27&outputFormat=application%2Fjson&srsName=EPSG%3A4326&count=500). A consulta retornou todos os 217 polígonos em 2.038.015 bytes de GeoJSON. Os identificadores `id1` coincidem exatamente com os 217 registros da versão 2026 do DBF. As coordenadas retornadas usam longitude e latitude, em EPSG:4326.

Os registros têm `categoria=Duna`, `letra_simb=Ade`, `caract=eólico` e `forma=duna`. O conjunto inclui dunas costeiras e interiores. O registro dos Lençóis Maranhenses tem `id1=1552052` e área publicada de 955,7768 km². Outros registros identificam o Delta do Parnaíba, o litoral sul e dunas interiores na Amazônia e no São Francisco.

A escala de 1:250.000 generaliza os contornos. Esses polígonos identificam modelados geomorfológicos; eles não medem areia exposta em 2026 nem a posição de cada crista móvel. Preservar os anéis e furos, registrar a generalização do aplicativo e usar cobertura observada para diferenciar areia e vegetação. A documentação consultada não fornece uma licença Creative Commons específica para esse arquivo. O catálogo deve citar o IBGE sem inventar uma licença.

O outro pesquisador verifica a camada `CCAR:BC250_2025_rel_elemento_fisiografico_natural_a`, que também pode separar praias e dunas. A seleção final entre camadas deve considerar seus critérios e resultados verificados, sem fundir polígonos de versões distintas silenciosamente.

## Evidências e entrega ao pipeline


O pipeline pode começar com WorldCover 2021 e dunas do IBGE. Deve conservar a possibilidade de substituir a fonte de cobertura depois de validar o acesso ao MapBiomas, sem equiparar classes de definições diferentes. A fonte de hidrografia e o relevo mais detalhado têm pesquisa separada.
