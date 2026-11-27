# Marcos municipais: fontes e desenho

O IPHAN permite montar um catálogo brasileiro com coordenadas publicadas e códigos municipais. A primeira seleção proposta tem 14 lugares nas cinco regiões. Cada lugar terá arte própria e uma fonte visível. A seleção é editorial; ela não afirma que todos os municípios têm um marco cadastrado.

A consulta ocorreu em 26 de novembro de 2026. O arquivo [marcos-candidatos.json](2026-11-26-marcos-candidatos.json) contém os registros verificados, as coordenadas e o resultado das conferências territoriais. Nenhum arquivo do aplicativo mudou nesta pesquisa.

## Fontes verificadas

O [GeoServer do IPHAN](https://geoserver.iphan.gov.br/geoserver/wfs?service=WFS&version=2.0.0&request=GetCapabilities) respondeu com um catálogo WFS válido. A camada `SICG:tg_bem_classificacao`, intitulada "Bens Materiais", informou 53.385 registros. Ela fornece geometria pontual, `id_bem`, nome, classificação e `co_iphan`. O código `SP3550308BIED00001`, por exemplo, identifica o registro do edifício do MASP e contém o código IBGE `3550308`.

Uma consulta por 11 valores de `id_bem` retornou os 11 registros esperados. A URL completa fica no JSON de pesquisa e pode passar por `Source.download()` durante a implementação. O serviço declara EPSG:4674; o pedido com `srsName=EPSG:4326` retorna GeoJSON em longitude e latitude. A [ficha pública do Teatro Amazonas](https://sicg.iphan.gov.br/sicg/bem/visualizar/40) também respondeu e mostrou o registro correto.

A camada `SICG:Bem_Protecao` informou 19.192 registros, com tipo e condição da proteção. Esses totais contam linhas, não municípios ou monumentos distintos. A camada geral inclui acervos, sítios arqueológicos e conjuntos urbanos, além de edifícios. O MASP aparece como edifício no registro 113 e como acervo de cavaletes no registro 189. A curadoria precisa conservar essa distinção.

O IPHAN não informou licença ou restrições no `GetCapabilities`. Preserve a atribuição e confira os termos antes de republicar uma cópia ampla do catálogo. A data `dt_cadastro` corresponde ao cadastro do registro; ela não define o ano de construção nem o ano da geometria.

A Wikidata forneceu nomes em português e coordenadas `P625` para os três complementos do catálogo. Sua [política de licenciamento](https://www.wikidata.org/wiki/Wikidata:Licensing) declara CC0 para dados estruturados. A propriedade `P131` pode apontar para um bairro; a conferência municipal também precisa usar o IBGE.

As tentativas de acessar o XML e a página de Brasília da UNESCO retornaram HTTP 403. A pesquisa não validou a ingestão da UNESCO. OSM continua candidato para ampliar pontos de interesse; esta etapa não testou sua ingestão.

## Catálogo inicial proposto

Os pontos abaixo vieram dos registros consultados. Os motivos de arte ainda precisam de conferência visual antes da implementação.

| Município e código IBGE | Marco e fonte | Motivo proposto |
| --- | --- | --- |
| São Paulo, `3550308` | [MASP, IPHAN 113](https://sicg.iphan.gov.br/sicg/bem/visualizar/113) | Pórticos vermelhos e volume suspenso. |
| Rio de Janeiro, `3304557` | [Cristo Redentor, IPHAN 4015](https://sicg.iphan.gov.br/sicg/bem/visualizar/4015) | Estátua com braços abertos. |
| Brasília, `5300108` | [Congresso Nacional, IPHAN 753](https://sicg.iphan.gov.br/sicg/bem/visualizar/753) | Torres gêmeas e cúpulas opostas. |
| Manaus, `1302603` | [Teatro Amazonas, IPHAN 40](https://sicg.iphan.gov.br/sicg/bem/visualizar/40) | Corpo rosado e cúpula colorida. |
| Belém, `1501402` | [Ver-o-Peso, IPHAN 780](https://sicg.iphan.gov.br/sicg/bem/visualizar/780) | Mercado de ferro e quatro torres. |
| Salvador, `2927408` | [Elevador Lacerda, IPHAN 20](https://sicg.iphan.gov.br/sicg/bem/visualizar/20) | Torre e passarela para a Cidade Alta. |
| Fortaleza, `2304400` | [Teatro José de Alencar, IPHAN 71](https://sicg.iphan.gov.br/sicg/bem/visualizar/71) | Fachada metálica com arcos. |
| Natal, `2408102` | [Forte dos Reis Magos, IPHAN 1057](https://sicg.iphan.gov.br/sicg/bem/visualizar/1057) | Planta da fortificação junto ao estuário. |
| Ouro Preto, `3146107` | [São Francisco de Assis, IPHAN 648](https://sicg.iphan.gov.br/sicg/bem/visualizar/648) | Fachada barroca e torres arredondadas. |
| São Miguel das Missões, `4319158` | [Missão de São Miguel Arcanjo, IPHAN 33057](https://sicg.iphan.gov.br/sicg/bem/visualizar/33057) | Fachada das ruínas em pedra avermelhada. |
| Cuiabá, `5103403` | [Rosário e São Benedito, IPHAN 47394](https://sicg.iphan.gov.br/sicg/bem/visualizar/47394) | Fachada e torre da igreja. |
| Curitiba, `4106902` | [Jardim Botânico, Wikidata Q94923](https://www.wikidata.org/wiki/Q94923) | Estufa de vidro com cúpula central. |
| Porto Alegre, `4314902` | [Usina do Gasômetro, Wikidata Q9092064](https://www.wikidata.org/wiki/Q9092064) | Edifício industrial e chaminé. |
| São Luís, `2111300` | [Palácio dos Leões, Wikidata Q9054673](https://www.wikidata.org/wiki/Q9054673) | Fachada do palácio e leões no acesso. |

## Precisão territorial

Todos os 14 códigos existem no cadastro atual. Treze pontos caem dentro dos polígonos municipais atuais do aplicativo. O ponto do Forte dos Reis Magos, publicado pelo IPHAN como `[-35.195, -5.7564]`, fica fora da versão simplificada de Natal.

A consulta municipal com [qualidade mínima](https://servicodados.ibge.gov.br/api/v4/malhas/municipios/2408102?formato=application/vnd.geo%2Bjson&qualidade=minima) retornou 487 bytes e excluiu o ponto. A mesma consulta com [qualidade máxima](https://servicodados.ibge.gov.br/api/v4/malhas/municipios/2408102?formato=application/vnd.geo%2Bjson&qualidade=maxima) retornou 3.915 bytes e incluiu tanto o ponto do IPHAN quanto o da Wikidata.

Use a malha mais detalhada quando a simplificação gerar uma divergência costeira. Preserve a coordenada publicada do monumento. O teste deve impedir deslocamentos para a sede municipal ou para o hexágono terrestre mais próximo.

## Reuso do usaciv

`web/js/render/art/sites.js` contém `stamp`, o pedestal de `drawWonder` e `drawPlaque`. O cache de desenhos e o acabamento das placas podem apoiar os novos motivos. O registro de reuso deve conservar a licença MIT e os hashes dos arquivos de origem.

`web/js/ext/layers/model.js` liga cada identificador a um motivo em `WONDER_MOTIF_BY_ID`. Esse vínculo explícito é adequado para o catálogo brasileiro. Os marcos personalizados exigem motivos explícitos. Remova a escolha genérica por hash e os motivos aleatórios do desenho. O desenho da Estátua da Liberdade também não descreve o Cristo Redentor.

O posicionamento americano move pontos para hexágonos livres ao redor das cidades. O Brasilciv deve manter o ponto real e resolver a sobreposição na tela. Uma placa deslocada pode conservar uma linha até a posição verdadeira. As áreas de clique devem vir dos elementos que o quadro desenhou.

## Implementação recomendada

Acrescente um arquivo estático de marcos, com identificador estável, código municipal, nome publicado e nome curto. Cada registro deve guardar longitude, latitude e a fonte; o pipeline calcula as coordenadas projetadas. Um campo `motif` liga o registro à arte própria. O responsável pelo contrato define o formato final antes de alterar produtor e consumidores.

A ficha municipal pode mostrar "Marcos do município", com nome, fonte e ação "Ver no mapa". Um município sem entrada deve informar "Marcos ainda não cadastrados". A interface deve declarar a cobertura editorial; a presença no catálogo não determina importância nem número de visitantes.

O cadastro e a arte devem crescer em etapas separadas. Novos registros verificados podem ter um ponto identificado enquanto aguardam arte própria. A validação deve detectar motivos desconhecidos, duplicatas e códigos sem correspondência. Os testes devem cobrir o Forte dos Reis Magos e marcos no mesmo hexágono. Também devem conferir as coordenadas após o ajuste das placas.

Dunas, rios e demais formas naturais precisam da geometria e da classificação da camada física. Um ponto turístico associado pode ter ficha própria, mas sua ilustração não deve criar relevo ou vegetação ao redor. A pesquisa geográfica em paralelo trata dessas fontes.
