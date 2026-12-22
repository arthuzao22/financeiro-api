-- =============================================================================
-- ZFlow · migration 07b aprovacoes_protecoes (S5.2, docs/04 P12; D60, D61; RN-08 a RN-12)
-- Gatilhos (valem para todos, inclusive sistema e dono; mensagem fixa):
--   1. regra: categorias e centros da própria empresa; níveis 1..n no COMMIT; pessoas do nível com
--      vínculo e sem repetição;
--   2. solicitação: nasce pendente no nível 1, com o retrato igual à regra viva e ativa, ou dispensada
--      (reenvio do rejeitado, D61 f); numero = última + 1; motivo coerente com o histórico; só título a
--      pagar; final não muda; só nivel_atual (de 1 em 1, com o nível cumprido) e status mudam; aprovada
--      só com o mínimo de TODOS os níveis; rejeitada só com uma decisão de rejeição, e com rejeição não
--      há outro destino;
--   3. decisão: trava título e solicitação; recusa solicitação encerrada, criador, último editor
--      sensível, nível diferente do atual e quem não é aprovador do nível;
--   4. título: só volta a aguardando_aprovacao com a última solicitação pendente (na edição e no
--      reenvio, a solicitação é gravada antes); só abre com a ÚLTIMA aprovada (com aprovado_em, e
--      ninguém impedido entre quem aprovou) ou dispensada (sem); nunca liquida direto; aprovado_em só
--      nasce de uma aprovação; edicao_sensivel_por é o usuário do contexto;
--   5. no COMMIT, o status do título combina com a última solicitação (nenhum título aguardando sem
--      pendente, nenhuma pendente em título aberto, liquidado, rejeitado ou cancelado).
-- 42501 = recusa de regra (estado, segregação); 23514 = conteúdo inválido; 23503 = id de outra
-- empresa ou inexistente nas listas (o que a FK faria).
-- Os gatilhos que leem outra tabela no INSERT são AFTER: rodam depois do RLS, do único e das FKs, e
-- não respondem nada sobre linha de outra empresa.
--
-- Fora do banco (service, S5.3 a S5.7): qual regra se aplica; se a edição foi sensível; se o título
-- saiu mesmo de toda regra (dispensa).
--
-- Produção: só catálogo; CREATE TRIGGER pega SHARE ROW EXCLUSIVE em titulos por instantes. Sem
-- backfill. Título já gravado não é conferido: só a próxima mudança de status dele.
-- Rollback (como dono do schema):
--   DROP TRIGGER titulos_aprovacao_coerente ON titulos; DROP TRIGGER titulos_aprovacao ON titulos;
--   DROP TRIGGER solicitacoes_aprovacao_coerente ON solicitacoes_aprovacao;
--   DROP TRIGGER solicitacoes_aprovacao_abrir ON solicitacoes_aprovacao;
--   DROP TRIGGER solicitacoes_aprovacao_proteger ON solicitacoes_aprovacao;
--   DROP TRIGGER aprovacao_decisoes_segregar ON aprovacao_decisoes;
--   DROP TRIGGER regras_aprovacao_referencias ON regras_aprovacao;
--   DROP TRIGGER regras_aprovacao_com_niveis ON regras_aprovacao;
--   DROP TRIGGER regra_niveis_pessoas ON regra_niveis; DROP TRIGGER regra_niveis_contiguos ON regra_niveis;
--   DROP FUNCTION titulo_aprovacao_coerente(), titulos_aprovacao(), solicitacoes_aprovacao_abrir(),
--     solicitacoes_aprovacao_proteger(), aprovacao_decisoes_segregar(), regras_aprovacao_referencias(),
--     regra_niveis_pessoas(), regra_com_niveis(), aprovacao_niveis_cumpridos(uuid, uuid, jsonb, integer),
--     retrato_da_regra_valido(jsonb);
--   npx prisma migrate resolve --rolled-back 20261222021856_aprovacoes_protecoes
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1a. Listas da regra: cada id existe na empresa. Categoria e centro nunca são apagados nem trocam de
--     empresa (sem GRANT), então conferir na escrita equivale à FK.
-- -----------------------------------------------------------------------------
CREATE FUNCTION regras_aprovacao_referencias() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(NEW.categoria_ids) AS x(id)
              WHERE NOT EXISTS (SELECT 1 FROM categorias c
                                 WHERE c.organizacao_id = NEW.organizacao_id AND c.id = x.id)) THEN
    RAISE EXCEPTION 'regras_aprovacao: categoria não existe na empresa' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW.centro_custo_ids) AS x(id)
              WHERE NOT EXISTS (SELECT 1 FROM centros_custo c
                                 WHERE c.organizacao_id = NEW.organizacao_id AND c.id = x.id)) THEN
    RAISE EXCEPTION 'regras_aprovacao: centro de custo não existe na empresa' USING ERRCODE = '23503';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER regras_aprovacao_referencias
  AFTER INSERT OR UPDATE OF categoria_ids, centro_custo_ids, organizacao_id ON regras_aprovacao
  FOR EACH ROW EXECUTE FUNCTION regras_aprovacao_referencias();

