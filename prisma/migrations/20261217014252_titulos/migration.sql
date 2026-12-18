-- =============================================================================
-- ZFlow · migration 06 titulos (S4.2, docs/04 P11; decisões D21–D23, D50; RN-05, RN-06, RN-07a,
-- RN-07b, RN-13)
-- 1. titulos (pagar e receber): estado da maquinaDoTitulo, competência no 1º dia do mês, valor
--    total > 0, linha digitável canônica (47 ou 48 dígitos) única entre os não cancelados da
--    empresa (RN-07a, índice único parcial), motivo se e só se cancelado, aprovado_em só em
--    aberto, liquidado ou cancelado.
-- 2. parcelas: estado da maquinaDaParcela amarrado ao principal baixado (RN-13, situacaoApos),
--    número 1 a 360 único no título (adiável), encargos (multa e juros 0 a 100%; desconto em valor
--    fixo, menor que a parcela, junto com a data, até o vencimento; D50 c).
-- 3. titulo_rateios: categoria + centro de custo (par único no título, NULLS NOT DISTINCT), valor
--    > 0 e percentual 0 < p <= 100 ou nulo (modo por valor).
-- FKs compostas (organizacao_id, x_id) para pessoa, título, categoria, centro de custo e conta
-- prevista: nada liga linhas de empresas diferentes. RLS (o admin só lê) e GRANT sem DELETE.
--
-- Fora do banco (service, na mesma transação): a soma das parcelas e a do rateio fecham o
-- valor_total; um modo de rateio por título; a coerência entre o status do título e o das
-- parcelas (cancelar o título cancela as parcelas; liquidar quando todas liquidam). Ficam para as
-- próprias migrations: recorrencia_id (S8.2, 10 recorrencias) e operacao_intragrupo_id (S9.1, 11);
-- titulo_anexos e notas_fiscais (S4.8); leitura consolidada e escrita intragrupo (S9.1).
--
-- Produção: as três tabelas são novas (vazias). As FKs pegam SHARE ROW EXCLUSIVE em organizacoes,
-- pessoas, usuarios, categorias, centros_custo e contas_financeiras por instantes (sem varrer:
-- as tabelas novas estão vazias). Sem backfill.
-- Rollback (como dono do schema, só se nada depender delas):
--   DROP TABLE titulo_rateios, parcelas, titulos;   -- leva políticas, índices, constraints e FKs
--   npx prisma migrate resolve --rolled-back 20261217014252_titulos
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação. Sem default de
--    status: o service escolhe o estado inicial (aberto ou aguardando_aprovacao; parcela aberta).
-- -----------------------------------------------------------------------------
CREATE TABLE "titulos" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "pessoa_id" UUID NOT NULL,
    "descricao" TEXT NOT NULL,
    "documento_numero" TEXT,
    "linha_digitavel" TEXT,
    "competencia" DATE NOT NULL,
    "valor_total" DECIMAL(15,2) NOT NULL,
    "status" TEXT NOT NULL,
    "criado_por" UUID NOT NULL,
    "aprovado_em" TIMESTAMPTZ(6),
    "cancelado_motivo" TEXT,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "titulos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "parcelas" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "vencimento" DATE NOT NULL,
    "data_programada" DATE,
    "conta_prevista_id" UUID,
    "valor_baixado" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "multa_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "juros_mes_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "desconto_valor" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "desconto_ate" DATE,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parcelas_pkey" PRIMARY KEY ("id")
);

-- Sem versao: a linha do rateio faz parte do título, e a trava otimista é a versao do título.
CREATE TABLE "titulo_rateios" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "categoria_id" UUID NOT NULL,
    "centro_custo_id" UUID,
    "valor" DECIMAL(15,2) NOT NULL,
    "percentual" DECIMAL(7,4),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "titulo_rateios_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs de titulos. Textos obrigatórios com ~ '\S' (só espaço ou tab é recusado).
