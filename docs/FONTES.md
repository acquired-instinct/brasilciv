# Fontes do mapa

As consultas de 26 de novembro de 2026 verificaram as fontes abaixo. A primeira tabela contém os dados integrados ao mapa; as seções seguintes registram fontes consultadas para possíveis integrações.

O [aviso de licenças](DATA_LICENSES.md) reúne os créditos e a evidência dos termos de uso. ESA WorldCover usa CC BY 4.0; Copernicus DEM tem licença própria. Natural Earth está em domínio público, e os dados estruturados da Wikidata usam CC0. A verificação dos termos de redistribuição do IBGE, ANA, IPHAN e ANP permanece pendente.

## Fontes integradas

| Uso | Fonte | Resultado observado |
| --- | --- | --- |
| Identificação de UFs | [IBGE Localidades: estados](https://servicodados.ibge.gov.br/api/v1/localidades/estados?orderBy=nome) | 27 registros. |
| Identificação de municípios | [IBGE Localidades: municípios](https://servicodados.ibge.gov.br/api/v1/localidades/municipios?orderBy=nome) | 5.571 registros, incluindo Boa Esperança do Norte, código `5101837`. |
| Limites estaduais | [IBGE Malhas: Brasil por UF](https://servicodados.ibge.gov.br/api/v4/malhas/paises/BR?formato=application/vnd.geo+json&qualidade=minima&intrarregiao=UF) | GeoJSON com 27 feições; cerca de 106 kB. |
| Limites municipais | [IBGE Malhas: municípios do RJ](https://servicodados.ibge.gov.br/api/v4/malhas/estados/33?formato=application/vnd.geo+json&qualidade=minima&intrarregiao=municipio) | Consultas nas 27 UFs cobrem os 5.571 códigos. A API v4 não informa o ano da edição. |
| Sedes municipais | [IBGE Localidades do Brasil 2022](https://geoftp.ibge.gov.br/organizacao_do_territorio/estrutura_territorial/localidades/Localidades_do_Brasil/2022/Localidades_Brasil_gpkg.zip) | Arquivo atualizado em novembro de 2025. Cobre todas as 5.571 sedes, incluindo Boa Esperança do Norte e Fernando de Noronha. |
| População estimada | [IBGE SIDRA, tabela 6579](https://sidra.ibge.gov.br/tabela/6579) | Metadados até 2026; variável `9324`, em pessoas. Amostras reais de São Paulo, Rio de Janeiro e Boa Esperança do Norte. |
| População, área e densidade | [IBGE SIDRA, tabela 4714](https://sidra.ibge.gov.br/tabela/4714) | Metadados do Censo 2022, com nível municipal. Variáveis `93`, `6318` e `614`. |
| PIB municipal | [IBGE SIDRA, tabela 5938](https://sidra.ibge.gov.br/tabela/5938) | PIB total até 2023; variável `37`, em mil reais. São Paulo: `1066825105` mil reais em 2023. |
| Cobertura do solo | [ESA WorldCover 2021 v200](https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/docs/WorldCover_PUM_V2.0.pdf) | GeoTIFFs públicos de 10 m, licença CC BY 4.0. O pipeline amostra classes por vizinho mais próximo e apresenta pixels de 250 m. |
| Relevo | [Copernicus GLO-30](https://copernicus-dem-30m.s3.amazonaws.com/readme.html) | Modelo de superfície de 30 m, edição pública de 2021. O pipeline reduz as amostras por média e preserva as ausências. |
| Costa e massas d'água | [IBGE BC250 2025](https://geoservicos.ibge.gov.br/geoserver/ows) | Máscara do país com ilhas e 46.533 registros de água. IDs do download coincidem com o censo da fonte. Apenas água permanente retira terra da máscara. |
| Rios | [ANA, Base Hidrográfica Ottocodificada](https://www.snirh.gov.br/arcgis/rest/services/INDE/Camadas/MapServer/56) | BHO 2017, edição de 2018: 113.923 trechos únicos na fonte; 87.354 intersectam o recorte brasileiro. A largura desenhada é simbólica. |
| Dunas e praias | [IBGE BDIA e BC250](https://geoservicos.ibge.gov.br/geoserver/ows) | 217 polígonos classificados como duna na BDIA 2026 e 22 praias na BC250 2025. Dunas podem ter vegetação; o mapa separa a forma do terreno da cobertura observada. |
| Marcos | [IPHAN SICG](https://sicg.iphan.gov.br/) e [Wikidata](https://www.wikidata.org/) | O [catálogo atual](../data/curated/landmarks.json) tem 14 marcos: 11 registros IPHAN e três Wikidata. Cada item conserva a coordenada, o código municipal e sua referência visual. |
| Instalações marítimas | [ANP GeoMaps](https://geomaps.anp.gov.br/geoserver/wfs) | 183 registros na camada `geoanp:unidade_de_producao`. A data de corte 26/11/2026 mantém 181 e exclui dois com vigência futura. |
| Biomas naturais | [IBGE Biomas 2025](https://geoftp.ibge.gov.br/informacoes_ambientais/estudos_ambientais/biomas/vetores/2025_Biomas-e-Sistema-Costeiro-Marinho-do-Brasil-1-250000_shp.zip) | Seis biomas, escala 1:250.000. O mapa usa essa classificação como contexto, separado da cobertura do solo. |
| Países vizinhos | [Natural Earth v5.1.2](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_admin_0_countries.geojson) | Limites 1:50 milhões, com 67 anéis dos países relevantes preservados além da grade. |

### Limites dos dados

O Almanaque apresenta a URL, o checksum e a data de cada arquivo usado. O pipeline preserva esses registros nos metadados gerados.

As ilustrações de vegetação exigem classes e posições amostradas em WorldCover. A classe arbórea inclui plantações; a classe herbácea não identifica pastagens. O mapa apresenta o terreno a 250 m e generaliza vetores em até 50 m. A escala das fontes continua limitando sua precisão.

WorldCover classifica como água toda a área amostrada de Fernando de Noronha. A máscara do IBGE conserva a ilha, e o mapa mostra cobertura desconhecida nessa divergência. O pipeline mantém os dados originais e registra os componentes afetados em `geography.cover.conflicts`.

Águas permanentes da BC250 2025 prevalecem sobre a cobertura de 2021. Águas sazonais e de regime desconhecido têm tratamentos distintos. Esses anos não permitem afirmar o nível da água ou a cobertura atual de um ponto.

O cadastro ANP fornece posições e tipos de instalações. Ele não comprova operação atual, produção ou vínculo municipal. Nomes de embarcações não fornecem esse vínculo. Os [relatórios de pesquisa](research/) registram os endpoints e a verificação de cada nova fonte.

Na tabela 5938, as consultas de 2023 retornaram `...` para os valores adicionados da agropecuária e da indústria, além dos serviços. A consulta de São Paulo para 2021 retornou valores numéricos. O aplicativo deve mostrar o ano de cada série e manter ausências como `null`. Não deve apresentar o detalhamento de 2021 como se fosse de 2023.

Boa Esperança do Norte tem `microrregiao: null` na API de localidades. Sua UF está disponível em `regiao-imediata.regiao-intermediaria.UF`. Os adaptadores devem usar a divisão geográfica atual e conferir correspondências entre anos.

O IBGE fornece PIB em mil reais. A normalização deve multiplicar esse valor por mil antes de formatá-lo como reais. O número de registros do cadastro atual não determina a cobertura de séries históricas.

## Fontes consultadas para novas integrações

Agricultura e pecuária têm metadados verificados, mas ainda não aparecem no mapa.

| Uso | Fonte | Evidência disponível |
| --- | --- | --- |
| Agricultura | [IBGE SIDRA, tabela 5457](https://sidra.ibge.gov.br/tabela/5457) | Metadados até 2025, com área colhida e produção por cultura no nível municipal. |
| Pecuária | [IBGE SIDRA, tabela 3939](https://sidra.ibge.gov.br/tabela/3939) | Metadados até 2025, com efetivo por tipo de rebanho no nível municipal. |

### Portais consultados

- O [MDIC publica arquivos de comércio exterior por município](https://www.gov.br/mdic/pt-br/assuntos/comercio-exterior/estatisticas/base-de-dados-bruta), incluindo CSVs municipais de 2025 e uma tabela de municípios. O município é o do exportador ou importador. Esses arquivos não descrevem rotas de carga entre cidades brasileiras. A ingestão dos CSVs ainda precisa de validação.
- O [Inep publica microdados educacionais](https://www.gov.br/inep/pt-br/acesso-a-informacao/dados-abertos/microdados). A escolha dos arquivos e a cobertura municipal ainda precisam de validação.
- O [MapBiomas Brasil](https://brasil.mapbiomas.org/) publica mapas de uso do solo. A legenda da coleção 11 foi verificada, mas o GeoTIFF público consultado retornou HTTP 403. A integração usa WorldCover enquanto não há acesso validado ao raster MapBiomas.

### Fontes candidatas

Investigue RAIS para empregos formais e especialização econômica. Avalie MapBiomas quando houver acesso validado aos dados.

ANEEL pode fornecer usinas; ANM pode fornecer recursos minerais. DNIT, ANTAQ e ANAC podem fornecer infraestrutura. ICMBio pode fornecer áreas protegidas. Essas integrações dependem de amostras verificadas, coordenadas e termos de uso. A consulta ao portal da ANEEL em 26/11/2026 excedeu o tempo limite.

## Regras de integração

Cada fonte deve registrar a URL e o editor, além do checksum e da data do download. Registre o ano de referência, a unidade e a evidência dos termos de uso em [DATA_LICENSES.md](DATA_LICENSES.md). Toda junção territorial deve usar códigos oficiais e informar registros sem correspondência.