-- -----------------------------------------------------------------------------
-- 1b. Pessoas do nível: com vínculo na empresa (o vínculo também nunca é apagado) e sem repetição.
-- -----------------------------------------------------------------------------
CREATE FUNCTION regra_niveis_pessoas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (SELECT count(DISTINCT x.id) FROM unnest(NEW.aprovadores_usuario_ids) AS x(id))
     <> cardinality(NEW.aprovadores_usuario_ids) THEN
    RAISE EXCEPTION 'regra_niveis: pessoa repetida no nível' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW.aprovadores_usuario_ids) AS x(id)
              WHERE NOT EXISTS (SELECT 1 FROM organizacao_usuarios v
                                 WHERE v.organizacao_id = NEW.organizacao_id AND v.usuario_id = x.id)) THEN
    RAISE EXCEPTION 'regra_niveis: aprovador sem vínculo com a empresa' USING ERRCODE = '23503';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER regra_niveis_pessoas AFTER INSERT OR UPDATE ON regra_niveis
  FOR EACH ROW EXECUTE FUNCTION regra_niveis_pessoas();

-- -----------------------------------------------------------------------------
-- 1c. No COMMIT, a regra tem níveis 1..n sem buraco (niveis_vazios, ordem_nao_contigua). É o que torna
--     o DELETE dos níveis seguro: apagar sem repor é recusado. Trava a regra antes de contar: duas
--     trocas ao mesmo tempo não deixam uma mistura. (ordem >= 1 e único por regra: count = max basta.)
-- -----------------------------------------------------------------------------
CREATE FUNCTION regra_com_niveis() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_org uuid;
  v_regra uuid;
  v_niveis bigint;
  v_maior integer;
BEGIN
  IF TG_TABLE_NAME = 'regras_aprovacao' THEN
    v_org := NEW.organizacao_id;
    v_regra := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_org := OLD.organizacao_id;
    v_regra := OLD.regra_id;
  ELSE
    v_org := NEW.organizacao_id;
    v_regra := NEW.regra_id;
  END IF;
  PERFORM 1 FROM regras_aprovacao r
    WHERE r.organizacao_id = v_org AND r.id = v_regra FOR NO KEY UPDATE;
  SELECT count(*), max(n.ordem) INTO v_niveis, v_maior
    FROM regra_niveis n WHERE n.organizacao_id = v_org AND n.regra_id = v_regra;
  IF v_niveis = 0 OR v_niveis <> v_maior THEN
    RAISE EXCEPTION 'regras_aprovacao: a regra precisa de níveis numerados de 1 em diante, sem buraco'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER regras_aprovacao_com_niveis AFTER INSERT ON regras_aprovacao
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION regra_com_niveis();
CREATE CONSTRAINT TRIGGER regra_niveis_contiguos AFTER INSERT OR UPDATE OR DELETE ON regra_niveis
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION regra_com_niveis();

