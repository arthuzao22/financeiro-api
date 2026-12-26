-- =============================================================================
-- ZFlow · migration 09 extratos (S7.2a, docs/04 P14; RN-07c; D97, D98, D100)
-- O extrato do banco, do arquivo enviado às linhas confirmadas. A conciliação entra na 09b.
--   1. mapeamentos_csv (como ler o CSV, por conta ou para todas), importacoes_extrato (um arquivo numa conta),
--      importacao_linhas (a prévia) e extrato_linhas (o que foi confirmado);
--   2. uma importação aberta (processando ou pronta) por conta;
--   3. todo UPDATE da importação é uma transição: processando -> pronta | falhou | descartada | expirada;
--      pronta -> confirmada | descartada | expirada; confirmada -> desfeita. As datas são do banco;
--   4. a prévia só recebe linha com a importação processando, e não muda;
--   5. o extrato só recebe linha na transação que confirma a importação, igual à da prévia. Só INSERT;
--   6. desfazer (D97) anula todas as linhas aqui mesmo: a aplicação não tem UPDATE em extrato_linhas. A linha
--      anulada fica no histórico e sai dos únicos, então o arquivo pode ser importado de novo;
--   7. conta com extrato não anulado não muda corte nem tipo (contas_financeiras_saldo). O saldo inicial
--      segue livre enquanto não há movimentação.
-- 42501 = recusa de regra; 23514 = conteúdo inválido; 23503 = FK; 23505 = repetido (importação aberta, FITID,
-- impressão digital).
--
-- Descrição: NOT NULL e aceita '' (o banco pode não informar). Erros da leitura: só linha, posicao, codigo e
-- campo, até 20 e 4 KB; o CHECK confere chave, tipo e formato do valor, para o conteúdo do arquivo não entrar
-- por ali. Códigos de falha e avisos ficam no domínio: aqui só o formato.
-- Conta divergente (D98): sem conta_divergente_aceita a confirmação é recusada. Quem aceitou e quando são
-- confirmada_por e confirmada_em, porque o aceite é parte da confirmação.
--
-- "Só linha de importação confirmada" é um gatilho por COMANDO: uma junção para o INSERT inteiro, não uma
-- consulta por linha. Confirme com um INSERT ... SELECT só. Ele compara confirmada_em com now(), o início da
-- transação: nem importação confirmada antes recebe linha nova.
--
-- Para a 09b: toda anulação passa por extrato_linhas_anuladas(), gatilho por comando com as linhas anuladas
-- na tabela de transição "depois". Recrie-a com mais uma conferência: item de conciliação ativo -> 42501.
-- Desfazer trava a conta (FOR UPDATE) antes; conciliar tem de travar a mesma linha.
--
-- Possível duplicada só entra no extrato com justificativa_duplicadas (RN-17), uma por importação.
--
-- Trava: confirmar e desfazer travam a conta com FOR UPDATE até o COMMIT. Tem de ser essa: a FK de quem abre
-- outra importação pede KEY SHARE, que não espera FOR NO KEY UPDATE. O service trava a conta antes de tocar na
-- importação (ordem global: conta -> importação).
-- Fora do banco (service): categoria do arquivo, contadores, levar todas as novas e conferir versao.
--
-- Produção: tabelas novas e vazias, sem backfill. As FKs pegam SHARE ROW EXCLUSIVE em organizacoes, usuarios,
-- contas_financeiras e arquivos (ler segue, gravar espera) até o COMMIT, por instantes. Trava ocupada por
-- mais de 400 ms: a migration desiste (55P03) e nada muda; marque com
-- npx prisma migrate resolve --rolled-back 20261227100000_extratos e rode de novo.
-- Compatível com a API anterior: ela não conhece as tabelas, e sem extrato a conta se comporta como antes.
-- Rollback (como dono do schema, junto com a API anterior; perde importações e extratos):
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';
--   recriar contas_financeiras_saldo() com CREATE OR REPLACE e o texto da 20261223165123_livro_movimentacoes;
--   DROP TABLE extrato_linhas, importacao_linhas, importacoes_extrato, mapeamentos_csv;
--   DROP FUNCTION importacoes_extrato_abrir(), importacoes_extrato_transicao(),
--     importacoes_extrato_desfazer(), importacao_linhas_conferir(), extrato_linhas_conferir(),
--     extrato_linhas_proteger(), extrato_linhas_anuladas();
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261227100000_extratos';
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação; o de extrato_linhas é o
--    mesmo da linha da prévia.
-- -----------------------------------------------------------------------------
CREATE TABLE "mapeamentos_csv" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "conta_id" UUID,
    "nome" CITEXT NOT NULL,
    "config" JSONB NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mapeamentos_csv_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "importacoes_extrato" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "conta_id" UUID NOT NULL,
    "arquivo_id" UUID NOT NULL,
    "formato" TEXT NOT NULL,
    "mapeamento" JSONB,
    "status" TEXT NOT NULL DEFAULT 'processando',
    "falha_codigo" TEXT,
    "falha_erros" JSONB,
    "conta_situacao" TEXT,
    "contas_do_arquivo" JSONB,
    "conta_divergente_aceita" BOOLEAN NOT NULL DEFAULT false,
    "saldo_informado" DECIMAL(15,2),
    "data_saldo_informado" DATE,
    "avisos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "novas" INTEGER NOT NULL DEFAULT 0,
    "ja_importadas" INTEGER NOT NULL DEFAULT 0,
    "possiveis_duplicadas" INTEGER NOT NULL DEFAULT 0,
    "ignoradas" INTEGER NOT NULL DEFAULT 0,
    "pendentes" INTEGER NOT NULL DEFAULT 0,
    "expira_em" TIMESTAMPTZ(6) NOT NULL DEFAULT (now() + '7 days'::interval),
    "criada_por" UUID NOT NULL,
    "confirmada_por" UUID,
    "confirmada_em" TIMESTAMPTZ(6),
    "justificativa_duplicadas" TEXT,
    "desfeita_por" UUID,
    "desfeita_em" TIMESTAMPTZ(6),
    "justificativa_desfazer" TEXT,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "importacoes_extrato_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "importacao_linhas" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "importacao_id" UUID NOT NULL,
    "posicao" INTEGER NOT NULL,
    "situacao" TEXT NOT NULL,
    "motivo" TEXT,
    "data" DATE,
    "valor" DECIMAL(15,2),
    "descricao" TEXT NOT NULL,
    "documento" TEXT,
    "fitid" TEXT,
    "impressao_digital" TEXT,
    "ocorrencia" INTEGER,
    "avisos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "importacao_linhas_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "extrato_linhas" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "conta_id" UUID NOT NULL,
    "importacao_id" UUID NOT NULL,
    "posicao" INTEGER NOT NULL,
    "data" DATE NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "descricao" TEXT NOT NULL,
    "documento" TEXT,
    "fitid" TEXT,
    "impressao_digital" TEXT NOT NULL,
    "ocorrencia" INTEGER NOT NULL,
    "anulada_em" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extrato_linhas_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs: tudo o que se decide olhando só a linha.
