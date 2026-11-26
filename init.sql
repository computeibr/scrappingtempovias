-- ─────────────────────────────────────────────────────────────────────────────
-- Tempovias — Inicialização do banco de dados PostgreSQL
-- Executado automaticamente pelo Docker na primeira vez que o container sobe.
-- ─────────────────────────────────────────────────────────────────────────────

-- Rotas cadastradas pelo usuário
CREATE TABLE IF NOT EXISTS tv_tempo_via (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(100),
    url         TEXT,
    geometry    TEXT,
    "createdAt" TIMESTAMPTZ DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ DEFAULT NOW()
);

-- Adiciona coluna geometry caso a tabela já exista (upgrades)
ALTER TABLE tv_tempo_via ADD COLUMN IF NOT EXISTS geometry TEXT;

-- Histórico de leituras de tempo por rota
CREATE TABLE IF NOT EXISTS tempovias (
    id          SERIAL PRIMARY KEY,
    "viaId"     INTEGER REFERENCES tv_tempo_via(id) ON DELETE SET NULL,
    nomedarota  VARCHAR(255),
    tempo       VARCHAR(255),
    km          VARCHAR(255),
    leitura     TIMESTAMPTZ,
    urlfoto     VARCHAR(255),
    "createdAt" TIMESTAMPTZ DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ DEFAULT NOW()
);

-- Índice para acelerar buscas por rota e data
CREATE INDEX IF NOT EXISTS idx_tempovias_via_leitura ON tempovias ("viaId", leitura DESC);

-- Dias não úteis (feriados nacionais, municipais, pontos facultativos)
CREATE TABLE IF NOT EXISTS dias_nao_uteis (
    id          SERIAL PRIMARY KEY,
    data        DATE          NOT NULL UNIQUE,
    descricao   VARCHAR(150)  NOT NULL,
    tipo        VARCHAR(50)   NOT NULL DEFAULT 'feriado_nacional',
    "createdAt" TIMESTAMPTZ   DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ   DEFAULT NOW()
);

INSERT INTO dias_nao_uteis (data, descricao, tipo) VALUES
  ('2025-01-01', 'Confraternização Universal', 'feriado_nacional'),
  ('2025-01-20', 'São Sebastião — Padroeiro do Rio de Janeiro', 'feriado_municipal'),
  ('2025-03-03', 'Carnaval — Segunda-feira', 'feriado_municipal'),
  ('2025-03-04', 'Carnaval — Terça-feira', 'feriado_municipal'),
  ('2025-04-18', 'Sexta-feira Santa', 'feriado_nacional'),
  ('2025-04-21', 'Tiradentes', 'feriado_nacional'),
  ('2025-05-01', 'Dia do Trabalho', 'feriado_nacional'),
  ('2025-06-19', 'Corpus Christi', 'feriado_nacional'),
  ('2025-09-07', 'Independência do Brasil', 'feriado_nacional'),
  ('2025-10-12', 'Nossa Senhora Aparecida', 'feriado_nacional'),
  ('2025-11-02', 'Finados', 'feriado_nacional'),
  ('2025-11-15', 'Proclamação da República', 'feriado_nacional'),
  ('2025-11-20', 'Dia da Consciência Negra', 'feriado_nacional'),
  ('2025-12-25', 'Natal', 'feriado_nacional'),
  ('2026-01-01', 'Confraternização Universal', 'feriado_nacional'),
  ('2026-01-20', 'São Sebastião — Padroeiro do Rio de Janeiro', 'feriado_municipal'),
  ('2026-02-16', 'Carnaval — Segunda-feira', 'feriado_municipal'),
  ('2026-02-17', 'Carnaval — Terça-feira', 'feriado_municipal'),
  ('2026-04-03', 'Sexta-feira Santa', 'feriado_nacional'),
  ('2026-04-21', 'Tiradentes', 'feriado_nacional'),
  ('2026-05-01', 'Dia do Trabalho', 'feriado_nacional'),
  ('2026-06-04', 'Corpus Christi', 'feriado_nacional'),
  ('2026-09-07', 'Independência do Brasil', 'feriado_nacional'),
  ('2026-10-12', 'Nossa Senhora Aparecida', 'feriado_nacional'),
  ('2026-11-02', 'Finados', 'feriado_nacional'),
  ('2026-11-15', 'Proclamação da República', 'feriado_nacional'),
  ('2026-11-20', 'Dia da Consciência Negra', 'feriado_nacional'),
  ('2026-12-25', 'Natal', 'feriado_nacional')
ON CONFLICT (data) DO NOTHING;

-- Usuários do sistema
CREATE TABLE IF NOT EXISTS users (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(100)  NOT NULL,
    email       VARCHAR(150)  NOT NULL UNIQUE,
    password    VARCHAR(255)  NOT NULL,
    "perfilId"  INTEGER       DEFAULT 1,
    "createdAt" TIMESTAMPTZ   DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ   DEFAULT NOW()
);

-- Foto de perfil do usuário
ALTER TABLE users ADD COLUMN IF NOT EXISTS "avatarUrl" VARCHAR(500);

-- Autoria e categorização de rotas (safe para banco já existente)
ALTER TABLE tv_tempo_via ADD COLUMN IF NOT EXISTS "creatorId" INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE tv_tempo_via ADD COLUMN IF NOT EXISTS categoria VARCHAR(100);
-- Rota pública: visível (somente leitura) a todos os usuários logados
ALTER TABLE tv_tempo_via ADD COLUMN IF NOT EXISTS publica BOOLEAN NOT NULL DEFAULT false;

