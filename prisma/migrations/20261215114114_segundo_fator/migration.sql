-- =============================================================================
-- ZFlow · migration 04 segundo_fator (S2.4a, P-19, D35 b; decisões na D36)
-- 2FA (TOTP) do admin da plataforma: tabela usuarios_segundo_fator (segredo cifrado na aplicação,
-- anti-replay, códigos de recuperação em hash) e sessoes.segundo_fator_em. O segredo fica fora
-- de usuarios porque a política de colegas lê usuarios. Só o próprio usuário e o sistema leem e
-- gravam; ninguém apaga (o recadastro é UPDATE em comSistema: troca o segredo, zera ativado_em e
-- os códigos).
--
-- Produção: usuarios_segundo_fator é nova e vazia. Em sessoes, ADD COLUMN anulável sem default é
-- só de catálogo (ACCESS EXCLUSIVE por instantes, sem reescrever a tabela nem backfill); o trigger
-- sessoes_proteger é trocado por CREATE OR REPLACE (mesmo nome, sem janela sem proteção).
-- Rollback (como dono do schema):
--   DROP TABLE usuarios_segundo_fator;   -- leva políticas, trigger, CHECKs e FK
--   DROP FUNCTION usuarios_segundo_fator_proteger();
--   CREATE OR REPLACE FUNCTION sessoes_proteger() com o texto da migration identidade_protecoes;
--   ALTER TABLE sessoes DROP COLUMN segundo_fator_em;   -- leva o GRANT da coluna
--   npx prisma migrate resolve --rolled-back 20261215114114_segundo_fator
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabela e coluna (espelham o schema.prisma)
-- -----------------------------------------------------------------------------
ALTER TABLE "sessoes" ADD COLUMN     "segundo_fator_em" TIMESTAMPTZ(6);

CREATE TABLE "usuarios_segundo_fator" (
    "usuario_id" UUID NOT NULL,
    "segredo_cifrado" TEXT NOT NULL,
    "ativado_em" TIMESTAMPTZ(6),
    "ultimo_passo" BIGINT,
    "codigos_recuperacao_hash" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuarios_segundo_fator_pkey" PRIMARY KEY ("usuario_id")
);

ALTER TABLE "usuarios_segundo_fator" ADD CONSTRAINT "usuarios_segundo_fator_usuario_fk" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 2. CHECKs
--    - segredo só no formato cifrado v1:iv:tag:dado (nunca o segredo em claro);
--    - passo TOTP nunca negativo;
--    - códigos: nunca nulo (o Prisma gera a lista sem NOT NULL, como em modulos_extra), sem
--      elemento nulo e só SHA-256 em hex minúsculo (nunca o código em claro).
-- -----------------------------------------------------------------------------
ALTER TABLE usuarios_segundo_fator
  ADD CONSTRAINT usuarios_segundo_fator_segredo_ck
    CHECK (segredo_cifrado ~ '^v1:[^:]+:[^:]+:[^:]+$'),
  ADD CONSTRAINT usuarios_segundo_fator_ultimo_passo_ck
    CHECK (ultimo_passo IS NULL OR ultimo_passo >= 0),
  ADD CONSTRAINT usuarios_segundo_fator_codigos_ck
    CHECK (codigos_recuperacao_hash IS NOT NULL
           AND array_position(codigos_recuperacao_hash, NULL) IS NULL
           AND array_to_string(codigos_recuperacao_hash, ',') ~ '^([0-9a-f]{64}(,|$))*$');