-- -----------------------------------------------------------------------------
ALTER TABLE mapeamentos_csv
  ADD CONSTRAINT mapeamentos_csv_nome_ck CHECK (nome::text ~ '\S' AND char_length(nome::text) <= 100),
  ADD CONSTRAINT mapeamentos_csv_config_ck
    CHECK (jsonb_typeof(config) = 'object' AND octet_length(config::text) <= 16384),
  ADD CONSTRAINT mapeamentos_csv_versao_ck CHECK (versao >= 1);

ALTER TABLE importacoes_extrato
  ADD CONSTRAINT importacoes_extrato_formato_ck CHECK (formato IN ('ofx', 'csv')),
  ADD CONSTRAINT importacoes_extrato_mapeamento_ck CHECK (
        (formato = 'csv') = (mapeamento IS NOT NULL)
    AND (mapeamento IS NULL
         OR (jsonb_typeof(mapeamento) = 'object' AND octet_length(mapeamento::text) <= 16384))),
  ADD CONSTRAINT importacoes_extrato_status_ck CHECK (status IN
    ('processando', 'pronta', 'falhou', 'confirmada', 'descartada', 'expirada', 'desfeita')),
  -- Os códigos vivem no domínio (CodigoDeRecusa e as falhas do processamento).
  ADD CONSTRAINT importacoes_extrato_falha_ck CHECK (
        (status = 'falhou') = (falha_codigo IS NOT NULL)
    AND (falha_codigo IS NULL OR falha_codigo ~ '^[a-z][a-z0-9_]{0,59}$')),
  -- D100: MAXIMO_DE_ERROS (limites-da-leitura.ts). Só ErroDeLinha: lugar em número inteiro (até
  -- 7 dígitos, mais que as linhas de 5 MB) e código em formato de código, nunca o conteúdo do arquivo. strict:
  -- no modo lax, uma lista passaria pelo conteúdo dela.
  ADD CONSTRAINT importacoes_extrato_falha_erros_ck CHECK (
    CASE WHEN falha_erros IS NULL THEN true
         WHEN status <> 'falhou' OR jsonb_typeof(falha_erros) <> 'array' THEN false
         WHEN jsonb_path_exists(falha_erros, 'strict $[*] ? (@.type() != "object")') THEN false
         ELSE jsonb_array_length(falha_erros) <= 20
              AND octet_length(falha_erros::text) <= 4096
              AND NOT jsonb_path_exists(falha_erros,
                'strict $[*].keyvalue() ? (!(
                   ((@.key == "linha" || @.key == "posicao") && @.value.type() == "number"
                     && @.value >= 1 && @.value <= 9999999 && @.value.floor() == @.value)
                   || ((@.key == "codigo" || @.key == "campo") && @.value.type() == "string"
                     && @.value like_regex "^[a-z][a-z0-9_]{0,59}$")))')
    END),
  -- Espelha SituacaoDaConta (conta-do-arquivo.ts).
  ADD CONSTRAINT importacoes_extrato_conta_situacao_ck
    CHECK (conta_situacao IN ('confere', 'diverge', 'nao_informada')),
  ADD CONSTRAINT importacoes_extrato_contas_do_arquivo_ck CHECK (contas_do_arquivo IS NULL
    OR (jsonb_typeof(contas_do_arquivo) = 'object' AND octet_length(contas_do_arquivo::text) <= 8192)),
  ADD CONSTRAINT importacoes_extrato_saldo_ck
    CHECK ((saldo_informado IS NULL) = (data_saldo_informado IS NULL)),
  -- Cada aviso é um código (AvisoDoArquivo), sem nulos.
  ADD CONSTRAINT importacoes_extrato_avisos_ck CHECK (cardinality(avisos) <= 20
    AND NOT jsonb_path_exists(to_jsonb(avisos),
      'strict $[*] ? (!(@.type() == "string" && @ like_regex "^[a-z][a-z0-9_]{0,59}$"))')),
  ADD CONSTRAINT importacoes_extrato_contadores_ck
    CHECK (novas >= 0 AND ja_importadas >= 0 AND possiveis_duplicadas >= 0 AND ignoradas >= 0
           AND pendentes >= 0),
  -- O resultado da leitura só existe depois dela.
  ADD CONSTRAINT importacoes_extrato_leitura_ck CHECK (
    CASE WHEN status IN ('processando', 'falhou')
           THEN num_nonnulls(conta_situacao, contas_do_arquivo, saldo_informado) = 0
                AND cardinality(avisos) = 0
                AND (novas, ja_importadas, possiveis_duplicadas, ignoradas, pendentes) = (0, 0, 0, 0, 0)
         WHEN status IN ('pronta', 'confirmada', 'desfeita') THEN conta_situacao IS NOT NULL
         ELSE true END),
  ADD CONSTRAINT importacoes_extrato_expira_em_ck CHECK (expira_em > created_at),
  ADD CONSTRAINT importacoes_extrato_confirmada_ck CHECK (num_nonnulls(confirmada_por, confirmada_em)
    = CASE WHEN status IN ('confirmada', 'desfeita') THEN 2 ELSE 0 END),
  -- D98: conta divergente só se confirma com o aceite; e aceite só existe nela.
  ADD CONSTRAINT importacoes_extrato_conta_divergente_ck CHECK (conta_divergente_aceita
    = (status IN ('confirmada', 'desfeita') AND conta_situacao IS NOT DISTINCT FROM 'diverge')),
  ADD CONSTRAINT importacoes_extrato_desfeita_ck CHECK (
        num_nonnulls(desfeita_por, desfeita_em, justificativa_desfazer)
          = CASE WHEN status = 'desfeita' THEN 3 ELSE 0 END
    AND (justificativa_desfazer IS NULL
         OR (char_length(justificativa_desfazer) <= 500
             AND char_length(regexp_replace(justificativa_desfazer, '^\s+|\s+$', '', 'g')) >= 10))),
  -- RN-17: de 10 a 500 caracteres. Antes da confirmação não existe.
  ADD CONSTRAINT importacoes_extrato_justificativa_duplicadas_ck CHECK (justificativa_duplicadas IS NULL
    OR (status IN ('confirmada', 'desfeita')
        AND char_length(justificativa_duplicadas) <= 500
        AND char_length(regexp_replace(justificativa_duplicadas, '^\s+|\s+$', '', 'g')) >= 10)),
  ADD CONSTRAINT importacoes_extrato_versao_ck CHECK (versao >= 1);

