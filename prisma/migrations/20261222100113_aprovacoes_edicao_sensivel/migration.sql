-- =============================================================================
-- ZFlow · migration 07c aprovacoes_edicao_sensivel (S5.4b, docs/04 P12; D60 a a d, D64; RN-08, RN-10)
-- Condição de aceite A2 da segurança: o que foi (ou está sendo) aprovado não muda sem reiniciar a
-- aprovação. Só funções e gatilhos, sem mudança no schema.prisma:
--   1. retrato_da_regra_valido: ordem é número escrito como inteiro (1.0 passava na comparação de jsonb
--      e quebrava a decisão depois, no ::integer);
--   2. titulo_sob_aprovacao(org, titulo): não cancelado e com aprovado_em, solicitação pendente ou última
--      solicitação aprovada com o título ainda por abrir. Nunca só pelo status: no reinício, o título
--      segue aguardando_aprovacao, com a última substituida ou dispensada, enquanto parcelas e rateio são
--      gravados;
--   3. gatilhos: sob aprovação, 42501 "<tabela>: edição sensível exige reiniciar a aprovação" em
--        titulos          valor_total, pessoa_id, linha_digitavel;
--        parcelas         parcela nova, valor, vencimento, encargos e ida a cancelada;
--        titulo_rateios   toda escrita (reordenar também conta).
--      Livres: descrição, documento, competência; número, conta prevista, data programada, valor_baixado,
--      liquidada e parcial (agendamento S4.6, baixas S6).
--
-- Ordem das escritas que passa (título travado antes): encerrar a pendente -> UPDATE do título com
-- aprovado_em = null no mesmo comando -> parcelas e rateio -> abrir a nova -> transição do título. Na
-- criação, a solicitação vem depois de parcelas e rateio. No cancelamento, o título vem antes das parcelas.
--
-- Os gatilhos são AFTER: rodam depois do RLS, dos únicos, das FKs e dos *_proteger (BEFORE), cujas
-- recusas continuam saindo com o texto de antes, e não respondem nada sobre linha de outra empresa.
-- Só leem: sem a trava do título (o service a tira antes), uma edição e uma abertura simultâneas não se
-- veem, como nos gatilhos da 06b.
--
-- Fora do banco (service): decidir o que é sensível, exigir justificativa, gravar o editor.
--
-- Produção: publicar junto com o service da S5.4b (sem ele, toda edição sensível em aprovação vira erro).
-- Só catálogo; CREATE TRIGGER pega SHARE ROW EXCLUSIVE em titulos, parcelas e titulo_rateios por instantes
-- (leituras seguem). Sem backfill; linha já gravada não é conferida.
-- Rollback (como dono do schema):
--   DROP TRIGGER titulos_edicao_sensivel ON titulos;
--   DROP TRIGGER parcelas_nova_sensivel ON parcelas; DROP TRIGGER parcelas_edicao_sensivel ON parcelas;
--   DROP TRIGGER titulo_rateios_edicao_sensivel ON titulo_rateios;
--   DROP FUNCTION titulos_edicao_sensivel(), partes_do_titulo_edicao_sensivel(),
--     titulo_sob_aprovacao(uuid, uuid);
--   recriar retrato_da_regra_valido(jsonb) com o texto da 20261222021856_aprovacoes_protecoes;
--   npx prisma migrate resolve --rolled-back 20261222100113_aprovacoes_edicao_sensivel
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Mesmo corpo da 07b, com a ordem mais estrita: tipo número e texto igual ao inteiro esperado (recusa
--    1.0 e "1"). Solicitação já gravada não é reconferida: o retrato é imutável.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION retrato_da_regra_valido(p_retrato jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_nivel jsonb;
  v_ordem integer := 0;
  v_pessoas integer;
BEGIN
  IF jsonb_typeof(p_retrato -> 'niveis') IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;
  FOR v_nivel IN
    SELECT e.n FROM jsonb_array_elements(p_retrato -> 'niveis') WITH ORDINALITY AS e(n, i) ORDER BY e.i
  LOOP
    v_ordem := v_ordem + 1;
    IF jsonb_typeof(v_nivel) IS DISTINCT FROM 'object' THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(v_nivel -> 'ordem') IS DISTINCT FROM 'number'
       OR (v_nivel ->> 'ordem') IS DISTINCT FROM v_ordem::text
       OR jsonb_typeof(v_nivel -> 'aprovacoesMinimas') IS DISTINCT FROM 'number'
       OR (v_nivel ->> 'aprovacoesMinimas') !~ '^[1-9][0-9]{0,8}$'
       OR jsonb_typeof(v_nivel -> 'usuarioIds') IS DISTINCT FROM 'array' THEN
      RETURN false;
    END IF;
    v_pessoas := jsonb_array_length(v_nivel -> 'usuarioIds');
    IF v_pessoas = 0 THEN
      IF (v_nivel ->> 'papel') IS NULL
         OR (v_nivel ->> 'papel') NOT IN ('admin_empresa', 'financeiro', 'aprovador', 'operador', 'leitura') THEN
        RETURN false;
      END IF;
    ELSIF (v_nivel ->> 'papel') IS NOT NULL
       OR (v_nivel ->> 'aprovacoesMinimas')::integer > v_pessoas
       OR (SELECT count(DISTINCT e.u) FROM jsonb_array_elements(v_nivel -> 'usuarioIds') AS e(u)
            WHERE jsonb_typeof(e.u) = 'string') <> v_pessoas THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN v_ordem >= 1;
END$$;

-- -----------------------------------------------------------------------------
-- 2. O título tem aprovação valendo ou em curso? SECURITY DEFINER: lê sem o RLS (o gatilho já recebeu a
--    linha da empresa; a resposta é só sim ou não). Título inexistente ou cancelado: não.
--    O último caso é a janela da decisão: a solicitação já virou aprovada e o título abre em seguida, na
--    mesma transação (o COMMIT recusa o par). Sem ele, o valor mudaria depois de aprovado.
--    Índices: solicitacoes_aprovacao_pendente_uk e solicitacoes_aprovacao_numero_uk.
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_sob_aprovacao(p_org uuid, p_titulo uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1
                   FROM titulos t
                  WHERE t.organizacao_id = p_org
                    AND t.id = p_titulo
                    AND t.status <> 'cancelado'
                    AND (t.aprovado_em IS NOT NULL
                         OR EXISTS (SELECT 1
                                      FROM solicitacoes_aprovacao s
                                     WHERE s.organizacao_id = p_org
                                       AND s.titulo_id = p_titulo
                                       AND s.status = 'pendente')
                         OR (t.status = 'aguardando_aprovacao'
                             AND (SELECT s.status
                                    FROM solicitacoes_aprovacao s
                                   WHERE s.organizacao_id = p_org
                                     AND s.titulo_id = p_titulo
                                   ORDER BY s.numero DESC
                                   LIMIT 1) = 'aprovada')))
$$;

-- -----------------------------------------------------------------------------
-- 3a. Título. AFTER: a função já lê a linha nova, então zerar aprovado_em no mesmo comando passa. O WHEN
--     compara o valor: a edição regrava as três colunas sempre, e sem mudança não custa nada.
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulos_edicao_sensivel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF titulo_sob_aprovacao(NEW.organizacao_id, NEW.id) THEN
    RAISE EXCEPTION 'titulos: edição sensível exige reiniciar a aprovação' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER titulos_edicao_sensivel
  AFTER UPDATE OF valor_total, pessoa_id, linha_digitavel ON titulos
  FOR EACH ROW
  WHEN ((OLD.valor_total, OLD.pessoa_id, OLD.linha_digitavel)
        IS DISTINCT FROM (NEW.valor_total, NEW.pessoa_id, NEW.linha_digitavel))
  EXECUTE FUNCTION titulos_edicao_sensivel();

-- -----------------------------------------------------------------------------
-- 3b. Parcelas e rateio: uma função para as duas tabelas. No UPDATE, o título de antes e o de depois (a
--     aplicação não troca titulo_id, mas o dono poderia). INSERT à parte: o WHEN dele não tem OLD.
-- -----------------------------------------------------------------------------
CREATE FUNCTION partes_do_titulo_edicao_sensivel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_sob_aprovacao boolean := false;
BEGIN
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
  RETURN NULL;
END$$;

CREATE TRIGGER parcelas_nova_sensivel AFTER INSERT ON parcelas
  FOR EACH ROW EXECUTE FUNCTION partes_do_titulo_edicao_sensivel();
CREATE TRIGGER parcelas_edicao_sensivel
  AFTER UPDATE OF organizacao_id, titulo_id, valor, vencimento, multa_pct, juros_mes_pct, desconto_valor,
                  desconto_ate, status ON parcelas
  FOR EACH ROW
  WHEN ((OLD.organizacao_id, OLD.titulo_id, OLD.valor, OLD.vencimento, OLD.multa_pct, OLD.juros_mes_pct,
         OLD.desconto_valor, OLD.desconto_ate)
        IS DISTINCT FROM
        (NEW.organizacao_id, NEW.titulo_id, NEW.valor, NEW.vencimento, NEW.multa_pct, NEW.juros_mes_pct,
         NEW.desconto_valor, NEW.desconto_ate)
        OR (NEW.status = 'cancelada' AND OLD.status <> 'cancelada'))
  EXECUTE FUNCTION partes_do_titulo_edicao_sensivel();
CREATE TRIGGER titulo_rateios_edicao_sensivel AFTER INSERT OR UPDATE OR DELETE ON titulo_rateios
  FOR EACH ROW EXECUTE FUNCTION partes_do_titulo_edicao_sensivel();

-- -----------------------------------------------------------------------------
-- 4. Ninguém chama as funções direto: os gatilhos rodam como o dono (SECURITY DEFINER). O CREATE OR
--    REPLACE mantém os privilégios; o REVOKE da primeira repete a 07b por clareza. Sem GRANT nem política
--    nova: nenhuma tabela ou coluna mudou.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION retrato_da_regra_valido(jsonb), titulo_sob_aprovacao(uuid, uuid),
  titulos_edicao_sensivel(), partes_do_titulo_edicao_sensivel() FROM PUBLIC;

COMMIT;
