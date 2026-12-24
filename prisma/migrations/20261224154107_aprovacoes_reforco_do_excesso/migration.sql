-- =============================================================================
-- ZFlow · migration aprovacoes_reforco_do_excesso (S6.4c2, docs/04 P13; D72 b, D75 f), reforço da 08d
-- Dois achados da auditoria de segurança:
--   1. partes_do_titulo_edicao_sensivel trava o título antes de olhar a aprovação. Sem isto, uma escrita
--      direta em parcela ou rateio, que não travasse o título, não via o excesso pedido e aprovado enquanto
--      ela estava aberta, e o teto sobrevivia à edição;
--   2. teto, limite e previsto recusam NaN, que numeric aceita e que é maior que qualquer número: um teto
--      NaN liberaria qualquer valor.
--
-- Impasse: a trava é a mesma de titulo_coerente no COMMIT, só que na hora. Criação, edição, cancelamento,
-- agendamento e baixa já travam (ou acabaram de criar) o título antes das parcelas: para eles nenhuma espera
-- muda. Agendamento e baixa nem disparam estes gatilhos. Só a escrita direta segura a parcela ou o rateio
-- antes do título; contra um service, o Postgres cancela uma das duas e nada fica incoerente.
--
-- Produção: ACCESS EXCLUSIVE em solicitacoes_aprovacao até o COMMIT; o CHECK lê a tabela uma vez. Sem
-- backfill; um NaN já gravado faz a migration PARAR. Compatível com a API anterior. Se não conseguir a trava
-- em 400 ms, desiste sem mudar nada: prisma migrate resolve --rolled-back e publicar de novo.
-- Rollback (como dono do schema; não perde dado):
--   ALTER TABLE solicitacoes_aprovacao DROP CONSTRAINT solicitacoes_aprovacao_encargos_nan_ck;
--   recriar partes_do_titulo_edicao_sensivel() com o texto da 20261224145944_aprovacoes_excesso_na_baixa
--     (com CREATE OR REPLACE);
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261224154107_aprovacoes_reforco_do_excesso';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. Vem primeiro: enquanto espera a tabela, a migration não segura nada. Nulo (solicitação normal) passa.
--    Infinito já não cabe em numeric(15,2).
-- -----------------------------------------------------------------------------
ALTER TABLE solicitacoes_aprovacao
  ADD CONSTRAINT solicitacoes_aprovacao_encargos_nan_ck CHECK (
    teto_encargos <> 'NaN' AND limite_encargos <> 'NaN' AND previsto_encargos <> 'NaN');

-- -----------------------------------------------------------------------------
-- 2. Corpo da 08d, com a trava no começo. Cada comando lê de novo: depois de esperar, a função vê o que a
--    outra transação confirmou.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION partes_do_titulo_edicao_sensivel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_sob_aprovacao boolean := false;
BEGIN
  -- O título de antes e o de depois; se mudou, os dois em ordem de id, como titulo_coerente.
  PERFORM 1 FROM titulos t
    WHERE (t.organizacao_id, t.id) IN ((OLD.organizacao_id, OLD.titulo_id), (NEW.organizacao_id, NEW.titulo_id))
    ORDER BY t.id
      FOR NO KEY UPDATE;
  IF TG_OP <> 'INSERT' THEN
    v_sob_aprovacao := titulo_sob_aprovacao(OLD.organizacao_id, OLD.titulo_id);
  END IF;
  IF NOT v_sob_aprovacao
     AND (TG_OP = 'INSERT'
          OR (TG_OP = 'UPDATE' AND (NEW.organizacao_id, NEW.titulo_id)
                                   IS DISTINCT FROM (OLD.organizacao_id, OLD.titulo_id))) THEN
    v_sob_aprovacao := titulo_sob_aprovacao(NEW.organizacao_id, NEW.titulo_id);
  END IF;
  IF v_sob_aprovacao THEN
    RAISE EXCEPTION '%: edição sensível exige reiniciar a aprovação', TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM derrubar_tetos_de_encargos(OLD.organizacao_id, OLD.titulo_id);
  END IF;
  IF TG_OP = 'INSERT'
     OR (TG_OP = 'UPDATE' AND (NEW.organizacao_id, NEW.titulo_id)
                              IS DISTINCT FROM (OLD.organizacao_id, OLD.titulo_id)) THEN
    PERFORM derrubar_tetos_de_encargos(NEW.organizacao_id, NEW.titulo_id);
  END IF;
  RETURN NULL;
END$$;

COMMIT;
