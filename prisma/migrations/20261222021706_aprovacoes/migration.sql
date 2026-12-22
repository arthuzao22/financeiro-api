-- =============================================================================
-- ZFlow · migration 07 aprovacoes (S5.2, docs/04 P12; decisões D60, D61; RN-08 a RN-12)
-- 1. regras_aprovacao: quando o título a pagar precisa de aprovação (faixa de valor, categorias,
--    centros). Listas em uuid[]: vazia = qualquer (a empresa dos ids é conferida na 07b).
-- 2. regra_niveis: níveis 1..n, pessoas OU um papel, mínimo de aprovações. Sem UPDATE: editar a
--    regra troca os níveis inteiros (DELETE restrito), como titulo_rateios (D51 a).
-- 3. solicitacoes_aprovacao: um ciclo de aprovação do título (numero 1..n no título), com o retrato
--    da regra. Uma pendente por título. A dispensa no reenvio do rejeitado (D61 f) já nasce final,
--    sem regra, retrato nem nível.
-- 4. aprovacao_decisoes: uma por pessoa e solicitação; sem UPDATE, DELETE nem TRUNCATE.
-- 5. titulos.edicao_sensivel_por: quem fez a última edição sensível (D60 d); nula ao nascer.
-- RLS (o admin só lê; decisão só em nome do próprio usuário, nem o sistema decide: RN-11) e GRANT
-- por coluna. As proteções por gatilho vêm na 07b (aprovacoes_protecoes), no mesmo deploy.
--
-- Produção: tabelas novas e vazias. ADD COLUMN nula sem default não reescreve titulos, mas pega
-- ACCESS EXCLUSIVE nela até o COMMIT; a FK nova varre titulos uma vez (coluna toda nula) e pega
-- SHARE ROW EXCLUSIVE em usuarios, organizacoes e organizacao_usuarios. Sem backfill.
-- Rollback (como dono do schema; antes, o rollback da 07b):
--   DROP TABLE aprovacao_decisoes, solicitacoes_aprovacao, regra_niveis, regras_aprovacao;
--   ALTER TABLE titulos DROP COLUMN edicao_sensivel_por;
--   npx prisma migrate resolve --rolled-back 20261222021706_aprovacoes
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabelas e coluna (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação.
-- -----------------------------------------------------------------------------
ALTER TABLE "titulos" ADD COLUMN "edicao_sensivel_por" UUID;

CREATE TABLE "regras_aprovacao" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "prioridade" INTEGER NOT NULL DEFAULT 0,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "tipo_titulo" TEXT NOT NULL DEFAULT 'pagar',
    "valor_minimo" DECIMAL(15,2),
    "valor_maximo" DECIMAL(15,2),
    "categoria_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "centro_custo_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "regras_aprovacao_pkey" PRIMARY KEY ("id")
);

-- Sem versao nem updated_at: o nível faz parte da regra (trava otimista = versao da regra) e nunca
-- muda no lugar.
CREATE TABLE "regra_niveis" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "regra_id" UUID NOT NULL,
    "ordem" INTEGER NOT NULL,
    "aprovacoes_minimas" INTEGER NOT NULL,
    "aprovadores_usuario_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "aprovadores_papel" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "regra_niveis_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "solicitacoes_aprovacao" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "regra_id" UUID,
    "regra_snapshot" JSONB,
    "motivo" TEXT NOT NULL,
    "nivel_atual" INTEGER,
    "status" TEXT NOT NULL,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "solicitacoes_aprovacao_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "aprovacao_decisoes" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "solicitacao_id" UUID NOT NULL,
    "nivel" INTEGER NOT NULL,
    "usuario_id" UUID NOT NULL,
    "decisao" TEXT NOT NULL,
    "justificativa" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aprovacao_decisoes_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs (espelham montarRegra e Nivel, src/domain/aprovacoes). O Prisma não gera NOT NULL em
--    coluna lista: o CHECK garante.
-- -----------------------------------------------------------------------------
ALTER TABLE regras_aprovacao
  ADD CONSTRAINT regras_aprovacao_nome_ck CHECK (nome ~ '\S'),
  -- D61 a: só título a pagar tem alçada.
  ADD CONSTRAINT regras_aprovacao_tipo_titulo_ck CHECK (tipo_titulo = 'pagar'),
  ADD CONSTRAINT regras_aprovacao_valor_minimo_ck CHECK (valor_minimo IS NULL OR valor_minimo >= 0),
  ADD CONSTRAINT regras_aprovacao_valor_maximo_ck CHECK (valor_maximo IS NULL OR valor_maximo > 0),
  -- valor_minimo_maior_que_maximo
  ADD CONSTRAINT regras_aprovacao_faixa_ck
    CHECK (valor_minimo IS NULL OR valor_maximo IS NULL OR valor_minimo <= valor_maximo),
  ADD CONSTRAINT regras_aprovacao_listas_ck CHECK (
    categoria_ids IS NOT NULL AND array_position(categoria_ids, NULL) IS NULL
    AND centro_custo_ids IS NOT NULL AND array_position(centro_custo_ids, NULL) IS NULL),
  ADD CONSTRAINT regras_aprovacao_versao_ck CHECK (versao >= 1);

