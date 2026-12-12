-- =============================================================================
-- ZFlow · migration 01 fundacao (S0.5, docs/04 P03)
-- Extensões, papel da aplicação, funções de contexto do RLS e as tabelas técnicas
-- idempotencia, eventos_outbox e auditoria_logs (iguais ao ZGo, docs/02 §4.2).
--
-- Produção: só cria objetos novos (banco vazio); sem trava em tabela existente nem backfill.
-- Rollback (só se nada depender dela; como dono do schema):
--   DROP TABLE auditoria_logs, eventos_outbox, idempotencia;  -- leva políticas, índices e os
--     triggers auditoria_logs_imutavel (UPDATE/DELETE) e auditoria_logs_sem_truncate
--   DROP FUNCTION recusar_alteracao(), app_org(), app_usuario(), app_admin(), app_sistema(),
--     app_grupo(), app_org_contraparte(), app_somente_leitura();
--   GRANT CREATE ON SCHEMA public TO PUBLIC;  -- só se o padrão antigo for mesmo desejado
--   Depois: npx prisma migrate resolve --rolled-back 20261212004603_fundacao
--   (marca a linha em _prisma_migrations como revertida; sem isso o deploy seguinte acusa).
--   Extensões e o papel zflow_app ficam: são compartilhados pelas migrations seguintes.
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- pgcrypto: digest()/hmac() para hashes no banco; citext: e-mail sem diferença de caixa (migration 02).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- Ninguém além do dono cria objetos em public (padrão do PG15+; explícito para bancos antigos
-- ou restaurados). Idempotente: revogar o que já não existe não erra.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 0. Papel da aplicação. A API e o worker conectam com um usuário MEMBRO de zflow_app
--    (zflow_api no local). zflow_app não é dono das tabelas, então o RLS vale para ele.
--    Idempotente: no local o papel já nasce em docker/init/01-usuario-da-api.sql.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zflow_app') THEN
    CREATE ROLE zflow_app NOLOGIN;
  END IF;
END$$;

GRANT USAGE ON SCHEMA public TO zflow_app;

-- -----------------------------------------------------------------------------
-- 1. Funções de contexto, lidas pelas políticas de RLS. A classe Banco (src/infra/db/banco.ts)
--    as define com set_config(..., true) no início de cada transação: '' quando ausente,
--    'on' para as chaves booleanas. Falham fechado: sem contexto, uuid NULL e boolean false.
--    current_setting(..., true) não erra quando a chave nunca foi definida.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_org() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.org_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_usuario() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.usuario_id', true), '')::uuid
$$;

-- Diferente do ZGo, admin e sistema são funções separadas: o admin da plataforma (comAdmin)
-- não ganha os acessos do worker (outbox, segredos dos provedores).
CREATE OR REPLACE FUNCTION app_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.admin', true), '') = 'on'
$$;

CREATE OR REPLACE FUNCTION app_sistema() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.sistema', true), '') = 'on'
$$;

-- Grupo econômico da leitura consolidada (comGrupo) e da operação intragrupo (comIntragrupo).
CREATE OR REPLACE FUNCTION app_grupo() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.grupo_id', true), '')::uuid
$$;

-- Empresa do outro lado da operação intragrupo (só INSERT espelhado, migration 11).
CREATE OR REPLACE FUNCTION app_org_contraparte() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.org_contraparte', true), '')::uuid
$$;

-- comGrupo liga: as políticas de escrita das tabelas de negócio recusam INSERT/UPDATE.
CREATE OR REPLACE FUNCTION app_somente_leitura() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.somente_leitura', true), '') = 'on'
$$;

GRANT EXECUTE ON FUNCTION app_org(), app_usuario(), app_admin(), app_sistema(), app_grupo(),
  app_org_contraparte(), app_somente_leitura() TO zflow_app;

-- -----------------------------------------------------------------------------
-- 2. Trigger genérico de imutabilidade: auditoria_logs aqui; movimentacoes (08) e
--    aprovacao_decisoes (07) reutilizam. Correção é estorno, nunca UPDATE/DELETE/TRUNCATE.
--    Serve a trigger de linha (UPDATE, DELETE) e de comando (TRUNCATE): TG_OP diz qual.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION recusar_alteracao() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'tabela % é imutável: % não permitido', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END$$;

-- -----------------------------------------------------------------------------
-- 3. Tabelas (colunas espelham o schema.prisma; as do ZGo, sem mudança)
-- -----------------------------------------------------------------------------

-- Resposta guardada por Idempotency-Key, por usuário. A FK para usuarios(id) entra na
-- migration 02 (identidade), quando a tabela existir.
CREATE TABLE "idempotencia" (
    "usuario_id" UUID NOT NULL,
    "chave" TEXT NOT NULL,
    "metodo_rota" TEXT NOT NULL,
    "hash_corpo" TEXT NOT NULL,
    "status_http" INTEGER,
    "resposta" JSONB,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expira_em" TIMESTAMPTZ(6) NOT NULL DEFAULT (now() + '48:00:00'::interval),

    CONSTRAINT "idempotencia_pkey" PRIMARY KEY ("usuario_id","chave")
);

