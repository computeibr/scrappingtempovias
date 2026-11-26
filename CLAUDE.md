# Tempovias — Contexto do Projeto

## O que é
Plataforma full-stack para monitoramento automático do tempo de viagem em rotas urbanas do Rio de Janeiro (CETRIO / Prefeitura Rio). O backend coleta dados do Google Maps a cada 5 minutos via Puppeteer; o frontend React exibe dashboards com mapa, gráficos e filtros históricos.

## Stack
- **Backend:** Node.js + Express + Sequelize + node-cron + Puppeteer
- **Frontend:** React 18 + Vite + Tailwind CSS + Recharts + @react-google-maps/api
- **Banco:** **PostgreSQL** (`models/db.js` usa dialect `postgres`)
- **Processo:** **Docker + EasyPanel** (produção) | nodemon (desenvolvimento local)
- **Auth:** JWT (bcryptjs + jsonwebtoken); dois middlewares: `eAdmin` (qualquer logado) e `soAdmin` (perfilId=99) em `middlewares/auth.js`
- **Datas/Fuso:** `luxon` (principal — dashboard e filtros) + `moment` (legado em alguns helpers)

## Infraestrutura de produção
- **VPS:** 8 cores CPU, 32 GB RAM
- **Deploy:** Docker + EasyPanel (lê o `docker-compose.yml` do repositório Git)
- **O usuário não tem Docker localmente** — todo ambiente roda na VPS via EasyPanel
- `ecosystem.config.js` **não é usado na VPS** (lá é só Docker) — é usado na **máquina local** (coletora ETL principal) via PM2, iniciado por `scripts/iniciar.bat`
- Em produção: `ETL_FAST_MODE=true` e `ETL_CONCURRENCY=20` (confirmado nos logs)
- CPU fica em ~60% durante o ciclo ETL (25s a cada 5 min) — considerado aceitável

## Estrutura de pastas
```
/                       ← backend Express (porta 3001)
├── app.js              ← entry point; ETL carregado condicionalmente via ETL_ENABLED=true
├── Dockerfile          ← multi-stage: node:18-alpine build + Chromium para Puppeteer
├── docker-compose.yml  ← serviço único: app (postgres gerenciado pelo EasyPanel separadamente)
├── ecosystem.config.js ← PM2 da máquina local (ETL principal) — não usado na VPS (Docker)
├── scripts/iniciar.bat ← sobe o ETL local com PM2 (não reinicia se já rodando) e exibe os logs
├── init.sql            ← cria tabelas, colunas novas e índice; safe para re-execução (IF NOT EXISTS)
├── controller/
│   ├── etl.js          ← scraping paralelo com worker pool; cron a cada 5 min + execução imediata
│   ├── auth.js         ← login, criar-usuario, CRUD de usuários (GET/PUT/DELETE /api/auth/usuarios)
│   ├── dashboard.js    ← endpoints filtrados por visibilidade do usuário (usa rotasVisiveis helper)
│   ├── monitor.js      ← GET /api/monitor filtrado por visibilidade; retorna campo `categoria`
│   ├── health.js       ← GET / (público), GET /detalhes (soAdmin), POST /test-email (soAdmin)
│   ├── rotasvia.js     ← CRUD de rotas + autoria + compartilhamento + rotas órfãs
│   ├── waze.js         ← GET /api/waze/* — só SELECT nas tabelas waze_* (e tempovias nas comparações)
│   └── wazeColetor.js  ← coletor do Waze → banco; carregado pelo app.js com WAZE_ENABLED=true (failover pelo ETL_FAILOVER)
├── scripts/
│   ├── coletarWaze.js  ← coletor antigo em arquivos (5 min, sem banco) — `npm run waze`; mantido em paralelo na transição
│   └── importarWazeArquivos.js ← importa os arquivos .jsonl para as tabelas waze_* (idempotente; `--simular` só conta)
├── waze/trafficview/   ← dados da coleta Waze (AAAA-MM-DD.jsonl + rotas.json + ultimo.json + backup bruto/AAAA-MM-DD/HH-MM.json.gz, ~80 KB por coleta ≈ 23 MB/dia) — no .gitignore
├── waze/comparacoes.json ← liga rota Google (id do banco) a rota Waze + data da obra (versionado)
├── utils/
│   ├── rotasVisiveis.js  ← helper compartilhado: Admin→todas; outros→suas+legadas+públicas+compartilhadas+categorias compartilhadas (usado também em /minhas e /similares)
│   └── monitorSistema.js ← loop setInterval 60s: alerta por e-mail se CPU da VPS > threshold
├── models/
│   ├── db.js           ← Sequelize dialect postgres; suporte a DB_SSL via env
│   ├── User.js         ← tabela users
│   ├── rotasvia.js     ← tabela tv_tempo_via (id, name, url, geometry, categoria, creatorId)
│   ├── routeShare.js   ← tabela route_shares (id, routeId, email) — compartilhamento view-only
│   ├── routeAccessRequest.js ← tabela route_access_requests (routeId, requesterId, status) — pedidos de acesso
│   ├── categoryShare.js ← tabela category_shares (ownerId, categoria, email|NULL) — categoria pública/compartilhada
│   └── tempovias.js    ← tabela tempovias (id, viaId FK, nomedarota, tempo, km, leitura, urlfoto)
├── middlewares/
│   ├── auth.js         ← eAdmin + soAdmin; ambos expõem req.userId E req.userRole
│   └── acl.js          ← helper por lista de perfilIds (menos usado)
└── frontend/           ← React + Vite (porta 3000 no dev)
    ├── src/
    │   ├── pages/Login.jsx
    │   ├── pages/Dashboard.jsx      ← sem mapa (custo API); linha ref. histórica no gráfico; master-detail mobile
    │   ├── pages/Waze.jsx           ← Admin only: lista das rotas gravadas do Waze (abre com todas; filtro "Só rotatórias" opcional; topo "N rotas no feed · N coletas · última às"; coluna "Gravando desde" = primeira vez no feed), gráfico observado × histórico Waze, faixa de situação de cada leitura
    │   ├── pages/Mapa.jsx           ← mapa Google Maps + dropdown de filtro por categoria (múltipla seleção) + modal com gráfico ao clicar (todos os usuários)
    │   ├── pages/Perfil.jsx         ← todos os usuários: editar nome, e-mail, senha e avatar (sem alterar perfilId)
    │   ├── pages/Admin.jsx         ← CRUD de rotas + preview mapa (fitBounds) + validação visual de campos + compartilhamento inline
    │   ├── pages/Ajustes.jsx       ← Admin only: assume autoria de rotas órfãs (creatorId IS NULL)
    │   ├── pages/Saude.jsx         ← Admin only: status, ETL, e-mail+teste, CPU/RAM ao vivo (1s); badge origem ETL
    │   ├── pages/Usuarios.jsx      ← CRUD de usuários (só Admin 99)
    │   ├── pages/Monitor/          ← filtros: status + limiar variação (>5/25/50/75%); grid tela inteira; RouteCard header/main/footer
    │   ├── pages/Feriados/
    │   ├── pages/Metodologia/      ← acordeão por seção (fonte: biblioteca/*.md); seções Antes × Depois e Waze (só Admin, `soAdmin: true`), termos "mais lento/rápido que o normal", FAQ de comparação
    │   ├── components/AppShell.jsx ← h-dvh, bottom tab bar scrollável (todos itens), colapso sidebar desktop, avatar → /perfil
    │   ├── components/RouteMap.jsx ← Google Maps + DirectionsService
    │   ├── components/TimeChart.jsx ← linha azul (média período) + linha celeste tracejada (ref. 3 sem. mesmo dia)
    │   ├── components/StatsCards.jsx ← card hora atual vs. referência histórica com variação %
    │   ├── components/FilterPanel.jsx
    │   ├── contexts/AuthContext.jsx ← JWT no localStorage (tv_token, tv_user)
    │   ├── services/api.js          ← axios com interceptors JWT
    │   └── utils/mapUtils.js        ← parser de URLs do Google Maps
    └── .env.example    ← VITE_GOOGLE_MAPS_KEY
```

