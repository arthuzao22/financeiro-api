-- =============================================================================
-- ZFlow · migration 08 livro_movimentacoes (S6.2a, docs/04 P13; RN-01 a RN-04, RN-13; D69, D70)
-- O livro: o dinheiro que entrou ou saiu de cada conta.
--   1. movimentacoes, movimentacao_alocacoes (o que a baixa pagou de cada parcela) e
--      movimentacao_classificacoes (categoria da tarifa, do rendimento, do ajuste e dos encargos);
--   2. só INSERT: UPDATE, DELETE e TRUNCATE recusados até para o dono. Correção é estorno (RN-04);
--   3. ao inserir: conta ativa, data a partir do corte, estorno fiel à original, tipo do título;
--   4. no COMMIT: par da transferência completo, e alocações e classificações que fecham o valor;
--   5. contas_financeiras.saldo_atual = saldo inicial + livro, calculado só aqui; a aplicação perde o
--      GRANT de UPDATE da coluna. Conta com movimentação não muda saldo inicial, corte nem tipo;
--   6. categorias_em_uso passa a olhar também movimentacao_classificacoes.
-- 42501 = recusa de regra (imutável, conta inativa, estorno de estorno); 23514 = conteúdo inválido;
-- 23503 = FK; 23505 = repetido; 22003 = o saldo não cabe em numeric(15,2).
-- Os gatilhos que leem outra tabela são AFTER: rodam depois do RLS, dos únicos e das FKs, e não respondem
-- nada sobre linha de outra empresa. Como o RLS já conferiu NEW.organizacao_id, a função do dono só
-- alcança a conta dessa mesma empresa.
--
-- Trava: cada INSERT trava a conta até o COMMIT. Quem mexe em mais de uma trava todas antes, por id.
-- Fora do banco: data efetiva futura (depende do fuso da empresa). Na S6.2b: valor_baixado × alocações e
-- título aberto para baixa. Na S6.4: excesso de multa e juros (D71). Na S9: intragrupo.
--
-- Produção: tabelas novas e vazias. As FKs pegam SHARE ROW EXCLUSIVE nas tabelas citadas e os gatilhos, em
-- contas_financeiras, por instantes. Sem backfill: até aqui saldo_atual só andou com o saldo inicial, e
-- a migration para se achar conta diferente. A API anterior grava saldo_atual ao editar a conta e passa a
-- receber 42501: vão no mesmo deploy.
-- Rollback (como dono do schema, só com o livro vazio):
--   DROP TRIGGER contas_financeiras_saldo ON contas_financeiras;
--   DROP TABLE movimentacao_classificacoes, movimentacao_alocacoes, movimentacoes;
--   DROP FUNCTION contas_financeiras_saldo(), movimentacoes_lancar(), movimentacao_alocacoes_titulo(),
--     movimentacoes_par(), movimentacao_fecha();
--   GRANT UPDATE (saldo_atual) ON contas_financeiras TO zflow_app;
--   recriar categorias_em_uso() com o texto da 20261218212741_categorias_em_uso;
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261223165123_livro_movimentacoes';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM contas_financeiras WHERE saldo_atual <> saldo_inicial) THEN
    RAISE EXCEPTION 'contas_financeiras: há conta com saldo_atual diferente do saldo inicial sem livro';
  END IF;
