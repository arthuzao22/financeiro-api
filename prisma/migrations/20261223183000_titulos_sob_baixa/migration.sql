-- =============================================================================
-- ZFlow · migration 08b titulos_sob_baixa (S6.2b, docs/04 P11 e P13; RN-05, RN-13; D57, D71)
-- O banco passa a garantir que título, parcelas, rateio e livro contam a mesma história. Só funções,
-- gatilhos e GRANT: nenhuma coluna ou tabela muda.
--   Na hora:
--   1. valor_baixado só aumenta com o título aberto, e só diminui com ele aberto ou liquidado;
--   2. título com principal baixado não vai a aguardando_aprovacao nem a rejeitado (D71);
--   3. pessoa_id e linha_digitavel seguem a regra do valor_total: não mudam com baixa, em título
--      liquidado nem no UPDATE que cancela;
--   4. saldo_atual só muda pelo livro ou pela troca do saldo inicial. É proteção contra engano: vale para
--      o dono do schema, que continua podendo desligar o gatilho.
--   No COMMIT:
--   5. parcelas.valor_baixado = principal das alocações de movimentação sem estorno;
--   6. parcelas não canceladas e rateio somam o valor_total, menos no título cancelado (D57 e);
--   7. título liquidado se, e só se, há parcela não cancelada e todas estão liquidadas (menos no cancelado).
--   E a aplicação deixa de poder escolher o created_at das três tabelas do livro.
-- 42501 = recusa de regra ou de estado; 23514 = valores que não fecham.
--
-- Ordem que os services podem seguir: baixa = livro, parcela, título; estorno = estorno, título, parcela.
-- Travas: mexer em valor_baixado, em parcela, em rateio ou no total trava o título até o COMMIT. Quem
-- travou o título antes das parcelas, como todos os services, não ganha espera nova.
--
-- Produção: LOCK em SHARE ROW EXCLUSIVE nas tabelas (leitura segue; escrita espera) enquanto confere o que
-- já existe. Sem backfill: com qualquer divergência a migration PARA e nada muda; corrija os dados antes.
-- A API anterior já grava na ordem que a regra pede.
-- Rollback (como dono do schema; não perde dado):
--   DROP TRIGGER parcelas_baixa ON parcelas;
--   DROP TRIGGER contas_financeiras_saldo_do_livro ON contas_financeiras;
--   DROP TRIGGER parcelas_valor_baixado ON parcelas;
--   DROP TRIGGER movimentacao_alocacoes_valor_baixado ON movimentacao_alocacoes;
--   DROP TRIGGER movimentacoes_valor_baixado ON movimentacoes;
--   DROP TRIGGER titulos_coerente ON titulos;
--   DROP TRIGGER parcelas_titulo_coerente ON parcelas;
--   DROP TRIGGER parcelas_titulo_coerente_mudanca ON parcelas;
--   DROP TRIGGER titulo_rateios_titulo_coerente ON titulo_rateios;
--   DROP FUNCTION parcelas_baixa(), contas_financeiras_saldo_do_livro(), valor_baixado_do_livro(),
--     titulo_coerente();
--   REVOKE INSERT ON movimentacoes, movimentacao_alocacoes, movimentacao_classificacoes FROM zflow_app;
--   GRANT INSERT ON movimentacoes, movimentacao_alocacoes, movimentacao_classificacoes TO zflow_app;
--   recriar titulos_proteger() com o texto da 20261218153015_titulos_campos_protegidos;
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261223183000_titulos_sob_baixa';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 0. O que já existe precisa obedecer: o gatilho só olha o que muda daqui em diante. O LOCK impede que
--    uma escrita entre depois da conferência e antes dos gatilhos.
-- -----------------------------------------------------------------------------
LOCK TABLE titulos, parcelas, titulo_rateios, movimentacoes, movimentacao_alocacoes, contas_financeiras
  IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM parcelas p
        WHERE p.valor_baixado <> (
                SELECT coalesce(sum(a.principal), 0) FROM movimentacao_alocacoes a
                 WHERE a.organizacao_id = p.organizacao_id AND a.parcela_id = p.id
                   AND NOT EXISTS (SELECT 1 FROM movimentacoes e
                                    WHERE e.organizacao_id = a.organizacao_id
                                      AND e.estorno_de_id = a.movimentacao_id))) THEN
    RAISE EXCEPTION 'parcelas: há valor_baixado diferente do livro';
  END IF;
  IF EXISTS (
       SELECT 1 FROM titulos t
         LEFT JOIN LATERAL (SELECT coalesce(sum(p.valor), 0) AS soma, coalesce(sum(p.valor_baixado), 0) AS baixado,
                                   coalesce(bool_and(p.status = 'liquidada'), false) AS liquidadas
                              FROM parcelas p
                             WHERE p.organizacao_id = t.organizacao_id AND p.titulo_id = t.id
                               AND p.status <> 'cancelada') p ON true
        WHERE t.status <> 'cancelado'
          AND (p.soma <> t.valor_total
               OR p.liquidadas <> (t.status = 'liquidado')
               OR (p.baixado > 0 AND t.status NOT IN ('aberto', 'liquidado'))
               OR t.valor_total <> (SELECT coalesce(sum(r.valor), 0) FROM titulo_rateios r
                                     WHERE r.organizacao_id = t.organizacao_id AND r.titulo_id = t.id))) THEN
    RAISE EXCEPTION 'titulos: há título não cancelado incoerente com as parcelas ou com o rateio';
  END IF;
