-- =============================================================================
-- ZFlow · migration 07d aprovacoes_editores_sensiveis (S5.5a, docs/04 P12; D64 n, RN-08)
-- Todos os que fizeram edição sensível desde a última aprovação (ou, se nunca houve, desde a criação)
-- ficam impedidos de aprovar e de rejeitar, não só o último:
--   1. titulos.editores_sensiveis uuid[] no lugar de edicao_sensivel_por (uma fonte só);
--   2. aprovacao_decisoes_segregar: recusa quem está na lista;
--   3. titulos_aprovacao: a lista nasce vazia e só cresce, com o usuário da sessão; recomeça só com ele na
--      primeira edição sensível depois da aprovação; tirar aprovado_em exige essa lista; não abre se o
--      criador ou qualquer editor está entre quem decidiu.
-- Aprovar, rejeitar, reenviar, substituir, dispensar e reaplicar não zeram a lista.
-- A lista não tem FK (o Postgres não tem FK de array): o gatilho só aceita o usuário da sessão.
-- A 07c não muda: não cita o editor. Mensagens que falavam em "última edição sensível" perdem o "última".
--
-- Fora do banco (service): mudar campo sensível de título nunca aprovado sem gravar o editor não é
-- percebido aqui.
--
-- Produção: a 07 ainda não foi publicada; por isso a coluna antiga sai aqui. A API anterior à S5.5a grava
-- edicao_sensivel_por e quebra: vão no mesmo deploy. ACCESS EXCLUSIVE em titulos até o COMMIT; incluir a
-- coluna não reescreve a tabela, o CHECK a lê uma vez e o backfill grava uma linha por título já editado.
-- Backfill: só há o último editor; os anteriores a ele estão na auditoria (titulo.editar), não na coluna.
-- Rollback (como dono do schema, numa transação só; com vários editores, só um cabe na coluna antiga):
--   DROP TRIGGER titulos_aprovacao ON titulos;
--   ALTER TABLE titulos ADD COLUMN edicao_sensivel_por uuid
--     CONSTRAINT titulos_edicao_sensivel_por_fk REFERENCES usuarios (id);
--   UPDATE titulos SET edicao_sensivel_por = editores_sensiveis[cardinality(editores_sensiveis)]
--    WHERE cardinality(editores_sensiveis) > 0 AND status <> 'cancelado';
--   GRANT UPDATE (edicao_sensivel_por) ON titulos TO zflow_app;
--   recriar titulos_aprovacao(), aprovacao_decisoes_segregar() e o gatilho titulos_aprovacao com o texto da
--     20261222021856_aprovacoes_protecoes;
--   ALTER TABLE titulos DROP COLUMN editores_sensiveis;
--   npx prisma migrate resolve --rolled-back 20261222132306_aprovacoes_editores_sensiveis
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. A coluna nova e o que já havia. O gatilho antigo sai antes: depende da coluna que cai. Cancelado fica
--    de fora do backfill: é final (titulos_proteger recusa o UPDATE) e ninguém mais decide sobre ele.
-- -----------------------------------------------------------------------------
DROP TRIGGER titulos_aprovacao ON titulos;

ALTER TABLE "titulos" ADD COLUMN "editores_sensiveis" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
ALTER TABLE titulos ADD CONSTRAINT titulos_editores_sensiveis_ck
  CHECK (array_position(editores_sensiveis, NULL) IS NULL);

UPDATE titulos SET editores_sensiveis = ARRAY[edicao_sensivel_por]
 WHERE edicao_sensivel_por IS NOT NULL AND status <> 'cancelado';

-- A FK e o GRANT da coluna saem com ela.
ALTER TABLE "titulos" DROP COLUMN "edicao_sensivel_por";
GRANT UPDATE (editores_sensiveis) ON titulos TO zflow_app;

