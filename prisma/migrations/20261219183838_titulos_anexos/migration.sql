-- =============================================================================
-- ZFlow · migration titulos_anexos (S4.8, docs/04 P11; decisão D58; RN-05)
-- 1. titulo_anexos: arquivo ligado ao título com tipo (nf, boleto, comprovante, outro). Nada é
--    apagado: desvincular grava desvinculado_em + desvinculado_por (juntos, uma vez só). O mesmo
--    arquivo só uma vez entre os anexos ativos do título (único parcial); revínculo depois de
--    desvincular é linha nova.
-- 2. notas_fiscais: uma nota por título (único), substituível por UPDATE com versao própria;
--    número e código de verificação não vazios; link só http(s); PDF e XML opcionais.
-- FKs compostas (organizacao_id, x_id) para título e arquivos: nada de outra empresa (23503).
-- RLS (o admin só lê; vinculado_por / registrada_por / desvinculado_por = usuário do contexto, outro
-- só pelo sistema), GRANT sem DELETE e UPDATE só nas colunas que mudam. Gatilhos (42501, para
-- todos, inclusive sistema e dono): anexo nasce vinculado, só o desvínculo muda e uma vez só;
-- título cancelado não aceita anexo nem nota (INSERT ou UPDATE).
--
-- Fora do banco (service, na mesma transação, depois de travar o título FOR NO KEY UPDATE):
-- categoria do arquivo (anexo_titulo / nota_fiscal), confirmado_em e formato (PDF / XML); teto de
-- 50 anexos ativos; versão da nota (409); data de emissão até hoje no fuso da empresa.
--
-- Produção: as duas tabelas são novas (vazias). As FKs pegam SHARE ROW EXCLUSIVE em titulos,
-- arquivos e usuarios por instantes (sem varrer: as tabelas novas estão vazias); leituras seguem,
-- escritas nessas tabelas esperam o COMMIT da migration. Sem backfill.
-- Rollback (como dono do schema, só se nada depender delas):
--   DROP TABLE notas_fiscais, titulo_anexos;   -- leva políticas, gatilhos, índices e FKs
--   DROP FUNCTION titulo_anexos_proteger(), notas_fiscais_proteger(), titulo_esta_cancelado(uuid, uuid);
--   npx prisma migrate resolve --rolled-back 20261219183838_titulos_anexos
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação. created_at é o
--    "vinculado em" do anexo e o "registrada em" da nota. Anexo sem versao: a linha só muda uma
--    vez (desvínculo), protegida pelo gatilho; a nota tem versao própria (trava otimista do PUT).
-- -----------------------------------------------------------------------------
CREATE TABLE "titulo_anexos" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "arquivo_id" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "vinculado_por" UUID NOT NULL,
    "desvinculado_em" TIMESTAMPTZ(6),
    "desvinculado_por" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "titulo_anexos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "notas_fiscais" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "numero" TEXT NOT NULL,
    "emitida_em" DATE NOT NULL,
    "codigo_verificacao" TEXT,
    "link" TEXT,
    "pdf_arquivo_id" UUID,
    "xml_arquivo_id" UUID,
    "registrada_por" UUID NOT NULL,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notas_fiscais_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs. Textos obrigatórios com ~ '\S' (só espaço ou tab é recusado). Tamanhos (30, 60, 500)
--    ficam no validador da API.
-- -----------------------------------------------------------------------------
ALTER TABLE titulo_anexos
  -- Espelha TIPOS_DE_ANEXO (src/domain/titulos).
  ADD CONSTRAINT titulo_anexos_tipo_ck CHECK (tipo IN ('nf', 'boleto', 'comprovante', 'outro')),
  -- Desvínculo: quando e quem andam juntos.
  ADD CONSTRAINT titulo_anexos_desvinculo_ck
    CHECK ((desvinculado_em IS NULL) = (desvinculado_por IS NULL));

ALTER TABLE notas_fiscais
  ADD CONSTRAINT notas_fiscais_numero_ck CHECK (numero ~ '\S'),
  ADD CONSTRAINT notas_fiscais_codigo_verificacao_ck
    CHECK (codigo_verificacao IS NULL OR codigo_verificacao ~ '\S'),
  -- Só http ou https (nada de javascript:, data:, file:).
  ADD CONSTRAINT notas_fiscais_link_ck CHECK (link IS NULL OR link ~ '^https?://'),
  ADD CONSTRAINT notas_fiscais_versao_ck CHECK (versao >= 1);

