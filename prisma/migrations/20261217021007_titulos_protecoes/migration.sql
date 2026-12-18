-- =============================================================================
-- ZFlow · migration 06b titulos_protecoes (S4.2, docs/04 P11; decisão D51; RN-05, RN-08)
-- Endurece a 20261217014252_titulos, já aplicada no local (não se edita):
--   1. titulo_aceita_edicao(org, titulo): título em aguardando_aprovacao, aberto ou rejeitado e
--      nenhuma parcela com principal baixado (valor_baixado > 0);
--   2. títulos: nascem aberto ou aguardando_aprovacao, sem aprovado_em; cancelado não muda mais;
--      o INSERT da empresa grava criado_por = usuário do contexto (só o sistema grava outro);
--   3. parcelas: nascem aberta, sem baixa, e só em título que aceita edição; cancelada não muda;
--      número único só entre as não canceladas (exclusion constraint adiável), para a edição sem
--      baixa (S4.5) cancelar a parcela que sai e renumerar as ativas 1..n;
--   4. rateio: DELETE restrito (a S4.5 troca o rateio inteiro e audita antes/depois); INSERT,
--      UPDATE e DELETE só enquanto o título aceita edição. RN-05 não cita rateios (classificação,
--      não dinheiro); parcelas e títulos seguem sem DELETE.
-- Gatilhos valem para todos (inclusive sistema e dono). Recusa de regra: SQLSTATE 42501.
--
-- Fica para depois: aprovado_em só com decisão aprovada (S5, migration 07); valor_baixado = soma
-- das alocações não estornadas (S6, migration 08); trava de campos de parcela com baixa parcial
-- (S4.5/S6). Ordem das travas na S4.5/S6: título FOR NO KEY UPDATE + versão, depois parcelas
-- FOR UPDATE ORDER BY id (o gatilho só lê; a corrida entre editar e baixar é do service).
--
-- Produção: tabelas novas e vazias; gatilhos, funções e políticas são só de catálogo. A troca do
-- único pela exclusion constraint pega ACCESS EXCLUSIVE em parcelas até o COMMIT (vazia). Sem
-- backfill.
-- Rollback (como dono do schema):
--   DROP TRIGGER titulos_proteger ON titulos; DROP TRIGGER parcelas_proteger ON parcelas;
--   DROP TRIGGER titulo_rateios_proteger ON titulo_rateios;
--   DROP FUNCTION titulos_proteger(), parcelas_proteger(), titulo_rateios_proteger(),
--     titulo_aceita_edicao(uuid, uuid);
--   ALTER TABLE parcelas DROP CONSTRAINT parcelas_numero_ativo_ex;
--   DROP INDEX parcelas_titulo_ix;
--   ALTER TABLE parcelas ADD CONSTRAINT parcelas_numero_uk
--     UNIQUE (organizacao_id, titulo_id, numero) DEFERRABLE INITIALLY DEFERRED;
--   DROP POLICY apagar ON titulo_rateios; REVOKE DELETE ON titulo_rateios FROM zflow_app;
--   recriar titulos.gravar com o texto da 20261217014252_titulos;
--   npx prisma migrate resolve --rolled-back 20261217021007_titulos_protecoes
-- Reverter também a 20261217014252_titulos exige reverter junto o commit da S4.2: o
-- TABELAS_COM_ESTADO (src/infra/transicoes/tabelas-com-estado.ts) cita titulos e parcelas.
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. O título aceita edição de parcelas e rateio? Em aguardando_aprovacao, aberto ou rejeitado e
--    sem principal baixado em nenhuma parcela. SECURITY DEFINER: lê títulos e parcelas sem o RLS
--    (o gatilho já recebeu a linha da empresa; o resultado é só sim ou não). Só os gatilhos chamam.
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_aceita_edicao(p_org uuid, p_titulo uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1
                   FROM titulos t
                  WHERE t.organizacao_id = p_org
                    AND t.id = p_titulo
                    AND t.status IN ('aguardando_aprovacao', 'aberto', 'rejeitado'))
     AND NOT EXISTS (SELECT 1
                       FROM parcelas p
                      WHERE p.organizacao_id = p_org
                        AND p.titulo_id = p_titulo
                        AND p.valor_baixado > 0)
$$;