ALTER TABLE importacao_linhas
  ADD CONSTRAINT importacao_linhas_posicao_ck CHECK (posicao >= 1),
  ADD CONSTRAINT importacao_linhas_situacao_ck
    CHECK (situacao IN ('nova', 'ja_importada', 'possivel_duplicada', 'ignorada')),
  -- Ignorada: MotivoDeIgnorada (leitor-de-extrato.ts). Possível duplicada: código livre do classificador.
  ADD CONSTRAINT importacao_linhas_motivo_ck CHECK (
    CASE situacao
      WHEN 'ignorada' THEN motivo IS NOT NULL AND motivo IN
        ('antes_do_corte', 'data_futura', 'linha_de_saldo', 'sem_lancamento', 'valor_zero')
      WHEN 'possivel_duplicada' THEN motivo IS NULL OR motivo ~ '^[a-z][a-z0-9_]{0,59}$'
      ELSE motivo IS NULL END),
  -- A ignorada não tem identidade; as outras têm tudo o que o extrato exige.
  ADD CONSTRAINT importacao_linhas_conteudo_ck CHECK (
    CASE WHEN situacao = 'ignorada' THEN num_nonnulls(fitid, impressao_digital, ocorrencia) = 0
         ELSE num_nonnulls(data, valor, impressao_digital, ocorrencia) = 4 AND valor <> 0 END),
  ADD CONSTRAINT importacao_linhas_descricao_ck CHECK (char_length(descricao) <= 500),
  ADD CONSTRAINT importacao_linhas_documento_ck CHECK (char_length(documento) BETWEEN 1 AND 2000),
  ADD CONSTRAINT importacao_linhas_fitid_ck CHECK (char_length(fitid) BETWEEN 1 AND 255),
  ADD CONSTRAINT importacao_linhas_impressao_ck CHECK (impressao_digital ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT importacao_linhas_ocorrencia_ck CHECK (ocorrencia >= 1),
  -- AvisoDoLancamento.
  ADD CONSTRAINT importacao_linhas_avisos_ck CHECK (cardinality(avisos) <= 5
    AND NOT jsonb_path_exists(to_jsonb(avisos),
      'strict $[*] ? (!(@.type() == "string" && @ like_regex "^[a-z][a-z0-9_]{0,59}$"))'));

-- Os outros CHECKs da linha já valeram na prévia, e extrato_linhas_conferir exige que seja igual a ela.
ALTER TABLE extrato_linhas
  ADD CONSTRAINT extrato_linhas_valor_ck CHECK (valor <> 0);

-- -----------------------------------------------------------------------------
-- 3. Índices. Os únicos de extrato_linhas valem só entre as não anuladas: desfazer libera a reimportação.
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX "mapeamentos_csv_organizacao_id_uk" ON "mapeamentos_csv"("organizacao_id", "id");
CREATE UNIQUE INDEX "mapeamentos_csv_nome_uk" ON "mapeamentos_csv"("organizacao_id", "conta_id", "nome") NULLS NOT DISTINCT WHERE (ativo);
CREATE INDEX "importacoes_extrato_arquivo_ix" ON "importacoes_extrato"("organizacao_id", "arquivo_id");
CREATE UNIQUE INDEX "importacoes_extrato_organizacao_id_uk" ON "importacoes_extrato"("organizacao_id", "id");
CREATE UNIQUE INDEX "importacoes_extrato_conta_uk" ON "importacoes_extrato"("organizacao_id", "conta_id", "id");
CREATE UNIQUE INDEX "importacoes_extrato_aberta_uk" ON "importacoes_extrato"("organizacao_id", "conta_id") WHERE (status = ANY (ARRAY['processando'::text, 'pronta'::text]));
CREATE UNIQUE INDEX "importacao_linhas_posicao_uk" ON "importacao_linhas"("organizacao_id", "importacao_id", "posicao");
CREATE UNIQUE INDEX "importacao_linhas_importacao_uk" ON "importacao_linhas"("organizacao_id", "importacao_id", "id");
CREATE INDEX "extrato_linhas_conta_ix" ON "extrato_linhas"("organizacao_id", "conta_id", "data", "id") WHERE (anulada_em IS NULL);
CREATE INDEX "extrato_linhas_importacao_ix" ON "extrato_linhas"("organizacao_id", "importacao_id", "posicao");
CREATE UNIQUE INDEX "extrato_linhas_organizacao_id_uk" ON "extrato_linhas"("organizacao_id", "id");
CREATE UNIQUE INDEX "extrato_linhas_fitid_uk" ON "extrato_linhas"("organizacao_id", "conta_id", "fitid") WHERE ((fitid IS NOT NULL) AND (anulada_em IS NULL));
CREATE UNIQUE INDEX "extrato_linhas_impressao_uk" ON "extrato_linhas"("organizacao_id", "conta_id", "impressao_digital", "ocorrencia") WHERE (anulada_em IS NULL);

-- -----------------------------------------------------------------------------
-- 4. FKs compostas (organizacao_id, x_id): nada liga linhas de empresas diferentes. A linha do extrato é da
--    conta da importação e existe na prévia dela.
-- -----------------------------------------------------------------------------
ALTER TABLE "mapeamentos_csv" ADD CONSTRAINT "mapeamentos_csv_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "mapeamentos_csv" ADD CONSTRAINT "mapeamentos_csv_conta_fk" FOREIGN KEY ("organizacao_id", "conta_id") REFERENCES "contas_financeiras"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "importacoes_extrato" ADD CONSTRAINT "importacoes_extrato_conta_fk" FOREIGN KEY ("organizacao_id", "conta_id") REFERENCES "contas_financeiras"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "importacoes_extrato" ADD CONSTRAINT "importacoes_extrato_arquivo_fk" FOREIGN KEY ("organizacao_id", "arquivo_id") REFERENCES "arquivos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "importacoes_extrato" ADD CONSTRAINT "importacoes_extrato_criada_por_fk" FOREIGN KEY ("criada_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "importacoes_extrato" ADD CONSTRAINT "importacoes_extrato_confirmada_por_fk" FOREIGN KEY ("confirmada_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "importacoes_extrato" ADD CONSTRAINT "importacoes_extrato_desfeita_por_fk" FOREIGN KEY ("desfeita_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "importacao_linhas" ADD CONSTRAINT "importacao_linhas_importacao_fk" FOREIGN KEY ("organizacao_id", "importacao_id") REFERENCES "importacoes_extrato"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "extrato_linhas" ADD CONSTRAINT "extrato_linhas_importacao_fk" FOREIGN KEY ("organizacao_id", "conta_id", "importacao_id") REFERENCES "importacoes_extrato"("organizacao_id", "conta_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "extrato_linhas" ADD CONSTRAINT "extrato_linhas_previa_fk" FOREIGN KEY ("organizacao_id", "importacao_id", "id") REFERENCES "importacao_linhas"("organizacao_id", "importacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 5. RLS (falha fechado). Lê a empresa, o admin (suporte) e o sistema; grava a empresa ou o sistema, nunca em
--    somente leitura. criada_por é o usuário da sessão; outro, só o sistema. Sem política de UPDATE nas
--    linhas nem de DELETE em nenhuma.
-- -----------------------------------------------------------------------------
ALTER TABLE mapeamentos_csv ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON mapeamentos_csv FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON mapeamentos_csv FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON mapeamentos_csv FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE importacoes_extrato ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON importacoes_extrato FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON importacoes_extrato FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (criada_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());
CREATE POLICY alterar ON importacoes_extrato FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE importacao_linhas ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON importacao_linhas FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON importacao_linhas FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE extrato_linhas ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON extrato_linhas FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON extrato_linhas FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 6. GRANT por coluna nas quatro, sem DELETE. Coluna nova precisa de GRANT próprio. Fora do INSERT: created_at
--    e, na importação, as outras datas do banco e o que só uma transição grava (as contagens, os avisos e o
--    aceite entram porque o Prisma envia o valor padrão deles; os CHECKs não aceitam outro). updated_at: em
--    mapeamentos_csv é da aplicação, como nos cadastros; na importação o executor de transições o envia, e
--    o gatilho o troca pelo now() do banco.
-- -----------------------------------------------------------------------------
GRANT SELECT ON mapeamentos_csv, importacoes_extrato, importacao_linhas, extrato_linhas TO zflow_app;
GRANT INSERT (id, organizacao_id, conta_id, nome, config, ativo, versao, updated_at)
  ON mapeamentos_csv TO zflow_app;
GRANT UPDATE (nome, config, ativo, versao, updated_at) ON mapeamentos_csv TO zflow_app;
GRANT INSERT (id, organizacao_id, conta_id, arquivo_id, formato, mapeamento, status, conta_divergente_aceita,
              avisos, novas, ja_importadas, possiveis_duplicadas, ignoradas, pendentes, criada_por, versao)
  ON importacoes_extrato TO zflow_app;
GRANT UPDATE (status, falha_codigo, falha_erros, conta_situacao, contas_do_arquivo, conta_divergente_aceita,
              saldo_informado, data_saldo_informado, avisos, novas, ja_importadas, possiveis_duplicadas,
              ignoradas, pendentes, confirmada_por, justificativa_duplicadas, desfeita_por,
              justificativa_desfazer, versao, updated_at)
  ON importacoes_extrato TO zflow_app;
GRANT INSERT (id, organizacao_id, importacao_id, posicao, situacao, motivo, data, valor, descricao, documento,
              fitid, impressao_digital, ocorrencia, avisos)
  ON importacao_linhas TO zflow_app;
GRANT INSERT (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao, documento, fitid,
              impressao_digital, ocorrencia)
  ON extrato_linhas TO zflow_app;

-- -----------------------------------------------------------------------------
-- 7. Imutabilidade, com o gatilho genérico da fundação: vale também para o dono. TRUNCATE em nenhuma.
-- -----------------------------------------------------------------------------
CREATE TRIGGER mapeamentos_csv_sem_truncate BEFORE TRUNCATE ON mapeamentos_csv
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER importacoes_extrato_sem_delete BEFORE DELETE ON importacoes_extrato
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER importacoes_extrato_sem_truncate BEFORE TRUNCATE ON importacoes_extrato
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER importacao_linhas_imutavel BEFORE UPDATE OR DELETE ON importacao_linhas
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER importacao_linhas_sem_truncate BEFORE TRUNCATE ON importacao_linhas
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER extrato_linhas_sem_delete BEFORE DELETE ON extrato_linhas
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER extrato_linhas_sem_truncate BEFORE TRUNCATE ON extrato_linhas
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- -----------------------------------------------------------------------------
-- 8. A importação nasce processando, em conta ativa que não é caixa (docs/01 §5.3). AFTER: roda depois do RLS
--    e da FK, e não responde nada sobre conta de outra empresa.
-- -----------------------------------------------------------------------------
CREATE FUNCTION importacoes_extrato_abrir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status <> 'processando' THEN
    RAISE EXCEPTION 'importacoes_extrato: a importação nasce processando' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM contas_financeiras c
                  WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.conta_id
                    AND c.ativo AND c.tipo <> 'caixa') THEN
    RAISE EXCEPTION 'importacoes_extrato: conta inativa ou caixa não importa extrato' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER importacoes_extrato_abrir AFTER INSERT ON importacoes_extrato
  FOR EACH ROW EXECUTE FUNCTION importacoes_extrato_abrir();

-- -----------------------------------------------------------------------------
-- 9. Todo UPDATE é uma transição, e cada campo só muda na sua: o resultado da leitura ao sair de processando;
--    a confirmação e o aceite ao confirmar; o desfazer ao desfazer (os CHECKs dizem quando são exigidos).
--    Confirmar e desfazer travam a conta: contas_financeiras_saldo, que espera a trava, vê o extrato novo, e
--    quem abre outra importação espera na FK (por isso FOR UPDATE, que barra também KEY SHARE).
--    Desfazer com outra importação aberta é recusado: a prévia dela foi classificada contando estas linhas,
--    e as "já importadas" se perderiam.
-- -----------------------------------------------------------------------------
CREATE FUNCTION importacoes_extrato_transicao() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta record;
BEGIN
  IF (NEW.id, NEW.organizacao_id, NEW.conta_id, NEW.arquivo_id, NEW.formato, NEW.mapeamento, NEW.expira_em,
      NEW.criada_por, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organizacao_id, OLD.conta_id, OLD.arquivo_id, OLD.formato, OLD.mapeamento, OLD.expira_em,
      OLD.criada_por, OLD.created_at) THEN
    RAISE EXCEPTION 'importacoes_extrato: a origem da importação não muda' USING ERRCODE = '42501';
  END IF;
  IF (OLD.status, NEW.status) NOT IN (
       ('processando', 'pronta'), ('processando', 'falhou'), ('processando', 'descartada'),
       ('processando', 'expirada'), ('pronta', 'confirmada'), ('pronta', 'descartada'),
       ('pronta', 'expirada'), ('confirmada', 'desfeita')) THEN
    RAISE EXCEPTION 'importacoes_extrato: transição de % para % não existe', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'processando'
     AND (NEW.conta_situacao, NEW.contas_do_arquivo, NEW.saldo_informado, NEW.data_saldo_informado, NEW.avisos,
          NEW.novas, NEW.ja_importadas, NEW.possiveis_duplicadas, NEW.ignoradas, NEW.pendentes)
         IS DISTINCT FROM
         (OLD.conta_situacao, OLD.contas_do_arquivo, OLD.saldo_informado, OLD.data_saldo_informado, OLD.avisos,
          OLD.novas, OLD.ja_importadas, OLD.possiveis_duplicadas, OLD.ignoradas, OLD.pendentes) THEN
    RAISE EXCEPTION 'importacoes_extrato: o resultado da leitura não muda' USING ERRCODE = '42501';
  END IF;

  NEW.confirmada_em := OLD.confirmada_em;
  NEW.desfeita_em := NULL;
  NEW.updated_at := now();

  IF NEW.status IN ('confirmada', 'desfeita') THEN
    SELECT c.ativo, c.tipo INTO v_conta
      FROM contas_financeiras c
     WHERE c.organizacao_id = OLD.organizacao_id AND c.id = OLD.conta_id
       FOR UPDATE;
  END IF;

  IF NEW.status = 'expirada' AND OLD.expira_em > now() THEN
    RAISE EXCEPTION 'importacoes_extrato: a importação ainda não venceu' USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'confirmada' THEN
    IF OLD.expira_em <= now() THEN
      RAISE EXCEPTION 'importacoes_extrato: importação vencida não se confirma' USING ERRCODE = '42501';
    END IF;
    IF v_conta.ativo IS NOT TRUE OR v_conta.tipo = 'caixa' THEN
      RAISE EXCEPTION 'importacoes_extrato: conta inativa ou caixa não importa extrato'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.confirmada_por IS DISTINCT FROM app_usuario() AND NOT app_sistema() THEN
      RAISE EXCEPTION 'importacoes_extrato: quem confirma é o usuário da sessão' USING ERRCODE = '42501';
    END IF;
    NEW.confirmada_em := now();
  END IF;

  IF NEW.status = 'desfeita' THEN
    IF (NEW.confirmada_por, NEW.justificativa_duplicadas)
       IS DISTINCT FROM (OLD.confirmada_por, OLD.justificativa_duplicadas) THEN
      RAISE EXCEPTION 'importacoes_extrato: a confirmação não muda' USING ERRCODE = '42501';
    END IF;
    IF NEW.desfeita_por IS DISTINCT FROM app_usuario() AND NOT app_sistema() THEN
      RAISE EXCEPTION 'importacoes_extrato: quem desfaz é o usuário da sessão' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM importacoes_extrato i
                WHERE i.organizacao_id = OLD.organizacao_id AND i.conta_id = OLD.conta_id
                  AND i.status IN ('processando', 'pronta')) THEN
      RAISE EXCEPTION 'importacoes_extrato: há importação aberta na conta; descarte-a antes de desfazer'
        USING ERRCODE = '42501';
    END IF;
    NEW.desfeita_em := now();
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER importacoes_extrato_transicao BEFORE UPDATE ON importacoes_extrato
  FOR EACH ROW EXECUTE FUNCTION importacoes_extrato_transicao();

-- -----------------------------------------------------------------------------
-- 10. Desfazer anula todas as linhas, com a data da importação. Roda como o dono: a aplicação não anula linha.
-- -----------------------------------------------------------------------------
CREATE FUNCTION importacoes_extrato_desfazer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE extrato_linhas e SET anulada_em = NEW.desfeita_em
   WHERE e.organizacao_id = NEW.organizacao_id AND e.importacao_id = NEW.id;
  RETURN NULL;
END$$;

CREATE TRIGGER importacoes_extrato_desfazer AFTER UPDATE ON importacoes_extrato
  FOR EACH ROW WHEN (NEW.status = 'desfeita')
  EXECUTE FUNCTION importacoes_extrato_desfazer();

-- -----------------------------------------------------------------------------
-- 11. A prévia só recebe linha com a importação processando. A trava impede que ela seja descartada no meio.
--     Por comando: "novas" traz todas as linhas do INSERT.
-- -----------------------------------------------------------------------------
CREATE FUNCTION importacao_linhas_conferir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM importacoes_extrato i
    WHERE (i.organizacao_id, i.id) IN (SELECT DISTINCT n.organizacao_id, n.importacao_id FROM novas n)
    ORDER BY i.id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM (SELECT DISTINCT n.organizacao_id, n.importacao_id FROM novas n) d
               JOIN importacoes_extrato i ON i.organizacao_id = d.organizacao_id AND i.id = d.importacao_id
              WHERE i.status <> 'processando') THEN
    RAISE EXCEPTION 'importacao_linhas: só a importação em processamento recebe linhas'
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER importacao_linhas_conferir AFTER INSERT ON importacao_linhas
  REFERENCING NEW TABLE AS novas
  FOR EACH STATEMENT EXECUTE FUNCTION importacao_linhas_conferir();

-- -----------------------------------------------------------------------------
-- 12. O extrato só recebe linha da importação confirmada nesta transação (que já travou a conta), igual à da
--     prévia, nova ou possível duplicada, e a partir do corte da conta (que pode ter mudado com a prévia
--     aberta). A possível duplicada exige a justificativa da importação (RN-17). O FITID pode virar nulo: é a
--     linha aceita apesar de repetir o de outra.
-- -----------------------------------------------------------------------------
CREATE FUNCTION extrato_linhas_conferir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_sem_justificativa uuid[];
  v_falta_justificativa boolean;
  v_diferente boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM (SELECT DISTINCT n.organizacao_id, n.importacao_id FROM novas n) d
               JOIN importacoes_extrato i ON i.organizacao_id = d.organizacao_id AND i.id = d.importacao_id
              WHERE i.status <> 'confirmada' OR i.confirmada_em <> now()) THEN
    RAISE EXCEPTION 'extrato_linhas: a linha entra só na transação que confirma a importação'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM (SELECT n.organizacao_id, n.conta_id, min(n.data) AS primeira
                              FROM novas n GROUP BY n.organizacao_id, n.conta_id) d
               JOIN contas_financeiras c ON c.organizacao_id = d.organizacao_id AND c.id = d.conta_id
              WHERE d.primeira < c.data_saldo_inicial) THEN
    RAISE EXCEPTION 'extrato_linhas: há linha anterior ao saldo inicial da conta' USING ERRCODE = '23514';
  END IF;
  SELECT array_agg(i.id) INTO v_sem_justificativa
    FROM (SELECT DISTINCT n.organizacao_id, n.importacao_id FROM novas n) d
    JOIN importacoes_extrato i ON i.organizacao_id = d.organizacao_id AND i.id = d.importacao_id
   WHERE i.justificativa_duplicadas IS NULL;
  -- EXECUTE (texto fixo) para planejar a cada comando, com o número real de linhas: o plano guardado de uma
  -- importação pequena leva muitos segundos com 10.000. Pela mesma razão a prévia é achada só pela chave
  -- primária, e a justificativa é lida antes, à parte.
  EXECUTE $consulta$
    SELECT bool_or(l.situacao = 'possivel_duplicada' AND n.importacao_id = ANY ($1)),
           bool_or(l.situacao NOT IN ('nova', 'possivel_duplicada')
                   OR (n.organizacao_id, n.importacao_id, n.posicao, n.data, n.valor, n.descricao, n.documento,
                       n.impressao_digital, n.ocorrencia)
                      IS DISTINCT FROM
                      (l.organizacao_id, l.importacao_id, l.posicao, l.data, l.valor, l.descricao, l.documento,
                       l.impressao_digital, l.ocorrencia)
                   OR (n.fitid IS NOT NULL AND n.fitid IS DISTINCT FROM l.fitid)
                   OR n.anulada_em IS NOT NULL)
      FROM novas n JOIN importacao_linhas l ON l.id = n.id
  $consulta$ INTO v_falta_justificativa, v_diferente USING v_sem_justificativa;
  IF v_falta_justificativa THEN
    RAISE EXCEPTION 'extrato_linhas: possível duplicada só entra com justificativa' USING ERRCODE = '42501';
  END IF;
  IF v_diferente THEN
    RAISE EXCEPTION 'extrato_linhas: a linha não é a que a prévia mostrou' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER extrato_linhas_conferir AFTER INSERT ON extrato_linhas
  REFERENCING NEW TABLE AS novas
  FOR EACH STATEMENT EXECUTE FUNCTION extrato_linhas_conferir();