END$$;

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação.
-- -----------------------------------------------------------------------------
CREATE TABLE "movimentacoes" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "conta_id" UUID NOT NULL,
    "data_efetiva" DATE NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "sentido" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "estorno_de_id" UUID,
    "par_id" UUID,
    "origem" TEXT NOT NULL,
    "chave_idempotencia" TEXT NOT NULL,
    "criado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "movimentacoes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "movimentacao_alocacoes" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "movimentacao_id" UUID NOT NULL,
    "parcela_id" UUID NOT NULL,
    "principal" DECIMAL(15,2) NOT NULL,
    "juros" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "multa" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "desconto" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "movimentacao_alocacoes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "movimentacao_classificacoes" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "movimentacao_id" UUID NOT NULL,
    "componente" TEXT NOT NULL,
    "categoria_id" UUID NOT NULL,
    "centro_custo_id" UUID,
    "valor" DECIMAL(15,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "movimentacao_classificacoes_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs: tudo o que se decide olhando só a linha.
-- -----------------------------------------------------------------------------
ALTER TABLE movimentacoes
  ADD CONSTRAINT movimentacoes_valor_ck CHECK (valor > 0),
  ADD CONSTRAINT movimentacoes_descricao_ck CHECK (descricao ~ '\S'),
  ADD CONSTRAINT movimentacoes_chave_idempotencia_ck CHECK (chave_idempotencia ~ '\S'),
  -- Espelham SENTIDOS e TIPOS_DE_MOVIMENTACAO (src/domain/baixas/movimentacao.ts), sem intragrupo (S9).
  ADD CONSTRAINT movimentacoes_sentido_ck CHECK (sentido IN ('entrada', 'saida')),
  ADD CONSTRAINT movimentacoes_tipo_ck CHECK (tipo IN
    ('pagamento', 'recebimento', 'transferencia', 'tarifa', 'rendimento', 'ajuste_saldo', 'estorno')),
  ADD CONSTRAINT movimentacoes_origem_ck
    CHECK (origem IN ('manual', 'conciliacao', 'provedor', 'recorrencia')),
  -- Transferência, ajuste e estorno andam para os dois lados.
  ADD CONSTRAINT movimentacoes_tipo_sentido_ck CHECK (
        (tipo NOT IN ('pagamento', 'tarifa') OR sentido = 'saida')
    AND (tipo NOT IN ('recebimento', 'rendimento') OR sentido = 'entrada')),
  ADD CONSTRAINT movimentacoes_estorno_ck CHECK ((tipo = 'estorno') = (estorno_de_id IS NOT NULL)),
  -- No estorno, o par depende da original (movimentacoes_lancar).
  ADD CONSTRAINT movimentacoes_par_ck
    CHECK (tipo = 'estorno' OR (tipo = 'transferencia') = (par_id IS NOT NULL));

-- RN-13, como em Baixa: não há baixa só de encargos, e o desconto não quita sozinho.
ALTER TABLE movimentacao_alocacoes
  ADD CONSTRAINT movimentacao_alocacoes_principal_ck CHECK (principal > 0),
  ADD CONSTRAINT movimentacao_alocacoes_encargos_ck CHECK (juros >= 0 AND multa >= 0),
  ADD CONSTRAINT movimentacao_alocacoes_desconto_ck CHECK (desconto >= 0 AND desconto < principal);

ALTER TABLE movimentacao_classificacoes
  ADD CONSTRAINT movimentacao_classificacoes_componente_ck
    CHECK (componente IN ('valor', 'juros', 'multa', 'desconto')),
  ADD CONSTRAINT movimentacao_classificacoes_valor_ck CHECK (valor > 0);

-- -----------------------------------------------------------------------------
-- 3. Índices. Os únicos: alvo das FKs compostas, idempotência por empresa, um estorno por linha, uma perna
--    de cada lado no par, uma linha por parcela, e por componente e destino (sem centro também conflita).
-- -----------------------------------------------------------------------------
CREATE INDEX "movimentacoes_conta_ix" ON "movimentacoes"("organizacao_id", "conta_id", "data_efetiva", "id");
CREATE UNIQUE INDEX "movimentacoes_organizacao_id_uk" ON "movimentacoes"("organizacao_id", "id");
CREATE UNIQUE INDEX "movimentacoes_chave_idempotencia_uk" ON "movimentacoes"("organizacao_id", "chave_idempotencia");
CREATE UNIQUE INDEX "movimentacoes_estorno_de_uk" ON "movimentacoes"("organizacao_id", "estorno_de_id") WHERE (estorno_de_id IS NOT NULL);
CREATE UNIQUE INDEX "movimentacoes_par_uk" ON "movimentacoes"("organizacao_id", "par_id", "sentido") WHERE (par_id IS NOT NULL);
CREATE INDEX "movimentacao_alocacoes_parcela_ix" ON "movimentacao_alocacoes"("organizacao_id", "parcela_id");
CREATE UNIQUE INDEX "movimentacao_alocacoes_parcela_uk" ON "movimentacao_alocacoes"("organizacao_id", "movimentacao_id", "parcela_id");
CREATE INDEX "movimentacao_classificacoes_categoria_ix" ON "movimentacao_classificacoes"("organizacao_id", "categoria_id");
CREATE INDEX "movimentacao_classificacoes_centro_custo_ix" ON "movimentacao_classificacoes"("organizacao_id", "centro_custo_id") WHERE (centro_custo_id IS NOT NULL);
CREATE UNIQUE INDEX "movimentacao_classificacoes_destino_uk" ON "movimentacao_classificacoes"("organizacao_id", "movimentacao_id", "componente", "categoria_id", "centro_custo_id") NULLS NOT DISTINCT;

-- -----------------------------------------------------------------------------
-- 4. FKs compostas (organizacao_id, x_id): nada liga linhas de empresas diferentes. criado_por aponta para
--    usuarios, como em titulos. par_id não tem FK: é só o id comum às duas pernas.
-- -----------------------------------------------------------------------------
ALTER TABLE "movimentacoes" ADD CONSTRAINT "movimentacoes_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacoes" ADD CONSTRAINT "movimentacoes_conta_fk" FOREIGN KEY ("organizacao_id", "conta_id") REFERENCES "contas_financeiras"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacoes" ADD CONSTRAINT "movimentacoes_estorno_de_fk" FOREIGN KEY ("organizacao_id", "estorno_de_id") REFERENCES "movimentacoes"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacoes" ADD CONSTRAINT "movimentacoes_criado_por_fk" FOREIGN KEY ("criado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacao_alocacoes" ADD CONSTRAINT "movimentacao_alocacoes_movimentacao_fk" FOREIGN KEY ("organizacao_id", "movimentacao_id") REFERENCES "movimentacoes"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacao_alocacoes" ADD CONSTRAINT "movimentacao_alocacoes_parcela_fk" FOREIGN KEY ("organizacao_id", "parcela_id") REFERENCES "parcelas"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacao_classificacoes" ADD CONSTRAINT "movimentacao_classificacoes_movimentacao_fk" FOREIGN KEY ("organizacao_id", "movimentacao_id") REFERENCES "movimentacoes"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacao_classificacoes" ADD CONSTRAINT "movimentacao_classificacoes_categoria_fk" FOREIGN KEY ("organizacao_id", "categoria_id") REFERENCES "categorias"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "movimentacao_classificacoes" ADD CONSTRAINT "movimentacao_classificacoes_centro_custo_fk" FOREIGN KEY ("organizacao_id", "centro_custo_id") REFERENCES "centros_custo"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 5. RLS (falha fechado). Sem política de UPDATE nem de DELETE. criado_por é o usuário da sessão; outro, só
--    o sistema (provedor, recorrência).
-- -----------------------------------------------------------------------------
ALTER TABLE movimentacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON movimentacoes FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON movimentacoes FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (criado_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());

ALTER TABLE movimentacao_alocacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON movimentacao_alocacoes FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON movimentacao_alocacoes FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE movimentacao_classificacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON movimentacao_classificacoes FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON movimentacao_classificacoes FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 6. GRANT: só ler e inserir. O saldo_atual deixa de ser gravável pela aplicação.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT ON movimentacoes, movimentacao_alocacoes, movimentacao_classificacoes TO zflow_app;
REVOKE UPDATE (saldo_atual) ON contas_financeiras FROM zflow_app;

-- -----------------------------------------------------------------------------
-- 7. Imutabilidade (RN-04), com o gatilho genérico da fundação: vale também para o dono.
-- -----------------------------------------------------------------------------
CREATE TRIGGER movimentacoes_imutavel BEFORE UPDATE OR DELETE ON movimentacoes
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER movimentacoes_sem_truncate BEFORE TRUNCATE ON movimentacoes
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER movimentacao_alocacoes_imutavel BEFORE UPDATE OR DELETE ON movimentacao_alocacoes
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER movimentacao_alocacoes_sem_truncate BEFORE TRUNCATE ON movimentacao_alocacoes
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER movimentacao_classificacoes_imutavel BEFORE UPDATE OR DELETE ON movimentacao_classificacoes
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER movimentacao_classificacoes_sem_truncate BEFORE TRUNCATE ON movimentacao_classificacoes
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- -----------------------------------------------------------------------------
-- 8. Lançar: confere o estorno e a conta e soma no saldo. A conta é lida já travada: quem a desativa, muda o
--    corte ou lança ao mesmo tempo espera, e aqui se vê o que ficou gravado. A versao não sobe: o
--    lançamento não invalida a edição do cadastro.
-- -----------------------------------------------------------------------------
CREATE FUNCTION movimentacoes_lancar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_original movimentacoes%ROWTYPE;
  v_ativo boolean;
  v_corte date;
BEGIN
  IF NEW.tipo = 'estorno' THEN
    SELECT m.* INTO v_original
      FROM movimentacoes m WHERE m.organizacao_id = NEW.organizacao_id AND m.id = NEW.estorno_de_id;
    IF v_original.tipo = 'estorno' THEN
      RAISE EXCEPTION 'movimentacoes: estorno não se estorna' USING ERRCODE = '42501';
    END IF;
    IF NEW.conta_id <> v_original.conta_id OR NEW.valor <> v_original.valor
       OR NEW.sentido = v_original.sentido THEN
      RAISE EXCEPTION 'movimentacoes: o estorno repete a conta e o valor da original, no sentido inverso'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.data_efetiva < v_original.data_efetiva THEN
      RAISE EXCEPTION 'movimentacoes: o estorno não pode ser anterior à original' USING ERRCODE = '23514';
    END IF;
    IF (NEW.par_id IS NULL) <> (v_original.par_id IS NULL) THEN
      RAISE EXCEPTION 'movimentacoes: só o estorno de transferência tem par' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT c.ativo, c.data_saldo_inicial INTO v_ativo, v_corte
    FROM contas_financeiras c
   WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.conta_id
     FOR NO KEY UPDATE;
  IF v_ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'movimentacoes: conta inativa não recebe movimentação' USING ERRCODE = '42501';
  END IF;
  IF NEW.data_efetiva < v_corte THEN
    RAISE EXCEPTION 'movimentacoes: data efetiva anterior ao saldo inicial da conta' USING ERRCODE = '23514';
  END IF;

  UPDATE contas_financeiras c
     SET saldo_atual = c.saldo_atual + CASE NEW.sentido WHEN 'entrada' THEN NEW.valor ELSE -NEW.valor END,
         updated_at = now()
   WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.conta_id;
  RETURN NULL;
END$$;

CREATE TRIGGER movimentacoes_lancar AFTER INSERT ON movimentacoes
  FOR EACH ROW EXECUTE FUNCTION movimentacoes_lancar();

-- -----------------------------------------------------------------------------
-- 9. Pagamento paga título a pagar; recebimento, título a receber. Os outros tipos não têm alocação.
-- -----------------------------------------------------------------------------
CREATE FUNCTION movimentacao_alocacoes_titulo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM movimentacoes m
         JOIN parcelas p ON p.organizacao_id = m.organizacao_id AND p.id = NEW.parcela_id
         JOIN titulos t ON t.organizacao_id = p.organizacao_id AND t.id = p.titulo_id
        WHERE m.organizacao_id = NEW.organizacao_id AND m.id = NEW.movimentacao_id
          AND (m.tipo, t.tipo) IN (('pagamento', 'pagar'), ('recebimento', 'receber'))) THEN
    RAISE EXCEPTION 'movimentacao_alocacoes: o tipo da movimentação não combina com o do título'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER movimentacao_alocacoes_titulo AFTER INSERT ON movimentacao_alocacoes
  FOR EACH ROW EXECUTE FUNCTION movimentacao_alocacoes_titulo();

-- -----------------------------------------------------------------------------
-- 10. No COMMIT, o par: saída e entrada (o único por sentido garante os lados), em contas diferentes, com
--     mesmo valor e data. No estorno, as duas originais são do mesmo par: uma perna não se desfaz sozinha.
-- -----------------------------------------------------------------------------
CREATE FUNCTION movimentacoes_par() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_par record;
BEGIN
  SELECT count(*) AS pernas, count(DISTINCT m.conta_id) AS contas, count(DISTINCT m.valor) AS valores,
         count(DISTINCT m.data_efetiva) AS datas, count(DISTINCT m.tipo) AS tipos,
         count(DISTINCT o.par_id) AS originais
    INTO v_par
    FROM movimentacoes m
    LEFT JOIN movimentacoes o ON o.organizacao_id = m.organizacao_id AND o.id = m.estorno_de_id
   WHERE m.organizacao_id = NEW.organizacao_id AND m.par_id = NEW.par_id;
  IF (v_par.pernas, v_par.contas, v_par.valores, v_par.datas, v_par.tipos) <> (2, 2, 1, 1, 1) THEN
    RAISE EXCEPTION 'movimentacoes: o par é uma saída e uma entrada de mesmo valor e data, em contas diferentes'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.tipo = 'estorno' AND v_par.originais <> 1 THEN
    RAISE EXCEPTION 'movimentacoes: o estorno de transferência desfaz as duas pernas do mesmo par'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER movimentacoes_par AFTER INSERT ON movimentacoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.par_id IS NOT NULL)
  EXECUTE FUNCTION movimentacoes_par();

