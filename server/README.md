# Servidor do ranking

O ranking online do Darwin GP é um programa Node.js sem dependências: um arquivo só, que guarda os pilotos enviados num arquivo JSON e cronometra cada um sozinho, com o mesmo simulador da página. O tempo que o navegador mede nunca conta.

Todos os endereços, caminhos e tokens abaixo são exemplos: troque `ranking.exemplo.com.br`, `exemplo.com.br` e as pastas pelos seus.

## Requisitos

- Node.js 20.19 ou mais novo na linha 20, 22.7 ou mais novo na linha 22, ou qualquer versão da 24 em diante. O servidor é um módulo ES num arquivo `.js` sozinho, e as versões anteriores não rodam um arquivo assim sem um `package.json` ao lado.
- Nenhum pacote do npm no servidor: o arquivo usa só módulos nativos do Node.
- Um proxy reverso com HTTPS na frente, na mesma máquina (Caddy ou nginx, exemplos abaixo).
- Memória e processador modestos: cada piloto enviado corre os 12 circuitos em até 2 threads, entre 0,1 e 1,5 s por piloto.

## Gerar o arquivo do servidor

Na sua máquina, no repositório:

```sh
npm ci
npm run build:server
```

O resultado é `dist-server/main.js`: o servidor inteiro, com o simulador e o código das threads que recalculam os tempos. Copie só esse arquivo para o servidor, por exemplo para `/opt/darwin-gp/main.js`, e rode-o com um Node das versões acima (`node --version`). A pasta pode trazer também a imagem de prévia da página (`og.jpg`); o servidor não usa.

Para testar na sua máquina, `npm run server` gera o arquivo em `.cache/server/` e sobe em modo de desenvolvimento: `127.0.0.1:8787`, só para a própria máquina, dados em `.cache/server-data/` e páginas de `http://localhost:<porta>` aceitas. A página em `npm run dev` já chama `http://localhost:8787`.

Para atualizar, gere de novo, troque o `main.js` e reinicie o serviço. O arquivo de dados continua o mesmo.

## Variáveis de ambiente

- `PORT`: a porta HTTP, de 1 a 65535. Padrão: 8787.
- `DATA_DIR`: obrigatória. A pasta do arquivo de dados, `ranking.json`; é criada na primeira gravação.
- `ALLOWED_ORIGINS`: obrigatória. As origens das páginas que podem chamar a API, separadas por vírgula, sem caminho nem barra no fim, como `https://exemplo.com.br,https://www.exemplo.com.br`.
- `ADMIN_TOKEN`: opcional. O token de administrador, com pelo menos 24 caracteres ASCII visíveis e sem espaço (`openssl rand -hex 32` gera um). Sem ele, ninguém modera.
- `TRUST_PROXY`: `1` atrás do proxy, ou ausente. Com `1`, o IP de cada pedido é o último endereço de `X-Forwarded-For`, o que o proxy escreveu, e o servidor só escuta em `127.0.0.1`: o proxy precisa rodar na mesma máquina. Sem ela, o servidor escuta em todas as interfaces e o IP é o endereço da conexão.

Uma variável errada faz o servidor sair com código 1 e uma linha dizendo qual. O resto é fixo:

- uma ou duas threads de recálculo (os núcleos menos um, no máximo duas);
- até 16 envios esperando, e acima disso a resposta "ocupado" (503);
- por IP, 10 envios por hora, 30 renomeações ou remoções por hora (as feitas com o token de administrador não contam) e 120 outros pedidos por minuto (um endereço IPv6 conta pelo seu /64, o bloco de uma conexão);
- corpo de até 16 KB.

## Serviço `systemd`

Crie um usuário sem login e o arquivo com o token de administrador, legível só pelo root:

```sh
sudo useradd --system --no-create-home --shell /usr/sbin/nologin darwin-gp
sudo install -d -m 700 /etc/darwin-gp
printf 'ADMIN_TOKEN=%s\n' "$(openssl rand -hex 32)" | sudo tee /etc/darwin-gp/ranking.env > /dev/null
sudo chmod 600 /etc/darwin-gp/ranking.env
```

