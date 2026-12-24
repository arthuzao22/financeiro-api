-- =============================================================================
-- ZFlow · migration 08d aprovacoes_excesso_na_baixa (S6.4c2, docs/04 P13; D71 a D75; RN-08)
-- O pedido de excesso de multa e juros na baixa fica em solicitacoes_aprovacao, com motivo
-- excesso_na_baixa e a parcela. Solicitação "normal" = a do título (parcela_id nulo).
--   1. colunas: parcela_id; teto_encargos (o que se pede), limite_encargos e previsto_encargos (os da hora
--      do pedido; o excesso é teto - limite); solicitantes (quem pediu desde a última aprovação ou
--      rejeição da parcela, o último é o do pedido); teto_derrubado_em;
--   2. pendente única: uma normal por título e uma de excesso por parcela;
--   3. "a última solicitação do título" passa a ser a última normal em titulos_aprovacao,
--      titulo_aprovacao_coerente, titulo_sob_aprovacao e na abertura; o numero segue único no título;
--   4. o excesso só nasce com o título aberto (pode ser a primeira solicitação dele) e parcela em aberto,
--      com o retrato da regra ativa ou, em título aprovado, a cópia exata do da última normal aprovada;
--   5. quem pediu não decide, somado a quem criou e a quem fez edição sensível (D73, D74 d);
--   6. toda edição sensível aceita derruba os tetos aprovados do título: é a única mudança numa solicitação
--      encerrada, e só de dentro dos gatilhos (zflow_app não tem UPDATE em nenhuma coluna nova);
--   7. no COMMIT, parcela liquidada ou cancelada não tem excesso pendente (D74 e), e só título aberto tem.
-- Teto válido (S6.4e): aprovada com teto_derrubado_em nulo; vale o maior da parcela.
-- As mensagens de antes não mudam. Novas, todas 42501:
--   solicitacoes_aprovacao: o excesso é de uma parcela em aberto, de título aberto
--   solicitacoes_aprovacao: solicitantes são os da parcela desde a última decisão e o da sessão
--   aprovacao_decisoes: quem pediu o excesso não decide
--   titulos: só título aberto tem pedido de excesso pendente
--   parcelas: parcela liquidada ou cancelada com pedido de excesso pendente
-- Excesso sem parcela, ou parcela sem excesso: 23514 (solicitacoes_aprovacao_excesso_ck).
--
-- Fora do banco (service): qual regra se aplica; o cálculo de teto, limite e previsto; encerrar o excesso
-- pendente na edição sensível, no cancelamento e na liquidação.
--
-- Produção: compatível com a API anterior (ela lista as colunas e nenhuma mensagem atual muda). Sem
-- backfill e sem reescrever tabela; os CHECKs leem solicitacoes_aprovacao uma vez. Até o COMMIT: titulos e
-- parcelas não aceitam escrita, e solicitacoes_aprovacao nem leitura. Um excesso_na_baixa já gravado sem
-- parcela faz a migration PARAR, e nada muda. API e worker da S6.4c2 e da S6.4d no ar antes da S6.4e.
-- Rollback (como dono do schema, numa transação só; SÓ sem excesso gravado, porque perde as colunas):
--   DROP TRIGGER parcelas_sem_excesso_pendente ON parcelas;
--   DROP FUNCTION parcela_sem_excesso_pendente();
--   recriar com CREATE OR REPLACE: solicitacoes_aprovacao_proteger(), solicitacoes_aprovacao_abrir() e
--     titulo_aprovacao_coerente() com o texto da 20261222021856_aprovacoes_protecoes;
--     titulo_sob_aprovacao(uuid, uuid), titulos_edicao_sensivel() e partes_do_titulo_edicao_sensivel() com o
--     da 20261222100113_aprovacoes_edicao_sensivel; titulos_aprovacao() e aprovacao_decisoes_segregar() com
--     o da 20261222132306_aprovacoes_editores_sensiveis;
--   DROP FUNCTION derrubar_tetos_de_encargos(uuid, uuid);
--   DROP INDEX solicitacoes_aprovacao_pendente_uk;
--   ALTER TABLE solicitacoes_aprovacao DROP COLUMN parcela_id, DROP COLUMN teto_encargos,
--     DROP COLUMN limite_encargos, DROP COLUMN previsto_encargos, DROP COLUMN solicitantes,
--     DROP COLUMN teto_derrubado_em;  -- CHECKs, FK e o único do excesso saem junto
--   CREATE UNIQUE INDEX solicitacoes_aprovacao_pendente_uk
--     ON solicitacoes_aprovacao (organizacao_id, titulo_id) WHERE (status = 'pendente'::text);
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261224145944_aprovacoes_excesso_na_baixa';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Travas na ordem da aplicação. EXCLUSIVE em titulos conflita com o FOR NO KEY UPDATE que abre toda
--    edição, baixa e decisão: espera as que estão em curso ANTES de segurar as outras duas. Sem isto, uma
--    edição que já escreveu numa tabela e a migration que já segura a outra se travariam.
-- -----------------------------------------------------------------------------
LOCK TABLE titulos IN EXCLUSIVE MODE;
LOCK TABLE parcelas IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE solicitacoes_aprovacao IN ACCESS EXCLUSIVE MODE;