-- -----------------------------------------------------------------------------
-- 2a. O retrato serve para decidir? niveis: lista em ordem 1..n; aprovacoesMinimas >= 1; usuarioIds OU
--     papel; mínimo até o número de pessoas. Conferido no INSERT; depois o retrato é imutável, e por
--     isso os gatilhos podem confiar nele. PL/pgSQL (IF em sequência) para nunca converter antes de
--     conferir o tipo. Continua necessária com a comparação da 2d: na transação que cria a regra, os
--     níveis ainda podem faltar, e nulo seria igual a nulo.
-- -----------------------------------------------------------------------------
CREATE FUNCTION retrato_da_regra_valido(p_retrato jsonb) RETURNS boolean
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
    IF (v_nivel -> 'ordem') IS DISTINCT FROM to_jsonb(v_ordem)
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
-- 2b. Todos os níveis do retrato até p_ate têm o mínimo de aprovações?
-- -----------------------------------------------------------------------------
CREATE FUNCTION aprovacao_niveis_cumpridos(p_org uuid, p_solicitacao uuid, p_retrato jsonb, p_ate integer)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(p_retrato -> 'niveis') AS e(n)
            WHERE (e.n ->> 'ordem')::integer <= p_ate
              AND (e.n ->> 'aprovacoesMinimas')::integer
                  > (SELECT count(*) FROM aprovacao_decisoes d
                      WHERE d.organizacao_id = p_org AND d.solicitacao_id = p_solicitacao
                        AND d.nivel = (e.n ->> 'ordem')::integer AND d.decisao = 'aprovar'))
$$;

-- -----------------------------------------------------------------------------
-- 2c. A própria linha: como nasce e como muda. Final não muda; retrato, regra, motivo, título e número
--     são imutáveis.
-- -----------------------------------------------------------------------------
CREATE FUNCTION solicitacoes_aprovacao_proteger() RETURNS trigger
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
    RAISE EXCEPTION 'solicitacoes_aprovacao: solicitação encerrada não muda' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.organizacao_id, NEW.titulo_id, NEW.numero, NEW.regra_id, NEW.regra_snapshot, NEW.motivo,
      NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organizacao_id, OLD.titulo_id, OLD.numero, OLD.regra_id, OLD.regra_snapshot, OLD.motivo,
      OLD.created_at) THEN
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
  RETURN NEW;
END$$;

CREATE TRIGGER solicitacoes_aprovacao_proteger BEFORE INSERT OR UPDATE ON solicitacoes_aprovacao
  FOR EACH ROW EXECUTE FUNCTION solicitacoes_aprovacao_proteger();

-- -----------------------------------------------------------------------------
-- 2d. A solicitação nova diante do título e das anteriores. Trava o título (a mesma fila da edição, do
--     cancelamento e da decisão), então o numero confere com o que está confirmado.
-- -----------------------------------------------------------------------------
CREATE FUNCTION solicitacoes_aprovacao_abrir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_tipo text;
  v_status text;
  v_numero integer;
  v_anterior text;
