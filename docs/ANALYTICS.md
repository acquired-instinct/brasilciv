# Métricas de uso

O coletor opcional usa Python e SQLite. O painel exige autenticação. O repositório contém o código e testes sintéticos; os dados de visitantes e as credenciais pertencem a cada instalação.

## Leitura dos números

O painel mostra exploração de lugares, buscas sem resultado, lentes, cópias de links e origem das visitas. Uma cópia concluída não confirma publicação em outra rede. As métricas usam identificadores aleatórios de navegador e visita, sem texto das buscas ou gravações de sessão.

Uma visita termina após 30 minutos sem interação. Abas normalmente têm visitas separadas; abas duplicadas podem compartilhar um identificador. Esses identificadores não representam pessoas. Limpar o armazenamento ou trocar de dispositivo cria outro navegador.

As janelas de 7, 30 e 90 dias usam UTC e incluem o dia atual incompleto. Tempo ativo para após 60 segundos sem interação e quando a página fica oculta. O tempo de desenho usa uma amostra de 10% das visitas e separa movimento de repouso; ele não mede FPS.

DNT, GPC e `?analytics=off` desativam a coleta. O Almanaque também oferece esse controle. O mapa continua funcionando quando o serviço está indisponível. O [contrato das métricas](ANALYTICS_CONTRACT.md) define os eventos e os cálculos.

## Configuração da instalação

Gere credenciais em uma pasta privada fora do repositório. Este exemplo configura uma instalação sob `/brasilciv`:

```sh
python3 scripts/analytics-access.py ../brasilciv-access \
  --origin https://mapa.example.org --base-path /brasilciv
```

Informe a origem HTTPS da sua instalação. Para desenvolvimento, o gerador aceita HTTP em localhost. Use `--base-path ''` quando o mapa ocupar a raiz do domínio.

O gerador aceita domínios ASCII comuns, IPv4 decimal completo e IPv6 entre colchetes. Ele recusa domínios internacionalizados, formas abreviadas de IPv4 e endereços IPv4 embutidos em IPv6. A origem gravada usa host minúsculo e omite portas padrão, conforme o cabeçalho enviado pelo navegador.

O gerador cria uma senha aleatória e grava `access.json` e `config.json` com permissão 0600, dentro de uma pasta 0700. Ele recusa sobrescrever arquivos existentes. `config.json` contém um hash PBKDF2-SHA256, com salt aleatório e 600 mil iterações. Guarde `access.json` num gerenciador de senhas.

Inicie o serviço na raiz do projeto:

```sh
python3 -m analytics.server \
  --database ../brasilciv-private/analytics.sqlite3 \
  --data-root web/data \
  --static-root analytics/web \
  --config ../brasilciv-access/config.json
```

O serviço escuta apenas em `127.0.0.1:8790`. Termine HTTPS em um proxy e encaminhe as rotas `/events`, `/analytics` e `/analytics/` para esse serviço. Se o mapa usar um prefixo, remova esse prefixo antes do encaminhamento. Preserve o cabeçalho `Origin` e a autenticação do painel.

`ops/analytics/origin.conf` contém as rotas locais. `ops/analytics/limits.conf` define zonas de limite no contexto `http` do nginx; as rotas precisam aplicar `limit_req` e `limit_conn` para usá-las. O arquivo `ops/analytics/brasilciv-analytics.service` exemplifica a execução com usuário dedicado e diretórios restritos. Adapte caminhos e limites à instalação antes de ativar o serviço.

## Operação

Verifique a disponibilidade com `curl http://127.0.0.1:8790/health`. O serviço remove registros com mais de 90 dias e limita o banco a 1 GiB. Quando não consegue gravar, responde 503. A reversão do código deve preservar o banco e a configuração de autenticação.

As rotas de coleta e painel desativam logs de acesso para evitar guardar endereços e parâmetros de pedidos. Mantenha backups privados fora de `web/` e do Git. O painel não envia eventos, e seus links abrem o mapa com `analytics=off`.