## Banco de dados — tabelas
| Tabela | Descrição |
|---|---|
| `tv_tempo_via` | Rotas: id, name, url, geometry, **categoria**, **creatorId** (FK→users), **publica** (BOOLEAN, default false), createdAt, updatedAt |
| `route_shares` | Compartilhamentos: id, routeId (FK→tv_tempo_via), email, createdAt, updatedAt; UNIQUE(routeId,email) |
| `category_shares` | Compartilhamento por categoria: id, ownerId (FK→users CASCADE), categoria, email (NULL = categoria pública), createdAt, updatedAt; UNIQUE NULLS NOT DISTINCT(ownerId,categoria,email) |
| `route_access_requests` | Pedidos de acesso: id, routeId (FK→tv_tempo_via CASCADE), requesterId (FK→users CASCADE), status (`pendente`/`aprovado`/`recusado`), createdAt, updatedAt; UNIQUE(routeId,requesterId) |
| `tempovias` | Histórico: id, viaId (FK), nomedarota, tempo, km, leitura (timestamp), urlfoto, createdAt, updatedAt |
| `users` | Usuários: id, name, email, password (bcrypt), perfilId (1=View, 2=User, 99=Admin), **avatarUrl** (VARCHAR 500, nullable), createdAt, updatedAt |
| `etl_heartbeat` | Failover ETL: id=1 (única linha), last_run (TIMESTAMPTZ), source ('local' ou 'vps') |
| `waze_rotas` | Catálogo Waze: id (**código da rota no Waze**, VARCHAR), feed (nome do feed no .env — nunca a URL), name, from_name, to_name, length (m), line (JSONB [[lat,lng]]), primeira_vez, ultima_vez |
| `waze_rota_versoes` | Versões do traçado: rota_id, length, line (NULL quando o antigo não foi guardado), desde; UNIQUE(rota_id, desde) |
| `waze_leituras` | Leituras a cada 5 min: rota_id, coletado_em, update_time (= início da faixa de 5 min da coleta, ms), time_s, historic_time_s, length_m, jam_level, situacao (`ok`/`sem_dados`/`ausente`); UNIQUE(rota_id, update_time) — computador e VPS não duplicam |

> Todos os `.sync()` estão **comentados** — o Sequelize não cria/altera tabelas automaticamente.
> O schema é criado pelo `init.sql`. Novas colunas usam `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` — seguro rodar em banco já existente.
> **Em produção:** executar manualmente os `ALTER TABLE` e `CREATE TABLE route_shares` do `init.sql` pois o init só roda automaticamente no primeiro boot do container.

## Controle de acesso (ACL)
| perfilId | Nome | Acesso |
|----------|------|--------|
| 1 | View | Dashboard apenas (somente leitura) |
| 2 | User | Dashboard + Gerenciar Rotas (criar e visualizar as suas; editar/remover as suas) |
| 99 | Admin | Acesso total: dashboard, CRUD de todas as rotas, usuários, Ajustes |

- Sidebar (`AppShell.jsx`) exibe itens de acordo com o perfil
- `Admin.jsx` redireciona para `/` se `perfilId < 2`
- `Usuarios.jsx`, `Ajustes.jsx` e `Saude.jsx` redirecionam para `/` se `perfilId !== 99`
- Backend: editar/remover rota exige ser o criador da rota **ou** Admin (não mais `soAdmin` exclusivo)

## Módulo de Rotas — regras de negócio
### Autoria
- Toda rota criada vincula `creatorId = req.userId` automaticamente
- Rotas antigas sem `creatorId` são chamadas de **"legadas"** ou **"órfãs"** — visíveis a todos até serem reivindicadas

### Visibilidade (`GET /api/rotas/rotasvia/minhas`)
- **Admin**: vê todas as rotas
- **User/View**: vê rotas onde `creatorId = userId` OU `creatorId IS NULL` (legadas) OU `publica = true` OU email do usuário está em `route_shares` OU (`creatorId`, `categoria`) bate com uma regra de `category_shares` pública ou com seu e-mail

### Permissão de escrita
- Função `temPermissaoEscrita(routeId, userId, userRole)`: retorna `true` se Admin ou se o usuário é o `creatorId`
- Compartilhamento é **somente leitura** — usuário compartilhado não pode editar/remover

### Compartilhamento
- Criador ou Admin adicionam e-mails via `POST /api/rotas/rotasvia/:id/compartilhar`
- Painel inline no `Admin.jsx` lista e-mails compartilhados com botão "remover"
- Rota compartilhada exibe badge "compartilhado" no frontend

### Rotas públicas
- Coluna `publica` (BOOLEAN, default false); checkbox "Rota pública" no cadastro e na edição em `Admin.jsx`
- Rota pública é visível (somente leitura) a todos os usuários logados — Dashboard, Monitor, Mapa e Gerenciar Rotas; badge "pública" na lista
- Edição/remoção continuam restritas ao criador ou Admin
- `PUT` só altera `publica` se o campo vier no body

### Categoria pública / compartilhada (regra contínua)
- Tabela `category_shares` (ownerId, categoria, email); `email NULL` = categoria pública
- A regra vale **só para as rotas que o dono criou** naquela categoria — categoria é texto livre e dois usuários podem usar o mesmo nome; assim ninguém expõe rotas alheias
- Contínua: rota nova (ou editada) para a categoria herda a visibilidade na hora; mudar a rota de categoria a tira da regra
- Match exato do texto da categoria
- UI: ícone de compartilhar no cabeçalho de cada categoria em `Admin.jsx` (só aparece se o usuário criou ≥1 rota nela) → checkbox "Categoria pública" + lista de e-mails; badges "pública" / "compartilhada (N)" no cabeçalho
- Rotas vistas via categoria compartilhada por e-mail ganham o badge "↗" (`isSharedWithMe`)

### Rotas parecidas e pedido de acesso (evitar duplicatas)
- Ao cadastrar, `Admin.jsx` chama `POST /rotasvia/similares` (debounce 600ms) com o nome digitado e, após "Visualizar", o traçado (`geometry`)
- Compara com **todas** as rotas (inclusive as que o usuário não vê) e devolve só nome, categoria, nome do criador, motivo e situação de acesso — **nunca URL nem traçado**
- **Trajeto**: início e fim da polyline a até 15% do comprimento da rota (teto 200 m), mesmo sentido — tolerância proporcional evita falso positivo em rotas curtas de sentido oposto (ex.: Delfim Moreira ~140 m)
- **Nome**: normaliza acentos, ignora stopwords (av, rua, sentido, de...) e números; parecido = ≥2 palavras em comum (ou todas, se só 1) e ≥60% das palavras do nome menor
- Aviso amarelo "Já existem rotas parecidas" **não bloqueia** o cadastro; cada item mostra "Sua rota", "Você já vê esta rota", "Pedido enviado" ou botão "Pedir acesso"/"Pedir novamente"
- Pedido de acesso: `POST /rotasvia/:id/pedir-acesso` (não vale para legadas nem para a própria rota); recusado pode ser pedido de novo
- Criador (ou Admin) vê painel "Pedidos de acesso" no topo de Gerenciar Rotas; **aprovar = cria `route_shares` com o e-mail do solicitante** (somente leitura); recusar só muda o status

### Rotas órfãs (página Ajustes)
- `GET /api/rotas/rotasvia/orfas` — lista rotas com `creatorId IS NULL`
- `POST /api/rotas/rotasvia/orfas/assumir` — Admin passa array de `routeIds` (ou vazio para assumir todas)
- Frontend `/ajustes`: lista com checkboxes, "Assumir selecionadas", "Assumir todas", "Assumir" individual