Guarde o token num gerenciador de senhas: é ele que renomeia e apaga pilotos.

`/etc/systemd/system/darwin-gp-ranking.service`:

```ini
[Unit]
Description=Darwin GP ranking
After=network.target

[Service]
Type=simple
User=darwin-gp
Group=darwin-gp
# Um Node 20.19+, 22.7+ ou 24+ (veja Requisitos): o da distribuição pode ser mais velho.
ExecStart=/usr/bin/node /opt/darwin-gp/main.js
Environment=PORT=8787
Environment=DATA_DIR=/var/lib/darwin-gp
Environment=ALLOWED_ORIGINS=https://exemplo.com.br,https://www.exemplo.com.br
Environment=TRUST_PROXY=1
EnvironmentFile=/etc/darwin-gp/ranking.env
Restart=on-failure
RestartSec=5
# Cria /var/lib/darwin-gp com o dono certo; é a única pasta em que o serviço grava.
StateDirectory=darwin-gp
StateDirectoryMode=0700
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now darwin-gp-ranking
journalctl -u darwin-gp-ranking -f
```

Ao subir, o serviço escreve uma linha como `Darwin GP ranking on 127.0.0.1:8787, 3 drivers in /var/lib/darwin-gp/ranking.json`. `systemctl stop` responde os pedidos em andamento e depois fecha as threads.

Com `TRUST_PROXY=1`, a porta 8787 só responde à própria máquina (`127.0.0.1`): o único caminho de fora é o proxy. Ninguém chega direto nela para escrever o próprio `X-Forwarded-For` e escapar dos limites por IP.

## Proxy reverso com HTTPS

O proxy roda na mesma máquina que o servidor e o chama em `127.0.0.1:8787`, o único endereço em que ele escuta com `TRUST_PROXY=1`.

Com uma CDN ou um balanceador de carga na frente do Caddy ou do nginx, "quem conectou" passa a ser esse intermediário, e todos os visitantes que chegam por ele dividem um limite só. Deixe o endereço do ranking fora do proxy da CDN, ou configure o proxy para escrever o endereço do próprio visitante como o último de `X-Forwarded-For`; nenhum dos dois caminhos foi testado.

### Caddy

O Caddy pede o certificado sozinho. Ele descarta o `X-Forwarded-For` que vem de fora e escreve o seu, com o endereço de quem conectou.

```caddyfile
ranking.exemplo.com.br {
    reverse_proxy 127.0.0.1:8787
}
```

### nginx

Com o certificado do Let's Encrypt (por exemplo `sudo certbot certonly --nginx -d ranking.exemplo.com.br`):

```nginx
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name ranking.exemplo.com.br;

    ssl_certificate     /etc/letsencrypt/live/ranking.exemplo.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ranking.exemplo.com.br/privkey.pem;

    # O servidor recusa corpos acima de 16 KB; o limite daqui fica um pouco acima, para a recusa ser dele.
    client_max_body_size 32k;

    location /api/ {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        # Um endereço só, o de quem conectou: o servidor lê o último da lista.
        proxy_set_header X-Forwarded-For $remote_addr;
        # Um envio só responde quando o recálculo do piloto termina.
        proxy_read_timeout 60s;
    }
}

server {
    listen 80;
    listen [::]:80;
    server_name ranking.exemplo.com.br;
    return 301 https://$host$request_uri;
}
```

Confira de fora: `curl https://ranking.exemplo.com.br/api/saude` responde `{"ok":true,"brainVersion":"…"}`.

## Backup do `ranking.json`

Todos os pilotos ficam em `DATA_DIR/ranking.json`. O servidor grava o arquivo inteiro a cada mudança: escreve `ranking.json.tmp`, manda para o disco e renomeia por cima do antigo. Por isso uma cópia feita a qualquer momento é sempre um arquivo inteiro, sem parar o serviço.

Uma cópia por dia, guardando 30 dias, no `crontab` do root (no cron, `%` se escreve `\%`):

```sh
sudo install -d -m 700 /var/backups/darwin-gp
```