-- -----------------------------------------------------------------------------
-- 3. Índices.
-- -----------------------------------------------------------------------------
-- Anexos do título (FK para titulos e leitura por created_at no GET /titulos/:id).
CREATE INDEX "titulo_anexos_titulo_ix" ON "titulo_anexos"("organizacao_id", "titulo_id", "created_at");
-- Onde o arquivo está anexado (FK para arquivos; varredura de órfãos, P-28).
CREATE INDEX "titulo_anexos_arquivo_ix" ON "titulo_anexos"("organizacao_id", "arquivo_id");
-- O mesmo arquivo uma vez só entre os anexos ativos do título -> 23505 titulo_anexos_ativo_uk ->
-- 409 anexo_ja_vinculado. Depois de desvincular, o arquivo pode voltar (linha nova).
CREATE UNIQUE INDEX "titulo_anexos_ativo_uk" ON "titulo_anexos"("organizacao_id", "titulo_id", "arquivo_id") WHERE (desvinculado_em IS NULL);
-- Uma nota por título -> 23505 notas_fiscais_titulo_uk -> 409 estado_alterado (corrida de dois
-- PUT sem versão). Cobre a FK para titulos e a leitura pelo título.
CREATE UNIQUE INDEX "notas_fiscais_titulo_uk" ON "notas_fiscais"("organizacao_id", "titulo_id");

-- -----------------------------------------------------------------------------
-- 4. FKs. Compostas (organizacao_id, x_id): título e arquivos sempre da mesma empresa. Com
--    pdf_arquivo_id ou xml_arquivo_id nulos, a FK não se aplica (MATCH SIMPLE). Os usuários
--    apontam para usuarios (identidade global), como titulos.criado_por.
-- -----------------------------------------------------------------------------
ALTER TABLE "titulo_anexos" ADD CONSTRAINT "titulo_anexos_titulo_fk" FOREIGN KEY ("organizacao_id", "titulo_id") REFERENCES "titulos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulo_anexos" ADD CONSTRAINT "titulo_anexos_arquivo_fk" FOREIGN KEY ("organizacao_id", "arquivo_id") REFERENCES "arquivos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulo_anexos" ADD CONSTRAINT "titulo_anexos_vinculado_por_fk" FOREIGN KEY ("vinculado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "titulo_anexos" ADD CONSTRAINT "titulo_anexos_desvinculado_por_fk" FOREIGN KEY ("desvinculado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "notas_fiscais" ADD CONSTRAINT "notas_fiscais_titulo_fk" FOREIGN KEY ("organizacao_id", "titulo_id") REFERENCES "titulos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "notas_fiscais" ADD CONSTRAINT "notas_fiscais_pdf_arquivo_fk" FOREIGN KEY ("organizacao_id", "pdf_arquivo_id") REFERENCES "arquivos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "notas_fiscais" ADD CONSTRAINT "notas_fiscais_xml_arquivo_fk" FOREIGN KEY ("organizacao_id", "xml_arquivo_id") REFERENCES "arquivos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "notas_fiscais" ADD CONSTRAINT "notas_fiscais_registrada_por_fk" FOREIGN KEY ("registrada_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 5. Gatilhos (SECURITY DEFINER, search_path fixo; 42501 com mensagem fixa, para todos).
-- -----------------------------------------------------------------------------
-- 5a. O título está cancelado? Lê titulos sem o RLS (o gatilho já recebeu a linha da empresa; o
--     resultado é só sim ou não). Concorrência: o service trava o título (FOR NO KEY UPDATE) antes
--     de anexar ou registrar a nota, e o cancelamento trava o mesmo título; aqui é a rede de
--     segurança, que vê o estado já confirmado.
CREATE FUNCTION titulo_esta_cancelado(p_org uuid, p_titulo uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1
                   FROM titulos t
                  WHERE t.organizacao_id = p_org
                    AND t.id = p_titulo
                    AND t.status = 'cancelado')
$$;

-- 5b. Anexo: nasce vinculado; depois, só o desvínculo (desvinculado_em, desvinculado_por,
--     updated_at) muda, uma vez só; nada muda em título cancelado (anexar nem desvincular).
CREATE FUNCTION titulo_anexos_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.desvinculado_em IS NOT NULL OR NEW.desvinculado_por IS NOT NULL THEN
      RAISE EXCEPTION 'titulo_anexos: anexo nasce vinculado' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF OLD.desvinculado_em IS NOT NULL THEN
      RAISE EXCEPTION 'titulo_anexos: anexo desvinculado não muda' USING ERRCODE = '42501';
    END IF;
    IF (NEW.id, NEW.organizacao_id, NEW.titulo_id, NEW.arquivo_id, NEW.tipo, NEW.vinculado_por,
        NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.organizacao_id, OLD.titulo_id, OLD.arquivo_id, OLD.tipo, OLD.vinculado_por,
        OLD.created_at) THEN
      RAISE EXCEPTION 'titulo_anexos: só o desvínculo muda' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF titulo_esta_cancelado(NEW.organizacao_id, NEW.titulo_id) THEN
    RAISE EXCEPTION 'titulo_anexos: título cancelado não aceita anexo' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER titulo_anexos_proteger BEFORE INSERT OR UPDATE ON titulo_anexos
  FOR EACH ROW EXECUTE FUNCTION titulo_anexos_proteger();

-- 5c. Nota: não troca de título nem de empresa; nada muda em título cancelado.
CREATE FUNCTION notas_fiscais_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.id, NEW.organizacao_id, NEW.titulo_id, NEW.created_at)
         IS DISTINCT FROM (OLD.id, OLD.organizacao_id, OLD.titulo_id, OLD.created_at) THEN
    RAISE EXCEPTION 'notas_fiscais: a nota não muda de título' USING ERRCODE = '42501';
  END IF;
  IF titulo_esta_cancelado(NEW.organizacao_id, NEW.titulo_id) THEN
    RAISE EXCEPTION 'notas_fiscais: título cancelado não aceita nota fiscal' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER notas_fiscais_proteger BEFORE INSERT OR UPDATE ON notas_fiscais
  FOR EACH ROW EXECUTE FUNCTION notas_fiscais_proteger();