ALTER TABLE regra_niveis
  ADD CONSTRAINT regra_niveis_ordem_ck CHECK (ordem >= 1),
  -- minimo_invalido
  ADD CONSTRAINT regra_niveis_minimo_ck CHECK (aprovacoes_minimas >= 1),
  -- Espelha PAPEIS (src/domain/permissoes/catalogo.ts) e organizacao_usuarios_papel_ck.
  ADD CONSTRAINT regra_niveis_papel_ck CHECK (aprovadores_papel IS NULL
    OR aprovadores_papel IN ('admin_empresa', 'financeiro', 'aprovador', 'operador', 'leitura')),
  ADD CONSTRAINT regra_niveis_pessoas_ck CHECK (aprovadores_usuario_ids IS NOT NULL
    AND array_position(aprovadores_usuario_ids, NULL) IS NULL),
  -- pessoas_e_papel_juntos, nenhum_aprovador
  ADD CONSTRAINT regra_niveis_aprovadores_ck
    CHECK ((cardinality(aprovadores_usuario_ids) > 0) <> (aprovadores_papel IS NOT NULL)),
  -- minimo_maior_que_pessoas (pessoa_repetida: gatilho da 07b)
  ADD CONSTRAINT regra_niveis_minimo_pessoas_ck
    CHECK (aprovadores_papel IS NOT NULL OR aprovacoes_minimas <= cardinality(aprovadores_usuario_ids));

ALTER TABLE solicitacoes_aprovacao
  -- Espelha STATUS_DA_SOLICITACAO (src/domain/aprovacoes/solicitacao-aprovacao.maquina.ts).
  ADD CONSTRAINT solicitacoes_aprovacao_status_ck
    CHECK (status IN ('pendente', 'aprovada', 'rejeitada', 'cancelada', 'substituida', 'dispensada')),
  ADD CONSTRAINT solicitacoes_aprovacao_motivo_ck
    CHECK (motivo IN ('criacao', 'alteracao', 'reenvio', 'reaplicacao', 'excesso_na_baixa')),
  ADD CONSTRAINT solicitacoes_aprovacao_numero_ck CHECK (numero >= 1),
  -- Regra, retrato e nível andam juntos.
  ADD CONSTRAINT solicitacoes_aprovacao_regra_ck CHECK (
    (regra_id IS NULL) = (regra_snapshot IS NULL) AND (regra_id IS NULL) = (nivel_atual IS NULL)),
  -- O retrato é da regra citada.
  ADD CONSTRAINT solicitacoes_aprovacao_retrato_ck CHECK (regra_snapshot IS NULL
    OR (regra_snapshot ->> 'id') IS NOT DISTINCT FROM regra_id::text),
  -- D61 f: sem regra, só a dispensa registrada no reenvio do rejeitado.
  ADD CONSTRAINT solicitacoes_aprovacao_sem_regra_ck
    CHECK (regra_id IS NOT NULL OR (status = 'dispensada' AND motivo = 'reenvio')),
  ADD CONSTRAINT solicitacoes_aprovacao_nivel_ck CHECK (nivel_atual IS NULL OR nivel_atual >= 1),
  ADD CONSTRAINT solicitacoes_aprovacao_versao_ck CHECK (versao >= 1);

ALTER TABLE aprovacao_decisoes
  ADD CONSTRAINT aprovacao_decisoes_decisao_ck CHECK (decisao IN ('aprovar', 'rejeitar')),
  ADD CONSTRAINT aprovacao_decisoes_nivel_ck CHECK (nivel >= 1),
  -- RN-12: rejeitar exige justificativa.
  ADD CONSTRAINT aprovacao_decisoes_justificativa_ck CHECK (
    CASE WHEN justificativa IS NULL THEN decisao = 'aprovar' ELSE justificativa ~ '\S' END);