-- -----------------------------------------------------------------------------
-- 11. No COMMIT, os detalhes fecham a movimentação, componente a componente (juros e multa trocados não
--     passam, mesmo com o total certo). Dispara também na alocação e na classificação: acrescentar uma
--     linha a uma movimentação já fechada sempre quebra a conta. Valores de linha > 0: soma nula = nenhuma.
-- -----------------------------------------------------------------------------
CREATE FUNCTION movimentacao_fecha() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id uuid;
  v_tipo text;
  v_valor numeric;
  v_pago numeric[];
  v_classificado numeric[];
  v_liquido numeric;
  v_esperado numeric[];
BEGIN
  IF TG_TABLE_NAME = 'movimentacoes' THEN
    v_id := NEW.id;
  ELSE
    v_id := NEW.movimentacao_id;
  END IF;
  SELECT m.tipo, m.valor INTO v_tipo, v_valor
    FROM movimentacoes m WHERE m.organizacao_id = NEW.organizacao_id AND m.id = v_id;
  -- Ordem dos componentes: valor, juros, multa, desconto. Nas alocações, "valor" não se classifica (0).
  SELECT coalesce(sum(a.principal + a.juros + a.multa - a.desconto), 0),
         ARRAY[0, coalesce(sum(a.juros), 0), coalesce(sum(a.multa), 0), coalesce(sum(a.desconto), 0)]
    INTO v_liquido, v_pago
    FROM movimentacao_alocacoes a WHERE a.organizacao_id = NEW.organizacao_id AND a.movimentacao_id = v_id;
  SELECT ARRAY[coalesce(sum(c.valor) FILTER (WHERE c.componente = 'valor'), 0),
               coalesce(sum(c.valor) FILTER (WHERE c.componente = 'juros'), 0),
               coalesce(sum(c.valor) FILTER (WHERE c.componente = 'multa'), 0),
               coalesce(sum(c.valor) FILTER (WHERE c.componente = 'desconto'), 0)]
    INTO v_classificado
    FROM movimentacao_classificacoes c
   WHERE c.organizacao_id = NEW.organizacao_id AND c.movimentacao_id = v_id;

  IF v_liquido <> (CASE WHEN v_tipo IN ('pagamento', 'recebimento') THEN v_valor ELSE 0 END) THEN
    RAISE EXCEPTION 'movimentacoes: as alocações não fecham o valor da movimentação' USING ERRCODE = '23514';
  END IF;
  v_esperado := CASE
    WHEN v_tipo IN ('pagamento', 'recebimento') THEN v_pago
    WHEN v_tipo IN ('tarifa', 'rendimento', 'ajuste_saldo') THEN ARRAY[v_valor, 0, 0, 0]
    ELSE ARRAY[0, 0, 0, 0]::numeric[]
  END;
  IF v_classificado IS DISTINCT FROM v_esperado THEN
    RAISE EXCEPTION 'movimentacoes: as classificações não fecham cada componente da movimentação'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER movimentacoes_fecha AFTER INSERT ON movimentacoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION movimentacao_fecha();
