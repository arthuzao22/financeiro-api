-- =============================================================================
-- ZFlow · migration 05 contas_financeiras (S3.6, docs/04 P10; decisão D48)
-- 1. contas_financeiras (banco, caixa, gateway, aplicação) da empresa: saldo inicial na abertura
--    do dia de corte e saldo_atual materializado (nasce igual; a partir da S6 muda pelo livro).
--    CHECKs de tipo, nome, formato bancário (igual ao das pessoas) e do trio banco/agência/conta
--    (os três juntos ou nenhum; obrigatório em banco, proibido em caixa). Nome único por empresa
--    (citext, ativas e inativas); trio único por empresa e tipo. RLS e GRANT sem DELETE.
-- 2. Menor privilégio: as políticas de INSERT/UPDATE de pessoas e centros_custo deixam de aceitar
--    app_admin() (a plataforma lê para suporte, mas não grava cadastro da empresa).
-- 3. pessoas_dados_bancarios_ck passa a exigir o formato exato do CifradorAesGcm: base64url sem
--    preenchimento, IV de 12 bytes (16 caracteres) e tag de 16 bytes (22 caracteres).
--
-- Fica para a S6.2: FK composta movimentacoes -> contas_financeiras_organizacao_id_uk e gatilho
-- que recusa mudar saldo_inicial/data_saldo_inicial/tipo de conta com movimentação.
--
-- Produção: contas_financeiras é nova (vazia). A FK para organizacoes pega SHARE ROW EXCLUSIVE
-- nela por instantes. DROP/CREATE POLICY e a troca do CHECK pegam ACCESS EXCLUSIVE em pessoas e
-- centros_custo até o COMMIT; o VALIDATE varre pessoas uma vez (tabela pequena nesta fase). Se a
-- tabela tiver texto fora do formato novo, a migration falha inteira (sem efeito parcial): corrija
-- a linha (recifrar com o CifradorAesGcm) e reaplique. Sem backfill.
-- Rollback (como dono do schema, só se nada depender dela):
--   DROP TABLE contas_financeiras;   -- leva políticas, índices, constraints e FK
--   recriar as políticas gravar/alterar de pessoas e centros_custo com app_admin() e o
--     pessoas_dados_bancarios_ck antigo ('^v1:[^:]+:[^:]+:[^:]+$'), texto da 20261216131318_cadastros;
--   npx prisma migrate resolve --rolled-back 20261216211932_contas_financeiras
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabela (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação.
-- -----------------------------------------------------------------------------
CREATE TABLE "contas_financeiras" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "nome" CITEXT NOT NULL,
    "banco_codigo" TEXT,
    "agencia" TEXT,
    "conta" TEXT,
    "saldo_inicial" DECIMAL(15,2) NOT NULL,
    "data_saldo_inicial" DATE NOT NULL,
    "saldo_atual" DECIMAL(15,2) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contas_financeiras_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs de domínio. Saldos aceitam sinal nos 4 tipos (D22); sem CHECK de valor.
-- -----------------------------------------------------------------------------
ALTER TABLE contas_financeiras
  -- Espelha TIPOS_DE_CONTA_FINANCEIRA (src/domain/contas-financeiras).
  ADD CONSTRAINT contas_financeiras_tipo_ck CHECK (tipo IN ('banco', 'caixa', 'gateway', 'aplicacao')),
  ADD CONSTRAINT contas_financeiras_nome_ck CHECK (btrim(nome::text) <> ''),
  -- Mesmos formatos das pessoas (campos-da-pessoa.ts): COMPE 3 dígitos; agência até 5 dígitos e o
  -- dígito opcional; conta até 20 dígitos e o dígito opcional (1 ou 2).
  ADD CONSTRAINT contas_financeiras_banco_codigo_ck
    CHECK (banco_codigo IS NULL OR banco_codigo ~ '^[0-9]{3}$'),
  ADD CONSTRAINT contas_financeiras_agencia_ck
    CHECK (agencia IS NULL OR agencia ~ '^[0-9]{1,5}(-[0-9Xx])?$'),
  ADD CONSTRAINT contas_financeiras_conta_ck
    CHECK (conta IS NULL OR conta ~ '^[0-9]{1,20}(-[0-9Xx]{1,2})?$'),
  -- Trio bancário: os três juntos ou nenhum; obrigatório em banco, proibido em caixa, opcional em
  -- gateway e aplicação (D48 f).
  ADD CONSTRAINT contas_financeiras_dados_bancarios_ck CHECK (
       (banco_codigo IS NULL AND agencia IS NULL AND conta IS NULL AND tipo <> 'banco')
    OR (banco_codigo IS NOT NULL AND agencia IS NOT NULL AND conta IS NOT NULL AND tipo <> 'caixa')),
  ADD CONSTRAINT contas_financeiras_versao_ck CHECK (versao >= 1);

-- -----------------------------------------------------------------------------
-- 3. Índices e FK.
-- -----------------------------------------------------------------------------
-- Alvo das FKs compostas (organizacao_id, conta_id) das próximas migrations (movimentações S6,
-- parcelas S4, extratos S7).
CREATE UNIQUE INDEX "contas_financeiras_organizacao_id_uk" ON "contas_financeiras"("organizacao_id", "id");
-- Nome único na empresa, ativas e inativas, sem diferenciar maiúsculas (citext) -> 409
-- conta_nome_existente. Também cobre a listagem por nome.
CREATE UNIQUE INDEX "contas_financeiras_nome_uk" ON "contas_financeiras"("organizacao_id", "nome");
-- Trio único por empresa e tipo -> 409 conta_bancaria_existente. NULLs distintos: conta sem trio
-- (caixa, gateway) não conflita.
CREATE UNIQUE INDEX "contas_financeiras_bancaria_uk" ON "contas_financeiras"("organizacao_id", "tipo", "banco_codigo", "agencia", "conta");

ALTER TABLE "contas_financeiras" ADD CONSTRAINT "contas_financeiras_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 4. RLS (falha fechado; sem FORCE, como nas anteriores). Leitura: empresa do contexto, admin
--    (suporte) e sistema. Escrita: só a empresa do contexto ou o sistema, nunca em somente
--    leitura; a plataforma (admin) não grava conta da empresa. A leitura consolidada do grupo
--    entra na migration 11.
-- -----------------------------------------------------------------------------
ALTER TABLE contas_financeiras ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON contas_financeiras FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON contas_financeiras FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON contas_financeiras FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 5. GRANT do papel da aplicação: sem DELETE (desativar, nunca apagar); UPDATE só nas colunas que
--    mudam (id, organizacao_id e created_at nunca). saldo_atual muda só por delta no SQL do
--    repository (saldo_atual + (novo - saldo_inicial antigo)) e, a partir da S6, pelo livro.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT ON contas_financeiras TO zflow_app;
GRANT UPDATE (tipo, nome, banco_codigo, agencia, conta, saldo_inicial, data_saldo_inicial,
              saldo_atual, ativo, versao, updated_at) ON contas_financeiras TO zflow_app;

-- -----------------------------------------------------------------------------
-- 6. Menor privilégio em pessoas e centros_custo (D48 j): escrita sem app_admin(). A política de
--    leitura (ler) não muda.
-- -----------------------------------------------------------------------------
DROP POLICY gravar ON centros_custo;
DROP POLICY alterar ON centros_custo;
CREATE POLICY gravar ON centros_custo FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON centros_custo FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

DROP POLICY gravar ON pessoas;
DROP POLICY alterar ON pessoas;
CREATE POLICY gravar ON pessoas FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON pessoas FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 7. Dados bancários de pessoas no formato exato do CifradorAesGcm: v1:<iv>:<tag>:<dado> em
--    base64url sem '=' (IV 12 bytes = 16 caracteres; tag 16 bytes = 22 caracteres; dado não
--    vazio). NOT VALID + VALIDATE: cria sem varrer e confere as linhas existentes em seguida.
-- -----------------------------------------------------------------------------
ALTER TABLE pessoas DROP CONSTRAINT pessoas_dados_bancarios_ck;
ALTER TABLE pessoas ADD CONSTRAINT pessoas_dados_bancarios_ck
  CHECK (dados_bancarios_cifrados IS NULL
         OR dados_bancarios_cifrados ~ '^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]+$')
  NOT VALID;
ALTER TABLE pessoas VALIDATE CONSTRAINT pessoas_dados_bancarios_ck;

COMMIT;