-- -----------------------------------------------------------------------------
-- 13. No extrato só muda anulada_em, uma vez (por linha), e só junto com a importação desfeita (por comando).
--     extrato_linhas_anuladas é o ponto de extensão da 09b (ver o cabeçalho).
-- -----------------------------------------------------------------------------
CREATE FUNCTION extrato_linhas_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_linha extrato_linhas%ROWTYPE := NEW;
BEGIN
  v_linha.anulada_em := NULL;
  IF OLD.anulada_em IS NOT NULL OR NEW.anulada_em IS NULL OR v_linha IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'extrato_linhas: a linha do extrato não muda' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER extrato_linhas_proteger BEFORE UPDATE ON extrato_linhas
  FOR EACH ROW EXECUTE FUNCTION extrato_linhas_proteger();

CREATE FUNCTION extrato_linhas_anuladas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM (SELECT DISTINCT n.organizacao_id, n.importacao_id, n.anulada_em FROM depois n) d
               JOIN importacoes_extrato i ON i.organizacao_id = d.organizacao_id AND i.id = d.importacao_id
              WHERE i.desfeita_em IS DISTINCT FROM d.anulada_em) THEN
    RAISE EXCEPTION 'extrato_linhas: a linha só se anula ao desfazer a importação' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER extrato_linhas_anuladas AFTER UPDATE ON extrato_linhas
  REFERENCING NEW TABLE AS depois
  FOR EACH STATEMENT EXECUTE FUNCTION extrato_linhas_anuladas();

