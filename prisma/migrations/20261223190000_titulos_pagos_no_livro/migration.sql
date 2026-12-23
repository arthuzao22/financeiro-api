-- =============================================================================
-- ZFlow · migration 08c titulos_pagos_no_livro (S6.2b, docs/04 P11 e P13; RN-05, RN-13; D71)
-- "Título com baixa" passa a olhar também o livro. Antes, uma transação podia zerar valor_baixado, trocar
-- pessoa, linha digitável, valor, rateio ou parcela e devolver valor_baixado: no COMMIT tudo fechava. Só
-- funções: nenhuma tabela, gatilho ou GRANT muda.
--   1. valor_baixado não cai abaixo do que o livro ainda tem como pago: o estorno vem antes. Assim, parcela
--      com alocação de movimentação sem estorno tem sempre valor_baixado > 0, também dentro da transação;
--   2. titulo_tem_baixa(org, título): alguma parcela com valor_baixado > 0 OU com alocação viva no livro.
--      Usam: titulo_aceita_edicao (e por ela titulos_proteger e titulo_rateios_proteger, inclusive o DELETE
--      do rateio), a volta à aprovação e o cancelamento;
--   3. parcelas_proteger roda uma vez por parcela: olha só valor_baixado (titulo_aceita_parcelas), que a
--      regra 1 mantém fiel. Procurar no livro a cada linha quase dobrava o tempo de um título de 360;
--   4. titulo_coerente confere também o título de ORIGEM da parcela ou do rateio que muda de título.
-- Mensagens e códigos: nenhum novo. A regra 1 usa os da conferência do COMMIT (23514), só que na hora.
--
-- Ordem dos services, igual: baixa = livro, parcela, título; estorno = estorno, título, parcela. A baixa e
-- o estorno não mudam campo protegido; estornar, editar e pagar de novo cabe numa transação, porque a
-- alocação estornada não conta.
--
-- Produção: só troca de funções. Não trava tabela, não lê nem muda dado; compatível com a API anterior.
-- Rollback (como dono do schema; não perde dado):
--   recriar titulos_proteger(), parcelas_baixa() e titulo_coerente() com o texto da
--     20261223183000_titulos_sob_baixa, parcelas_proteger() com o da 20261218153015_titulos_campos_protegidos,
--     titulos_cancelar_sem_baixa() com o da 20261219141534_titulos_cancelamento e
--     titulo_aceita_edicao(uuid, uuid) com o da 20261217021007_titulos_protecoes (sempre com
--     CREATE OR REPLACE);
--   DROP FUNCTION titulo_tem_baixa(uuid, uuid), titulo_aceita_parcelas(uuid, uuid);
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261223190000_titulos_pagos_no_livro';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. A baixa só cai depois do estorno (o resto é o texto da 08b).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION parcelas_baixa() RETURNS trigger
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
  IF NEW.valor_baixado < OLD.valor_baixado AND NEW.valor_baixado < (
       SELECT coalesce(sum(a.principal), 0) FROM movimentacao_alocacoes a
        WHERE a.organizacao_id = OLD.organizacao_id AND a.parcela_id = OLD.id
          AND NOT EXISTS (SELECT 1 FROM movimentacoes e
                           WHERE e.organizacao_id = a.organizacao_id
                             AND e.estorno_de_id = a.movimentacao_id)) THEN
    RAISE EXCEPTION 'parcelas: valor_baixado diferente do principal das baixas não estornadas'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 2. O critério único de "título com baixa".
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_tem_baixa(p_org uuid, p_titulo uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1
                   FROM parcelas p
                  WHERE p.organizacao_id = p_org
                    AND p.titulo_id = p_titulo
                    AND p.valor_baixado > 0)
      OR EXISTS (SELECT 1
                   FROM parcelas p
                   JOIN movimentacao_alocacoes a ON a.organizacao_id = p.organizacao_id AND a.parcela_id = p.id
                  WHERE p.organizacao_id = p_org
                    AND p.titulo_id = p_titulo
                    AND NOT EXISTS (SELECT 1
                                      FROM movimentacoes e
                                     WHERE e.organizacao_id = a.organizacao_id
                                       AND e.estorno_de_id = a.movimentacao_id))
$$;

CREATE OR REPLACE FUNCTION titulo_aceita_edicao(p_org uuid, p_titulo uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1
                   FROM titulos t
                  WHERE t.organizacao_id = p_org
                    AND t.id = p_titulo
                    AND t.status IN ('aguardando_aprovacao', 'aberto', 'rejeitado'))
     AND NOT titulo_tem_baixa(p_org, p_titulo)
$$;

-- -----------------------------------------------------------------------------
-- 3. A versão por linha, para as parcelas (o texto de parcelas_proteger é o da 06d).
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_aceita_parcelas(p_org uuid, p_titulo uuid) RETURNS boolean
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
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 4. O título: a volta à aprovação e o cancelamento usam o mesmo critério. O resto é o texto da 08b e da 06e.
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
     AND titulo_tem_baixa(OLD.organizacao_id, OLD.id) THEN
    RAISE EXCEPTION 'titulos: título com baixa não vai a aguardando_aprovacao nem a rejeitado'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE OR REPLACE FUNCTION titulos_cancelar_sem_baixa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF titulo_tem_baixa(NEW.organizacao_id, NEW.id) THEN
    RAISE EXCEPTION 'titulos: título com baixa não pode ser cancelado' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 5. titulo_coerente (08b): quem muda de título faz conferir os dois, travados em ordem de id. Os gatilhos
--    são os mesmos.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulo_coerente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_linha record;
  v_ids uuid[];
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
    v_ids := ARRAY[v_linha.id];
  ELSIF TG_OP = 'UPDATE' AND OLD.titulo_id <> NEW.titulo_id THEN
    v_ids := ARRAY[least(OLD.titulo_id, NEW.titulo_id), greatest(OLD.titulo_id, NEW.titulo_id)];
  ELSE
    v_ids := ARRAY[v_linha.titulo_id];
  END IF;

  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT t.status, t.valor_total INTO v_status, v_total
      FROM titulos t WHERE t.organizacao_id = v_linha.organizacao_id AND t.id = v_id
       FOR NO KEY UPDATE;
    CONTINUE WHEN NOT FOUND OR v_status = 'cancelado';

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
  END LOOP;
  RETURN NULL;
END$$;

-- -----------------------------------------------------------------------------
-- 6. Ninguém chama as funções direto. As recriadas mantêm o dono e o REVOKE que já tinham.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION titulo_tem_baixa(uuid, uuid), titulo_aceita_parcelas(uuid, uuid) FROM PUBLIC;

COMMIT;
