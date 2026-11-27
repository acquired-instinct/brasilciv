# Contrato de métricas

O contrato `brasilciv-analytics-1` define o coletor próprio e o painel privado. A métrica principal é a proporção de visitas que abrem pelo menos três lugares distintos. O serviço usa HTTP e SQLite da biblioteca padrão do Python 3.11 na VM existente, vinculado a `127.0.0.1:8790`.

## Rotas e acesso

A aplicação em produção usa a base `/brasilciv/`. A configuração da base permite desenvolvimento local com os mesmos caminhos relativos.

| Rota externa | Método | Acesso e resposta |
| --- | --- | --- |
| `/brasilciv/events` | POST | Coleta pública de mesma origem; resposta JSON. |
| `/brasilciv/analytics/` | GET | Autenticação Basic; HTML do painel em português. |
| `/brasilciv/analytics/dashboard.js` | GET | Autenticação Basic; módulo do painel. |
| `/brasilciv/analytics/dashboard.css` | GET | Autenticação Basic; estilos do painel. |
| `/brasilciv/analytics/api/summary?days=30` | GET | Autenticação Basic; resumo em JSON. |

O serviço verifica a autenticação antes de toda resposta GET, exceto no endpoint interno de saúde. Isso inclui o conteúdo do painel, caminhos desconhecidos e redirecionamentos como `/analytics` sem a barra final. Ele serve apenas os arquivos explicitamente permitidos em `analytics/web/`, fora do diretório público `web/`. Ele rejeita tentativas de atravessar diretórios e arquivos desconhecidos.

O painel pode carregar os dados públicos existentes de municípios e limites para a geometria do mapa. Os dados de métricas ficam fora da árvore pública, dos artefatos de versões e das raízes dos servidores estáticos.

O Nginx encaminha as rotas de eventos e do painel ao serviço em loopback. Ele não expõe o endpoint interno `GET /health`, que retorna apenas `{"ok":true}`. O serviço não concede acesso CORS e retorna 405 para OPTIONS. O coletor público exige um `Origin` igual à origem configurada da aplicação; origens ausentes, nulas ou diferentes recebem 403. Essa verificação reduz o uso indevido pelo navegador, mas não autentica as informações dos eventos.

A implantação cria uma senha administrativa aleatória de 256 bits e o usuário `admin`. A configuração do serviço guarda apenas um hash PBKDF2-HMAC-SHA256 com salt e pelo menos 600,000 iterações. A implantação grava a URL de acesso e as credenciais em um arquivo local com modo 0600, acessível apenas ao proprietário. Credenciais ficam fora do repositório, da saída dos comandos e das URLs, assim como dos eventos de métricas e dos logs. A produção usa HTTPS. As respostas do painel usam `Cache-Control: no-store`, `Referrer-Policy: no-referrer` e `X-Content-Type-Options: nosniff`.

O serviço guarda apenas hashes de tokens autorizados no cache por 60 segundos, com no máximo 16 entradas. Uma reinicialização limpa o cache, inclusive após a troca de credenciais. Apenas uma verificação de senha fora do cache e um cálculo de resumo podem ocorrer por vez; a sobrecarga retorna 503 com Retry-After. Além dos limites por IP, o proxy limita o tráfego total do painel a 60 requisições por minuto, com rajada de 10. Ele limita as conexões de métricas a 16.

## Privacidade e identidade

O cliente verifica os controles de privacidade antes de criar IDs, ler o armazenamento de métricas ou enviar requisições. Ele desativa a coleta para DNT `1` ou `yes`, Global Privacy Control `true` e o parâmetro exato de URL `analytics=off`. Ele também aceita a opção `brasilciv.analytics.optout` com valor `1` no localStorage. Essa opção exige uma leitura do armazenamento apenas após os outros controles permitirem a coleta.

Com a coleta desativada, o cliente não envia requisições nem grava no armazenamento de métricas. O painel privado nunca inicializa o rastreador.