-- -----------------------------------------------------------------------------
ALTER TABLE titulos
  ADD CONSTRAINT titulos_tipo_ck CHECK (tipo IN ('pagar', 'receber')),
  -- Espelha STATUS_DO_TITULO (src/domain/titulos/titulo.maquina.ts).
  ADD CONSTRAINT titulos_status_ck
    CHECK (status IN ('aguardando_aprovacao', 'aberto', 'rejeitado', 'liquidado', 'cancelado')),
  ADD CONSTRAINT titulos_descricao_ck CHECK (descricao ~ '\S'),
  ADD CONSTRAINT titulos_documento_numero_ck CHECK (documento_numero IS NULL OR documento_numero ~ '\S'),
  -- Forma canônica da LinhaDigitavel (D50 d): só dígitos, 47 (bancário) ou 48 (arrecadação).
  ADD CONSTRAINT titulos_linha_digitavel_ck
    CHECK (linha_digitavel IS NULL OR linha_digitavel ~ '^[0-9]{47,48}$'),
  -- Competência é o mês: guardada no dia 1 (extract é imutável; date_trunc depende do fuso).
  ADD CONSTRAINT titulos_competencia_ck CHECK (extract(day FROM competencia) = 1),
  ADD CONSTRAINT titulos_valor_total_ck CHECK (valor_total > 0),
  -- RN-05: cancelar exige motivo, e só o cancelado tem motivo.
  ADD CONSTRAINT titulos_cancelado_motivo_ck CHECK (
       (status = 'cancelado' AND cancelado_motivo IS NOT NULL AND cancelado_motivo ~ '\S')
    OR (status <> 'cancelado' AND cancelado_motivo IS NULL)),
  -- A aprovação vale enquanto o título segue aprovado: aguardando_aprovacao (inclusive na volta
  -- para aprovação, P-07) e rejeitado não têm aprovado_em. Aberto sem aprovação é aceito (título
  -- que nasce aberto, sem regra).
  ADD CONSTRAINT titulos_aprovado_em_ck
    CHECK (aprovado_em IS NULL OR status IN ('aberto', 'liquidado', 'cancelado')),
  ADD CONSTRAINT titulos_versao_ck CHECK (versao >= 1);

-- -----------------------------------------------------------------------------
-- 3. CHECKs de parcelas.
-- -----------------------------------------------------------------------------
ALTER TABLE parcelas
  -- Espelha STATUS_DA_PARCELA (src/domain/titulos/parcela.maquina.ts).
  ADD CONSTRAINT parcelas_status_ck CHECK (status IN ('aberta', 'parcial', 'liquidada', 'cancelada')),
  -- MAXIMO_DE_PARCELAS = 360 (D50 a).
  ADD CONSTRAINT parcelas_numero_ck CHECK (numero BETWEEN 1 AND 360),
  ADD CONSTRAINT parcelas_valor_ck CHECK (valor > 0),
  -- RN-13: o principal baixado vai de 0 ao valor da parcela.
  ADD CONSTRAINT parcelas_valor_baixado_ck CHECK (valor_baixado >= 0 AND valor_baixado <= valor),
  -- RN-13 (situacaoApos): o status segue o principal baixado. Cancelada só sem baixa (RN-05; a
  -- máquina só cancela a partir de aberta).
  ADD CONSTRAINT parcelas_situacao_ck CHECK (
       (status = 'aberta' AND valor_baixado = 0)
    OR (status = 'parcial' AND valor_baixado > 0 AND valor_baixado < valor)
    OR (status = 'liquidada' AND valor_baixado = valor)
    OR (status = 'cancelada' AND valor_baixado = 0)),
  -- D50 c: multa e juros ao mês de 0 a 100%.
  ADD CONSTRAINT parcelas_multa_pct_ck CHECK (multa_pct >= 0 AND multa_pct <= 100),
  ADD CONSTRAINT parcelas_juros_mes_pct_ck CHECK (juros_mes_pct >= 0 AND juros_mes_pct <= 100),
  -- D50 c: desconto em valor fixo, menor que a parcela (0 = sem desconto, como RegraDeEncargos).
  ADD CONSTRAINT parcelas_desconto_valor_ck CHECK (desconto_valor >= 0 AND desconto_valor < valor),
  -- D50 c: desconto e data andam juntos (sem desconto, sem data).
  ADD CONSTRAINT parcelas_desconto_ate_ck CHECK ((desconto_valor = 0) = (desconto_ate IS NULL)),
  -- D50 c: o último dia do desconto (inclusivo) não passa do vencimento.
  ADD CONSTRAINT parcelas_desconto_ate_vencimento_ck
    CHECK (desconto_ate IS NULL OR desconto_ate <= vencimento),
  ADD CONSTRAINT parcelas_versao_ck CHECK (versao >= 1);