## Endpoints da API
| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| POST | `/api/auth/login` | — | Autenticação, retorna JWT |
| POST | `/api/auth/criar-usuario` | soAdmin | Cria novo usuário |
| GET | `/api/auth/usuarios` | soAdmin | Lista todos os usuários (inclui avatarUrl) |
| PUT | `/api/auth/usuarios/:id` | soAdmin | Edita nome, e-mail, perfil e/ou senha |
| DELETE | `/api/auth/usuarios/:id` | soAdmin | Remove usuário (não pode auto-remover) |
| PUT | `/api/auth/me` | eAdmin | Usuário edita seus próprios dados (nome, e-mail, senha — sem perfilId) |
| POST | `/api/auth/me/avatar` | eAdmin | Usuário faz upload da sua própria foto de perfil |
| POST | `/api/auth/usuarios/:id/avatar` | soAdmin | Admin faz upload de foto para qualquer usuário |
| DELETE | `/api/auth/usuarios/:id/avatar` | soAdmin | Admin remove foto de perfil de qualquer usuário |
| GET | `/api/dashboard/resumo` | eAdmin | Contadores filtrados por visibilidade do usuário |
| GET | `/api/dashboard/rotas` | eAdmin | Rotas visíveis ao usuário (suas + legadas + compartilhadas) |
| GET | `/api/dashboard/historico/:id` | eAdmin | Médias por hora + evolução diária com filtros |
| GET | `/api/dashboard/snapshot` | eAdmin | Última leitura das rotas visíveis ao usuário (mapa) |
| GET | `/api/dashboard/ultimas/:id` | eAdmin | Últimas leituras com paginação |
| GET | `/api/monitor` | eAdmin | Rotas visíveis ao usuário com variação e média histórica; inclui campo `categoria` |
| GET | `/api/health` | — | Status público: ok, última leitura, ETL ativo, email configurado |
| GET | `/api/health/live` | soAdmin | **Sem banco** — loadavg, CPU% processo, memória; polled a cada 1s no frontend |
| GET | `/api/health/detalhes` | soAdmin | Métricas completas com DB: ETL config, email, memória+heapLimite, uptime |
| POST | `/api/health/test-email` | soAdmin | Envia e-mail de teste imediatamente (independe de falhas) |
| GET | `/api/rotas/rotasvia` ou `/rota/rotasvia` | — | **Público / ETL** — todas as rotas sem filtro |
| GET | `/api/rotas/rotasvia/minhas` | eAdmin | Rotas visíveis ao usuário (suas + legadas + compartilhadas) |
| GET | `/api/rotas/rotasvia/orfas` | soAdmin | Rotas com `creatorId IS NULL` |
| POST | `/api/rotas/rotasvia` | eAdmin | Cria rota; vincula `creatorId` automaticamente |
| PUT | `/api/rotas/rotasvia/:id` | eAdmin | Edita rota (criador ou admin) |
| DELETE | `/api/rotas/rotasvia/:id` | eAdmin | Remove rota (criador ou admin) |
| POST | `/api/rotas/rotasvia/:id/compartilhar` | eAdmin | Adiciona e-mail ao compartilhamento (criador ou admin) |
| DELETE | `/api/rotas/rotasvia/:id/compartilhar/:email` | eAdmin | Remove e-mail do compartilhamento (criador ou admin) |
| GET | `/api/rotas/rotasvia/categorias/compartilhamentos` | eAdmin | Regras de categoria do usuário: `[{ categoria, publica, emails[] }]` |
| POST | `/api/rotas/rotasvia/categorias/compartilhar` | eAdmin | `{ categoria, publica: true }` ou `{ categoria, email }` |
| DELETE | `/api/rotas/rotasvia/categorias/compartilhar?categoria=&email=` | eAdmin | Remove regra (sem `email` = deixa de ser pública) |
| POST | `/api/rotas/rotasvia/similares` | eAdmin | Rotas parecidas (nome e/ou traçado) — só nome, categoria, criador, motivo, acesso |
| POST | `/api/rotas/rotasvia/:id/pedir-acesso` | eAdmin | Pede acesso de visualização ao criador da rota |
| GET | `/api/rotas/rotasvia/pedidos` | eAdmin | Pedidos pendentes nas rotas do usuário (Admin: todas) |
| POST | `/api/rotas/rotasvia/pedidos/:id/responder` | eAdmin | `{ aprovar: true/false }` — aprovar cria compartilhamento (criador ou admin) |
| POST | `/api/rotas/rotasvia/orfas/assumir` | soAdmin | Atribui `creatorId` a rotas órfãs (array de IDs ou vazio = todas) |
| GET | `/api/waze/rotas?dias=` | eAdmin | Catálogo das rotas Waze + resumo no período (mediana observada, mediana histórico Waze, leituras ok/sem dados/ausentes) |
| GET | `/api/waze/serie/:id?dias=` | eAdmin | Leituras de uma rota Waze com status `ok`/`semDados`/`ausente` |
| GET | `/api/waze/comparacoes` | eAdmin | Antes (Google, 4 semanas antes da obra) × depois (Waze, desde a obra): mediana por hora, dias úteis e fim de semana |
| GET | `/api/waze/dia?fonte=&id=&data=` (fonte `google` ou `waze`) | eAdmin | Média por hora (min) de uma rota num dia — Google (SELECT) ou Waze (arquivos); informa feriado |
| GET | `/api/waze/linha/:id` | eAdmin | Traçado ([lat, lng]) da rota do Waze, do catálogo local |
| GET | `/api/comparar-rota/waze/:id` (mesmos parâmetros) | soAdmin | Antes × depois de uma rota do Waze: mesmas contas + típico do Waze, % sem trânsito (ausente) e edições do traçado |
| GET | `/api/comparar-rota/:id?aIni=&aFim=&bIni=&bFim=&dias=&horas=&feriados=` | eAdmin | Antes × depois da mesma rota (Google): médias, p90, via livre, pico, desvios, normalidade, série diária — só rotas visíveis ao usuário |

**Parâmetros de `/historico/:id`:**
- `dataInicio` / `dataFim` — `YYYY-MM-DD` (padrão: últimos 30 dias)
- `diasSemana` — `0,1,2,3,4,5,6` (Dom=0, Sab=6)
- Retorna: `mediasPorHora`, `evolucaoDiaria`, `totalRegistros`

**Parâmetros de `/ultimas/:id`:**
- `page` — número da página (padrão: 1)
- `limite` — registros por página (padrão: 20, máx: 100)
- `dataInicio` / `dataFim` — filtro de período (ISO 8601)

## ETL — scraping paralelo (`controller/etl.js`)