`browser_id` é um UUIDv4 aleatório. O localStorage o mantém por 90 dias desde a criação, sem estender o prazo a cada visita. `session_id` é um UUIDv4 aleatório no sessionStorage, com expiração após 30 minutos de inatividade do usuário. Recarregar uma aba preserva a sessão enquanto ela não expirar.

Abas separadas normalmente têm visitas separadas, mas navegadores podem clonar o sessionStorage ao duplicar uma aba ou abri-la a partir de outra. Essas abas podem compartilhar uma visita até a expiração; o rastreador não coordena a identidade entre abas.

`page_id` é um novo UUIDv4 para cada carregamento de documento e cada mudança de sessão dentro de um documento. A restauração por BFcache preserva a página e a sessão existentes, exceto quando a expiração por inatividade exige uma nova visita. Se o armazenamento falhar, o rastreador usa IDs e contadores em memória.

A atividade do usuário inclui entradas de ponteiro, teclado, roda do mouse e toque. Uma página visível acumula tempo ativo apenas até 60 segundos após a última atividade. Ocultar a página pausa o tempo ativo imediatamente. A atividade do usuário após 30 minutos cria uma nova sessão e um novo contexto de página. Os contadores cumulativos da página começam em zero nesse contexto. Os metadados da sessão e a decisão de amostragem de desempenho permanecem estáveis entre recarregamentos na mesma sessão.

Os IDs aproximam navegadores e visitas por aba, sem identificar pessoas. Limpar o armazenamento, usar navegação privada ou vários dispositivos e abrir abas simultâneas afeta essas estimativas. O armazenamento de métricas e os logs de requisições do coletor e do painel não retêm IPs de clientes. Esses registros também não retêm user agents originais, impressões digitais do navegador ou texto de buscas. Eles também não retêm URLs de referência ou completas, nem corpos de requisição.

A infraestrutura usa IPs temporariamente para limitar a taxa de requisições. Os logs operacionais existentes do site estático permanecem separados e sem alteração. O aplicativo não executa gravação de sessões nem SDKs de métricas de terceiros.

## Formato de coleta

O cliente envia JSON em UTF-8 com `Content-Type: application/json`; `sendBeacon` usa um Blob com esse tipo. Cada objeto tem exatamente os campos documentados. O servidor rejeita campos desconhecidos, chaves JSON duplicadas, números não finitos e tipos incorretos. Os campos numéricos são inteiros; booleanos não contam como inteiros. O limite do corpo é 16,384 bytes, e o limite de eventos é 20.

O cliente envia o lote ao atingir 20 eventos, após 10 segundos com eventos pendentes, quando a página fica oculta e em pagehide. A fila em memória guarda no máximo 100 eventos e descarta os mais antigos quando enche. Falhas na coleta nunca interrompem o mapa.

O rastreador carrega por uma importação dinâmica opcional. Um módulo bloqueado ou atrasado não atrasa a abertura do mapa. O aplicativo preserva o instante de entrada, o primeiro desenho e o link direto inicial até a inicialização. Também preserva as categorias limitadas de erro de carregamento. Outras ações do usuário antes da chegada do módulo podem ficar sem registro. O cliente descarta lotes com falha sem repetir o envio; a coleta não garante a entrega.

```json
{
  "schema": "brasilciv-analytics-1",
  "browser_id": "1f7736b3-f908-443b-972d-dfa14176b181",
  "session_id": "322c3591-3411-444d-93bb-4a5bd5db606c",
  "page_id": "c0fb31a8-2b5f-4f3c-b5d3-44d242d1f892",
  "device": "desktop",
  "events": [
    {
      "id": "1aec2cbb-e8cb-47e8-88b1-9a01c31a83d4",
      "type": "page_view",
      "data": {
        "source": "linkedin",
        "referrer": "linkedin",
        "utm_source": "linkedin",
        "campaign": "launch",
        "perf_sampled": false,
        "navigation": true
      }
    }
  ]
}
```