-- -----------------------------------------------------------------------------
-- 3. Trigger de proteção (vale também para o dono do schema, como os outros *_proteger):
--    - ultimo_passo só cresce (para todos: o passo é do relógio, não do segredo);
--    - fora do sistema, o cadastro nasce pendente (ativado_em nulo) e ativado_em só passa de
--      nulo para um valor; o sistema (recadastro) pode zerá-lo;
--    - fora do sistema, o segredo só muda com o cadastro pendente.
-- -----------------------------------------------------------------------------
CREATE FUNCTION usuarios_segundo_fator_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT app_sistema() AND NEW.ativado_em IS NOT NULL THEN
      RAISE EXCEPTION 'usuarios_segundo_fator: o cadastro nasce pendente' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.ultimo_passo IS DISTINCT FROM OLD.ultimo_passo
     AND (NEW.ultimo_passo IS NULL OR (OLD.ultimo_passo IS NOT NULL AND NEW.ultimo_passo < OLD.ultimo_passo))
  THEN
    RAISE EXCEPTION 'usuarios_segundo_fator: ultimo_passo só cresce' USING ERRCODE = '42501';
  END IF;
  IF app_sistema() THEN
    RETURN NEW;
  END IF;
  IF OLD.ativado_em IS NOT NULL AND NEW.ativado_em IS DISTINCT FROM OLD.ativado_em THEN
    RAISE EXCEPTION 'usuarios_segundo_fator: ativado_em só passa de nulo para um valor' USING ERRCODE = '42501';
  END IF;
  IF OLD.ativado_em IS NOT NULL AND NEW.segredo_cifrado IS DISTINCT FROM OLD.segredo_cifrado THEN
    RAISE EXCEPTION 'usuarios_segundo_fator: segredo ativado só muda no recadastro' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER usuarios_segundo_fator_proteger BEFORE INSERT OR UPDATE ON usuarios_segundo_fator
  FOR EACH ROW EXECUTE FUNCTION usuarios_segundo_fator_proteger();

-- -----------------------------------------------------------------------------
-- 4. Sessão: segundo_fator_em só de nulo para um valor (para todos) e só pelo dono da sessão
--    ou pelo sistema (o admin não marca a sessão de outro como confirmada). O resto igual à
--    migration identidade_protecoes.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sessoes_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.revogada_em IS NOT NULL THEN
    RAISE EXCEPTION 'sessoes: sessão revogada não muda' USING ERRCODE = '42501';
  END IF;
  IF NOT (app_admin() OR app_sistema()) AND OLD.usuario_id IS DISTINCT FROM app_usuario()
     AND (NEW.organizacao_ativa_id, NEW.ultimo_uso_em, NEW.expira_em)
         IS DISTINCT FROM (OLD.organizacao_ativa_id, OLD.ultimo_uso_em, OLD.expira_em)
  THEN
    RAISE EXCEPTION 'sessoes: só o dono altera a sessão; os outros só a revogam' USING ERRCODE = '42501';
  END IF;
  IF NEW.segundo_fator_em IS DISTINCT FROM OLD.segundo_fator_em THEN
    IF OLD.segundo_fator_em IS NOT NULL OR NEW.segundo_fator_em IS NULL THEN
      RAISE EXCEPTION 'sessoes: segundo_fator_em só passa de nulo para um valor' USING ERRCODE = '42501';
    END IF;
    IF NOT app_sistema() AND OLD.usuario_id IS DISTINCT FROM app_usuario() THEN
      RAISE EXCEPTION 'sessoes: só o dono confirma o segundo fator da sessão' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END$$;

-- Funções de trigger não são chamadas direto; mesmo assim, nada para PUBLIC.
REVOKE EXECUTE ON FUNCTION usuarios_segundo_fator_proteger() FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 5. RLS (falha fechado; sem FORCE, como nas anteriores). Só o próprio usuário e o sistema:
--    nem colega, nem empresa, nem app_admin() sem ser o próprio. Sem política de DELETE.
-- -----------------------------------------------------------------------------
ALTER TABLE usuarios_segundo_fator ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON usuarios_segundo_fator FOR SELECT
  USING (usuario_id = app_usuario() OR app_sistema());
CREATE POLICY gravar ON usuarios_segundo_fator FOR INSERT
  WITH CHECK (usuario_id = app_usuario() OR app_sistema());
CREATE POLICY alterar ON usuarios_segundo_fator FOR UPDATE
  USING (usuario_id = app_usuario() OR app_sistema())
  WITH CHECK (usuario_id = app_usuario() OR app_sistema());

-- -----------------------------------------------------------------------------
-- 6. GRANTs: sem DELETE; UPDATE só nas colunas que mudam (usuario_id e created_at nunca).
--    sessoes.segundo_fator_em entra no UPDATE por coluna da sessão.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT ON usuarios_segundo_fator TO zflow_app;
GRANT UPDATE (segredo_cifrado, ativado_em, ultimo_passo, codigos_recuperacao_hash, versao, updated_at)
  ON usuarios_segundo_fator TO zflow_app;

GRANT UPDATE (segundo_fator_em) ON sessoes TO zflow_app;

COMMIT;