-- -----------------------------------------------------------------------------
-- 14. contas_financeiras_saldo: o texto da 08 mais o extrato no corte e no tipo. A mensagem é a mesma. O
--     CREATE OR REPLACE mantém o dono, o gatilho e o REVOKE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION contas_financeiras_saldo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.saldo_atual := NEW.saldo_inicial;
    RETURN NEW;
  END IF;
  IF (NEW.saldo_inicial, NEW.data_saldo_inicial, NEW.tipo)
     IS DISTINCT FROM (OLD.saldo_inicial, OLD.data_saldo_inicial, OLD.tipo) THEN
    IF EXISTS (SELECT 1 FROM movimentacoes m
                WHERE m.organizacao_id = OLD.organizacao_id AND m.conta_id = OLD.id)
       OR ((NEW.data_saldo_inicial, NEW.tipo) IS DISTINCT FROM (OLD.data_saldo_inicial, OLD.tipo)
           AND EXISTS (SELECT 1 FROM extrato_linhas e
                        WHERE e.organizacao_id = OLD.organizacao_id AND e.conta_id = OLD.id
                          AND e.anulada_em IS NULL)) THEN
      RAISE EXCEPTION 'contas_financeiras: conta com movimentação não muda saldo inicial, data de corte nem tipo'
        USING ERRCODE = '42501';
    END IF;
    NEW.saldo_atual := OLD.saldo_atual + (NEW.saldo_inicial - OLD.saldo_inicial);
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 15. Ninguém chama as funções direto: os gatilhos rodam como o dono (SECURITY DEFINER).
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION importacoes_extrato_abrir(), importacoes_extrato_transicao(),
  importacoes_extrato_desfazer(), importacao_linhas_conferir(), extrato_linhas_conferir(),
  extrato_linhas_proteger(), extrato_linhas_anuladas() FROM PUBLIC;

COMMIT;