Todos os campos UUID usam strings UUIDv4 canônicas em minúsculas. `device` é `mobile`, `tablet` ou `desktop`. O cliente classifica como mobile um dispositivo com ponteiro impreciso e largura da janela abaixo de 768 pixels CSS. Ele classifica os demais dispositivos com ponteiro impreciso como tablet, e os outros como desktop. O cliente envia apenas essa categoria. Cada página mantém sua primeira categoria de dispositivo.

`events` contém de 1 a 20 objetos com exatamente `id`, `type` e `data`. O servidor atribui horários de recebimento em UTC e não aceita horários do cliente. Um lote usa um único contexto de identidade; o cliente envia ou descarta o contexto anterior antes de trocar os IDs. Uma sessão pertence a um navegador, e uma página pertence a uma sessão. Associações conflitantes recebem 409. O servidor valida o lote completo antes de uma inserção atômica.

O servidor elimina duplicatas pelo UUID do evento durante todo o período de retenção. Uma repetição idêntica retorna sucesso sem contar novamente. Reutilizar um UUID de evento com conteúdo ou identidade diferentes recebe 409. Um novo ID não contorna a deduplicação semântica de page_view, load_ready e resumos cumulativos. Ações repetidas do usuário, como reabrir um lugar, continuam válidas como eventos separados.

## Dados dos eventos

Cada evento deve incluir todos os campos de sua linha na tabela, inclusive os campos com valor zero. Nenhum evento transporta texto livre.

| Tipo | Campos exatos de `data` | Significado e limites |
| --- | --- | --- |
| `page_view` | `source`, `referrer`, `utm_source`, `campaign`, `perf_sampled`, `navigation` | Uma vez por contexto de página. Os valores de origem seguem as regras abaixo. Os dois últimos campos são booleanos. `navigation` é true para um carregamento de documento e false para a renovação da sessão por inatividade dentro desse documento. |
| `place_open` | `place_type`, `place_id`, `source`, `lens`, `elapsed_ms` | Uma ação ou um link direto válido abre a ficha de um lugar válido. `source` é `map`, `search`, `deep_link` ou `panel`. `lens` usa os valores de lente definidos abaixo. `elapsed_ms` é o tempo do cliente desde o início da sessão, limitado a um inteiro de 0 a 86,400,000. |
| `search` | `results` | Uma avaliação dos resultados de busca após 400 ms sem digitação. `results` é `0`, `1-5`, `6-11` ou `12+`, todos strings. A lista exibida tem no máximo 12 resultados. Uma entrada normalizada vazia não emite evento. Uma busca normalizada sem alteração nessa página não emite evento até a busca mudar. O texto da busca permanece em memória e nunca entra em um evento. |
| `lens_change` | `lens` | O usuário muda para uma lente diferente. A configuração inicial ou padrão da lente e os redesenhos não emitem evento. |
| `share_copy` | `place_type`, `place_id` | Um `clipboard.writeText` copia com sucesso o link do lugar selecionado. Falhas na cópia não emitem evento. A URL copiada preserva origin, pathname e hash e remove todos os parâmetros de consulta. |
| `load_ready` | `duration_ms` | Uma vez por página de navegação, após o primeiro desenho bem-sucedido no Canvas. Inteiro de 0 a 300,000, limitado pelo cliente. O tempo começa na inicialização do rastreador, antes do carregamento dos dados da aplicação. Ocultar o painel de carregamento, por si só, não estabelece que o mapa está pronto. |
| `load_error` | `resource`, `reason` | Um evento por par único de recurso e motivo em cada página. Os valores permitidos de recurso e motivo aparecem abaixo. |
| `page_summary` | `active_ms`, `motion_frames`, `motion_slow_frames`, `motion_draw_ms`, `settled_frames`, `settled_slow_frames`, `settled_draw_ms` | Contadores cumulativos desse contexto de página. Contadores de tempo são inteiros de 0 a 86,400,000; contadores de quadros são inteiros de 0 a 10,000,000. Quadros lentos não podem superar o total de quadros da categoria. Páginas fora da amostra enviam zero em todos os contadores de quadros. |