```cron
15 4 * * * cp /var/lib/darwin-gp/ranking.json /var/backups/darwin-gp/ranking-$(date +\%F).json && find /var/backups/darwin-gp -name 'ranking-*.json' -mtime +30 -delete
```

Leve também uma cópia para fora do VPS de vez em quando. O arquivo guarda só o hash de cada token de edição, nunca o token, mas mantenha as cópias legíveis só pelo root.

### Se o arquivo não ler

Um `ranking.json` que o servidor não lê faz o serviço sair com código 1, sem gravar nada: ele nunca começa vazio por cima dos dados. A mensagem diz o arquivo e o motivo, e aponta o piloto quando é um deles, por exemplo `cannot read /var/lib/darwin-gp/ranking.json: pilots[12]: results[3]: distance is not a number`.

1. Veja o motivo: `journalctl -u darwin-gp-ranking -n 20`.
2. Guarde o arquivo como está: `sudo cp /var/lib/darwin-gp/ranking.json /var/backups/darwin-gp/ranking-quebrado.json`.
3. Corrija o trecho apontado, se o arquivo foi editado à mão, ou volte a última cópia boa:

   ```sh
   sudo cp /var/backups/darwin-gp/ranking-AAAA-MM-DD.json /var/lib/darwin-gp/ranking.json
   sudo chown darwin-gp:darwin-gp /var/lib/darwin-gp/ranking.json
   sudo chmod 600 /var/lib/darwin-gp/ranking.json
   ```

4. Suba de novo: `sudo systemctl start darwin-gp-ranking`.

Os pilotos enviados depois da cópia saem do ranking de vez: a página guarda que já foram enviados e não oferece enviá-los de novo. Um piloto salvo na página que nunca foi enviado continua podendo ir ao ranking. Outros casos:

- `format 2, this server reads format 1`: o arquivo é de outra versão do servidor. Use o `main.js` da mesma versão.
- Um `ranking.json.tmp` sobrando é uma gravação interrompida: pode apagar. O `ranking.json` ao lado é o último estado inteiro.
- Sem nenhum `ranking.json`, o servidor começa vazio. Só apague o arquivo de propósito.

## Moderação por `curl`

O id de um piloto aparece no ranking: `curl -s 'https://ranking.exemplo.com.br/api/ranking/geral?limite=100'`. Para não deixar o token no histórico do shell, leia-o sem eco e cole quando pedir:

```sh
read -rs ADMIN_TOKEN
```

Renomear (vale o token de administrador ou o token de edição de quem enviou):

```sh
curl -X PATCH https://ranking.exemplo.com.br/api/pilotos/<id> \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Lince Sereno 9"}'
```

Para tirar um nome ofensivo, renomeie o piloto primeiro e só depois apague: os que descendem dele guardam o nome dele como ancestral, e depois de apagado nenhum pedido muda esse nome.

Apagar (só o administrador):

```sh
curl -X DELETE https://ranking.exemplo.com.br/api/pilotos/<id> \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

As respostas:

- 200 com o piloto renomeado;
- 204 quando apagou;
- 403 com o token errado;
- 404 para um id que não existe;
- 422 `bad-name` para um nome recusado: de 3 a 24 caracteres, só letras, números, espaço e hífen, sem palavra bloqueada.

Um piloto apagado sai do ranking; os que descendem dele continuam mostrando o nome dele.

## Ligar a página ao servidor

A página lê o endereço da API de `VITE_RANKING_API` na hora do build: um endereço absoluto, como `https://ranking.exemplo.com.br`.

```sh
VITE_RANKING_API=https://ranking.exemplo.com.br npm run build
```

- No GitHub Pages, crie a variável do repositório `RANKING_API` (Settings → Secrets and variables → Actions → Variables) com o endereço. O workflow de publicação a passa como `VITE_RANKING_API` no build.
- `ALLOWED_ORIGINS` precisa ter a origem de cada lugar que serve a página: o domínio próprio e o do GitHub Pages (`https://<usuário>.github.io`, sem o `/darwin-gp/`, porque a origem não leva caminho).
- Sem `VITE_RANKING_API`, ou com o servidor fora do ar, a seção mostra "Ranking indisponível" e o resto da página segue normal.