-- -----------------------------------------------------------------------------
-- 2. A decisão. Mesmo corpo da 07b; muda a recusa do editor: qualquer um da lista, não só o último.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION aprovacao_decisoes_segregar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_titulo_id uuid;
  v_titulo record;
  v_solicitacao record;
  v_nivel jsonb;
BEGIN
  SELECT s.titulo_id INTO v_titulo_id
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.id = NEW.solicitacao_id;
  SELECT t.status, t.criado_por, t.editores_sensiveis INTO v_titulo
    FROM titulos t WHERE t.organizacao_id = NEW.organizacao_id AND t.id = v_titulo_id
    FOR NO KEY UPDATE;
  SELECT s.status, s.nivel_atual, s.regra_snapshot INTO v_solicitacao
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.id = NEW.solicitacao_id
    FOR NO KEY UPDATE;
  IF v_solicitacao.status IS DISTINCT FROM 'pendente'
     OR v_titulo.status IS DISTINCT FROM 'aguardando_aprovacao'
     OR EXISTS (SELECT 1 FROM aprovacao_decisoes d
                 WHERE d.organizacao_id = NEW.organizacao_id AND d.solicitacao_id = NEW.solicitacao_id
                   AND d.decisao = 'rejeitar' AND d.id <> NEW.id) THEN
    RAISE EXCEPTION 'aprovacao_decisoes: a solicitação não está pendente' USING ERRCODE = '42501';
  END IF;
  IF NEW.usuario_id = v_titulo.criado_por THEN
    RAISE EXCEPTION 'aprovacao_decisoes: quem criou o título não decide' USING ERRCODE = '42501';
  END IF;
  IF NEW.usuario_id = ANY (v_titulo.editores_sensiveis) THEN
    RAISE EXCEPTION 'aprovacao_decisoes: quem fez edição sensível não decide' USING ERRCODE = '42501';
  END IF;
  IF NEW.nivel IS DISTINCT FROM v_solicitacao.nivel_atual THEN
    RAISE EXCEPTION 'aprovacao_decisoes: só se decide o nível atual' USING ERRCODE = '42501';
  END IF;
  -- Aprovador do nível: vínculo ativo e nomeado, ou com o papel agora.
  v_nivel := v_solicitacao.regra_snapshot -> 'niveis' -> (NEW.nivel - 1);
  IF NOT EXISTS (SELECT 1 FROM organizacao_usuarios v
                  WHERE v.organizacao_id = NEW.organizacao_id AND v.usuario_id = NEW.usuario_id
                    AND v.status = 'ativo'
                    AND (v.papel = v_nivel ->> 'papel' OR (v_nivel -> 'usuarioIds') ? NEW.usuario_id::text)) THEN
    RAISE EXCEPTION 'aprovacao_decisoes: a pessoa não é aprovadora do nível' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