`place_type` é `municipality`, `state`, `landmark` ou `platform`. Na inicialização, o servidor confere `(place_type, place_id)` nos dados públicos atuais. Ele verifica municípios e estados por `id`, marcos em `sites.landmarks` e instalações em `sites.platforms`. Ele exclui `excludedFuturePlatforms`. A string tem de 1 a 80 caracteres; a presença nos dados fornece a validação final.

O cliente não pode fornecer nomes, população, junções geográficas ou IDs arbitrários. Um lugar distinto é a tupla exata `(place_type, place_id)`.

Os valores de lente são `base`, `population`, `gdp` ou `density`. Um link direto registra sua lente ativa em place_open; lens_change mede apenas as trocas do usuário. Reabrir uma ficha já selecionada pode contar outra abertura se uma nova ação do usuário a solicitar. Desenhar novamente uma ficha, mudar a câmera e redimensionar a janela não contam. A origem panel cobre links para lugares dentro de outra ficha.

Os valores de recurso de carregamento são `meta`, `world`, `municipalities`, `states`, `boundaries`, `geography`, `sites`, `terrain_overview` ou `terrain_tile`. Os valores de motivo são `http`, `network`, `decode` ou `other`. O cliente classifica a falha localmente e descarta mensagens, pilhas de execução, textos de status e URLs. Falhas na visão geral do terreno e nos blocos posteriores têm pontos de captura próprios. Elas podem ocorrer fora da captura inicial de erros de carregamento.

## Origem das visitas e desempenho

`source` e `referrer` são `direct`, `linkedin`, `x`, `search` ou `other`. `utm_source` é `none`, `linkedin`, `x`, `search` ou `other`. `campaign` é `none`, `launch` ou `other`. Antes de classificar, o cliente converte valores UTM para minúsculas e remove espaços nas extremidades; ele nunca envia o conteúdo original. Um parâmetro UTM ausente ou vazio corresponde a `none`. A única string de campanha reconhecida é `launch`; todas as outras campanhas não vazias correspondem a `other`.

Os aliases de origem UTM são `linkedin` ou `ln` para linkedin; `x`, `twitter` ou `t.co` para x. `google`, `bing`, `duckduckgo` ou `search` correspondem a search. Outros valores não vazios correspondem a other. `source` usa utm_source quando seu valor difere de none, e referrer nos demais casos. O primeiro page_view fixa a origem da visita; navegações posteriores não podem sobrescrevê-la.

O classificador de referência lê apenas o hostname em memória. Referências vazias ou de mesma origem correspondem a direct. Hostnames iguais a `linkedin.com` ou `lnkd.in`, ou seus subdomínios, correspondem a linkedin. `x.com`, `twitter.com` e `t.co` correspondem a x. `google.com`, `google.com.br`, `bing.com` e `duckduckgo.com` correspondem a search. Outros hosts correspondem a other.

Correspondências por sufixo exigem um ponto como limite. O cliente descarta o hostname após a classificação.

O cliente seleciona 10% das sessões para medir desempenho, por uma decisão aleatória que preserva na sessão. As medições de prontidão e os erros de carregamento se aplicam a todas as sessões. O mapa recebe callbacks opcionais `onReady` e `onFrame`. Ele chama onReady uma vez após o primeiro desenho. O cliente fornece onFrame apenas para sessões da amostra; o desenho fora da amostra não executa chamadas de tempo para métricas.

Um desenho da amostra usa duas chamadas a `performance.now()` para medir o trabalho de desenho no Canvas. Um desenho é lento quando sua duração supera 33.34 ms. O mapa classifica desenhos como `motion` enquanto a câmera se move ou há um gesto de ponteiro ativo. Nos demais casos, o mapa usa `settled`. Essa medida exclui intervalos ociosos entre callbacks de animação e não mede os FPS da tela. O rastreador acumula durações em ponto flutuante na memória e arredonda os milissegundos cumulativos apenas ao emitir um resumo.