-- -----------------------------------------------------------------------------
-- 1. Colunas (espelham o schema.prisma) e CHECKs. A política de RLS é por linha e já vale para elas. O
--    GRANT de UPDATE é por coluna (07): sem GRANT novo, zflow_app não altera nenhuma.
-- -----------------------------------------------------------------------------
ALTER TABLE "solicitacoes_aprovacao"
  ADD COLUMN "parcela_id" UUID,
  ADD COLUMN "teto_encargos" DECIMAL(15,2),
  ADD COLUMN "limite_encargos" DECIMAL(15,2),
  ADD COLUMN "previsto_encargos" DECIMAL(15,2),
  ADD COLUMN "solicitantes" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "teto_derrubado_em" TIMESTAMPTZ(6);

ALTER TABLE solicitacoes_aprovacao
  -- Motivo, parcela, valores e quem pediu andam juntos. Excesso não se dispensa: aprova, rejeita ou encerra.
  ADD CONSTRAINT solicitacoes_aprovacao_excesso_ck CHECK (
    (motivo = 'excesso_na_baixa') = (parcela_id IS NOT NULL)
    AND num_nonnulls(parcela_id, teto_encargos, limite_encargos, previsto_encargos) IN (0, 4)
    AND (cardinality(solicitantes) > 0) = (parcela_id IS NOT NULL)
    AND (parcela_id IS NULL OR status <> 'dispensada')),
  -- Só há o que pedir acima do limite. O previsto pode passar do limite (D75 b).
  ADD CONSTRAINT solicitacoes_aprovacao_teto_ck CHECK (
    limite_encargos >= 0 AND previsto_encargos >= 0 AND teto_encargos > limite_encargos),
  ADD CONSTRAINT solicitacoes_aprovacao_solicitantes_ck CHECK (array_position(solicitantes, NULL) IS NULL),
  ADD CONSTRAINT solicitacoes_aprovacao_teto_derrubado_ck CHECK (
    teto_derrubado_em IS NULL OR (status = 'aprovada' AND parcela_id IS NOT NULL));

-- -----------------------------------------------------------------------------
-- 2. FK composta e pendentes únicas. Que a parcela é do título, quem confere é solicitacoes_aprovacao_abrir
--    (zflow_app não troca titulo_id da parcela). Os pedidos da parcela são lidos por
--    solicitacoes_aprovacao_numero_uk: são poucas linhas por título.
-- -----------------------------------------------------------------------------
ALTER TABLE "solicitacoes_aprovacao" ADD CONSTRAINT "solicitacoes_aprovacao_parcela_fk" FOREIGN KEY ("organizacao_id", "parcela_id") REFERENCES "parcelas"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