-- -----------------------------------------------------------------------------
-- 4. CHECKs de titulo_rateios (D50 b). O modo (todas as linhas com percentual ou nenhuma) e o
--    fechamento (100% e o total) envolvem várias linhas: ficam no service (Rateio.fecha).
-- -----------------------------------------------------------------------------
ALTER TABLE titulo_rateios
  ADD CONSTRAINT titulo_rateios_valor_ck CHECK (valor > 0),
  ADD CONSTRAINT titulo_rateios_percentual_ck
    CHECK (percentual IS NULL OR (percentual > 0 AND percentual <= 100));

-- -----------------------------------------------------------------------------
-- 5. Índices.
-- -----------------------------------------------------------------------------
-- Alvos das FKs compostas (organizacao_id, x_id): parcelas e rateios agora; aprovações (S5),
-- alocações da baixa (S6), cobranças (S11) depois.
CREATE UNIQUE INDEX "titulos_organizacao_id_uk" ON "titulos"("organizacao_id", "id");
CREATE UNIQUE INDEX "parcelas_organizacao_id_uk" ON "parcelas"("organizacao_id", "id");

-- RN-07a no banco: a mesma linha digitável não se repete entre os títulos não cancelados da
-- empresa (o rejeitado continua contando) -> 23505 titulos_linha_digitavel_uk -> 409
-- linha_digitavel_duplicada. Todo ON CONFLICT (organizacao_id, linha_digitavel) precisa repetir o
-- WHERE, senão o Postgres não infere o índice (42P10).
CREATE UNIQUE INDEX "titulos_linha_digitavel_uk" ON "titulos"("organizacao_id", "linha_digitavel")
  WHERE ((linha_digitavel IS NOT NULL) AND (status <> 'cancelado'::text));

-- Listagem e filtros da S4.4 (por pessoa, por competência, por tipo e status).
CREATE INDEX "titulos_pessoa_ix" ON "titulos"("organizacao_id", "pessoa_id");
CREATE INDEX "titulos_competencia_ix" ON "titulos"("organizacao_id", "competencia");
CREATE INDEX "titulos_tipo_status_ix" ON "titulos"("organizacao_id", "tipo", "status");

-- Número único no título, conferido no COMMIT (DEFERRABLE INITIALLY DEFERRED): a edição sem baixa
-- (S4.5) pode renumerar pela ordem do vencimento sem número provisório. Por ser adiável, não serve
-- de alvo de ON CONFLICT. O índice também serve à FK para titulos e à leitura das parcelas do título.
ALTER TABLE parcelas ADD CONSTRAINT "parcelas_numero_uk" UNIQUE ("organizacao_id", "titulo_id", "numero")
  DEFERRABLE INITIALLY DEFERRED;

-- Vencidos, a pagar/receber no período, fluxo previsto e inadimplência: só as que ainda devem.
CREATE INDEX "parcelas_vencimento_ix" ON "parcelas"("organizacao_id", "vencimento")
  WHERE (status = ANY (ARRAY['aberta'::text, 'parcial'::text]));
-- RN-07b: mesmo valor e vencimento entre as não canceladas; a pessoa vem do título (join pela
-- chave), para não duplicar pessoa_id na parcela.
CREATE INDEX "parcelas_duplicidade_ix" ON "parcelas"("organizacao_id", "valor", "vencimento")
  WHERE (status <> 'cancelada'::text);