O servidor mantém o máximo de cada contador cumulativo de página e depois soma os contadores das páginas de uma visita. Repetições fora de ordem e envios sucessivos não podem aumentar indevidamente o tempo ativo ou os quadros. Os contadores param em seus limites. A suspensão por BFcache pausa o tempo ativo sem destruir o mapa. Deslocar o mapa, alterar a aproximação ou desenhar um quadro não dispara um evento individual.

## API de resumo

`GET /brasilciv/analytics/api/summary?days=30` aceita exatamente um parâmetro `days` com valor `7`, `30` ou `90`; a omissão significa 30. Outros parâmetros ou days repetido retornam 400. Os horários usam UTC ISO 8601 com `Z` no final. A janela começa à meia-noite UTC de `days - 1` dias de calendário antes de hoje e termina no instante de geração da resposta. O dia atual é parcial.

O grupo analisado contém visitas cujo primeiro recebimento aceito está em `[start, end)`. O serviço inclui seus eventos aceitos e os últimos contadores cumulativos de página até end. Ele conta uma visita mesmo sem page_view. A origem assume direct/none, e a amostragem de desempenho assume false até chegar um page_view. A classificação de retornos também usa visitas anteriores à janela que ainda estão no período de retenção.

Todos os campos de contagem são inteiros não negativos; frações usam de 0 a 1 e arredondam para seis casas decimais. Cada taxa, média ou percentil retorna null quando seu denominador ou conjunto de observações está vazio. Um denominador não vazio com numerador zero produz zero.

A resposta tem exatamente os campos de primeiro nível e as estruturas internas abaixo. O exemplo omite as linhas dos arrays para facilitar a leitura. O serviço inclui toda linha obrigatória de categoria fixa, mesmo quando ela não tem eventos.

```json
{
  "schema": "brasilciv-analytics-summary-1",
  "window": {"days": 30, "start": "2026-10-28T00:00:00Z", "end": "2026-11-26T16:00:00Z", "timezone": "UTC", "partial_today": true},
  "coverage": {"retention_days": 90, "earliest_receipt": null, "browser_identity": "anonymous_browser", "performance_sample_rate": 0.1, "population_year": 2026},
  "totals": {"visits": 0, "browsers": 0, "page_views": 0, "exploring_visits": 0, "exploration_rate": null, "avg_distinct_places": null, "active_ms": 0, "avg_active_ms": null, "returning_visits": 0, "returning_browsers": 0, "returning_visit_rate": null, "place_opens": 0, "share_copies": 0, "opened_visits": 0, "first_place_p50_ms": null, "first_place_p95_ms": null},
  "distinct_places": [],
  "daily": [],
  "popular_places": [],
  "place_sources": [],
  "search": {"evaluations": 0, "no_result_evaluations": 0, "no_result_rate": null, "result_buckets": []},
  "lenses": [],
  "acquisition": [],
  "performance": [],
  "load_errors": [],
  "municipalities": []
}
```