DROP INDEX "solicitacoes_aprovacao_pendente_uk";
-- Uma normal pendente por título -> 23505 -> 409 estado_alterado.
CREATE UNIQUE INDEX "solicitacoes_aprovacao_pendente_uk" ON "solicitacoes_aprovacao"("organizacao_id", "titulo_id") WHERE ((status = 'pendente'::text) AND (parcela_id IS NULL));
-- Um excesso pendente por parcela.
CREATE UNIQUE INDEX "solicitacoes_aprovacao_excesso_pendente_uk" ON "solicitacoes_aprovacao"("organizacao_id", "parcela_id") WHERE ((status = 'pendente'::text) AND (parcela_id IS NOT NULL));

-- -----------------------------------------------------------------------------
-- 3. A própria linha. Corpo da 07b; mudam as colunas fixas e a exceção da queda do teto.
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
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 4. A solicitação nova. Corpo da 07b; mudam a "anterior" (a última normal), o ramo do excesso e a cópia do
--    retrato.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION solicitacoes_aprovacao_abrir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_tipo text;
  v_status text;
  v_aprovado_em timestamptz;
  v_numero integer;
  v_normal record;
  v_pedido record;
  v_sessao uuid := app_usuario();
BEGIN
  SELECT t.tipo, t.status, t.aprovado_em INTO v_tipo, v_status, v_aprovado_em
    FROM titulos t WHERE t.organizacao_id = NEW.organizacao_id AND t.id = NEW.titulo_id
    FOR NO KEY UPDATE;
  IF v_tipo IS DISTINCT FROM 'pagar' THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: só título a pagar passa por aprovação' USING ERRCODE = '42501';
  END IF;
  -- A numeração é uma só no título, com os excessos.
  SELECT max(s.numero) INTO v_numero
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.titulo_id AND s.id <> NEW.id;
  IF NEW.numero <> coalesce(v_numero, 0) + 1 THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o número segue o da última solicitação do título'
      USING ERRCODE = '42501';
  END IF;
  SELECT s.status, s.regra_id, s.regra_snapshot INTO v_normal
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.titulo_id AND s.id <> NEW.id
     AND s.parcela_id IS NULL
   ORDER BY s.numero DESC LIMIT 1;
  -- A solicitação do título olha só a normal anterior: o excesso não conta como histórico.
  -- Depois de uma rejeição, só o reenvio (com regra, ou a dispensa da D61 f), e só depois dela. Criação
  -- é a primeira; a primeira também pode ser alteracao (título aberto que passou a cair em regra, D60 d).
  -- Reaplicar a regra (D61 g) substitui a pendente.
  IF NEW.parcela_id IS NULL
     AND ((NEW.motivo = 'reenvio') <> (v_normal.status IS NOT DISTINCT FROM 'rejeitada')
          OR (NEW.motivo = 'criacao' AND v_numero IS NOT NULL)
          OR (NEW.motivo = 'reaplicacao' AND v_normal.status IS DISTINCT FROM 'substituida')
          OR (NEW.status = 'dispensada' AND v_status IS DISTINCT FROM 'rejeitado')) THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o motivo não combina com o histórico do título'
      USING ERRCODE = '42501';
  END IF;
  -- O excesso: pode ser a primeira solicitação do título (D75). A parcela é lida depois da trava do título,
  -- em outro comando: uma liquidação que acabou de confirmar já aparece.
  IF NEW.parcela_id IS NOT NULL THEN
    IF v_status IS DISTINCT FROM 'aberto'
       OR NOT EXISTS (SELECT 1 FROM parcelas p
                       WHERE p.organizacao_id = NEW.organizacao_id AND p.id = NEW.parcela_id
                         AND p.titulo_id = NEW.titulo_id AND p.status IN ('aberta', 'parcial')) THEN
      RAISE EXCEPTION 'solicitacoes_aprovacao: o excesso é de uma parcela em aberto, de título aberto'
        USING ERRCODE = '42501';
    END IF;
    -- D74 d: todos que pediram desde a última aprovação ou rejeição da parcela, com quem pede agora no fim.
    -- Substituído ou cancelado não zera: senão Ana pediria, Bruno refaria e Ana aprovaria.
    SELECT s.status, s.solicitantes INTO v_pedido
      FROM solicitacoes_aprovacao s
     WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.titulo_id AND s.id <> NEW.id
       AND s.parcela_id = NEW.parcela_id
     ORDER BY s.numero DESC LIMIT 1;
    IF v_sessao IS NULL
       OR NEW.solicitantes IS DISTINCT FROM (CASE
            WHEN v_pedido.status IS NULL OR v_pedido.status IN ('aprovada', 'rejeitada') THEN ARRAY[v_sessao]
            ELSE array_append(array_remove(v_pedido.solicitantes, v_sessao), v_sessao)
          END) THEN
      RAISE EXCEPTION 'solicitacoes_aprovacao: solicitantes são os da parcela desde a última decisão e o da sessão'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  -- O retrato é o da regra viva e ativa: exatamente as 4 chaves por nível, usuarioIds na ordem da
  -- coluna ([] quando o nível é por papel) e papel null quando é por pessoas. Uma só consulta: regra e
  -- níveis do mesmo instante. Regra mudada desde a leitura do service também cai aqui.
  -- Só no excesso de título aprovado, serve também a cópia exata (regra e retrato inteiro) da última
  -- normal, se aprovada (D72 c). IS NOT TRUE: sem normal anterior, a comparação é nula e precisa recusar.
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
             WHERE n.organizacao_id = r.organizacao_id AND n.regra_id = r.id))
     AND (NEW.parcela_id IS NOT NULL AND v_aprovado_em IS NOT NULL AND v_normal.status = 'aprovada'
          AND NEW.regra_id = v_normal.regra_id AND NEW.regra_snapshot = v_normal.regra_snapshot) IS NOT TRUE THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o retrato não é o da regra ativa' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

