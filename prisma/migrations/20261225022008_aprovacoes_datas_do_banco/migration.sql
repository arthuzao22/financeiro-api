-- =============================================================================
-- ZFlow · migration 08d-5 aprovacoes_datas_do_banco (S6.4e3, docs/04 P13; D74 d, D76 e, D77 g; RN-08)
-- solicitacoes_aprovacao_abrir() decide se quem pediu antes já pode decidir comparando o created_at do pedido
-- decidido com o updated_at do pedido antigo e o da parcela cancelada. zflow_app podia escolher essas datas e,
-- com elas, liberar quem pediu. Agora:
--   1. solicitantes, quando preenchida, começa no índice 1. Uma lista '[2:3]={bia,ana}' punha no fim outra
--      pessoa que não a da sessão, e a conferência, que olha pela quantidade, não via;
--   2. solicitacoes_aprovacao: zflow_app não envia created_at nem updated_at no INSERT (vale o DEFAULT, o
--      now() do banco), e toda mudança da pendente grava now() em updated_at. Depois do fim, nada mais muda
--      (08d; a queda do teto não toca na data). created_at já não mudava (07b);
--   3. parcelas: cancelar grava now() em updated_at. Cancelada já não mudava (06b).
--
-- INSERT por coluna, e não gatilho: data enviada é erro nosso e aparece (42501, permission denied), como no
-- livro (08). Coluna nova em solicitacoes_aprovacao precisa de GRANT INSERT próprio. teto_derrubado_em também
-- fica de fora: só os gatilhos a gravam. No UPDATE é gatilho, porque a API envia updated_at = now().
-- Nas parcelas a data entra em parcelas_proteger, que já roda em toda linha: nenhum gatilho novo, nenhuma
-- leitura a mais, e edição, agendamento e baixa seguem com a data que enviam. O outro BEFORE da tabela,
-- parcelas_baixa, roda antes e não toca na data.
-- now() é o início da transação, igual ao que a API já grava: a data de cada linha não muda, nem a ordem da
-- central (created_at, id).
--
-- Produção: ACCESS EXCLUSIVE em solicitacoes_aprovacao até o COMMIT; o CHECK lê a tabela uma vez. parcelas não
-- é travada. Sem backfill; uma lista fora do índice 1 já gravada faz a migration PARAR (nenhuma versão no ar
-- grava lista). Compatível com a API anterior: os dois INSERTs dela não enviam as datas. Se não conseguir a
-- trava em 400 ms, desiste sem mudar nada: prisma migrate resolve --rolled-back e publicar de novo.
-- No ar antes da rota da S6.4e3.
-- Rollback (como dono do schema; não perde dado, mas reabre o furo; não com a rota da S6.4e3 no ar):
--   REVOKE INSERT ON solicitacoes_aprovacao FROM zflow_app;  -- tira também os de coluna
--   GRANT INSERT ON solicitacoes_aprovacao TO zflow_app;
--   ALTER TABLE solicitacoes_aprovacao DROP CONSTRAINT solicitacoes_aprovacao_solicitantes_indice_ck;
--   recriar solicitacoes_aprovacao_proteger() com o texto da 20261224145944_aprovacoes_excesso_na_baixa e
--     parcelas_proteger() com o da 20261223190000_titulos_pagos_no_livro (com CREATE OR REPLACE);
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261225022008_aprovacoes_datas_do_banco';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. Vem primeiro: enquanto espera a tabela, a migration não segura nada. Lista vazia (solicitação do
--    título) dá nulo e passa.
-- -----------------------------------------------------------------------------
ALTER TABLE solicitacoes_aprovacao
  ADD CONSTRAINT solicitacoes_aprovacao_solicitantes_indice_ck CHECK (array_lower(solicitantes, 1) = 1);

-- -----------------------------------------------------------------------------
-- 2. INSERT por coluna: todas, menos created_at, updated_at e teto_derrubado_em.
-- -----------------------------------------------------------------------------
REVOKE INSERT ON solicitacoes_aprovacao FROM zflow_app;
GRANT INSERT (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot, motivo, nivel_atual, status,
              versao, parcela_id, teto_encargos, limite_encargos, previsto_encargos, solicitantes)
  ON solicitacoes_aprovacao TO zflow_app;

-- -----------------------------------------------------------------------------
-- 3. Corpo da 08d; muda só a data no fim. O CREATE OR REPLACE mantém o dono e o REVOKE.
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
  -- 08d-5: a data é do banco em toda mudança da pendente; a que a encerra fica para sempre.
  NEW.updated_at := now();
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 4. Corpo da 08c; muda só a data do cancelamento.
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
  -- 08d-5: OLD não é cancelada (recusada acima); esta é a última data que a parcela terá.
  IF NEW.status = 'cancelada' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END$$;

COMMIT;