| Campo | Estrutura das linhas e regras |
| --- | --- |
| `distinct_places` | `{bucket,visits}` para `0`, `1`, `2`, `3-5`, `6+`, nessa ordem, incluindo linhas com zero. |
| `daily` | `{date,visits,browsers,exploring_visits,exploration_rate}` para cada dia UTC da janela, em ordem crescente. O primeiro recebimento da visita define seu dia. |
| `popular_places` | `{place_type,place_id,name,state_id,municipality_id,opens,visits,browsers,share_copies}` para até 25 lugares por tipo com pelo menos uma abertura. Ordene por visits decrescente, opens decrescente, depois por tipo e ID crescentes. IDs de relações geográficas ausentes são null. Cada visita ou navegador conta uma vez por lugar. |
| `place_sources` | `{source,opens,visits}` para map, search, deep_link e panel, nessa ordem, incluindo linhas com zero. Uma visita pode aparecer em várias linhas. |
| `search.result_buckets` | `{bucket,evaluations}` para `0`, `1-5`, `6-11`, `12+`, nessa ordem, incluindo linhas com zero. |
| `lenses` | `{lens,changes,visits,place_opens}` para base, population, gdp e density, nessa ordem. Visits conta visitas distintas com lens_change ou place_open para a lente. O uso da lente padrão não é inferido. |
| `acquisition` | `{source,referrer,utm_source,campaign,visits,browsers,exploring_visits,exploration_rate}` apenas para combinações observadas, em ordem decrescente de visits e depois crescente dos campos de enumeração. |
| `performance` | `{device,visits,navigation_pages,ready_pages,load_error_pages,load_error_rate,ready_p50_ms,ready_p95_ms,sampled_visits,sampled_pages,motion,settled}` para mobile, tablet e desktop, nessa ordem. `motion` e `settled` contêm, cada um, `{frames,slow_frames,slow_rate,draw_ms,avg_draw_ms}`. |
| `load_errors` | `{device,resource,reason,events,pages}` para combinações observadas, em ordem decrescente de events e depois crescente dos campos de enumeração. |
| `municipalities` | `{id,name,state_id,population,opens,visits,browsers,visits_per_100k}` para cada município atual, em ordem de ID. A lista de municípios e a população vêm dos dados públicos. |

`visits` conta IDs de sessão distintos; `browsers` conta IDs de navegador distintos. `page_views` conta apenas páginas de navegação. `exploring_visits` conta visitas com três ou mais lugares distintos de qualquer tipo aceito. `exploration_rate` divide exploring_visits por visits.

`avg_distinct_places` divide a soma dos lugares distintos de cada visita por visits, incluindo visitas sem aberturas. `avg_active_ms` divide active_ms por visits. As contagens de compartilhamento incluem apenas eventos de cópia bem-sucedida.

`opened_visits` conta visitas com pelo menos um place_open. O menor place_open.elapsed_ms aceito por visita fornece seu tempo até o primeiro lugar. Os dois percentis first_place usam a regra nearest-rank nessas visitas e retornam null quando nenhuma abriu um lugar. O cliente preserva o início da sessão entre recarregamentos; a renovação por inatividade redefine esse início. Esse valor é uma duração limitada, sem aceitar um horário enviado pelo cliente.

Uma visita de retorno tem outra visita do mesmo navegador, ainda retida, em um dia UTC anterior. Novas visitas no mesmo dia não se qualificam. `returning_browsers` conta navegadores com pelo menos uma visita qualificada na janela, e `returning_visit_rate` divide returning_visits por visits. O serviço deriva essa condição dos recebimentos no servidor, nunca de uma informação do cliente. O histórico de retorno cobre apenas dados ainda retidos.

`navigation_pages` conta páginas com page_view.navigation true. `ready_pages` conta aquelas com load_ready; o primeiro load_ready aceito por página fornece sua duração. `load_error_pages` conta páginas de navegação com algum load_error, incluindo erros recuperáveis de terreno. Sua taxa divide por navigation_pages. A ausência de load_ready sem um erro não comprova falha. Os percentis usam a regra nearest-rank nas durações de prontidão observadas.

`sampled_pages` e `sampled_visits` contam contextos da amostra de desempenho com pelo menos um quadro medido. As taxas de quadros lentos dividem slow_frames por frames. O tempo médio de desenho divide draw_ms por frames. Os resumos incluem todos os eventos de erro de carregamento, independentemente de o mapa ter ficado pronto depois.

O interesse municipal usa apenas aberturas de fichas de municípios. As visitas de um município contam cada sessão no máximo uma vez; os navegadores contam cada navegador no máximo uma vez. Abrir um marco não acrescenta uma visita municipal. Aberturas de estados e instalações também não acrescentam visitas municipais.

Registros de instalações da ANP têm municipality_id null, exceto quando a fonte fornece explicitamente uma relação válida. Nomes nunca estabelecem essa relação.