-- -----------------------------------------------------------------------------
-- 3. Índices.
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX "regras_aprovacao_organizacao_id_uk" ON "regras_aprovacao"("organizacao_id", "id");
-- Escolha da regra na criação e na edição do título.
CREATE INDEX "regras_aprovacao_ativas_ix" ON "regras_aprovacao"("organizacao_id", "prioridade") WHERE (ativo);
-- Uma linha por ordem; cobre a FK e a leitura dos níveis em ordem.
CREATE UNIQUE INDEX "regra_niveis_ordem_uk" ON "regra_niveis"("organizacao_id", "regra_id", "ordem");
CREATE UNIQUE INDEX "solicitacoes_aprovacao_organizacao_id_uk" ON "solicitacoes_aprovacao"("organizacao_id", "id");
-- A "última" solicitação é a de maior numero; cobre a FK para titulos e o histórico.
CREATE UNIQUE INDEX "solicitacoes_aprovacao_numero_uk" ON "solicitacoes_aprovacao"("organizacao_id", "titulo_id", "numero");
-- Uma pendente por título -> 23505 -> 409 estado_alterado.
CREATE UNIQUE INDEX "solicitacoes_aprovacao_pendente_uk" ON "solicitacoes_aprovacao"("organizacao_id", "titulo_id") WHERE (status = 'pendente'::text);
-- Central de aprovações (S5.5) e resumo diário (S5.6).
CREATE INDEX "solicitacoes_aprovacao_pendentes_ix" ON "solicitacoes_aprovacao"("organizacao_id", "created_at", "id") WHERE (status = 'pendente'::text);
-- RN-08: uma decisão por pessoa e solicitação -> 23505 -> 403 aprovador_ja_decidiu. Cobre a FK.
CREATE UNIQUE INDEX "aprovacao_decisoes_pessoa_uk" ON "aprovacao_decisoes"("organizacao_id", "solicitacao_id", "usuario_id");

-- -----------------------------------------------------------------------------
-- 4. FKs compostas (organizacao_id, x_id). Quem decide tem vínculo com a empresa. O editor sensível
--    aponta para usuarios, como criado_por (o intragrupo da S9 pode vir de quem não tem vínculo).
-- -----------------------------------------------------------------------------
ALTER TABLE "titulos" ADD CONSTRAINT "titulos_edicao_sensivel_por_fk" FOREIGN KEY ("edicao_sensivel_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "regras_aprovacao" ADD CONSTRAINT "regras_aprovacao_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "regra_niveis" ADD CONSTRAINT "regra_niveis_regra_fk" FOREIGN KEY ("organizacao_id", "regra_id") REFERENCES "regras_aprovacao"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "solicitacoes_aprovacao" ADD CONSTRAINT "solicitacoes_aprovacao_titulo_fk" FOREIGN KEY ("organizacao_id", "titulo_id") REFERENCES "titulos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "solicitacoes_aprovacao" ADD CONSTRAINT "solicitacoes_aprovacao_regra_fk" FOREIGN KEY ("organizacao_id", "regra_id") REFERENCES "regras_aprovacao"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "aprovacao_decisoes" ADD CONSTRAINT "aprovacao_decisoes_solicitacao_fk" FOREIGN KEY ("organizacao_id", "solicitacao_id") REFERENCES "solicitacoes_aprovacao"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "aprovacao_decisoes" ADD CONSTRAINT "aprovacao_decisoes_vinculo_fk" FOREIGN KEY ("organizacao_id", "usuario_id") REFERENCES "organizacao_usuarios"("organizacao_id", "usuario_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 5. Decisão é imutável (função da 01 fundacao): sem UPDATE, DELETE nem TRUNCATE.
-- -----------------------------------------------------------------------------
CREATE TRIGGER aprovacao_decisoes_imutavel BEFORE UPDATE OR DELETE ON aprovacao_decisoes
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER aprovacao_decisoes_sem_truncate BEFORE TRUNCATE ON aprovacao_decisoes
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- -----------------------------------------------------------------------------
-- 6. RLS (falha fechado; sem FORCE). Leitura: empresa, admin (suporte) e sistema. Escrita: empresa ou
--    sistema, nunca em somente leitura. Decisão: só a empresa e só em nome do usuário do contexto.
-- -----------------------------------------------------------------------------
ALTER TABLE regras_aprovacao ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON regras_aprovacao FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON regras_aprovacao FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON regras_aprovacao FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE regra_niveis ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON regra_niveis FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON regra_niveis FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY apagar ON regra_niveis FOR DELETE
  USING ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE solicitacoes_aprovacao ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON solicitacoes_aprovacao FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON solicitacoes_aprovacao FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON solicitacoes_aprovacao FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE aprovacao_decisoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON aprovacao_decisoes FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON aprovacao_decisoes FOR INSERT
  WITH CHECK (organizacao_id = app_org() AND usuario_id = app_usuario()
              AND NOT app_sistema() AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 7. GRANT: UPDATE só nas colunas que mudam; DELETE só nos níveis (a 07b exige que a regra termine a
--    transação com níveis 1..n).
-- -----------------------------------------------------------------------------
GRANT UPDATE (edicao_sensivel_por) ON titulos TO zflow_app;
GRANT SELECT, INSERT ON regras_aprovacao, regra_niveis, solicitacoes_aprovacao, aprovacao_decisoes
  TO zflow_app;
GRANT UPDATE (nome, prioridade, ativo, valor_minimo, valor_maximo, categoria_ids, centro_custo_ids,
              versao, updated_at) ON regras_aprovacao TO zflow_app;
GRANT DELETE ON regra_niveis TO zflow_app;
GRANT UPDATE (nivel_atual, status, versao, updated_at) ON solicitacoes_aprovacao TO zflow_app;

COMMIT;