-- D50 b: o par categoria + centro de custo não se repete no título; NULLS NOT DISTINCT faz duas
-- linhas da mesma categoria sem centro conflitarem também. Cobre a leitura do rateio do título.
CREATE UNIQUE INDEX "titulo_rateios_destino_uk"
  ON "titulo_rateios"("organizacao_id", "titulo_id", "categoria_id", "centro_custo_id") NULLS NOT DISTINCT;
-- Filtro da S4.4 por categoria e por centro de custo (e, depois, DRE por competência).
CREATE INDEX "titulo_rateios_categoria_ix" ON "titulo_rateios"("organizacao_id", "categoria_id");
CREATE INDEX "titulo_rateios_centro_custo_ix" ON "titulo_rateios"("organizacao_id", "centro_custo_id")
  WHERE (centro_custo_id IS NOT NULL);

-- -----------------------------------------------------------------------------
-- 6. FKs. Compostas (organizacao_id, x_id): pessoa, título, categoria, centro e conta prevista são
--    sempre da mesma empresa. Com centro_custo_id ou conta_prevista_id nulos, a FK não se aplica
--    (MATCH SIMPLE). criado_por aponta para usuarios (identidade global): no título intragrupo
--    (S9) o criador pode não ter vínculo com a empresa contraparte.
-- -----------------------------------------------------------------------------
ALTER TABLE "titulos" ADD CONSTRAINT "titulos_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulos" ADD CONSTRAINT "titulos_pessoa_fk" FOREIGN KEY ("organizacao_id", "pessoa_id") REFERENCES "pessoas"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulos" ADD CONSTRAINT "titulos_criado_por_fk" FOREIGN KEY ("criado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "parcelas" ADD CONSTRAINT "parcelas_titulo_fk" FOREIGN KEY ("organizacao_id", "titulo_id") REFERENCES "titulos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "parcelas" ADD CONSTRAINT "parcelas_conta_prevista_fk" FOREIGN KEY ("organizacao_id", "conta_prevista_id") REFERENCES "contas_financeiras"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulo_rateios" ADD CONSTRAINT "titulo_rateios_titulo_fk" FOREIGN KEY ("organizacao_id", "titulo_id") REFERENCES "titulos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulo_rateios" ADD CONSTRAINT "titulo_rateios_categoria_fk" FOREIGN KEY ("organizacao_id", "categoria_id") REFERENCES "categorias"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulo_rateios" ADD CONSTRAINT "titulo_rateios_centro_custo_fk" FOREIGN KEY ("organizacao_id", "centro_custo_id") REFERENCES "centros_custo"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 7. RLS (falha fechado; sem FORCE, como nas anteriores). Leitura: empresa do contexto, admin
--    (suporte) e sistema. Escrita: só a empresa do contexto ou o sistema, nunca em somente
--    leitura; a plataforma (admin) não grava título da empresa. Leitura consolidada do grupo e
--    escrita na empresa contraparte (intragrupo) entram na migration 11 (S9.1).
-- -----------------------------------------------------------------------------
ALTER TABLE titulos ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON titulos FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON titulos FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON titulos FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE parcelas ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON parcelas FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON parcelas FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON parcelas FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE titulo_rateios ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON titulo_rateios FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON titulo_rateios FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON titulo_rateios FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 8. GRANT do papel da aplicação: sem DELETE (RN-05: cancelar, nunca apagar); UPDATE só nas
--    colunas que mudam. Nunca: id, organizacao_id, created_at; no título, também tipo (pagar não
--    vira receber) e criado_por; na parcela e no rateio, também titulo_id.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT ON titulos, parcelas, titulo_rateios TO zflow_app;
GRANT UPDATE (pessoa_id, descricao, documento_numero, linha_digitavel, competencia, valor_total,
              status, aprovado_em, cancelado_motivo, versao, updated_at) ON titulos TO zflow_app;
GRANT UPDATE (numero, valor, vencimento, data_programada, conta_prevista_id, valor_baixado, status,
              multa_pct, juros_mes_pct, desconto_valor, desconto_ate, versao, updated_at)
  ON parcelas TO zflow_app;
GRANT UPDATE (categoria_id, centro_custo_id, valor, percentual, updated_at) ON titulo_rateios TO zflow_app;

COMMIT;