-- -----------------------------------------------------------------------------
-- 6. RLS (falha fechado; sem FORCE, como nas anteriores). Leitura: empresa do contexto, admin
--    (suporte) e sistema. Escrita: só a empresa do contexto ou o sistema, nunca em somente
--    leitura; a plataforma (admin) não grava. Quem vincula, desvincula ou registra é o usuário do
--    contexto; outro usuário só pelo sistema (worker). Leitura consolidada do grupo: migration 11.
-- -----------------------------------------------------------------------------
ALTER TABLE titulo_anexos ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON titulo_anexos FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON titulo_anexos FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (vinculado_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());
CREATE POLICY alterar ON titulo_anexos FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (desvinculado_por IS NULL OR desvinculado_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());

ALTER TABLE notas_fiscais ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON notas_fiscais FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON notas_fiscais FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (registrada_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());
CREATE POLICY alterar ON notas_fiscais FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (registrada_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 7. GRANT do papel da aplicação: sem DELETE (nada é apagado; P-40 decide remover NF lançada por
--    engano); UPDATE só nas colunas que mudam. Nunca: id, organizacao_id, titulo_id, created_at;
--    no anexo, também arquivo_id, tipo e vinculado_por.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT ON titulo_anexos, notas_fiscais TO zflow_app;
GRANT UPDATE (desvinculado_em, desvinculado_por, updated_at) ON titulo_anexos TO zflow_app;
GRANT UPDATE (numero, emitida_em, codigo_verificacao, link, pdf_arquivo_id, xml_arquivo_id,
              registrada_por, versao, updated_at) ON notas_fiscais TO zflow_app;

-- -----------------------------------------------------------------------------
-- 8. Ninguém chama as funções direto: os gatilhos rodam como o dono (SECURITY DEFINER).
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION titulo_esta_cancelado(uuid, uuid), titulo_anexos_proteger(),
  notas_fiscais_proteger() FROM PUBLIC;

COMMIT;