END$$;

-- -----------------------------------------------------------------------------
-- 1. A baixa anda conforme o título. Olha a mudança, não o estado: parcela já baixada continua podendo ser
--    agendada. O título é lido travado: um cancelamento ao mesmo tempo espera a baixa, ou a baixa espera e
--    vê o cancelado.
-- -----------------------------------------------------------------------------
CREATE FUNCTION parcelas_baixa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_status text;
BEGIN
  SELECT t.status INTO v_status
    FROM titulos t WHERE t.organizacao_id = OLD.organizacao_id AND t.id = OLD.titulo_id
     FOR NO KEY UPDATE;
  IF NEW.valor_baixado > OLD.valor_baixado AND v_status <> 'aberto' THEN
    RAISE EXCEPTION 'parcelas: valor_baixado só aumenta com o título aberto' USING ERRCODE = '42501';
  END IF;
  IF NEW.valor_baixado < OLD.valor_baixado AND v_status NOT IN ('aberto', 'liquidado') THEN
    RAISE EXCEPTION 'parcelas: valor_baixado só diminui com o título aberto ou liquidado'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER parcelas_baixa BEFORE UPDATE OF valor_baixado ON parcelas
  FOR EACH ROW WHEN (NEW.valor_baixado IS DISTINCT FROM OLD.valor_baixado)
  EXECUTE FUNCTION parcelas_baixa();

-- -----------------------------------------------------------------------------
-- 2. titulos_proteger ganha as regras 2 e 3 do cabeçalho; o resto é o texto da 06d. As mensagens antigas
--    ficam iguais: RECUSAS_POR_CORRIDA (conflitos-do-titulo.ts) as reconhece pelo texto exato.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulos_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_muda_total boolean;
  v_muda_quem boolean;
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

  v_muda_total := NEW.valor_total IS DISTINCT FROM OLD.valor_total;
  v_muda_quem := (NEW.pessoa_id, NEW.linha_digitavel) IS DISTINCT FROM (OLD.pessoa_id, OLD.linha_digitavel);
  IF (v_muda_total OR v_muda_quem)
     AND (NEW.status NOT IN ('aguardando_aprovacao', 'aberto', 'rejeitado')
          OR NOT titulo_aceita_edicao(OLD.organizacao_id, OLD.id)) THEN
    IF v_muda_total THEN
      RAISE EXCEPTION 'titulos: valor_total só muda em título que aceita edição' USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'titulos: pessoa_id e linha_digitavel só mudam em título que aceita edição'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status <> OLD.status AND NEW.status IN ('aguardando_aprovacao', 'rejeitado')
     AND EXISTS (SELECT 1 FROM parcelas p
                  WHERE p.organizacao_id = OLD.organizacao_id AND p.titulo_id = OLD.id
                    AND p.valor_baixado > 0) THEN
    RAISE EXCEPTION 'titulos: título com baixa não vai a aguardando_aprovacao nem a rejeitado'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 3. saldo_atual: movimentacoes_lancar escreve de dentro de um gatilho (profundidade 2); um UPDATE direto