-- -----------------------------------------------------------------------------
-- 2a. Título: nasce aberto (sem regra de aprovação) ou aguardando_aprovacao, sem aprovado_em
--     (aprovar, liquidar e cancelar são transições, nunca o estado inicial). Cancelado é final:
--     nenhuma coluna muda (RN-05; o motivo e o que havia ficam como estavam).
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulos_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('aberto', 'aguardando_aprovacao') OR NEW.aprovado_em IS NOT NULL THEN
      RAISE EXCEPTION 'titulos: título nasce aberto ou aguardando_aprovacao, sem aprovação'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'cancelado' THEN
    RAISE EXCEPTION 'titulos: título cancelado não muda' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER titulos_proteger BEFORE INSERT OR UPDATE ON titulos
  FOR EACH ROW EXECUTE FUNCTION titulos_proteger();

-- -----------------------------------------------------------------------------
-- 2b. titulos.gravar: criado_por é o usuário do contexto; outro usuário só pelo sistema (worker:
--     recorrência, intragrupo, provedor). Protege a separação criador × aprovador (RN-08, S5).
-- -----------------------------------------------------------------------------
DROP POLICY gravar ON titulos;
CREATE POLICY gravar ON titulos FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (criado_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 3a. Parcela: nasce aberta e sem baixa, só em título que aceita edição (não em cancelado,
--     liquidado ou com baixa). Cancelada é final: nenhuma coluna muda.
-- -----------------------------------------------------------------------------
CREATE FUNCTION parcelas_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'aberta' OR NEW.valor_baixado <> 0 THEN
      RAISE EXCEPTION 'parcelas: parcela nasce aberta e sem baixa' USING ERRCODE = '42501';
    END IF;
    IF NOT titulo_aceita_edicao(NEW.organizacao_id, NEW.titulo_id) THEN
      RAISE EXCEPTION 'parcelas: o título não aceita parcela nova' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'cancelada' THEN
    RAISE EXCEPTION 'parcelas: parcela cancelada não muda' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER parcelas_proteger BEFORE INSERT OR UPDATE ON parcelas
  FOR EACH ROW EXECUTE FUNCTION parcelas_proteger();

-- -----------------------------------------------------------------------------
-- 3b. Número único só entre as parcelas não canceladas do título, conferido no COMMIT (a S4.5
--     cancela a que sai e renumera as ativas 1..n pelo vencimento sem número provisório).
--     Violação: SQLSTATE 23P01 (exclusion_violation) no COMMIT. Exclusion constraint porque o
--     único parcial não pode ser adiável. O índice comum cobre a FK e a leitura das parcelas do
--     título, canceladas inclusive.
-- -----------------------------------------------------------------------------
ALTER TABLE parcelas DROP CONSTRAINT parcelas_numero_uk;
ALTER TABLE parcelas ADD CONSTRAINT parcelas_numero_ativo_ex
  EXCLUDE USING btree (organizacao_id WITH =, titulo_id WITH =, numero WITH =)
  WHERE (status <> 'cancelada') DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX "parcelas_titulo_ix" ON "parcelas"("organizacao_id", "titulo_id", "numero");

-- -----------------------------------------------------------------------------
-- 4. Rateio: INSERT, UPDATE e DELETE só enquanto o título aceita edição (no UPDATE, o título de
--    antes e o de depois). A S4.5 troca o rateio inteiro (apaga e insere) e audita titulo.editar
--    com o rateio antes e depois.
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_rateios_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND NOT titulo_aceita_edicao(OLD.organizacao_id, OLD.titulo_id) THEN
    RAISE EXCEPTION 'titulo_rateios: o título não aceita edição do rateio' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NOT titulo_aceita_edicao(NEW.organizacao_id, NEW.titulo_id) THEN
    RAISE EXCEPTION 'titulo_rateios: o título não aceita edição do rateio' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER titulo_rateios_proteger BEFORE INSERT OR UPDATE OR DELETE ON titulo_rateios
  FOR EACH ROW EXECUTE FUNCTION titulo_rateios_proteger();

-- DELETE da empresa do contexto (ou do sistema), nunca em somente leitura; o admin não apaga.
-- Fora da política, o DELETE simplesmente não acha a linha (0 linhas).
CREATE POLICY apagar ON titulo_rateios FOR DELETE
  USING ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
GRANT DELETE ON titulo_rateios TO zflow_app;

-- -----------------------------------------------------------------------------
-- 5. Funções fora do alcance direto: os gatilhos rodam como o dono e não precisam de EXECUTE.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION titulo_aceita_edicao(uuid, uuid), titulos_proteger(), parcelas_proteger(),
  titulo_rateios_proteger() FROM PUBLIC;

COMMIT;