`visits_per_100k = visits / population * 100000`, com arredondamento para seis casas decimais. População ausente ou não positiva produz null, enquanto zero visitas com população positiva produz zero. A população vem da estimativa IBGE 2026 em `meta.metrics.population`. A normalização descreve o interesse em relação à população residente, sem indicar a residência dos visitantes.

O painel chama a métrica principal de "Visitas com 3 ou mais lugares" e as visitas de retorno de "Retornos em outro dia". O mapa alterna entre "Visitas únicas" e "Visitas por 100 mil habitantes", com o ano da população visível. Ele informa que os IDs aproximam navegadores anônimos e que o dia UTC atual é parcial. Também informa que as métricas de tempo de desenho usam uma amostra de 10% das sessões.

O painel distingue valores zero de valores ausentes. Todos os rótulos, erros e mensagens de acessibilidade voltados ao usuário usam português brasileiro.

## Retenção e respostas HTTP

O banco fica em `/var/lib/brasilciv-analytics/analytics.sqlite3`, fora das versões publicadas e das raízes do site, sob a conta do serviço. O `max_page_count` do SQLite limita o banco a 1 GiB por padrão. SQLITE_FULL retorna 503 na ingestão, enquanto o painel privado e o mapa estático permanecem disponíveis.

Na inicialização e pelo menos uma vez por dia, o serviço remove eventos, identificadores e linhas derivadas com mais de 90 dias. Ele usa o horário de recebimento no servidor e não mantém histórico permanente de navegadores. Caches de resumo, se existirem, seguem o mesmo limite. IDs de eventos expiram com os dados retidos correspondentes. A política de backup do banco não deve estender a retenção de identificadores além de 90 dias.

| Status | Resultado JSON e uso |
| --- | --- |
| 202 | `{"accepted":2,"duplicates":1}` após confirmar a gravação de um lote. As contagens correspondem a inserções de UUIDs de evento e repetições idênticas. Duplicatas semânticas podem contar como aceitas, mas não alteram as métricas. |
| 400 | `{"error":"invalid_request"}` para JSON malformado, esquema incompatível, falhas de validação ou parâmetros inválidos de resumo. |
| 401 | `{"error":"unauthorized"}` para credenciais ausentes ou incorretas em todo GET do serviço, exceto o endpoint interno de saúde, com `WWW-Authenticate: Basic realm="brasilciv analytics", charset="UTF-8"`. |
| 403 | `{"error":"forbidden_origin"}` para origens não permitidas no coletor. |
| 404 | `{"error":"not_found"}` para rotas GET desconhecidas com autenticação ou rotas POST desconhecidas. |
| 405 | `{"error":"method_not_allowed"}` e um cabeçalho Allow com o método aceito. |
| 409 | `{"error":"identity_conflict"}` para conflitos de conteúdo no ID do evento, conflitos de associação de identidade ou contextos de sessão ou página expirados. |
| 413 | `{"error":"payload_too_large"}` acima de 16,384 bytes ou 20 eventos. |
| 415 | `{"error":"unsupported_media_type"}` para uma requisição ao coletor sem application/json. |
| 429 | O proxy limita o coletor a 30 requisições por minuto por IP, com rajada de 20, e retorna Retry-After. O cliente tolera um erro do proxy fora do formato JSON. |
| 503 | `{"error":"temporarily_unavailable"}` quando o armazenamento não pode confirmar a gravação ou a capacidade de verificação de senha ou cálculo de resumo está ocupada. Respostas por falta de capacidade incluem Retry-After: 2. Não há gravações parciais. |

O cliente pode repetir uma vez um lote com falha, com os mesmos UUIDs após um atraso. A repetição respeita sua fila e seu tempo de vida. Ele nunca repete uma falha de validação 4xx. Um envio por sendBeacon com a página oculta pode não expor o resultado; a entrega não é garantida. O resumo descreve os eventos recebidos, sem afirmar que mede todo o tráfego.
