-- =============================================================================
-- ZFlow · migration 03 plataforma_planos (S2.1, docs/04 P08; decisão D33)
-- planos, plano_modulos, assinaturas_plataforma (titular empresa OU grupo, D16), faturas_plataforma
-- (+ sequência do número), notificacoes e arquivos (iguais ao ZGo). Catálogo dos 13 códigos de
-- módulo no banco (modulos_do_catalogo); exclusion constraints de vigência por titular
-- (btree_gist); RLS de todas; GRANTs sem DELETE (salvo plano_modulos, só para a plataforma).
-- A RN-23 (empresa coberta por exatamente uma assinatura: a do grupo ou a própria) e a P-16 ficam
-- fora do banco: o titular é outro, a exclusion constraint não alcança (S2.2/S2.6).
--
-- Produção: só cria objetos novos (tabelas vazias) e a extensão btree_gist; nenhuma tabela
-- existente é alterada (as FKs novas só pegam SHARE ROW EXCLUSIVE rápido nas referenciadas). Sem
-- backfill.
-- Rollback (como dono do schema, só se nada depender dela):
--   DROP TABLE faturas_plataforma, assinaturas_plataforma, plano_modulos, planos, notificacoes,
--     arquivos;   -- leva políticas, índices, constraints e FKs
--   DROP SEQUENCE faturas_plataforma_numero_seq;
--   DROP FUNCTION modulos_do_catalogo(), app_grupo_da_org();
--   (btree_gist pode ficar; DROP EXTENSION btree_gist só se nada mais a usar)
--   npx prisma migrate resolve --rolled-back 20261215002124_plataforma_planos
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- btree_gist: o "=" de uuid dentro de um índice GiST (exclusion constraint de vigência, item 3).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Catálogo dos códigos de módulo (D33; docs/01 §4). Fonte única dos CHECKs de plano_modulos e de
-- assinaturas_plataforma.modulos_extra. IMMUTABLE porque é usada em CHECK: mudar a lista é uma
-- migration nova (CREATE OR REPLACE); remover um código não revalida as linhas antigas, então
-- remova só depois de limpar os dados. Quais módulos são sempre ativos ou só da plataforma é
-- regra da aplicação (S2.2/S2.3), não do banco.
CREATE FUNCTION modulos_do_catalogo() RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY['nucleo', 'contas_a_pagar', 'contas_a_receber', 'bancario', 'fluxo_de_caixa', 'dre',
               'grupos', 'aprovacoes', 'relatorios', 'auditoria', 'fiscal', 'assinaturas',
               'cobranca']::text[]
$$;

-- -----------------------------------------------------------------------------
-- 1. Tabelas, índices e FKs (gerados pelo Prisma a partir do schema.prisma)
-- -----------------------------------------------------------------------------

-- CreateTable
CREATE TABLE "planos" (
    "id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "mensalidade" DECIMAL(15,2) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "planos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plano_modulos" (
    "plano_id" UUID NOT NULL,
    "modulo" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plano_modulos_pkey" PRIMARY KEY ("plano_id","modulo")
);

-- CreateTable
CREATE TABLE "assinaturas_plataforma" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID,
    "grupo_id" UUID,
    "plano_id" UUID NOT NULL,
    "mensalidade" DECIMAL(15,2) NOT NULL,
    "modulos_extra" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "vigente_de" DATE NOT NULL,
    "vigente_ate" DATE,
    "dia_vencimento" SMALLINT NOT NULL DEFAULT 10,
    "observacoes" TEXT,
    "criada_por" UUID NOT NULL,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assinaturas_plataforma_pkey" PRIMARY KEY ("id")
);

-- Numeração das faturas (P-1, P-2, ...), como no ZGo. Sem lacunas não é garantido (rollback consome).
CREATE SEQUENCE faturas_plataforma_numero_seq;

