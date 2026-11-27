# Contribuição

Contribuições por pull request são bem-vindas no [repositório Brasilciv](https://github.com/acquired-instinct/brasilciv). Descreva o problema e o resultado esperado em português. Para uma mudança ampla ou uma nova fonte, abra uma issue antes de implementar para combinar o escopo.

## Ambiente local

Use Python 3.11 ou superior, [uv](https://docs.astral.sh/uv/getting-started/installation/) e Node.js 22. Crie um fork, clone sua cópia e trabalhe em uma branch própria. Execute os comandos na raiz do repositório:

```sh
uv sync --frozen --extra geo
python3 -m pipeline serve --port 8766
```

Abra [http://127.0.0.1:8766](http://127.0.0.1:8766). O site usa os dados incluídos no repositório. O navegador carrega módulos JavaScript diretamente; não há instalação de pacotes npm nem compilação do frontend.

## Alterações e testes

Mantenha cada PR focado no problema descrito. Siga o estilo dos arquivos próximos: quatro espaços em Python, dois em JavaScript e CSS, com strings entre aspas duplas. Para mudanças de comportamento, inclua um teste que confira o resultado. Use amostras pequenas e downloads simulados nos testes de fontes.

Antes de alterar um esquema, atualize [DATA_CONTRACTS.md](docs/DATA_CONTRACTS.md) e ajuste o gerador e o consumidor juntos. O [índice técnico](docs/README.md) inclui os contratos de entrega geográfica e métricas.

Execute as verificações antes de abrir o PR:

```sh
uv run --frozen --extra geo python -m unittest discover -s tests
npm test
python3 -m pipeline check
```

Para mudanças visuais, confira o mapa no navegador e anexe uma captura com as dimensões da janela. Teste o fluxo afetado, incluindo pesquisa ou navegação por toque quando a mudança alcançar essas interações. Informe os comandos executados e qualquer verificação que não conseguiu concluir.

## Fontes e dados gerados

Consulte [FONTES.md](docs/FONTES.md) e [DATA_LICENSES.md](docs/DATA_LICENSES.md) antes de integrar ou atualizar dados. Registre o editor e a URL original, com o ano de referência e as unidades. Inclua a evidência dos termos de uso e preserve os créditos exigidos.

Use `Source.download()` para manter a procedência dos arquivos, com checksum e data de download. Faça as junções territoriais por códigos oficiais e mantenha valores ausentes como `null`. Dados de anos distintos precisam continuar identificáveis no mapa.

Reconstrua os dados apenas quando a alteração exigir. O comando abaixo consulta serviços externos, pode baixar centenas de rasters e substitui os arquivos gerados em `web/data/`:

```sh
uv run --frozen --extra geo python -m pipeline all
```

Com o cache completo em `data/raw/`, use:

```sh
uv run --frozen --extra geo python -m pipeline all --offline
```

A CI usa testes com amostras e valida os dados incluídos; ela não executa esses downloads. Em PRs com dados gerados, informe o comando de geração e explique as diferenças. Mantenha downloads e arquivos intermediários fora do commit.

## Licenças e privacidade

Contribuições de código seguem a [licença MIT](LICENSE). Preserve os avisos de copyright existentes. Dados e imagens de terceiros exigem seus próprios termos e créditos. Os links de fotografias no catálogo de marcos são referências visuais. Para incluir uma imagem, registre uma licença que autorize sua distribuição.

Use dados sintéticos em exemplos e testes. Não inclua credenciais, arquivos `.env`, bancos de métricas ou dados de usuários em commits, capturas ou descrições de PR. Para relatar uma vulnerabilidade, use o canal privado descrito em [SECURITY.md](SECURITY.md).