-- -----------------------------------------------------------------------------
-- 5. A decisão. Corpo da 07d; o excesso pede título aberto e recusa quem pediu.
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
  SELECT s.status, s.nivel_atual, s.regra_snapshot, s.parcela_id, s.solicitantes INTO v_solicitacao
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.id = NEW.solicitacao_id
    FOR NO KEY UPDATE;
  IF v_solicitacao.status IS DISTINCT FROM 'pendente'
     OR v_titulo.status IS DISTINCT FROM
        (CASE WHEN v_solicitacao.parcela_id IS NULL THEN 'aguardando_aprovacao' ELSE 'aberto' END)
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
  -- D73, D74 d. Na solicitação do título a lista é vazia.
  IF NEW.usuario_id = ANY (v_solicitacao.solicitantes) THEN
    RAISE EXCEPTION 'aprovacao_decisoes: quem pediu o excesso não decide' USING ERRCODE = '42501';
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
-- 6. O título. Corpo da 07d; as duas buscas da "última" ignoram o excesso: um excesso aprovado não abre
--    título.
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
                 AND s.parcela_id IS NULL
               ORDER BY s.numero DESC LIMIT 1) IS DISTINCT FROM 'pendente') THEN
    RAISE EXCEPTION 'titulos: título só volta à aprovação com uma solicitação pendente'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status IN ('aguardando_aprovacao', 'rejeitado') AND NEW.status IN ('aberto', 'liquidado') THEN
    SELECT s.id, s.status INTO v_id, v_status
      FROM solicitacoes_aprovacao s
     WHERE s.organizacao_id = OLD.organizacao_id AND s.titulo_id = OLD.id
       AND s.parcela_id IS NULL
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

-- -----------------------------------------------------------------------------
-- 7. No COMMIT, título e última normal contam a mesma história (corpo da 07b), e só título aberto tem
--    excesso pendente. O liquidado não dispara este gatilho pelo título: quem o cobre é o da seção 9.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulo_aprovacao_coerente() RETURNS trigger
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
     AND s.parcela_id IS NULL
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
  IF v_status IS DISTINCT FROM 'aberto'
     AND EXISTS (SELECT 1 FROM solicitacoes_aprovacao s
                  WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = v_titulo
                    AND s.status = 'pendente' AND s.parcela_id IS NOT NULL) THEN
    RAISE EXCEPTION 'titulos: só título aberto tem pedido de excesso pendente' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