BEGIN
  SELECT t.tipo, t.status INTO v_tipo, v_status
    FROM titulos t WHERE t.organizacao_id = NEW.organizacao_id AND t.id = NEW.titulo_id
    FOR NO KEY UPDATE;
  IF v_tipo IS DISTINCT FROM 'pagar' THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: só título a pagar passa por aprovação' USING ERRCODE = '42501';
  END IF;
  SELECT s.numero, s.status INTO v_numero, v_anterior
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.titulo_id AND s.id <> NEW.id
   ORDER BY s.numero DESC LIMIT 1;
  IF NEW.numero <> coalesce(v_numero, 0) + 1 THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o número segue o da última solicitação do título'
      USING ERRCODE = '42501';
  END IF;
  -- Depois de uma rejeição, só o reenvio (com regra, ou a dispensa da D61 f), e só depois dela. Criação
  -- é a primeira; a primeira também pode ser alteracao (título aberto que passou a cair em regra, D60 d).
  -- Reaplicar a regra (D61 g) substitui a pendente.
  IF (NEW.motivo = 'reenvio') <> (v_anterior IS NOT DISTINCT FROM 'rejeitada')
     OR (NEW.motivo = 'criacao' AND v_numero IS NOT NULL)
     OR (NEW.motivo = 'reaplicacao' AND v_anterior IS DISTINCT FROM 'substituida')
     OR (NEW.status = 'dispensada' AND v_status IS DISTINCT FROM 'rejeitado') THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o motivo não combina com o histórico do título'
      USING ERRCODE = '42501';
  END IF;
  -- O retrato é o da regra viva e ativa: exatamente as 4 chaves por nível, usuarioIds na ordem da
  -- coluna ([] quando o nível é por papel) e papel null quando é por pessoas. Uma só consulta: regra e
  -- níveis do mesmo instante. Regra mudada desde a leitura do service também cai aqui.
  IF NEW.regra_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM regras_aprovacao r
        WHERE r.organizacao_id = NEW.organizacao_id AND r.id = NEW.regra_id AND r.ativo
          AND (NEW.regra_snapshot -> 'niveis') = (
            SELECT jsonb_agg(jsonb_build_object(
                     'ordem', n.ordem, 'aprovacoesMinimas', n.aprovacoes_minimas,
                     'usuarioIds', to_jsonb(n.aprovadores_usuario_ids), 'papel', n.aprovadores_papel)
                     ORDER BY n.ordem)
              FROM regra_niveis n
             WHERE n.organizacao_id = r.organizacao_id AND n.regra_id = r.id)) THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o retrato não é o da regra ativa' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER solicitacoes_aprovacao_abrir AFTER INSERT ON solicitacoes_aprovacao
  FOR EACH ROW EXECUTE FUNCTION solicitacoes_aprovacao_abrir();

-- -----------------------------------------------------------------------------
-- 3. RN-08, D60 d, D61 d. AFTER INSERT: a RLS (decide só em nome próprio), o único (uma por pessoa) e as
--    FKs já passaram. Trava título e depois solicitação: a edição sensível e o cancelamento, que
--    também travam o título, esperam ou já aparecem aqui. As recusas seguem a ordem do motor.
-- -----------------------------------------------------------------------------
CREATE FUNCTION aprovacao_decisoes_segregar() RETURNS trigger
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
  SELECT t.status, t.criado_por, t.edicao_sensivel_por INTO v_titulo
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
  IF NEW.usuario_id = v_titulo.edicao_sensivel_por THEN
    RAISE EXCEPTION 'aprovacao_decisoes: quem fez a última edição sensível não decide'
      USING ERRCODE = '42501';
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

CREATE TRIGGER aprovacao_decisoes_segregar AFTER INSERT ON aprovacao_decisoes
  FOR EACH ROW EXECUTE FUNCTION aprovacao_decisoes_segregar();

