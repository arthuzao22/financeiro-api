-- =============================================================================
-- ZFlow · migration 08d-6 aprovacoes_datas_do_relogio (S6.4e3, docs/04 P13; D74 d, D76 e, D77 g; RN-08)
-- A 08d-5 pôs now() em updated_at, e now() é o INÍCIO da transação. Uma edição que começou em t0 e só depois
-- encerrou o pedido de Ana e cancelou a parcela gravava t0 nas duas datas; um pedido da outra parcela, aberto
-- e decidido no meio, parecia mais novo que a troca e liberava Ana.
-- Agora updated_at é clock_timestamp(), a hora da própria escrita, em toda mudança da solicitação pendente e
-- no cancelamento da parcela. created_at continua now(). O pedido só libera se a transação dele COMEÇOU
-- depois da hora em que o antigo acabou e a parcela saiu; toda dúvida impede alguém a mais. Fecha também o
-- resíduo aceito da S6.4e1. Supõe o relógio do servidor sem recuo.
-- Depois da escrita, o cancelamento trava o título (08d-3): pedido novo espera e já vê a troca.
--
-- Consequência: em solicitacoes_aprovacao e parcelas canceladas, updated_at passa a ser um pouco maior que o
-- now() da transação (created_at do livro, por exemplo) e difere entre linhas do mesmo comando.
--
-- Produção: só troca de funções. Não trava tabela (por isso sem lock_timeout), não lê nem muda dado.
-- Compatível com a API anterior. Vai ao ar junto com a 08d-5, antes da rota da S6.4e3.
-- Rollback (como dono do schema; não perde dado, mas reabre o furo; não com a rota da S6.4e3 no ar).
-- Só desta: recriar as duas funções com o texto da 20261225022008_aprovacoes_datas_do_banco e apagar a linha
-- desta em _prisma_migrations. Desta e da 08d-5, numa transação só:
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';
--   ALTER TABLE solicitacoes_aprovacao DROP CONSTRAINT solicitacoes_aprovacao_solicitantes_indice_ck;
--   REVOKE INSERT ON solicitacoes_aprovacao FROM zflow_app;  -- tira também os de coluna
--   GRANT INSERT ON solicitacoes_aprovacao TO zflow_app;
--   recriar solicitacoes_aprovacao_proteger() com o texto da 20261224145944_aprovacoes_excesso_na_baixa e
--     parcelas_proteger() com o da 20261223190000_titulos_pagos_no_livro (com CREATE OR REPLACE);
--   DELETE FROM _prisma_migrations WHERE migration_name IN
--     ('20261225022008_aprovacoes_datas_do_banco', '20261225030007_aprovacoes_datas_do_relogio');
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Corpo da 08d-5; muda só a data. O CREATE OR REPLACE mantém o dono e o REVOKE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION solicitacoes_aprovacao_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A dispensada sem regra é conferida pelos CHECKs e por solicitacoes_aprovacao_abrir.
    IF NEW.regra_id IS NULL AND NEW.status = 'dispensada' THEN
      RETURN NEW;
    END IF;
    IF NEW.status <> 'pendente' OR NEW.nivel_atual IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'solicitacoes_aprovacao: solicitação nasce pendente, no nível 1'
        USING ERRCODE = '42501';
    END IF;
    IF NOT retrato_da_regra_valido(NEW.regra_snapshot) THEN
      RAISE EXCEPTION 'solicitacoes_aprovacao: retrato da regra inválido' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'pendente' THEN
    -- A única mudança depois do fim: a queda do teto, uma vez e de dentro de um gatilho (o UPDATE direto
    -- chega aqui com profundidade 1). Todo o resto da linha tem de estar igual.
    IF OLD.status = 'aprovada' AND OLD.parcela_id IS NOT NULL
       AND OLD.teto_derrubado_em IS NULL AND NEW.teto_derrubado_em IS NOT NULL
       AND pg_trigger_depth() > 1
       AND to_jsonb(NEW) - 'teto_derrubado_em' = to_jsonb(OLD) - 'teto_derrubado_em' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'solicitacoes_aprovacao: solicitação encerrada não muda' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.organizacao_id, NEW.titulo_id, NEW.numero, NEW.regra_id, NEW.regra_snapshot, NEW.motivo,
      NEW.created_at, NEW.parcela_id, NEW.teto_encargos, NEW.limite_encargos, NEW.previsto_encargos,
      NEW.solicitantes, NEW.teto_derrubado_em)
     IS DISTINCT FROM
     (OLD.id, OLD.organizacao_id, OLD.titulo_id, OLD.numero, OLD.regra_id, OLD.regra_snapshot, OLD.motivo,
      OLD.created_at, OLD.parcela_id, OLD.teto_encargos, OLD.limite_encargos, OLD.previsto_encargos,
      OLD.solicitantes, OLD.teto_derrubado_em) THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: só o nível e o status mudam' USING ERRCODE = '42501';
  END IF;

  -- RN-12, D61 d: uma rejeição encerra. Nem substituir, dispensar ou cancelar a apaga.
  IF NEW.status <> 'rejeitada'
     AND EXISTS (SELECT 1 FROM aprovacao_decisoes d
                  WHERE d.organizacao_id = OLD.organizacao_id AND d.solicitacao_id = OLD.id
                    AND d.decisao = 'rejeitar') THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: solicitação com rejeição só pode ser rejeitada'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.nivel_atual IS DISTINCT FROM OLD.nivel_atual
     AND (NEW.status <> 'pendente'
          OR NEW.nivel_atual IS DISTINCT FROM OLD.nivel_atual + 1
          OR NEW.nivel_atual > jsonb_array_length(OLD.regra_snapshot -> 'niveis')
          OR NOT aprovacao_niveis_cumpridos(OLD.organizacao_id, OLD.id, OLD.regra_snapshot, OLD.nivel_atual)) THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o nível só avança de 1 em 1, com o anterior cumprido'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'aprovada'
     AND (OLD.nivel_atual <> jsonb_array_length(OLD.regra_snapshot -> 'niveis')
          OR NOT aprovacao_niveis_cumpridos(OLD.organizacao_id, OLD.id, OLD.regra_snapshot, OLD.nivel_atual)) THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: aprovada só com o mínimo de aprovações em todos os níveis'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'rejeitada'
     AND NOT EXISTS (SELECT 1 FROM aprovacao_decisoes d
                      WHERE d.organizacao_id = OLD.organizacao_id AND d.solicitacao_id = OLD.id
                        AND d.decisao = 'rejeitar') THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: rejeitada só com uma decisão de rejeição'
      USING ERRCODE = '42501';
  END IF;
  -- 08d-6: a data é do relógio do banco em toda mudança da pendente; a que a encerra fica para sempre.
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 2. Corpo da 08d-5; muda só a data do cancelamento.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION parcelas_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'aberta' OR NEW.valor_baixado <> 0 THEN
      RAISE EXCEPTION 'parcelas: parcela nasce aberta e sem baixa' USING ERRCODE = '42501';
    END IF;
    IF NOT titulo_aceita_parcelas(NEW.organizacao_id, NEW.titulo_id) THEN
      RAISE EXCEPTION 'parcelas: o título não aceita parcela nova' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'cancelada' THEN
    RAISE EXCEPTION 'parcelas: parcela cancelada não muda' USING ERRCODE = '42501';
  END IF;
  IF (NEW.numero, NEW.valor, NEW.vencimento, NEW.multa_pct, NEW.juros_mes_pct,
      NEW.desconto_valor, NEW.desconto_ate)
     IS DISTINCT FROM (OLD.numero, OLD.valor, OLD.vencimento, OLD.multa_pct, OLD.juros_mes_pct,
                       OLD.desconto_valor, OLD.desconto_ate)
     AND (NEW.valor_baixado > 0 OR NOT titulo_aceita_parcelas(OLD.organizacao_id, OLD.titulo_id)) THEN
    RAISE EXCEPTION 'parcelas: valor, vencimento, número e encargos só mudam em título que aceita edição'
      USING ERRCODE = '42501';
  END IF;
  -- 08d-6: OLD não é cancelada (recusada acima); esta é a última data que a parcela terá.
  IF NEW.status = 'cancelada' THEN
    NEW.updated_at := clock_timestamp();
  END IF;
  RETURN NEW;
END$$;

COMMIT;