-- CreateTable
CREATE TABLE "faturas_plataforma" (
    "id" UUID NOT NULL,
    "numero" TEXT NOT NULL DEFAULT ('P-'::text || nextval('faturas_plataforma_numero_seq'::regclass)),
    "organizacao_id" UUID,
    "grupo_id" UUID,
    "competencia" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'emitida',
    "total" DECIMAL(15,2) NOT NULL,
    "itens" JSONB NOT NULL DEFAULT '[]',
    "vencimento" DATE NOT NULL,
    "paga_em" TIMESTAMPTZ(6),
    "cancelada_em" TIMESTAMPTZ(6),
    "motivo_cancelamento" TEXT,
    "gerada_por" UUID,
    "nf_numero" TEXT,
    "nf_emitida_em" DATE,
    "nf_codigo_verificacao" TEXT,
    "nf_link" TEXT,
    "nf_pdf_arquivo_id" UUID,
    "nf_xml_arquivo_id" UUID,
    "nf_registrada_em" TIMESTAMPTZ(6),
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "faturas_plataforma_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notificacoes" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID,
    "usuario_id" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "corpo" TEXT,
    "dados" JSONB NOT NULL DEFAULT '{}',
    "lida_em" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notificacoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "arquivos" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "chave_storage" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "tamanho_bytes" BIGINT NOT NULL,
    "sha256" TEXT,
    "categoria" TEXT NOT NULL,
    "enviado_por" UUID,
    "confirmado_em" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "arquivos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "planos_codigo_uk" ON "planos"("codigo");

-- CreateIndex
CREATE INDEX "assinaturas_plataforma_org_ix" ON "assinaturas_plataforma"("organizacao_id", "vigente_de" DESC) WHERE (organizacao_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "assinaturas_plataforma_grupo_ix" ON "assinaturas_plataforma"("grupo_id", "vigente_de" DESC) WHERE (grupo_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "assinaturas_plataforma_plano_ix" ON "assinaturas_plataforma"("plano_id");

-- CreateIndex
CREATE UNIQUE INDEX "faturas_plataforma_numero_uk" ON "faturas_plataforma"("numero");

-- CreateIndex
CREATE INDEX "faturas_plataforma_org_ix" ON "faturas_plataforma"("organizacao_id", "competencia" DESC) WHERE (organizacao_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "faturas_plataforma_grupo_ix" ON "faturas_plataforma"("grupo_id", "competencia" DESC) WHERE (grupo_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "faturas_plataforma_status_ix" ON "faturas_plataforma"("status", "vencimento");

-- CreateIndex
CREATE UNIQUE INDEX "faturas_plataforma_org_competencia_uk" ON "faturas_plataforma"("organizacao_id", "competencia") WHERE ((organizacao_id IS NOT NULL) AND (status <> 'cancelada'::text));

-- CreateIndex
CREATE UNIQUE INDEX "faturas_plataforma_grupo_competencia_uk" ON "faturas_plataforma"("grupo_id", "competencia") WHERE ((grupo_id IS NOT NULL) AND (status <> 'cancelada'::text));

-- CreateIndex
CREATE INDEX "notificacoes_usuario_ix" ON "notificacoes"("usuario_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notificacoes_nao_lidas_ix" ON "notificacoes"("usuario_id", "created_at" DESC) WHERE (lida_em IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "arquivos_chave_storage_uk" ON "arquivos"("chave_storage");

-- CreateIndex
CREATE UNIQUE INDEX "arquivos_organizacao_id_uk" ON "arquivos"("organizacao_id", "id");

-- AddForeignKey
ALTER TABLE "plano_modulos" ADD CONSTRAINT "plano_modulos_plano_fk" FOREIGN KEY ("plano_id") REFERENCES "planos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assinaturas_plataforma" ADD CONSTRAINT "assinaturas_plataforma_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assinaturas_plataforma" ADD CONSTRAINT "assinaturas_plataforma_grupo_fk" FOREIGN KEY ("grupo_id") REFERENCES "grupos_economicos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assinaturas_plataforma" ADD CONSTRAINT "assinaturas_plataforma_plano_fk" FOREIGN KEY ("plano_id") REFERENCES "planos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assinaturas_plataforma" ADD CONSTRAINT "assinaturas_plataforma_criada_por_fk" FOREIGN KEY ("criada_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "faturas_plataforma" ADD CONSTRAINT "faturas_plataforma_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "faturas_plataforma" ADD CONSTRAINT "faturas_plataforma_grupo_fk" FOREIGN KEY ("grupo_id") REFERENCES "grupos_economicos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "faturas_plataforma" ADD CONSTRAINT "faturas_plataforma_gerada_por_fk" FOREIGN KEY ("gerada_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "faturas_plataforma" ADD CONSTRAINT "faturas_plataforma_nf_pdf_fk" FOREIGN KEY ("nf_pdf_arquivo_id") REFERENCES "arquivos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "faturas_plataforma" ADD CONSTRAINT "faturas_plataforma_nf_xml_fk" FOREIGN KEY ("nf_xml_arquivo_id") REFERENCES "arquivos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_usuario_fk" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_vinculo_fk" FOREIGN KEY ("organizacao_id", "usuario_id") REFERENCES "organizacao_usuarios"("organizacao_id", "usuario_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "arquivos" ADD CONSTRAINT "arquivos_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "arquivos" ADD CONSTRAINT "arquivos_enviado_por_fk" FOREIGN KEY ("enviado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 2. CHECKs: titular, vigência, valores (dinheiro >= 0), estados e catálogo de módulos.
-- -----------------------------------------------------------------------------
ALTER TABLE planos
  ADD CONSTRAINT planos_codigo_ck CHECK (btrim(codigo) <> ''),
  ADD CONSTRAINT planos_nome_ck CHECK (btrim(nome) <> ''),
  ADD CONSTRAINT planos_mensalidade_ck CHECK (mensalidade >= 0),
  ADD CONSTRAINT planos_versao_ck CHECK (versao >= 1);

ALTER TABLE plano_modulos
  ADD CONSTRAINT plano_modulos_modulo_ck CHECK (modulo = ANY (modulos_do_catalogo()));

-- D16: titular é a empresa OU o grupo, exatamente um. modulos_extra: nunca nulo (o Prisma gera a
-- coluna sem NOT NULL; o default '{}' cobre a inserção) e só códigos do catálogo.
ALTER TABLE assinaturas_plataforma
  ADD CONSTRAINT assinaturas_plataforma_titular_ck CHECK ((organizacao_id IS NULL) <> (grupo_id IS NULL)),
  ADD CONSTRAINT assinaturas_plataforma_mensalidade_ck CHECK (mensalidade >= 0),
  ADD CONSTRAINT assinaturas_plataforma_modulos_extra_ck
    CHECK (modulos_extra IS NOT NULL AND modulos_extra <@ modulos_do_catalogo()),
  ADD CONSTRAINT assinaturas_plataforma_vigencia_ck CHECK (vigente_ate IS NULL OR vigente_ate >= vigente_de),
  ADD CONSTRAINT assinaturas_plataforma_dia_vencimento_ck CHECK (dia_vencimento BETWEEN 1 AND 28),
  ADD CONSTRAINT assinaturas_plataforma_versao_ck CHECK (versao >= 1);

-- Estados como no ZGo (emitida, paga, vencida, cancelada). Fora do TABELAS_COM_ESTADO (titular
-- pode ser grupo, sem organizacao_id). NF: sem número, nenhum outro campo da nota (ZGo).
ALTER TABLE faturas_plataforma
  ADD CONSTRAINT faturas_plataforma_titular_ck CHECK ((organizacao_id IS NULL) <> (grupo_id IS NULL)),
  ADD CONSTRAINT faturas_plataforma_status_ck CHECK (status IN ('emitida', 'paga', 'vencida', 'cancelada')),
  ADD CONSTRAINT faturas_plataforma_competencia_ck CHECK (extract(day FROM competencia) = 1),
  ADD CONSTRAINT faturas_plataforma_total_ck CHECK (total >= 0),
  ADD CONSTRAINT faturas_plataforma_paga_ck CHECK (status <> 'paga' OR paga_em IS NOT NULL),
  ADD CONSTRAINT faturas_plataforma_cancelada_ck CHECK (status <> 'cancelada' OR cancelada_em IS NOT NULL),
  ADD CONSTRAINT faturas_plataforma_nota_fiscal_ck CHECK (
    (nf_numero IS NULL) = (nf_emitida_em IS NULL)
    AND (nf_numero IS NULL) = (nf_registrada_em IS NULL)
    AND (nf_numero IS NOT NULL OR (nf_codigo_verificacao IS NULL AND nf_link IS NULL
         AND nf_pdf_arquivo_id IS NULL AND nf_xml_arquivo_id IS NULL))),
  ADD CONSTRAINT faturas_plataforma_versao_ck CHECK (versao >= 1);

-- Categorias derivadas dos usos do docs/02 §4.2: anexos de título e de baixa, extrato importado,
-- exportação de relatório, nota fiscal (NF de título e de fatura da plataforma) e outro.
ALTER TABLE arquivos
  ADD CONSTRAINT arquivos_tamanho_ck CHECK (tamanho_bytes > 0),
  ADD CONSTRAINT arquivos_categoria_ck
    CHECK (categoria IN ('anexo_titulo', 'anexo_baixa', 'extrato', 'exportacao', 'nota_fiscal', 'outro'));

ALTER TABLE notificacoes
  ADD CONSTRAINT notificacoes_titulo_ck CHECK (btrim(titulo) <> '');

-- -----------------------------------------------------------------------------
-- 3. Exclusion constraints (D16): duas vigências do MESMO titular nunca se sobrepõem. Vigência
--    inclusiva nas duas pontas ('[]'); vigente_ate nulo = sem fim. Uma por tipo de titular.
-- -----------------------------------------------------------------------------
ALTER TABLE assinaturas_plataforma
  ADD CONSTRAINT assinaturas_plataforma_vigencia_org_ex
    EXCLUDE USING gist (organizacao_id WITH =, daterange(vigente_de, vigente_ate, '[]') WITH &&)
    WHERE (organizacao_id IS NOT NULL),
  ADD CONSTRAINT assinaturas_plataforma_vigencia_grupo_ex
    EXCLUDE USING gist (grupo_id WITH =, daterange(vigente_de, vigente_ate, '[]') WITH &&)
    WHERE (grupo_id IS NOT NULL);

-- -----------------------------------------------------------------------------
-- 4. Função de contexto: o grupo ATIVO da empresa do contexto (leitura da assinatura do grupo
--    pela empresa membro). SECURITY DEFINER porque grupos_economicos só é visível ao gestor.
--    Sem app_org(), nula (falha fechado).
-- -----------------------------------------------------------------------------
CREATE FUNCTION app_grupo_da_org() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT o.grupo_id
    FROM organizacoes o
    JOIN grupos_economicos g ON g.id = o.grupo_id
   WHERE o.id = app_org()
     AND g.status = 'ativo'
$$;

REVOKE EXECUTE ON FUNCTION app_grupo_da_org(), modulos_do_catalogo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_grupo_da_org(), modulos_do_catalogo() TO zflow_app;

-- -----------------------------------------------------------------------------
-- 5. RLS (falha fechado; sem FORCE, como nas anteriores). Toda política lista app_admin() e
--    app_sistema() explicitamente. Escrita na plataforma: só admin e sistema.
-- -----------------------------------------------------------------------------

-- planos e plano_modulos: qualquer contexto autenticado lê (a S2.2 resolve os módulos da empresa);
-- só a plataforma grava. plano_modulos aceita DELETE (tirar um módulo do plano), só da plataforma.
ALTER TABLE planos ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON planos FOR SELECT
  USING (app_usuario() IS NOT NULL OR app_org() IS NOT NULL OR app_admin() OR app_sistema());
CREATE POLICY gravar ON planos FOR INSERT WITH CHECK (app_admin() OR app_sistema());
CREATE POLICY alterar ON planos FOR UPDATE
  USING (app_admin() OR app_sistema()) WITH CHECK (app_admin() OR app_sistema());

ALTER TABLE plano_modulos ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON plano_modulos FOR SELECT
  USING (app_usuario() IS NOT NULL OR app_org() IS NOT NULL OR app_admin() OR app_sistema());
CREATE POLICY gravar ON plano_modulos FOR INSERT WITH CHECK (app_admin() OR app_sistema());
CREATE POLICY apagar ON plano_modulos FOR DELETE USING (app_admin() OR app_sistema());

-- assinaturas_plataforma: a empresa lê a própria e a do grupo ATIVO dela (GET /organizacao/
-- assinatura, S2.6); o gestor ativo lê as do grupo do contexto (comGrupo); admin e sistema.
ALTER TABLE assinaturas_plataforma ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON assinaturas_plataforma FOR SELECT
  USING (organizacao_id = app_org()
         OR grupo_id = app_grupo_da_org()
         OR (grupo_id = app_grupo() AND app_usuario_no_grupo())
         OR app_admin() OR app_sistema());
CREATE POLICY gravar ON assinaturas_plataforma FOR INSERT WITH CHECK (app_admin() OR app_sistema());
CREATE POLICY alterar ON assinaturas_plataforma FOR UPDATE
  USING (app_admin() OR app_sistema()) WITH CHECK (app_admin() OR app_sistema());

-- faturas_plataforma: a empresa lê as próprias; as do grupo, só o gestor ativo do grupo do
-- contexto (a empresa membro NÃO vê a fatura do grupo); admin e sistema.
ALTER TABLE faturas_plataforma ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON faturas_plataforma FOR SELECT
  USING (organizacao_id = app_org()
         OR (grupo_id = app_grupo() AND app_usuario_no_grupo())
         OR app_admin() OR app_sistema());
CREATE POLICY gravar ON faturas_plataforma FOR INSERT WITH CHECK (app_admin() OR app_sistema());
CREATE POLICY alterar ON faturas_plataforma FOR UPDATE
  USING (app_admin() OR app_sistema()) WITH CHECK (app_admin() OR app_sistema());

-- notificacoes: o destinatário lê as dele, sem empresa ou da empresa do contexto (outra empresa
-- do mesmo usuário fica de fora); admin e sistema. Só o worker cria (outbox, S2.8). O usuário só
-- marca como lida (GRANT por coluna, item 6).
ALTER TABLE notificacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON notificacoes FOR SELECT
  USING ((usuario_id = app_usuario() AND (organizacao_id IS NULL OR organizacao_id = app_org()))
         OR app_admin() OR app_sistema());
CREATE POLICY gravar ON notificacoes FOR INSERT WITH CHECK (app_sistema());
CREATE POLICY alterar ON notificacoes FOR UPDATE
  USING ((usuario_id = app_usuario() AND (organizacao_id IS NULL OR organizacao_id = app_org()))
         OR app_admin() OR app_sistema())
  WITH CHECK ((usuario_id = app_usuario() AND (organizacao_id IS NULL OR organizacao_id = app_org()))
              OR app_admin() OR app_sistema());

-- arquivos: tabela de empresa (padrão docs/02 §5.2). Grava a própria empresa (em nome do usuário
-- do contexto), o admin (NF da fatura da plataforma vai para a empresa cobrada) e o sistema;
-- nunca em somente leitura.
ALTER TABLE arquivos ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON arquivos FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON arquivos FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema())
              AND (enviado_por IS NULL OR enviado_por = app_usuario() OR app_admin() OR app_sistema())
              AND NOT app_somente_leitura());
CREATE POLICY alterar ON arquivos FOR UPDATE
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 6. GRANTs do papel da aplicação: explícitos, UPDATE só nas colunas que mudam, sem DELETE
--    (salvo plano_modulos). Titular, criador e chave do arquivo nunca mudam.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT ON planos TO zflow_app;
GRANT UPDATE (nome, mensalidade, ativo, versao, updated_at) ON planos TO zflow_app;

GRANT SELECT, INSERT, DELETE ON plano_modulos TO zflow_app;

GRANT SELECT, INSERT ON assinaturas_plataforma TO zflow_app;
GRANT UPDATE (plano_id, mensalidade, modulos_extra, vigente_ate, dia_vencimento, observacoes, versao,
              updated_at) ON assinaturas_plataforma TO zflow_app;

GRANT SELECT, INSERT ON faturas_plataforma TO zflow_app;
GRANT UPDATE (status, total, itens, vencimento, paga_em, cancelada_em, motivo_cancelamento, nf_numero,
              nf_emitida_em, nf_codigo_verificacao, nf_link, nf_pdf_arquivo_id, nf_xml_arquivo_id,
              nf_registrada_em, versao, updated_at) ON faturas_plataforma TO zflow_app;
-- O default do número chama nextval: precisa de USAGE na sequência.
GRANT USAGE ON SEQUENCE faturas_plataforma_numero_seq TO zflow_app;

GRANT SELECT, INSERT ON notificacoes TO zflow_app;
GRANT UPDATE (lida_em) ON notificacoes TO zflow_app;

GRANT SELECT, INSERT ON arquivos TO zflow_app;
GRANT UPDATE (sha256, confirmado_em) ON arquivos TO zflow_app;

COMMIT;