CREATE CONSTRAINT TRIGGER movimentacao_alocacoes_fecha AFTER INSERT ON movimentacao_alocacoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION movimentacao_fecha();
CREATE CONSTRAINT TRIGGER movimentacao_classificacoes_fecha AFTER INSERT ON movimentacao_classificacoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION movimentacao_fecha();

-- -----------------------------------------------------------------------------
-- 12. A conta: nasce com o saldo inicial, e trocá-lo leva a diferença ao saldo atual. Com movimentação, o
--     saldo inicial, o corte e o tipo não mudam mais. Quem lança trava a conta: o UPDATE que esperou
--     relê o livro já com o lançamento.
-- -----------------------------------------------------------------------------
CREATE FUNCTION contas_financeiras_saldo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.saldo_atual := NEW.saldo_inicial;
    RETURN NEW;
  END IF;
  IF (NEW.saldo_inicial, NEW.data_saldo_inicial, NEW.tipo)
     IS DISTINCT FROM (OLD.saldo_inicial, OLD.data_saldo_inicial, OLD.tipo) THEN
    IF EXISTS (SELECT 1 FROM movimentacoes m
                WHERE m.organizacao_id = OLD.organizacao_id AND m.conta_id = OLD.id) THEN
      RAISE EXCEPTION 'contas_financeiras: conta com movimentação não muda saldo inicial, data de corte nem tipo'
        USING ERRCODE = '42501';
    END IF;
    NEW.saldo_atual := OLD.saldo_atual + (NEW.saldo_inicial - OLD.saldo_inicial);
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER contas_financeiras_saldo
  BEFORE INSERT OR UPDATE OF saldo_inicial, data_saldo_inicial, tipo ON contas_financeiras
  FOR EACH ROW EXECUTE FUNCTION contas_financeiras_saldo();

