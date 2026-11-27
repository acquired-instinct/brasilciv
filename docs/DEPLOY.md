# Hospedagem

O mapa é um site estático. Publique o conteúdo de `web/`, incluindo `data/`, em um servidor HTTP. O navegador usa módulos JavaScript; abrir `index.html` pelo sistema de arquivos não carrega o mapa corretamente.

## Execução local

Use Python 3.11 ou superior, na raiz do projeto:

```sh
python3 -m pipeline serve --port 8766
```

Abra `http://127.0.0.1:8766`. Os dados gerados acompanham o repositório. A execução local não precisa reconstruir nem baixar as fontes nacionais.

## Servidor estático

Valide o conteúdo antes de publicar:

```sh
python3 -m pipeline check
npm test
```

Configure a raiz do servidor para a pasta `web/`. O exemplo abaixo usa nginx em uma porta local, atrás de um terminador HTTPS:

```nginx
server {
    listen 127.0.0.1:8080;
    root /srv/brasilciv/web;
    index index.html;

    gzip on;
    gzip_vary on;
    gzip_types text/css application/javascript text/javascript application/json;

    location / {
        add_header Cache-Control no-cache;
        try_files $uri $uri/ =404;
    }

    location ~ \.gz$ {
        gzip off;
        default_type application/gzip;
        add_header Cache-Control no-cache;
        try_files $uri =404;
    }
}
```

Os arquivos não têm hashes no nome. A revalidação evita misturar módulos e dados de versões diferentes. Confira a configuração com `nginx -t` antes de recarregar o serviço.

Se um proxy encaminhar `/brasilciv/` para essa raiz, preserve a barra final e use HTTP/1.1 na conexão com a origem. Isso permite a compressão HTTP dos JSON. O navegador carrega `data/geography/overview.json` primeiro; os blocos locais entram conforme a área visível. `geography.json.gz` permanece como fonte para auditoria e reconstrução.

Uma instância com outro endereço deve atualizar as URLs canônicas e de compartilhamento em `web/index.html`. O mapa usa caminhos relativos para seus módulos e dados.

## Métricas opcionais

O mapa funciona sem o coletor. Para hospedar as métricas, consulte [ANALYTICS.md](ANALYTICS.md). Mantenha credenciais, bancos SQLite e backups fora da raiz pública. Os arquivos deste repositório descrevem exemplos de configuração; cada instalação define suas contas, rede e gestão de segredos.
