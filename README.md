# Brasilciv

[Abra o mapa](https://escarlate.com/brasilciv/) para explorar o Brasil com dados públicos e interface em português.

![Mapa nacional do Brasilciv com estados e sedes municipais](docs/images/mapa-brasil.jpg)

O Brasilciv apresenta as 27 unidades da federação e os 5.571 registros municipais do IBGE em um mapa de estratégia. A experiência visual parte do [usaciv, de Andrej Karpathy](https://karpathy.ai/usaciv/), com terreno em hexágonos e cidades desenhadas em Canvas.

A pesquisa aceita nomes sem acentos e códigos IBGE. As fichas mostram população estimada de 2026 e PIB de 2023, além da área e densidade do Censo 2022. As lentes comparam população, PIB e densidade; os links compartilháveis recuperam o lugar e a lente escolhidos.

O mapa inclui cobertura do solo e relevo, com rios e massas d'água das fontes oficiais. Uma coleção inicial reúne 14 marcos com desenhos próprios. A camada marítima mostra 181 instalações do cadastro da ANP, com posições e tipos publicados pela agência.

## Execução local

Use Python 3.11 ou superior. Os dados gerados já estão no repositório; o servidor local usa apenas a biblioteca padrão.

```sh
git clone https://github.com/acquired-instinct/brasilciv.git
cd brasilciv
python3 -m pipeline serve --port 8766
```

Abra [http://127.0.0.1:8766](http://127.0.0.1:8766). O navegador carrega uma visão geral em JSON e busca os blocos de detalhe conforme a área visível. A [documentação de publicação](docs/DEPLOY.md) explica a hospedagem estática e a compressão HTTP.

## Contribuição

O [guia de contribuição](CONTRIBUTING.md) explica o fluxo de pull requests e os cuidados com novas fontes. Para rodar todas as verificações, instale [uv](https://docs.astral.sh/uv/getting-started/installation/) e Node.js 22:

```sh
uv sync --frozen --extra geo
uv run --frozen --extra geo python -m unittest discover -s tests
npm test
python3 -m pipeline check
```

O grupo `geo` inclui as dependências geográficas dos testes e da geração de dados. Os testes JavaScript usam o executor do Node, sem instalação de pacotes. Reconstruir os dados exige downloads grandes; o guia descreve esse processo separado da execução local.

## Estrutura

| Diretório | Conteúdo |
| --- | --- |
| `web/` | Site estático com JavaScript ES modules, Canvas 2D e CSS, sem compilação. |
| `web/data/` | JSON e imagens gerados para o mapa. |
| `pipeline/` | Adaptadores de fontes, geração e validação em Python. |
| `data/curated/` | Catálogo de marcos com referências de origem. |
| `tests/` | Testes Python e JavaScript com amostras pequenas. |
| `analytics/` | Coletor opcional de métricas e painel. |
| `docs/` | Contratos, fontes e instruções de publicação. |

A [documentação técnica](docs/README.md) reúne os contratos do mapa. As [métricas de uso](docs/ANALYTICS.md) têm controles de privacidade no Almanaque e respeitam DNT, GPC e `?analytics=off`. O mapa funciona sem o coletor.

## Limites dos dados

O [catálogo de fontes](docs/FONTES.md) registra os anos e a cobertura de cada conjunto. A apresentação reduz o ESA WorldCover 2021 de 10 m para pixels de 250 m. A classe arbórea inclui plantações, e as linhas desenhadas nos cultivos são ilustrativas. O Copernicus GLO-30 mede a superfície, com influência de árvores e construções.

As fontes de hidrografia e cobertura têm anos distintos. Elas não informam o nível da água ou a cobertura atual de um ponto. A largura dos rios é simbólica. Em Fernando de Noronha, o mapa preserva a ilha do IBGE e mostra cobertura desconhecida onde WorldCover contradiz esse limite.

Boa Esperança do Norte tem população atual, mas as séries anteriores à sua instalação permanecem indisponíveis. As malhas municipais usam a qualidade mínima do IBGE, exceto Natal, em qualidade máxima. A API não informa o ano da edição. O catálogo da ANP usa a data de corte de 26/11/2026 e exclui dois registros com vigência futura. As posições cadastrais não comprovam operação atual nem vínculo municipal.

## Origem e licenças

O código e a arte procedural original usam a [licença MIT](LICENSE), com os créditos a Andrej Karpathy e Alberto Escarlate. O [registro de reuso](docs/reuso.json) identifica os arquivos vindos do usaciv e seus hashes de origem.

Os dados seguem os termos de cada fonte. O [aviso de licenças de dados](docs/DATA_LICENSES.md) reúne os créditos de ESA WorldCover e Copernicus, além das demais fontes. A verificação dos termos de redistribuição de algumas bases brasileiras permanece pendente. A MIT do código não se aplica automaticamente a esses dados.