-- -----------------------------------------------------------------------------
-- 13. Categoria usada no livro também está em uso, inclusive a de movimentação estornada. A mensagem fica
--     igual: RECUSA_CATEGORIA_EM_USO (conflitos-do-plano.ts) a reconhece pelo texto exato.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION categorias_em_uso() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1
               FROM titulo_rateios r
               JOIN titulos t ON t.organizacao_id = r.organizacao_id AND t.id = r.titulo_id
              WHERE r.organizacao_id = NEW.organizacao_id
                AND r.categoria_id = NEW.id
                AND t.status <> 'cancelado')
     OR EXISTS (SELECT 1 FROM movimentacao_classificacoes c
                 WHERE c.organizacao_id = NEW.organizacao_id AND c.categoria_id = NEW.id) THEN
    RAISE EXCEPTION 'categorias: categoria com rateio de título não cancelado não muda analitica nem natureza'
      USING ERRCODE = '23514', CONSTRAINT = 'categorias_em_uso';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 14. Ninguém chama as funções direto: os gatilhos rodam como o dono (SECURITY DEFINER).
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION movimentacoes_lancar(), movimentacao_alocacoes_titulo(), movimentacoes_par(),
  movimentacao_fecha(), contas_financeiras_saldo() FROM PUBLIC;

COMMIT;