--    chega aqui com 1. A diferença do saldo inicial é a que contas_financeiras_saldo, que roda antes
--    (ordem alfabética), acabou de somar.
-- -----------------------------------------------------------------------------
CREATE FUNCTION contas_financeiras_saldo_do_livro() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() = 1
     AND NEW.saldo_atual IS DISTINCT FROM OLD.saldo_atual + (NEW.saldo_inicial - OLD.saldo_inicial) THEN
    RAISE EXCEPTION 'contas_financeiras: saldo_atual só muda pelo livro ou pela troca do saldo inicial'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER contas_financeiras_saldo_do_livro BEFORE UPDATE OF saldo_atual ON contas_financeiras
  FOR EACH ROW EXECUTE FUNCTION contas_financeiras_saldo_do_livro();

-- -----------------------------------------------------------------------------
-- 4. No COMMIT, valor_baixado = livro. Dispara nos três lados: a parcela mudou, entrou alocação, ou entrou
--    um estorno (que não tem alocação: chega às parcelas pela original).
-- -----------------------------------------------------------------------------
CREATE FUNCTION valor_baixado_do_livro() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_parcelas uuid[];
BEGIN
  IF TG_TABLE_NAME = 'parcelas' THEN
    v_parcelas := ARRAY[NEW.id];
  ELSIF TG_TABLE_NAME = 'movimentacao_alocacoes' THEN
    v_parcelas := ARRAY[NEW.parcela_id];
  ELSE
    SELECT array_agg(a.parcela_id) INTO v_parcelas
      FROM movimentacao_alocacoes a
     WHERE a.organizacao_id = NEW.organizacao_id AND a.movimentacao_id = NEW.estorno_de_id;
  END IF;
  IF EXISTS (
       SELECT 1 FROM parcelas p
        WHERE p.organizacao_id = NEW.organizacao_id AND p.id = ANY (v_parcelas)
          AND p.valor_baixado <> (
                SELECT coalesce(sum(a.principal), 0) FROM movimentacao_alocacoes a
                 WHERE a.organizacao_id = p.organizacao_id AND a.parcela_id = p.id
                   AND NOT EXISTS (SELECT 1 FROM movimentacoes e
                                    WHERE e.organizacao_id = a.organizacao_id
                                      AND e.estorno_de_id = a.movimentacao_id))) THEN
    RAISE EXCEPTION 'parcelas: valor_baixado diferente do principal das baixas não estornadas'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER parcelas_valor_baixado AFTER UPDATE OF valor_baixado ON parcelas
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.valor_baixado IS DISTINCT FROM OLD.valor_baixado)
  EXECUTE FUNCTION valor_baixado_do_livro();
CREATE CONSTRAINT TRIGGER movimentacao_alocacoes_valor_baixado AFTER INSERT ON movimentacao_alocacoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION valor_baixado_do_livro();
CREATE CONSTRAINT TRIGGER movimentacoes_valor_baixado AFTER INSERT ON movimentacoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.tipo = 'estorno')
  EXECUTE FUNCTION valor_baixado_do_livro();