-- -----------------------------------------------------------------------------
-- 4. O título. Função própria (titulos_proteger e os textos de RECUSAS_POR_CORRIDA ficam intactos).
--    BEFORE: a linha já está travada e na última versão, então a segregação conferida aqui vê o editor
--    mais recente (edição sensível sem reiniciar a aprovação não passa se o editor já tinha aprovado).
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulos_aprovacao() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id uuid;
  v_status text;
  v_aprovou boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.edicao_sensivel_por IS NOT NULL THEN
      RAISE EXCEPTION 'titulos: título nasce sem edição sensível' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- O editor nunca é apagado e é sempre quem está na sessão (outro, só o sistema, como criado_por).
  IF NEW.edicao_sensivel_por IS DISTINCT FROM OLD.edicao_sensivel_por
     AND (NEW.edicao_sensivel_por IS NULL
          OR (NEW.edicao_sensivel_por IS DISTINCT FROM app_usuario() AND NOT app_sistema())) THEN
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
                                AND d.usuario_id IN (NEW.criado_por, NEW.edicao_sensivel_por)) THEN
      RAISE EXCEPTION 'titulos: quem criou ou fez a última edição sensível está entre os aprovadores'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- aprovado_em só nasce de uma aprovação (nos outros status, titulos_aprovado_em_ck já recusa).
  IF NOT v_aprovou AND NEW.aprovado_em IS NOT NULL AND NEW.aprovado_em IS DISTINCT FROM OLD.aprovado_em
     AND NEW.status IN ('aberto', 'liquidado', 'cancelado') THEN
    RAISE EXCEPTION 'titulos: aprovado_em só muda na aprovação' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER titulos_aprovacao
  BEFORE INSERT OR UPDATE OF status, aprovado_em, edicao_sensivel_por ON titulos
  FOR EACH ROW EXECUTE FUNCTION titulos_aprovacao();

-- -----------------------------------------------------------------------------
-- 5. No COMMIT, título e última solicitação contam a mesma história (adiado: na criação, a FK exige o
--    título antes da solicitação). Lê o estado final. Título aberto sem mudança de solicitação
--    não paga nada (WHEN).
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_aprovacao_coerente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_titulo uuid;
  v_status text;
  v_ultima text;
  v_coerente boolean;
BEGIN
  IF TG_TABLE_NAME = 'titulos' THEN
    v_titulo := NEW.id;
  ELSE
    v_titulo := NEW.titulo_id;
  END IF;
  SELECT t.status INTO v_status
    FROM titulos t WHERE t.organizacao_id = NEW.organizacao_id AND t.id = v_titulo;
  SELECT s.status INTO v_ultima
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = v_titulo
   ORDER BY s.numero DESC LIMIT 1;
  v_coerente := CASE v_status
    WHEN 'aguardando_aprovacao' THEN v_ultima = 'pendente'
    WHEN 'rejeitado' THEN v_ultima = 'rejeitada'
    WHEN 'cancelado' THEN v_ultima IS DISTINCT FROM 'pendente'
    ELSE v_ultima IS NULL OR v_ultima IN ('aprovada', 'dispensada')
  END;
  IF v_coerente IS NOT TRUE THEN
    RAISE EXCEPTION 'titulos: o status do título não combina com a última solicitação de aprovação'
      USING ERRCODE = '42501',
            DETAIL = format('título %s, última solicitação %s', v_status, coalesce(v_ultima, 'nenhuma'));
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER titulos_aprovacao_coerente
  AFTER INSERT OR UPDATE OF status ON titulos
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.status IN ('aguardando_aprovacao', 'rejeitado', 'cancelado'))
  EXECUTE FUNCTION titulo_aprovacao_coerente();
CREATE CONSTRAINT TRIGGER solicitacoes_aprovacao_coerente
  AFTER INSERT OR UPDATE OF status ON solicitacoes_aprovacao
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION titulo_aprovacao_coerente();

-- -----------------------------------------------------------------------------
-- 6. Ninguém chama as funções direto: os gatilhos rodam como o dono (SECURITY DEFINER).
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION regras_aprovacao_referencias(), regra_niveis_pessoas(), regra_com_niveis(),
  retrato_da_regra_valido(jsonb), aprovacao_niveis_cumpridos(uuid, uuid, jsonb, integer),
  solicitacoes_aprovacao_proteger(), solicitacoes_aprovacao_abrir(), aprovacao_decisoes_segregar(),
  titulos_aprovacao(), titulo_aprovacao_coerente() FROM PUBLIC;

COMMIT;