-- id IDENTITY (como no ZGo) em vez do BIGSERIAL do Prisma: GENERATED ALWAYS impede id forjado
-- e dispensa GRANT na sequência. Para o diff do Prisma é o mesmo autoincrement.
CREATE TABLE "eventos_outbox" (
    "id" BIGINT GENERATED ALWAYS AS IDENTITY,
    "organizacao_id" UUID,
    "tipo" TEXT NOT NULL,
    "agregado_tipo" TEXT NOT NULL,
    "agregado_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processado_em" TIMESTAMPTZ(6),
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "ultimo_erro" TEXT,

    CONSTRAINT "eventos_outbox_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "auditoria_logs" (
    "id" BIGINT GENERATED ALWAYS AS IDENTITY,
    "organizacao_id" UUID,
    "usuario_id" UUID,
    "acao" TEXT NOT NULL,
    "entidade_tipo" TEXT NOT NULL,
    "entidade_id" UUID,
    "antes" JSONB,
    "depois" JSONB,
    "acesso_excepcional" BOOLEAN NOT NULL DEFAULT false,
    "ip" INET,
    "user_agent" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_logs_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 4. Índices
-- -----------------------------------------------------------------------------
-- Limpeza das chaves vencidas (job de limpeza).
CREATE INDEX "idempotencia_expira_ix" ON "idempotencia"("expira_em");
-- Publicador do outbox: pendentes em ordem de id; processados por data para a limpeza.
CREATE INDEX "eventos_outbox_pendentes_ix" ON "eventos_outbox"("id") WHERE (processado_em IS NULL);
CREATE INDEX "eventos_outbox_processados_ix" ON "eventos_outbox"("processado_em") WHERE (processado_em IS NOT NULL);
-- Aba Histórico (por entidade) e listagem da auditoria da empresa (mais recente primeiro).
CREATE INDEX "auditoria_logs_entidade_ix" ON "auditoria_logs"("entidade_tipo", "entidade_id");
CREATE INDEX "auditoria_logs_org_ix" ON "auditoria_logs"("organizacao_id", "created_at" DESC);

-- -----------------------------------------------------------------------------
-- 5. Imutabilidade da auditoria: os triggers recusam UPDATE, DELETE e TRUNCATE mesmo para
--    quem tiver o privilégio (a primeira barreira é a falta de GRANT, item 7). TRUNCATE não
--    dispara trigger de linha, por isso o de comando.
-- -----------------------------------------------------------------------------
CREATE TRIGGER auditoria_logs_imutavel BEFORE UPDATE OR DELETE ON auditoria_logs
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER auditoria_logs_sem_truncate BEFORE TRUNCATE ON auditoria_logs
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- -----------------------------------------------------------------------------
-- 6. RLS (falha fechado: sem contexto, nenhuma política passa)
--    app_somente_leitura() recusa a gravação no outbox (leitura consolidada não gera evento),
--    mas não na auditoria, que registra inclusive ações em contexto consolidado. Nas tabelas
--    de negócio ela entra nas políticas de escrita (docs/02 §5.2).
-- -----------------------------------------------------------------------------

-- idempotencia: tabela de identidade, sem organizacao_id (no ZGo, sem RLS). Aqui com RLS por
-- usuário: a resposta guardada pode conter dados e só o próprio usuário a lê; o worker
-- (sistema) apaga as vencidas. O ArmazemDeIdempotencia usa comUsuario, que define app.usuario_id.
ALTER TABLE idempotencia ENABLE ROW LEVEL SECURITY;
CREATE POLICY dono ON idempotencia
  USING (usuario_id = app_usuario() OR app_sistema())
  WITH CHECK (usuario_id = app_usuario());

-- eventos_outbox: a ação grava o evento na sua transação, só da própria empresa (ou sem
-- empresa, no contexto sem org) e nunca em leitura consolidada; admin e sistema gravam de
-- qualquer empresa. Só o worker lê, marca como processado e apaga, e só apaga o processado.
-- Inserção sem RETURNING fora do sistema (RETURNING exige passar no SELECT).
-- A gravação na empresa contraparte (app_org_contraparte(), intragrupo) entra na migration 11.
ALTER TABLE eventos_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY gravar ON eventos_outbox FOR INSERT
  WITH CHECK ((organizacao_id IS NOT DISTINCT FROM app_org() OR app_sistema() OR app_admin())
              AND NOT app_somente_leitura());
CREATE POLICY sistema_le ON eventos_outbox FOR SELECT USING (app_sistema());
CREATE POLICY sistema_atualiza ON eventos_outbox FOR UPDATE
  USING (app_sistema()) WITH CHECK (app_sistema());
CREATE POLICY sistema_apaga_processado ON eventos_outbox FOR DELETE
  USING (app_sistema() AND processado_em IS NOT NULL);

-- auditoria_logs: grava na própria empresa ou sem empresa (login, troca de organização,
-- ações de plataforma), sempre em nome do usuário do contexto ou sem usuário; admin e
-- sistema gravam de qualquer empresa, e o sistema em nome de qualquer usuário. Leem a
-- empresa dona, o admin da plataforma e o sistema. Sem política de UPDATE/DELETE.
-- O registro na empresa contraparte (intragrupo) entra na migration 11.
ALTER TABLE auditoria_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY gravar ON auditoria_logs FOR INSERT
  WITH CHECK ((organizacao_id IS NOT DISTINCT FROM app_org() OR organizacao_id IS NULL
               OR app_admin() OR app_sistema())
              AND (usuario_id IS NOT DISTINCT FROM app_usuario() OR usuario_id IS NULL
                   OR app_sistema()));
CREATE POLICY ler ON auditoria_logs FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());

-- -----------------------------------------------------------------------------
-- 7. GRANTs do papel da aplicação (explícitos por tabela; nada de ALL TABLES)
--    DELETE só nas tabelas técnicas com limpeza por expiração. auditoria_logs: só SELECT e INSERT.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON idempotencia TO zflow_app;
-- eventos_outbox: UPDATE só nas colunas de controle do publicador; o evento em si não muda.
GRANT SELECT, INSERT, DELETE ON eventos_outbox TO zflow_app;
GRANT UPDATE (processado_em, tentativas, ultimo_erro) ON eventos_outbox TO zflow_app;
GRANT SELECT, INSERT ON auditoria_logs TO zflow_app;

COMMIT;