### Arquitetura atual
- **Worker pool dinâmico**: até `CONCURRENCY` abas abertas simultaneamente; fila compartilhada com `Array.shift()` (seguro no event loop single-thread do Node)
- **Execução imediata + cron**: roda ao iniciar e depois a cada 5 min (`*/5 * * * *`, timezone America/Sao_Paulo); a chamada imediata usa o mesmo guard `isRunning = true` que o cron
- **Retry**: 2 tentativas por rota com backoff de 2s; erro descritivo se elemento XPath não for encontrado
- **FAST_MODE** (`ETL_FAST_MODE=true`): usa `domcontentloaded` + espera fixa de 3s em vez de `networkidle2` — **ativo em produção**
- **Request interception**: cada aba bloqueia `image`, `font`, `stylesheet`, `media`, `other` — o Maps só precisa de JS/XHR para calcular tempo/km
- **Browser persistente** (`obterBrowser()`): o processo Chromium é reutilizado entre ciclos — eliminado o custo de launch/close a cada 5 min. Reciclado automaticamente após `ETL_BROWSER_RECYCLE` ciclos (padrão 12, ~1h) para prevenir memory leak. Se o browser crashar, `isConnected()` detecta e força recriação no ciclo seguinte.
- **Flags extras do Chrome** (`CHROME_ARGS`): 14 flags adicionais desativam background networking, sync, extensões, métricas, phishing check e outras funcionalidades desnecessárias para scraping
- **TAB_OPEN_DELAY reduzido** para 500ms (era 2000ms) — com request interception bloqueando recursos pesados, cada aba é muito mais leve; ciclo termina mais rápido, menos tempo em CPU elevada
- **Alerta por e-mail**: após 3 falhas consecutivas envia e-mail via Nodemailer (Gmail)
- **Escala para 300 rotas**: com `CONCURRENCY=20`, cada worker processa ~15 rotas sequencialmente; ciclo estimado ≈ 1,75 min — dentro da janela de 5 min

### Proteções contra duplicatas (duas camadas)
**Problema identificado:** EasyPanel pode subir múltiplos containers (replicas > 1) ou sobrepor container antigo com novo durante redeploy, causando dois processos ETL escrevendo no mesmo banco.

1. **Advisory lock PostgreSQL** (`pg_try_advisory_lock(737465)`): adquirido no início de cada ciclo ETL; se outro processo/container já tem a trava, o ciclo é ignorado imediatamente sem nem abrir o Puppeteer. O lock é liberado no `finally` e o PostgreSQL libera automaticamente se o processo morrer.

2. **Dedup de 3 minutos**: antes de cada `TempoVias.create()`, verifica se já existe leitura para o mesmo `viaId` nos últimos 3 min. Barreira secundária para containers com crons ligeiramente defasados.

### Mecanismo de failover (máquina local → VPS)
**Problema:** a máquina local pode cair (queda de energia, reinicialização) e parar de coletar dados.

**Solução — heartbeat + failover condicional:**
- Tabela `etl_heartbeat` no banco (uma linha, id=1): guarda `last_run` (timestamp) e `source` ('local' ou 'vps')
- Após cada ciclo bem-sucedido, **qualquer máquina** atualiza o heartbeat via `atualizarHeartbeat()`
- A VPS tem `ETL_FAILOVER=true` no EasyPanel: antes de cada ciclo, faz um `SELECT` leve nesta tabela
  - Se `last_run < agora - ETL_FAILOVER_MINUTOS` → primária ausente → VPS assume o ETL
  - Se `last_run` é recente → primária ativa → VPS ignora o ciclo (zero Puppeteer, zero CPU)
- Advisory lock ainda protege contra execução simultânea em qualquer cenário de race condition
- Gap máximo antes da VPS assumir: `ETL_FAILOVER_MINUTOS` (padrão 10 min = 2 ciclos perdidos)
- VPS usa `ETL_CONCURRENCY=4` em modo backup para não sobrecarregar
- Log identifica quem rodou: `Ciclo concluído em Xs. [local]` ou `[vps]`

### Seletores XPath de distância
O campo `km` armazena tanto distâncias em km (`"7,4 km"`) quanto em metros (`"250 m"`) — rotas curtas como Av. Delfim Moreira, Av. Vieira Souto, Av. Atlântica exibem metros no Maps. O `waitForXPath` e o `$x` aceitam ambos os formatos:
```
contains(text(),' km') or (contains(text(),' m') and not(contains(text(),'min')))
```
A exclusão de `min` evita capturar o elemento de tempo (`"5 min"`) como distância.

## Variáveis de ambiente
**`.env` (raiz — backend):**
```
PORT=3001
SECRET=string_jwt
DB=nome_banco
DB_USER=usuario
DB_PASS=senha
DB_HOST=host
DB_PORT=5432
DB_SSL=false
ETL_ENABLED=true           # false desativa o scraping completamente
ETL_CONCURRENCY=20         # abas paralelas — local usa 8, VPS backup usa 4
ETL_TAB_DELAY=500          # delay em ms entre abertura de cada aba (reduzido de 2000; request interception torna abas leves)
ETL_FAST_MODE=true         # true = domcontentloaded+3s (padrão produção); false = networkidle2
ETL_BROWSER_RECYCLE=12     # ciclos antes de reciclar o browser (default 12 ≈ 1h)
ETL_LIMITE_FALHAS_SEGUIDAS=8 # falhas seguidas no ciclo que abortam a fila e forçam recycle do browser
ETL_FAILOVER=false         # false = primária (local, sempre roda); true = backup (VPS, só roda se primária ausente)
ETL_FAILOVER_MINUTOS=10    # minutos sem heartbeat para VPS assumir (default 10 = 2 ciclos perdidos)
ALERT_EMAIL=               # Gmail remetente para alertas de falha
ALERT_EMAIL_PASS=          # App password do Gmail
ALERT_EMAIL_TO=            # Destinatário do alerta (padrão: mesmo que ALERT_EMAIL)
ALERTA_CPU_PORCENTO=80     # threshold de alerta de CPU (default 80%; ETL causa picos de ~70%)
WAZE_ENABLED=false         # true = coletor do Waze grava no banco (controller/wazeColetor.js)
TRAFFICVIEW_URLS=          # feed(s) do Waze for Cities, separados por vírgula: barra=https://...,centro=https://... (sem nome = principal). TRAFFICVIEW_URL (antigo) também vale. É uma senha: só no .env
```
**`frontend/.env`:**
```
VITE_GOOGLE_MAPS_KEY=chave_google_maps
```

## Identidade visual
Cores extraídas do `identidadevisual2022.pdf` (Manual de Marca Prefeitura Rio):
- Azul marinho primário: `#004A80` / dark: `#13335A`
- Azul celeste (accent): `#00C0F3`
- Laranja: `#E95F3E` | Vermelho: `#E51B23` | Amarelo: `#F9C600` | Verde: `#34973B`
- Fundo: `#F0F0F0` | Texto: `#1D1D1B`
- Tipografia: uma fonte sans-serif moderna (ex.: Inter, Sora, ou similar via Google Fonts), com hierarquia clara entre títulos grandes e texto de apoio.
- Totalmente responsivo (mobile-first), já que muitos visitantes vão abrir pelo celular. Essa estratégia mobile-first funcionou muito bem neste projeto — vale repetir os mesmos ajustes de UX:
  - Inputs de formulário com `font-size: 1rem` (16px) no mínimo, para o Safari iOS não forçar zoom automático ao focar o campo. Corrigido em `frontend/src/index.css` (classe `.input`: `text-sm` → `text-base`).
  - Não desabilitar pinch-to-zoom (sem `user-scalable=no` / `maximum-scale=1`) — preserva acessibilidade.