-- -----------------------------------------------------------------------------
-- 5. No COMMIT, o título fecha com as parcelas e com o rateio. Cada tabela confere só a sua soma. O título
--    é lido travado: duas transações mexendo em parcelas diferentes dele se enxergam.
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_coerente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_linha record;
  v_id uuid;
  v_status text;
  v_total numeric;
  v_soma numeric;
  v_liquidadas boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_linha := OLD;
  ELSE
    v_linha := NEW;
  END IF;
  IF TG_TABLE_NAME = 'titulos' THEN
    v_id := v_linha.id;
  ELSE
    v_id := v_linha.titulo_id;
  END IF;
  SELECT t.status, t.valor_total INTO v_status, v_total
    FROM titulos t WHERE t.organizacao_id = v_linha.organizacao_id AND t.id = v_id
     FOR NO KEY UPDATE;
  IF NOT FOUND OR v_status = 'cancelado' THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME <> 'titulo_rateios' THEN
    SELECT coalesce(sum(p.valor), 0), coalesce(bool_and(p.status = 'liquidada'), false)
      INTO v_soma, v_liquidadas
      FROM parcelas p
     WHERE p.organizacao_id = v_linha.organizacao_id AND p.titulo_id = v_id AND p.status <> 'cancelada';
    IF v_soma <> v_total THEN
      RAISE EXCEPTION 'titulos: as parcelas não canceladas não somam o valor_total' USING ERRCODE = '23514';
    END IF;
    IF v_liquidadas <> (v_status = 'liquidado') THEN
      RAISE EXCEPTION 'titulos: título liquidado se, e só se, todas as parcelas não canceladas estão liquidadas'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_TABLE_NAME <> 'parcelas' THEN
    SELECT coalesce(sum(r.valor), 0) INTO v_soma
      FROM titulo_rateios r WHERE r.organizacao_id = v_linha.organizacao_id AND r.titulo_id = v_id;
    IF v_soma <> v_total THEN
      RAISE EXCEPTION 'titulos: o rateio não soma o valor_total' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER titulos_coerente AFTER INSERT OR UPDATE OF valor_total, status ON titulos
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION titulo_coerente();
CREATE CONSTRAINT TRIGGER parcelas_titulo_coerente AFTER INSERT OR DELETE ON parcelas
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION titulo_coerente();
CREATE CONSTRAINT TRIGGER parcelas_titulo_coerente_mudanca AFTER UPDATE OF valor, status, titulo_id ON parcelas
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((NEW.valor, NEW.status, NEW.titulo_id) IS DISTINCT FROM (OLD.valor, OLD.status, OLD.titulo_id))
  EXECUTE FUNCTION titulo_coerente();
CREATE CONSTRAINT TRIGGER titulo_rateios_titulo_coerente AFTER INSERT OR UPDATE OR DELETE ON titulo_rateios
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION titulo_coerente();

-- -----------------------------------------------------------------------------
-- 6. INSERT por coluna no livro: created_at é sempre o do banco.
-- -----------------------------------------------------------------------------
REVOKE INSERT ON movimentacoes, movimentacao_alocacoes, movimentacao_classificacoes FROM zflow_app;
GRANT INSERT (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao, estorno_de_id,
              par_id, origem, chave_idempotencia, criado_por) ON movimentacoes TO zflow_app;
GRANT INSERT (id, organizacao_id, movimentacao_id, parcela_id, principal, juros, multa, desconto)
  ON movimentacao_alocacoes TO zflow_app;
GRANT INSERT (id, organizacao_id, movimentacao_id, componente, categoria_id, centro_custo_id, valor)
  ON movimentacao_classificacoes TO zflow_app;

-- -----------------------------------------------------------------------------
-- 7. Ninguém chama as funções direto: os gatilhos rodam como o dono (SECURITY DEFINER).
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION parcelas_baixa(), contas_financeiras_saldo_do_livro(), valor_baixado_do_livro(),
  titulo_coerente() FROM PUBLIC;

COMMIT;