-- -----------------------------------------------------------------------------
-- 8a. Corpo da 07c. Qualquer pendente, inclusive a de excesso, segue recusando a edição sensível. Só a
--     "última" ignora o excesso: um excesso aberto e encerrado na mesma transação que abre a normal ficaria
--     com o maior numero, e a janela entre aprovar e abrir o título deixaria mudar o valor.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulo_sob_aprovacao(p_org uuid, p_titulo uuid) RETURNS boolean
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
                                     AND s.parcela_id IS NULL
                                   ORDER BY s.numero DESC
                                   LIMIT 1) = 'aprovada')))
$$;

-- -----------------------------------------------------------------------------
-- 8b. Derruba os tetos aprovados do título. Sem SECURITY DEFINER: só os gatilhos abaixo a chamam, e eles já
--     rodam como o dono, sem RLS e com UPDATE na coluna; por isso a empresa vai no WHERE. A trava é a última
--     da ordem (título, parcelas, solicitação). Quase sempre alcança zero linhas.
-- -----------------------------------------------------------------------------
CREATE FUNCTION derrubar_tetos_de_encargos(p_org uuid, p_titulo uuid) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE solicitacoes_aprovacao s
     SET teto_derrubado_em = now()
   WHERE s.organizacao_id = p_org
     AND s.titulo_id = p_titulo
     AND s.parcela_id IS NOT NULL
     AND s.status = 'aprovada'
     AND s.teto_derrubado_em IS NULL
$$;

-- -----------------------------------------------------------------------------
-- 8c. Corpos da 07c: depois da recusa, a edição aceita derruba os tetos (D72 b, D75 f).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulos_edicao_sensivel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF titulo_sob_aprovacao(NEW.organizacao_id, NEW.id) THEN
    RAISE EXCEPTION 'titulos: edição sensível exige reiniciar a aprovação' USING ERRCODE = '42501';
  END IF;
  PERFORM derrubar_tetos_de_encargos(NEW.organizacao_id, NEW.id);
  RETURN NULL;
END$$;

CREATE OR REPLACE FUNCTION partes_do_titulo_edicao_sensivel() RETURNS trigger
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

-- -----------------------------------------------------------------------------
-- 9. D74 e: no COMMIT, parcela liquidada ou cancelada não tem excesso pendente. Lê o estado final (liquidar
--    e estornar na mesma transação passa). Trava o título antes, como titulo_coerente: um pedido aberto ao
--    mesmo tempo ou já aparece aqui, ou espera e vê a parcela encerrada.
-- -----------------------------------------------------------------------------
CREATE FUNCTION parcela_sem_excesso_pendente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM titulos t
    WHERE t.organizacao_id = NEW.organizacao_id AND t.id = NEW.titulo_id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM solicitacoes_aprovacao s
               JOIN parcelas p ON p.organizacao_id = s.organizacao_id AND p.id = s.parcela_id
              WHERE s.organizacao_id = NEW.organizacao_id AND s.parcela_id = NEW.id
                AND s.status = 'pendente' AND p.status IN ('liquidada', 'cancelada')) THEN
    RAISE EXCEPTION 'parcelas: parcela liquidada ou cancelada com pedido de excesso pendente'
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER parcelas_sem_excesso_pendente AFTER UPDATE OF status ON parcelas
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status IN ('liquidada', 'cancelada') AND NEW.status <> OLD.status)
  EXECUTE FUNCTION parcela_sem_excesso_pendente();

-- -----------------------------------------------------------------------------
-- 10. Ninguém chama as funções direto. As recriadas mantêm o dono e o REVOKE que já tinham.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION derrubar_tetos_de_encargos(uuid, uuid), parcela_sem_excesso_pendente() FROM PUBLIC;

COMMIT;