-- Heartbeat do ETL — uma única linha; atualizada após cada ciclo bem-sucedido.
-- Usada pelo mecanismo de failover: VPS só assume se last_run estiver ausente ou
-- desatualizado (> ETL_FAILOVER_MINUTOS min sem leitura da máquina primária).
CREATE TABLE IF NOT EXISTS etl_heartbeat (
    id        INTEGER PRIMARY KEY DEFAULT 1,
    last_run  TIMESTAMPTZ,
    source    VARCHAR(20)   -- 'local' ou 'vps'
);
INSERT INTO etl_heartbeat (id, last_run, source) VALUES (1, NULL, NULL)
  ON CONFLICT (id) DO NOTHING;

-- Compartilhamento de rotas (view-only por e-mail)
CREATE TABLE IF NOT EXISTS route_shares (
    id          SERIAL PRIMARY KEY,
    "routeId"   INTEGER       NOT NULL REFERENCES tv_tempo_via(id) ON DELETE CASCADE,
    email       VARCHAR(150)  NOT NULL,
    "createdAt" TIMESTAMPTZ   DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ   DEFAULT NOW(),
    UNIQUE ("routeId", email)
);

-- Pedidos de acesso a rotas de outros usuários (aprovar = cria registro em route_shares)
CREATE TABLE IF NOT EXISTS route_access_requests (
    id            SERIAL PRIMARY KEY,
    "routeId"     INTEGER      NOT NULL REFERENCES tv_tempo_via(id) ON DELETE CASCADE,
    "requesterId" INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status        VARCHAR(20)  NOT NULL DEFAULT 'pendente',  -- pendente | aprovado | recusado
    "createdAt"   TIMESTAMPTZ  DEFAULT NOW(),
    "updatedAt"   TIMESTAMPTZ  DEFAULT NOW(),
    UNIQUE ("routeId", "requesterId")
);

-- Compartilhamento por categoria (regra contínua): vale para as rotas que "ownerId" criou
-- nessa categoria, inclusive as adicionadas depois. email NULL = categoria pública.
CREATE TABLE IF NOT EXISTS category_shares (
    id          SERIAL PRIMARY KEY,
    "ownerId"   INTEGER       NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    categoria   VARCHAR(100)  NOT NULL,
    email       VARCHAR(150),
    "createdAt" TIMESTAMPTZ   DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ   DEFAULT NOW(),
    UNIQUE NULLS NOT DISTINCT ("ownerId", categoria, email)
);

-- ─── Waze Traffic View (Waze for Cities) ─────────────────────────────────────
-- Gravado por controller/wazeColetor.js. A URL do feed NUNCA vai para o banco:
-- fica só no .env (TRAFFICVIEW_URLS); aqui guardamos apenas o nome dado ao feed.

-- Catálogo: id = código da rota no próprio Waze
CREATE TABLE IF NOT EXISTS waze_rotas (
    id            VARCHAR(32)   PRIMARY KEY,
    feed          VARCHAR(50)   NOT NULL,          -- nome do feed no .env (ex.: principal, barra)
    name          VARCHAR(255),
    from_name     VARCHAR(255),
    to_name       VARCHAR(255),
    length        INTEGER,                          -- metros (versão atual do traçado)
    line          JSONB,                            -- [[lat, lng], ...] da versão atual
    primeira_vez  TIMESTAMPTZ   NOT NULL,
    ultima_vez    TIMESTAMPTZ   NOT NULL
);

-- Versões do traçado: editar a rota no Waze mantém o id e muda extensão/traçado
CREATE TABLE IF NOT EXISTS waze_rota_versoes (
    id       SERIAL       PRIMARY KEY,
    rota_id  VARCHAR(32)  NOT NULL REFERENCES waze_rotas(id) ON DELETE CASCADE,
    length   INTEGER      NOT NULL,
    line     JSONB,                                 -- NULL quando o traçado antigo não foi guardado
    desde    TIMESTAMPTZ  NOT NULL,
    UNIQUE (rota_id, desde)
);

-- Leituras a cada 5 min. situacao: ok | sem_dados (time = 0) | ausente (sumiu do feed)
-- UNIQUE (rota_id, update_time): uma leitura por rota a cada 5 min — computador e VPS (ou um reinício) não duplicam.
-- Não usar o updateTime do feed: ele muda a cada download.
CREATE TABLE IF NOT EXISTS waze_leituras (
    id               BIGSERIAL    PRIMARY KEY,
    rota_id          VARCHAR(32)  NOT NULL REFERENCES waze_rotas(id) ON DELETE CASCADE,
    coletado_em      TIMESTAMPTZ  NOT NULL,
    update_time      BIGINT       NOT NULL,         -- início da faixa de 5 min da coleta (ms) — chave de leitura única
    time_s           INTEGER,
    historic_time_s  INTEGER,
    length_m         INTEGER,
    jam_level        SMALLINT,
    situacao         VARCHAR(10)  NOT NULL,
    UNIQUE (rota_id, update_time)
);
CREATE INDEX IF NOT EXISTS idx_waze_leituras_rota_coletado ON waze_leituras (rota_id, coletado_em);
CREATE INDEX IF NOT EXISTS idx_waze_leituras_coletado ON waze_leituras (coletado_em);