-- -----------------------------------------------------------------------------
-- 3. O título. Mesmo corpo da 07b, com a lista no lugar do último editor. BEFORE: a linha já está travada
--    e na última versão.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulos_aprovacao() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id uuid;
  v_status text;
  v_aprovou boolean := false;
  v_sessao uuid := app_usuario();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.editores_sensiveis IS DISTINCT FROM ARRAY[]::uuid[] THEN
      RAISE EXCEPTION 'titulos: título nasce sem edição sensível' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- A lista fica igual ou ganha quem está na sessão (nem o sistema grava outra pessoa). Com aprovado_em
  -- na linha antiga, é a primeira edição depois da aprovação: recomeça só com ele.
  IF NEW.editores_sensiveis IS DISTINCT FROM OLD.editores_sensiveis
     AND (v_sessao IS NULL
          OR NEW.editores_sensiveis IS DISTINCT FROM CASE
               WHEN OLD.aprovado_em IS NOT NULL THEN ARRAY[v_sessao]
               WHEN v_sessao = ANY (OLD.editores_sensiveis) THEN OLD.editores_sensiveis
               ELSE array_append(OLD.editores_sensiveis, v_sessao)
             END) THEN
    RAISE EXCEPTION 'titulos: a edição sensível é do usuário da sessão' USING ERRCODE = '42501';
  END IF;

  -- Voltar à aprovação exige a solicitação nova já aberta: sem isto, a aprovação antiga serviria de novo
  -- na mesma transação (aberto -> aguardando_aprovacao -> aberto). Do liquidado não se volta.
  -- (Cancelado fica com titulos_proteger.)
  IF NEW.status = 'aguardando_aprovacao' AND OLD.status NOT IN ('aguardando_aprovacao', 'cancelado')
     AND (OLD.status = 'liquidado'
          OR (SELECT s.status FROM solicitacoes_aprovacao s
               WHERE s.organizacao_id = OLD.organizacao_id AND s.titulo_id = OLD.id
               ORDER BY s.numero DESC LIMIT 1) IS DISTINCT FROM 'pendente') THEN
    RAISE EXCEPTION 'titulos: título só volta à aprovação com uma solicitação pendente'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status IN ('aguardando_aprovacao', 'rejeitado') AND NEW.status IN ('aberto', 'liquidado') THEN
    SELECT s.id, s.status INTO v_id, v_status
      FROM solicitacoes_aprovacao s
     WHERE s.organizacao_id = OLD.organizacao_id AND s.titulo_id = OLD.id
     ORDER BY s.numero DESC LIMIT 1;
    v_aprovou := OLD.status = 'aguardando_aprovacao' AND NEW.status = 'aberto'
                 AND v_status IS NOT DISTINCT FROM 'aprovada' AND NEW.aprovado_em IS NOT NULL;
    IF NOT v_aprovou
       AND NOT (NEW.status = 'aberto' AND v_status IS NOT DISTINCT FROM 'dispensada'
                AND NEW.aprovado_em IS NULL) THEN
      RAISE EXCEPTION 'titulos: título só abre com a última solicitação aprovada ou dispensada'
        USING ERRCODE = '42501';
    END IF;
    IF v_aprovou AND EXISTS (SELECT 1 FROM aprovacao_decisoes d
                              WHERE d.organizacao_id = OLD.organizacao_id AND d.solicitacao_id = v_id
                                AND (d.usuario_id = NEW.criado_por
                                     OR d.usuario_id = ANY (NEW.editores_sensiveis))) THEN
      RAISE EXCEPTION 'titulos: quem criou ou fez edição sensível está entre os aprovadores'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- aprovado_em só nasce de uma aprovação (nos outros status, titulos_aprovado_em_ck já recusa).
  IF NOT v_aprovou AND NEW.aprovado_em IS NOT NULL AND NEW.aprovado_em IS DISTINCT FROM OLD.aprovado_em
     AND NEW.status IN ('aberto', 'liquidado', 'cancelado') THEN
    RAISE EXCEPTION 'titulos: aprovado_em só muda na aprovação' USING ERRCODE = '42501';
  END IF;

  -- Tirar a aprovação é a edição sensível de quem está na sessão, no mesmo UPDATE. Separado, a edição
  -- seguinte já não veria aprovado_em e somaria aos editores de antes. (Sem sessão, sempre recusado.)
  IF OLD.aprovado_em IS NOT NULL AND NEW.aprovado_em IS NULL AND NEW.status <> 'cancelado'
     AND NEW.editores_sensiveis IS DISTINCT FROM ARRAY[v_sessao] THEN
    RAISE EXCEPTION 'titulos: tirar a aprovação exige registrar o editor' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER titulos_aprovacao
  BEFORE INSERT OR UPDATE OF status, aprovado_em, editores_sensiveis ON titulos
  FOR EACH ROW EXECUTE FUNCTION titulos_aprovacao();

-- -----------------------------------------------------------------------------
-- 4. O CREATE OR REPLACE mantém dono e privilégios; o REVOKE repete a 07b por clareza.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION aprovacao_decisoes_segregar(), titulos_aprovacao() FROM PUBLIC;

COMMIT;
