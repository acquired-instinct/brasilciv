# Plataformas marítimas: fontes verificadas

A ANP publica pontos de instalações no GeoMapsANP. A consulta encontrou 183 registros com códigos estáveis e tipos de unidade. Essa camada permite localizar instalações no mar, mas exige cuidado com a situação operacional e com vínculos municipais.

A verificação ocorreu em 26 de novembro de 2026. Esta pesquisa não alterou o aplicativo nem seus dados gerados.

## Acesso e tamanho

A [página oficial do GeoMapsANP](https://www.gov.br/anp/pt-br/assuntos/exploracao-e-producao-de-oleo-e-gas/dados-tecnicos/geomapsanp) aponta para [geomaps.anp.gov.br/geoanp/](https://geomaps.anp.gov.br/geoanp/). O endereço antigo `geo.anp.gov.br` não resolveu nesta consulta.

O [GetCapabilities WFS](https://geomaps.anp.gov.br/geoserver/wfs?service=WFS&version=2.0.0&request=GetCapabilities) anuncia `geoanp:unidade_de_producao` com o título "Plataformas". O serviço declara EPSG:4674. O pedido com `srsName=EPSG:4326` devolve GeoJSON em longitude e latitude.

Primeiro, a [amostra de três registros](https://geomaps.anp.gov.br/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=geoanp%3Aunidade_de_producao&outputFormat=application%2Fjson&srsName=EPSG%3A4326&count=3) informou 183 correspondências e ocupou 1.951 bytes. Depois, o [pedido completo com limite de mil registros](https://geomaps.anp.gov.br/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=geoanp%3Aunidade_de_producao&outputFormat=application%2Fjson&srsName=EPSG%3A4326&count=1000&sortBy=COD_INSTALACAO) retornou todos os 183 pontos em 105.294 bytes.

Os códigos `COD_INSTALACAO` são únicos nessa resposta. Use esse campo como identificador, convertido para string. O identificador GeoJSON contém um FID gerado pelo serviço e não deve definir a identidade no aplicativo.

As capabilities informam `Fees=NONE` e `AccessConstraints=NONE`, mas não nomeiam uma licença de dados. Preserve a atribuição à ANP e o endereço da fonte. O pipeline deve guardar a resposta por `Source.download()`, com checksum e data da consulta.

## Campos e tipos

O [esquema WFS](https://geomaps.anp.gov.br/geoserver/wfs?service=WFS&version=2.0.0&request=DescribeFeatureType&typeNames=geoanp%3Aunidade_de_producao) fornece nome, sigla e tipo da instalação. Também contém `NOM_FANTASIA`, `NOM_PROPRIETARIO`, `DAT_INICIO_VIGENCIA` e `DESC_ATENDIMENTOS`. Este último campo relaciona nomes de campos petrolíferos com datas.

| Tipo publicado | Registros |
| --- | ---: |
| FIXA | 83 |
| FPSO | 74 |
| SEMI SUBMERSÍVEL | 14 |
| FSO | 3 |
| FIXA (CONCRETO) | 3 |
| Navio Sonda | 2 |
| BOIA | 1 |
| FPU | 1 |
| TLWP | 1 |
| Navio Tanque | 1 |

Esses registros descrevem instalações, não cabeças de poço. A arte deve distinguir plataformas fixas de cascos de FPSO. FSO, boia e navio-tanque precisam conservar suas próprias categorias. A classificação "Navio Sonda" permite identificar as duas sondas publicadas. A categoria semissubmersível, sozinha, não estabelece que a unidade realiza perfuração.

Os campos `QTD_PROCESSAMENTO_PETROLEO` e `QTD_PROCESSAMENTO_GAS` indicam quantidades de processamento, mas o esquema consultado não informa suas unidades. Eles não sustentam uma estatística de produção realizada. A primeira integração deve omitir esses valores da ficha até conferir sua definição.

## Exemplos de Campos e Santos

A camada ANP `sisroc:field_shp_geoanp` confirmou Marlim e Peregrino na Bacia de Campos. Também confirmou Tupi, Búzios e Mero na Bacia de Santos. Todos esses campos têm `Localizaca=Mar`. Essa conferência usou os nomes de `DESC_ATENDIMENTOS` e os atributos `NOM_CAMPO`, `NOM_BACIA` e `COD_CAMPO` da camada de campos.

| Código ANP | Instalação | Tipo | Longitude, latitude publicadas | Campo e bacia |
| --- | --- | --- | --- | --- |
| `10618` | Peregrino A | Fixa | `-41.2984, -23.33430002` | Peregrino, Campos |
| `10622` | FPSO Peregrino | FPSO | `-41.2578, -23.31780002` | Peregrino, Campos |
| `37479` | FPSO Anna Nery | FPSO | `-40.0573, -22.46390001` | Marlim, Campos |
| `37535` | FPSO Anita Garibaldi | FPSO | `-40.1083, -22.39580001` | Marlim, Campos |
| `12443` | Petrobras 74 (P-74) | FPSO | `-42.5178, -24.64810002` | Búzios, Santos |
| `36815` | FPSO Almirante Barroso | FPSO | `-42.5673, -24.59250002` | Búzios, Santos |
| `40562` | FPSO Alexandre de Gusmão | FPSO | `-42.1883, -24.55960002` | Mero, Santos |
| `12440` | West Carina | Navio-sonda | `-42.1514, -24.59540002` | Mero, Santos |

Os 183 pontos cabem no retângulo projetado do mapa atual. A implementação não precisa deslocá-los para uma célula terrestre. O vínculo entre campo e bacia exige uma junção registrada. O nome "Santos" da bacia não sustenta uma associação com o município.

## Situação operacional e datas

A camada não contém um campo explícito de situação operacional. As capabilities incluem a palavra `Unidade_de_Producao_Ativa`, porém a própria resposta inclui datas de vigência futuras:

- Petrobras 84, código `71430`: `2028-12-19`.
- Petrobras 85, código `71431`: `2029-07-14`.

Portanto, o nome interno da camada não prova operação atual. `DAT_INICIO_VIGENCIA` também não fornece a data de atualização da posição. As datas observadas vão de 2009 a 2029. Um navio-sonda pode mudar de local; o ponto cadastral não equivale a rastreamento da embarcação.

A [página oficial de painéis de E&P](https://www.gov.br/anp/pt-br/centrais-de-conteudo/paineis-dinamicos-da-anp/paineis-dinamicos-sobre-exploracao-e-producao-de-petroleo-e-gas) oferece "Unidades de Produção Marítimas em Operação". Seu link para a [lista aberta em CSV](https://www.gov.br/anp/pt-br/centrais-de-conteudo/dados-abertos/lista-de-plataformas-em-operacao) retornou HTTP 404. A pesquisa não validou uma lista atual de operação para cruzar com os códigos.

A integração pode apresentar "Instalações cadastradas na ANP", com a consulta e a limitação visíveis. Ela deve separar registros com vigência futura e evitar o rótulo "Em operação" sem outra evidência. Uma camada destinada apenas a instalações em operação ainda depende da validação dessa fonte complementar.

## Relação com os municípios

O esquema não contém município, código IBGE ou porto de apoio. "FPSO Cidade de Maricá", "Cidade de Niterói" e nomes semelhantes identificam embarcações. Esses nomes não sustentam atribuição municipal de propriedade, produção ou royalties.

Mantenha `municipalityId` ausente ou `null`. A ficha pode mostrar os campos atendidos e a bacia, com fonte. O mapa já situa as instalações diante do litoral por suas coordenadas. Uma futura relação municipal deve informar a regra e sua fonte específica.

## Caminho de implementação

Um adaptador JSON com biblioteca padrão basta para esta camada. Faça o download da resposta completa e valide a contagem, os códigos únicos e as coordenadas finitas. Preserve o tipo original e as datas publicadas. Registre a cobertura como cadastro da ANP, com situação operacional desconhecida quando faltar evidência.

O navegador deve usar pontos reais, com arte própria por categoria e áreas de clique ligadas aos símbolos desenhados. Use "Instalações no mar" como camada e mostre nome, código ANP e tipo na ficha. Acrescente campo ou bacia apenas após a junção conferida. Os testes devem impedir vínculos municipais inferidos e a conversão de registros futuros em unidades atuais.