## Decisões arquiteturais tomadas
- Frontend e backend no **mesmo repositório** (monorepo)
- Em produção: Express serve o build do Vite em `frontend/dist`
- Em desenvolvimento: Vite (3000) com proxy para Express (3001)
- Rotas legadas (`/rota/rotasvia`) mantidas — o scraper interno depende delas e não tem autenticação
- JWT armazenado em localStorage com chaves `tv_token` e `tv_user`; payload contém `id` e `role` (= perfilId)
- CORS configurado como `*` (aberto) — restringir em produção se necessário
- `AppShell.jsx` é o shell principal com sidebar + header mobile; `Navbar.jsx` e `Sidebar.jsx` são legados não utilizados
- ETL só é carregado se `ETL_ENABLED=true` (prevenção de scraping em ambiente de dev)
- Advisory lock (`pg_try_advisory_lock`) escolhido em vez de variável em memória (`isRunning`) para funcionar entre múltiplos containers — `isRunning` continua existindo como guarda intra-processo
- Request interception ativado para reduzir CPU: bloqueia tiles de mapa, fontes e CSS sem afetar o cálculo de tempo/km pelo Maps JS
- `categoria` de rota é campo `VARCHAR(100)` livre na própria tabela (sem tabela separada) — input com `<datalist>` no frontend sugere categorias existentes
- Compartilhamento por e-mail (não por user_id) para permitir compartilhar com pessoas sem conta
- `GET /rotasvia` permanece público (ETL); `GET /rotasvia/minhas` é o endpoint autenticado do frontend
- **Validação de formulário em `Admin.jsx`**: botão sempre clicável; ao clicar com campos vazios, ativa `tentouCadastrar/tentouEditar` → borda vermelha + fundo vermelho claro + mensagem por campo + asterisco nos labels obrigatórios. Retorna cedo sem chamar a API se inválido.
- **`PreviewMap` em `Admin.jsx` fora do componente pai**: componentes definidos dentro de outro componente são recriados a cada render (anti-pattern), causando remount do GoogleMap e impedindo `fitBounds` de funcionar. Mover para escopo de módulo resolve. Usar `fitBounds` com padding em vez de `zoom` fixo para adaptar ao traçado de qualquer tamanho de rota. Centro padrão = Rio de Janeiro (`-22.9068, -43.1729`).
- Helper `utils/rotasVisiveis.js` centraliza a lógica de filtro de visibilidade — usado em `dashboard.js` e `monitor.js` para evitar duplicação
- Dashboard e Monitor filtram rotas por visibilidade do usuário (Admin vê tudo; outros veem as suas + legadas + compartilhadas com seu e-mail)
- Filtro de categoria por chips clicáveis: Dashboard (sidebar) e Monitor (barra superior) — chips aparecem automaticamente quando existem categorias cadastradas
- Página Metodologia contém seção acordeão `🔐 Rotas, Permissões e Compartilhamento` explicando as regras de acesso para os usuários finais
- `controller/health.js` usa módulos `os` e `v8` nativos do Node — sem dependências extras. `os.loadavg()` reflete o host da VPS (não só o container); `process.memoryUsage()` é o consumo real do processo Node.js; heap usa `v8.getHeapStatistics().heap_size_limit` como teto real (~4GB), não `heapTotal` (que é o alocado no momento)
- E-mail de alertas (Gmail) exige **App Password** (não senha normal) quando 2FA está ativo na conta. Gerado em: Conta Google → Segurança → Senhas de apps
- `enviarAlertaEmail` loga `warn` quando variáveis não configuradas (antes retornava silenciosamente)
- Página `/saude` usa **dois ciclos de polling distintos**: `GET /api/health/live` a cada 1s (sem banco, só CPU/RAM) e `GET /api/health/detalhes` a cada 30s (com banco). Isso permite capturar picos do ETL sem sobrecarregar o banco.
- `utils/monitorSistema.js` monitora `os.loadavg()[0] / nucleos` a cada 60s. Usa média de 1 minuto do Linux (não instantâneo) — pico de 25s do ETL não dispara alerta; precisa de ~60s de carga sustentada. Threshold padrão: 80% (configurável com `ALERTA_CPU_PORCENTO`). Cooldown de 30min entre alertas. Alerta só na transição normal→alto.
- `process.cpuUsage()` delta entre chamadas expõe CPU% do processo Node.js no endpoint `/live`; cálculo: `(user+system) / elapsed / núcleos × 100`
- Uptime: `formatarUptime` mostra segundos para uptimes < 1 min (ex: `45s`, `1min 30s`)
- **Failover ETL local → VPS**: tabela `etl_heartbeat` (id=1) gravada após cada ciclo bem-sucedido. VPS com `ETL_FAILOVER=true` faz apenas um SELECT leve antes de cada ciclo — zero Puppeteer se primária ativa; assume com `ETL_CONCURRENCY=4` se primária ausente > `ETL_FAILOVER_MINUTOS` (padrão 10min). Advisory lock ainda protege race conditions. Logs identificam a fonte: `[local]` ou `[vps]`.
- **Página Agente** (`/agente`, somente Admin): base de conhecimento do produto visível na interface. **Atualizar `frontend/src/pages/Agente.jsx` sempre que o CLAUDE.md for atualizado com novas decisões de produto, arquitetura ou stack.**
- **Responsividade mobile**: `h-dvh` (fix Safari URL bar); bottom tab bar fixo (`fixed bottom-0 md:hidden`) scrollável horizontalmente com todos os itens do perfil; `env(safe-area-inset-bottom)` para iPhone; `touch-action: manipulation` sem delay 300ms; `overscroll-behavior: none` sem bounce iOS.
- **Sidebar colapso desktop**: toggle chevron no header da sidebar; estado em `localStorage('tv_sidebar')`; modo icon-only (`w-14`) com tooltip; transição `duration-300`.
- **Dashboard master-detail mobile**: quando sem rota selecionada, mobile mostra lista de rotas (busca + chips + items); ao selecionar, mostra análise com botão "← Rotas" para voltar. Desktop mantém sidebar lateral.
- **Admin.jsx UX**: ícones compactos (lápis, share, lixeira) em vez de botões de texto; check de geometria à esquerda do lápis; nome da rota em linha separada acima dos botões; URL da rota removida da lista.
- **Sistema de avatar**: arquivo salvo em `public/upload/avatars/user-{id}-{timestamp}.ext`; servido via `/files/avatars/`; URL relativa armazenada em `users.avatarUrl`; vite proxy `/files` adicionado para dev. Silhueta SVG como fallback quando sem foto.
- **Página `/perfil`** (todos os usuários): editar nome, e-mail, senha + upload de avatar. `perfilId` é read-only para o próprio usuário — somente Admin pode alterar via `/usuarios`. `updateUser` no AuthContext atualiza estado+localStorage sem re-login.
- **`PUT /api/auth/me`**: endpoint para qualquer usuário editar seus próprios dados (sem perfilId). Auth inline via JWT sem depender do middleware eAdmin.
- **Usuarios.jsx**: mostra avatar no list; admin pode fazer upload (`POST /api/auth/usuarios/:id/avatar`) e remover foto (`DELETE /api/auth/usuarios/:id/avatar`) de qualquer usuário.
- **Volume persistente de avatares**: `docker-compose.yml` monta named volume `uploads` em `/app/public/upload` — avatares sobrevivem a qualquer redeploy. `.gitignore` inclui `public/upload/` para não commitar uploads locais.
- **Identidade visual atualizada**: sidebar, header mobile e bottom tab bar usam `#13335A` (azul marinho escuro) em vez de `#004A80`. `tailwind.config.js` com aliases semânticos: `primary` (#13335A), `secondary` (#2C678C), `background` (#ECEDED), `terciary` (#42B9EB). Body usa `#ECEDED` (`brand-gray-mid`). Scrollbar thumb `#13335A`.
- **Fix logout mobile**: bottom tab bar oculta (`hidden`) quando sidebar está aberta (`navOpen === true`) — elimina sobreposição z-index que impedia acesso ao botão "Sair" em telas pequenas (ex: Samsung Galaxy A07).
- **Mapa separado do Dashboard** (`/mapa`, todos os usuários): mapa Google Maps em página dedicada para evitar custo de API no carregamento do Dashboard. Clicar numa rota abre modal com `TimeChart`. Dashboard mantém apenas lista + gráficos. Dropdown com checkboxes sobre o mapa filtra por uma ou mais categorias (client-side; nenhuma marcada = todas). Linhas com `strokeOpacity` 0,9 / `strokeWeight` 4 (eram 0,45 / 3, ficavam apagadas).
- **Referência histórica no gráfico** (`TimeChart`): linha celeste tracejada mostra média das últimas 3 semanas, mesmo dia da semana de hoje, excluindo feriados. Parâmetro `diaSemanaRef` enviado pelo Dashboard. Tooltip mostra % de variação entre média do período e referência.
- **Card de hora atual vs. referência** (`StatsCards`): quando rota selecionada, exibe card com média da hora atual, média de referência histórica e % de variação — base para alertas aos gestores.
- **Monitor — filtros de status e variação**: botões "Todos/🔴 Acima/🟡 Normal/🟢 Abaixo" + limiar de variação (>5/25/50/75%) que aparece ao selecionar "Acima". Filtros são client-side (React state, sem nova chamada à API). Grid sem `max-w-7xl` — ocupa tela inteira.
- **RouteCard redesenhado**: estrutura header (nome completo com `break-words`, sem `truncate`) / main (tempo + variação) / footer (horário + contexto histórico "N leit. · Sábs · 3 sem.").
- **Saude — badge origem ETL**: `health.js /detalhes` inclui `etl.heartbeat` (source, lastRun, minutosAtras). `Saude.jsx` exibe badge 🟢 "Máquina local" ou 🔴 "VPS (failover)" atualizado a cada 30s.
- **Fix advisory lock preso (`controller/etl.js`)**: `pg_try_advisory_lock`/`pg_advisory_unlock` (lock de **sessão**) dependiam do unlock cair na mesma conexão do pool Sequelize que adquiriu o lock — sem garantia disso, o lock ficava preso para sempre na conexão original (reaproveitada para outras queries da app), bloqueando todos os ciclos seguintes com `"ETL: outro processo está rodando. Ciclo ignorado."` em ambos os ambientes (local e VPS, banco compartilhado). Substituído por `pg_try_advisory_xact_lock` dentro de um `sequelize.transaction()` — o lock é liberado automaticamente no commit/rollback, sem depender de qual conexão do pool executa cada query. Diagnóstico de incidente: `SELECT * FROM pg_locks WHERE locktype='advisory'` + join em `pg_stat_activity` revela o PID preso; `pg_terminate_backend(pid)` destrava manualmente se necessário.
- **Fix timeout no recycle do browser (`controller/etl.js`)**: `browserInstance.close()`/`puppeteer.launch()` não têm timeout próprio — incidente real (máquina local, Windows) travou indefinidamente durante o recycle do Chromium (a cada `ETL_BROWSER_RECYCLE` ciclos), deixando `isRunning=true` para sempre e, por consequência, a transação do advisory lock (`pg_try_advisory_xact_lock`) aberta e presa no Postgres por 1h+ — bloqueando todos os ciclos seguintes mesmo após o PM2 reiniciar o processo sozinho (`max_memory_restart`), porque a conexão antiga ficava "idle in transaction" no banco. Corrigido com helper `comTimeout()` (`Promise.race` contra `setTimeout`): `close()` tem 15s e, se exceder, força `process().kill('SIGKILL')`; `launch()` tem 30s. Em operação normal (sem travamento) o comportamento não muda — os timeouts só agem quando o Chromium realmente trava.
- **Disjuntor de falhas seguidas (`controller/etl.js`)**: incidente real (máquina local, set/2026) — Chromium reutilizado entre ciclos degradava: 1º ciclo com browser novo 97/97 ok; 2º ciclo no mesmo browser ~25 ok e depois 100% `Waiting for selector ... 20000ms exceeded`. Como cada falha custa ~2×20s, o ciclo levava ~860s e o cron pulava os 2 seguintes. Correção: `getTempoVias` retorna `true/false`; após `ETL_LIMITE_FALHAS_SEGUIDAS` (padrão 8) falhas seguidas o worker esvazia a fila e força `ciclosBrowser = MAX_CICLOS_BROWSER` (recycle no próximo ciclo). Máquina local roda com `ETL_BROWSER_RECYCLE=1` (browser novo por ciclo, resolveu o problema). Google Maps não havia mudado — scraping isolado seguia funcionando.
- **Monitoramento Waze (Traffic View) — fase de visualização**: objetivo é responder "como era a rota antes e depois de uma obra" (motivação: rotatória Lúcio Costa × Ayrton Senna, já inaugurada — não há leituras anteriores). `scripts/coletarWaze.js` roda **localmente**, a cada 5 min alinhado ao relógio, e **não toca no banco** (lê só `TRAFFICVIEW_URL` do .env, sem dotenv/Sequelize). Dedup por `updateTime` do feed. Feed traz por rota: `time` e `historicTime` (segundos; histórico = tempo típico calculado pelo Waze, usado como referência provisória do "antes"), `length`, `jamLevel` 0–4, `line`. Rota com `time = 0` = **sem dados**; rota que some do feed = **ausente** — hipótese em observação: free flow. Página `/waze` (Admin) lê via `controller/waze.js`. Filtro de rotatória aceita a grafia "Rotarória" que existe no Waze. Formato de armazenamento definitivo ainda será decidido.
- **Versão da rota Waze**: editar a rota no Waze muda sua extensão; leituras com extensão diferente da atual do catálogo (> 2%) são de outra versão do traçado e ficam fora de resumo, série e comparação (`mesmaVersao` em `controller/waze.js`).
- **Antes × depois da obra (Google → Waze)**: `waze/comparacoes.json` liga uma rota do banco a uma rota do Waze com a `dataObra` (sem alterar o banco). Antes = Google nas 4 semanas anteriores à obra (SELECT); depois = Waze desde a obra. Compara **tempo total de origem a destino** (mesmos pontos), não velocidade — a extensão muda por causa da obra. Caso real: rota 55 do Google ("Ayrton Senna - cebolão - posto 7 sentido Zona Sul", 3,2 km — o Google nunca passou a oferecer o caminho pela rotatória) × Waze R-222 (2,39 km, mesmos início/fim a < 50 m); rotatória inaugurada em 21/11/2026. Google informa minutos inteiros; Waze, segundos. Seletor "Típico / Dia da semana / Data": Típico = gráfico original (util/fds); Dia da semana e Data usam `GET /api/waze/comparacoes/:i/grafico?dow=|data=&gran=` com **três períodos** — antes da obra (Google, 8 semanas antes de `inicioObra`), durante a obra (Google, 8 semanas antes da inauguração, sem passar de `inicioObra`) e depois (Waze) — + faixa sombreada p25–p75 da referência mais antiga com dados; em "Data" a linha é o dia real (Google se antes da inauguração, Waze se depois) contra o mesmo dia da semana dos períodos; feriados (`dias_nao_uteis`, só SELECT) ficam fora das referências. `inicioObra` = 10/03/2026 (fonte: Gemini, não confirmada; pode ser 03/10 no formato americano) — anterior a toda a coleta da rota 55 (desde 23/06), então "antes da obra" fica vazio e a página avisa. Histórico da rota 55: nenhuma virada clara; rota 73 "Obra..." criada em 10/07; semana crítica 02–08/11 (7% de desvios 7,8–8,5 km, pico 11 min, p90 18). Gráfico com botão "Por hora" / "A cada 5 min" (faixas 0–287 do dia, mesmo ritmo da coleta; ~20 leituras do Google por faixa nas 4 semanas). Abaixo do card, "Os dois caminhos": dois mapas lado a lado (Google = geometry da rota do banco; Waze = line do catálogo), com a mesma área/escala (fitBounds na união dos traçados), marcadores de origem/destino e a extensão de cada um (Google 3,2 km, arredondado a 0,1 km; Waze 2,39 km) — a distância é só informativa, a comparação é por tempo total. Links "Abrir no Google Maps" (URL cadastrada da rota) e "Abrir no Waze" (`live-map/directions` de origem → destino do traçado; o Waze não aceita link de rota salva nem pontos de passagem, então rotas de retorno não abrem certo) nos mapas, no traçado, na tabela e no detalhe.
- **Seletor de horas (`/waze`)**: fileira 0h–23h (clicar marca/desmarca; atalhos Dia todo, Pico manhã 7h–11h, Pico tarde 17h–20h) que vale para os cards antes × depois e a tabela de rotas — ambos mostram **média** das leituras nas horas escolhidas (o gráfico segue com mediana por hora). Cálculo no navegador: `/rotas` devolve `porHora` (soma e contagem por hora) e `/comparacoes` devolve `mediaAntes`/`mediaDepois` por hora; a média é ponderada pelo número de leituras. Os cards usam **só as horas com leitura dos dois lados** (Google e Waze) e avisam quando isso reduz a seleção — sem isso, "dia todo" comparava o dia inteiro do Google com as poucas horas já coletadas do Waze.
- **Comparação livre Google × Waze (`/comparacao-waze`, Admin)**: escolhe qualquer rota do Google + dia + horas e qualquer rota do Waze + dia + horas (dias podem ser diferentes; checkbox "mesmas horas no Waze"); atalhos pico manhã 7–9h e tarde 16–18h, como na planilha `TEMPO VIAGEM ROTATORIA BARRA.xlsx`. Gráfico hora a hora dos dois dias e tabela de comparações (média de cada lado, diferença min/%, Melhorou/Piorou/Sem mudança com limiar de 5%) guardada em `localStorage` (`tv_comparacao_waze`) e botão "Copiar para o Excel" (TSV). Nomes das rotas (no seletor e na tabela) são links: Google abre a URL cadastrada da rota; Waze abre `live-map/directions` de origem → destino. Cada quadro de seleção tem um mini mapa (h-32, sem controles) com o desenho da rota — Google pela `geometry`, Waze pela `line` do catálogo (`GET /api/waze/linha/:id`); clicar na linha abre a rota no app. Ao passar o mouse no gráfico hora a hora, o card mostra a variação % Waze × Google. `SeletorHoras`, `mediaNasHoras`, `rotuloHoras` e `linkWazeRota` são exportados de `Waze.jsx`. Dados: `GET /api/waze/dia` (Google: só SELECT; Waze: arquivos).
- **Antes × depois da rota (`/antes-depois`, todos os usuários, rotas visíveis)**: seletor de **Categoria** (com contagem de rotas e opção "Sem categoria"; trocar de categoria limpa a rota se ela não pertencer) filtra o seletor de rota; a mesma rota do Google em dois períodos (datas digitadas De/Até; um dia só = mesma data), dias da semana (chips Dom–Sáb, padrão seg a sex), horas (`SeletorHoras` com atalhos de turno: Madrugada 0–6h, Manhã 6–12h, Tarde 12–18h, Noite 18–24h — como no Power BI) e "Incluir feriados" (padrão: fora). Ao escolher a rota aparece o mapa (h-48, `MapaTracado` de `Waze.jsx`) com o traçado da `geometry`; clicar na linha abre a URL da rota. **Aviso "O caminho mudou"** (sem chamar API do Google): quando o km mais frequente das leituras difere > 5% entre antes e depois, avisa que o mapa mostra o traçado cadastrado (pode ser o antigo) e que o caminho de hoje se vê abrindo no Google Maps; desvios de caminho usam o km mais frequente de cada período. Mostra: veredito por extenso, médias antes/depois com dias e leituras (aviso se um período tem < 5 dias), indicadores (normalidade = média de cada hora do depois contra p25–p75 do antes; previsibilidade = p90; comparado à via livre = média ÷ média 0–5h; horas congestionadas ≥ 1,5× via livre; hora de pico; desvios de caminho = % de leituras com km ≠ km mais frequente), gráfico por hora com faixa p25–p75 do antes, cards por turno, média por dia com os períodos sombreados, dias mais lentos e "Copiar para o Excel". Endpoint `GET /api/comparar-rota/:id` (`controller/compararRota.js`, só SELECT). **Fonte Google Maps | Waze** (seletor no cabeçalho, só Admin vê a opção Waze — rotas do Waze não têm dono/compartilhamento): com Waze, a lista mostra as rotas do catálogo (sem filtro de categoria), o mapa usa a `line` do Waze, o link abre no Waze e os tempos vêm em segundos (`time_s/60`); `GET /api/comparar-rota/waze/:id` (soAdmin) reaproveita as mesmas contas (`montarComparacao`) e acrescenta "Típico do Waze" (média de `historic_time_s` nas horas/dias escolhidos) e "Sem trânsito" (% de leituras `ausente` = free flow; maior = melhor) + aviso de edição do traçado no Waze no intervalo (`waze_rota_versoes`, ignora a primeira versão). Aviso de poucos dados aponta o período com menos dias.
- **Variação sempre por extenso** (`frontend/src/utils/variacao.js` → `descreverVariacao(antes, depois)`): usuário não entendeu "−81%" como melhora. Nas telas de comparação o resultado aparece como "Melhorou / Piorou / Sem mudança (até 5%)" + "81% menos tempo" + "de 27 para 5 min (22 min a menos)" — nunca percentual negativo solto. Monitor (`RouteCard`), Dashboard (`StatsCards`) e tooltip do `TimeChart` comparam agora × normal: mostram "▲ 64% mais lento" / "▼ 82% mais rápido" + "normal: X min" (StatsCards também "N min a mais/a menos"), sem sinal de menos.
- **Waze no banco (`waze_*`)**: `controller/wazeColetor.js` roda dentro do `app.js` com `WAZE_ENABLED=true`, a cada 5 min alinhado ao relógio. Failover igual ao ETL do Google: com `ETL_FAILOVER=true` (VPS) só coleta se a última leitura do Waze no banco tiver mais de `ETL_FAILOVER_MINUTOS`; a mesma leitura gravada por computador e VPS é ignorada (UNIQUE rota_id + update_time, onde update_time = início da faixa de 5 min — **não** o updateTime do feed, que muda a cada download: em 26/11 isso gerou 391 leituras duplicadas, com os dois coletores e os reinícios gravando o mesmo momento). Rota do catálogo do feed que não veio na coleta = linha `ausente` (hipótese confirmada pelo usuário: free flow não retorna dados). **A URL do feed nunca vai para o banco, git ou logs** (`semUrl()` mascara nas mensagens de erro); no banco fica só o nome do feed. **Versão do traçado**: o feed traz desvios momentâneos (ex.: Borges de Medeiros 3188 → 3925 m em 3 leituras), então extensão nova só vira versão se durar 12 leituras seguidas (1 h) — em 24–26/11 só R-222 (24/11) e Rotatória Reserva → Cebolão 225 (editada 25/11 16:25) mudaram de verdade. `controller/waze.js` lê do banco: `/rotas` faz as contas no PostgreSQL (mediana, soma/contagem por hora) para não carregar meses de leituras na memória; as demais rotas buscam só as leituras da rota pedida. Histórico de 24–26/11 importado (33.343 leituras) por `scripts/importarWazeArquivos.js`; conferido: contagem por dia e soma por hora idênticas aos arquivos.
- **Menu agrupado (`AppShell.jsx`, `GRUPOS`)**: itens por tarefa — Acompanhar (Dashboard, Monitor, Mapa), Analisar (Antes × Depois, Google × Waze, Waze), Cadastros (Gerenciar Rotas, Dias Não Úteis), Administração (Usuários, Ajustes, Saúde, Agente) e Metodologia no rodapé; cada item tem `min` (perfil mínimo 0/2/99); títulos dos grupos só com a barra expandida (recolhida = só divisória). Logos oficiais baixados do gstatic.com (com autorização do usuário) em `frontend/public`: `waze-logo.webp` (logo branco do Waze, 242×70; no menu aparece só o bonequinho, recortado por CSS) e `google-maps.png` (alfinete do Google Maps, 192×192). Item "Waze" usa o bonequinho como ícone; "Google × Waze" mantém o ícone `swap` e mostra os dois logos à direita do texto (mais apagados quando o item não está ativo). O menu inferior do celular usa a mesma lista achatada.
- **Linguagem "mais lento / mais rápido que o normal"**: Monitor (selos dos cards, filtros "Mais lentas / Normal / Mais rápidas", contadores) e números com vírgula decimal (`71,9%`, `normal: 6,6 min`, StatsCards). Dashboard: categorias numa lista de seleção com contagem (eram ~30 botões que empurravam as rotas para baixo); no celular a lista usa 16px.
- **Rodar o app local com o .env de produção**: o .env copiado da VPS tem `ETL_ENABLED=true` + banco de produção — subir com `$env:ETL_ENABLED='false'; node app.js` (dotenv não sobrescreve variável já definida) para não gravar leituras nem disparar alertas de WhatsApp.
- **`scripts/iniciar.bat` — ponto de entrada da máquina local**: a máquina local existe **só para o ETL** (coletora padrão, poupa a VPS); o frontend dos usuários é servido pela VPS, que assume o ETL apenas em failover para não perder dados. O `.bat` não instala nem builda o frontend. Fluxo: verifica Node/PM2 (instala PM2 se faltar) → `pm2 pid tempovias` — se já rodando, **não reinicia** → senão valida `.env` da raiz (`ETL_ENABLED=true` e sem `ETL_FAILOVER=true`), `npm install` só se faltar `node_modules`, `pm2 start ecosystem.config.js --update-env` + `pm2 save` → em ambos os casos termina em `pm2 logs tempovias --lines 50`. O Express local continua necessário porque o ETL lê as rotas em `localhost:3001/rota/rotasvia`. Arquivo deve ter quebras de linha CRLF e mensagens só em ASCII.
- **`.env` único na raiz**: `frontend/vite.config.js` usa `envDir: '..'` — o build do Vite lê o `.env` da raiz (só `VITE_*` vai para o bundle); `frontend/.env` é ignorado. No Docker a chave chega via `ENV`, sem impacto.
- **PM2 no Windows 11 — `spawn wmic ENOENT`**: Windows 11 24H2+ removeu o `wmic`, que o `pidusage` do PM2 usa para medir CPU/memória. Efeito: `pm2 monit`/`pm2 ls` sem métricas e **`max_memory_restart` deixa de funcionar**. Correção: reinstalar o recurso WMIC (`DISM /Online /Add-Capability /CapabilityName:WMIC~~~~` como Admin) e `pm2 kill` + subir de novo.

## Docker
O `Dockerfile` usa **multi-stage build**:
- **Stage 1** (`node:18-alpine`): instala deps do frontend e faz `npm run build`
- **Stage 2** (`node:18-alpine` + Chromium via `apk`): instala deps de produção do backend e copia o build do frontend

Variáveis de build do Docker:
- `VITE_GOOGLE_MAPS_KEY` passada via `ARG` para o Stage 1 (injetada no build do Vite)

Configuração Puppeteer no Docker:
- `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true`
- `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser`

---

## PRÓXIMOS PASSOS / BACKLOG

### Deploy via Docker + EasyPanel
1. [x] Atualizar `models/db.js` — dialect `postgres`, suporte a `DB_SSL` via env
2. [x] Criar `Dockerfile` — multi-stage: stage 1 build frontend Vite, stage 2 Node prod com Chromium (Puppeteer)
3. [x] Criar `docker-compose.yml` — serviço app
4. [x] Criar `init.sql` — cria as 3 tabelas + índice; executado automaticamente na primeira inicialização
5. [x] Criar `.dockerignore`
6. [x] Criar `.env.example` na raiz com variáveis do PostgreSQL
7. [x] Deploy no EasyPanel da VPS (em produção — scraping ativo)
8. [ ] Migrar dados históricos do SQL Server para PostgreSQL (futuro)

### ETL — melhorias aplicadas
1. [x] Worker pool dinâmico com `fila.shift()` (substituiu lotes fixos)
2. [x] FAST_MODE (`domcontentloaded` + 3s)
3. [x] TAB_OPEN_DELAY escalonado para evitar pico de CPU
4. [x] Advisory lock PostgreSQL — anti-duplicata entre containers
5. [x] Dedup de 3 minutos — segunda barreira anti-duplicata
6. [x] Request interception — bloqueia image/font/stylesheet/media para reduzir CPU
7. [x] Suporte a distâncias em metros (rotas < 1 km como Av. Delfim Moreira, Av. Vieira Souto)
8. [x] Browser persistente (`obterBrowser`) — elimina launch/close a cada ciclo
9. [x] 14 Chrome flags extras para reduzir CPU/memória por aba
10. [x] TAB_OPEN_DELAY reduzido de 2000ms → 500ms (+ `other` adicionado ao request interception)

### Módulo de Rotas — entregas aplicadas
1. [x] Autoria de rota (`creatorId`) — vinculação automática ao criar
2. [x] Permissões de edição/remoção por criador ou Admin
3. [x] Compartilhamento view-only por e-mail (`route_shares`)
4. [x] Categorização de rotas com agrupamento e filtro em `Admin.jsx`
5. [x] Página `/ajustes` para Admin reivindicar rotas órfãs
6. [x] `utils/rotasVisiveis.js` — helper de visibilidade centralizado
7. [x] Dashboard e Monitor filtram rotas por visibilidade do usuário
8. [x] Filtro de categoria por chips em Dashboard (sidebar) e Monitor (barra superior)
9. [x] Seção metodologia `🔐 Rotas, Permissões e Compartilhamento` com acordeão de FAQ
10. [x] Rotas públicas (`publica`) — visíveis a todos, somente leitura
11. [x] Aviso de rotas parecidas no cadastro (nome/traçado) + pedido de acesso com aprovação do criador
12. [x] Categoria pública ou compartilhada por e-mail (`category_shares`, regra contínua)
13. [x] `/mapa`: dropdown de filtro por categoria com múltipla seleção
14. [x] `/mapa`: linhas com mais contraste (opacidade 0,9 / espessura 4)

### Observabilidade e alertas — entregas aplicadas
1. [x] `GET /api/health` público — status básico para monitoramento externo
2. [x] `GET /api/health/detalhes` (soAdmin) — ETL config, email, memória+heapLimite, CPU load, uptime
3. [x] `GET /api/health/live` (soAdmin) — sem banco; loadavg, CPU% processo, memória; polled 1s
4. [x] `POST /api/health/test-email` (soAdmin) — dispara e-mail de teste sem esperar falhas
5. [x] `enviarAlertaEmail` loga warn quando vars não configuradas (era silencioso)
6. [x] `utils/monitorSistema.js` — alerta por e-mail quando CPU da VPS > threshold (padrão 80%); verifica a cada 60s usando `os.loadavg()[0]`; cooldown 30min
7. [x] Página `/saude` (Admin only) — dois ciclos: CPU/RAM ao vivo 1s + config 30s; heap usa `heapLimite` real; RSS como texto; uptime com segundos

## Variáveis a configurar no EasyPanel
```
PORT=3001
SECRET=<string aleatória forte>
DB=tempovias
DB_USER=tempovias_user
DB_PASS=<senha forte>
DB_HOST=postgres
DB_PORT=5432
DB_SSL=false
ETL_ENABLED=true
ETL_CONCURRENCY=20
ETL_TAB_DELAY=500
ETL_FAST_MODE=true
ETL_BROWSER_RECYCLE=12
VITE_GOOGLE_MAPS_KEY=<chave Google Maps API>
ALERT_EMAIL=<gmail>
ALERT_EMAIL_PASS=<app password>
ALERT_EMAIL_TO=<destinatário>
ALERTA_CPU_PORCENTO=80
```
