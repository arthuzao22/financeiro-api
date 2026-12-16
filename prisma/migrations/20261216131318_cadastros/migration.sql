-- =============================================================================
-- ZFlow · migration 04 cadastros (S3.1, docs/04 P10; decisão D43)
-- modelo_linhas_dre e modelo_categorias (modelo Zanart, globais, só a plataforma), linhas_dre,
-- categorias, centros_custo e pessoas (da empresa). CHECKs de domínio (natureza, tipo e sinal da
-- linha, linha da DRE obrigatória na analítica não patrimonial, documento coerente com PF/PJ,
-- dados bancários só cifrados); gatilhos de hierarquia (sem ciclo, pai sintético, mesma natureza,
-- linha da DRE do tipo soma, ativo); RLS de todas; GRANTs sem DELETE nas tabelas da empresa.
-- pessoas.organizacao_espelho_id fica para a migration 11 (S9.1).
--
-- Dados bancários de pessoas: JSON (banco, agência, conta, Pix) cifrado com AES-256-GCM pela
-- aplicação (CifradorAesGcm, formato v1:iv:tag:dado), com AAD
-- 'pessoas.dados_bancarios:<organizacao_id>:<pessoa_id>' (o texto cifrado não serve noutra linha).
--
-- Concorrência dos gatilhos de hierarquia: supõem READ COMMITTED (o padrão). Cada gatilho pega
-- pg_advisory_xact_lock(hashtext('<tabela>'), hashtext(organizacao_id::text)) antes de conferir;
-- as consultas seguintes, num plpgsql VOLATILE, tiram um instantâneo novo e enxergam o que a
-- transação anterior acabou de gravar. O service que "move" ou desativa em lote (S3.5/S3.7) deve
-- pegar a MESMA trava antes do primeiro UPDATE, para não travar linhas antes da trava da empresa
-- (evita deadlock entre duas transações de vários comandos).
--
-- Produção: só cria objetos novos (tabelas vazias); nenhuma tabela existente é alterada. As FKs
-- para organizacoes pegam SHARE ROW EXCLUSIVE nela por instantes (sem reescrever nem varrer).
-- Sem backfill: as empresas existentes recebem o plano de contas pela cópia do modelo (S3.3).
-- Rollback (como dono do schema, só se nada depender dela):
--   DROP TABLE pessoas, centros_custo, categorias, linhas_dre, modelo_categorias,
--     modelo_linhas_dre;   -- leva políticas, gatilhos, índices, constraints e FKs
--   DROP FUNCTION categorias_conferir(), centros_custo_conferir(), modelo_categorias_conferir(),
--     arvore_tem_ciclo(regclass, uuid);
--   npx prisma migrate resolve --rolled-back 20261216131318_cadastros
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Ids são UUIDv7 gerados na aplicação.
-- -----------------------------------------------------------------------------

-- Modelo global: sem organizacao_id, sem versao/updated_at (a plataforma troca o modelo apagando
-- e inserindo; não há UPDATE).
CREATE TABLE "modelo_linhas_dre" (
    "id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "sinal" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modelo_linhas_dre_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "modelo_categorias" (
    "id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "pai_id" UUID,
    "natureza" TEXT NOT NULL,
    "linha_dre_id" UUID,
    "analitica" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modelo_categorias_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "linhas_dre" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "sinal" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "linhas_dre_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "categorias" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "pai_id" UUID,
    "natureza" TEXT NOT NULL,
    "linha_dre_id" UUID,
    "analitica" BOOLEAN NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "categorias_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "centros_custo" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "pai_id" UUID,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "centros_custo_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pessoas" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "tipo_pessoa" TEXT NOT NULL,
    "documento" TEXT,
    "nome" TEXT NOT NULL,
    "nome_fantasia" TEXT,
    "eh_cliente" BOOLEAN NOT NULL DEFAULT false,
    "eh_fornecedor" BOOLEAN NOT NULL DEFAULT false,
    "email" CITEXT,
    "telefone" TEXT,
    "cep" TEXT,
    "logradouro" TEXT,
    "numero" TEXT,
    "complemento" TEXT,
    "bairro" TEXT,
    "cidade" TEXT,
    "uf" CHAR(2),
    "observacoes" TEXT,
    "dados_bancarios_cifrados" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pessoas_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs. Textos obrigatórios não podem ser só espaços (o limite de tamanho fica na API).
--    Naturezas espelham a classe Natureza do domínio (P10); tipo e sinal da linha da DRE, o
--    docs/02 §4 e a D43.
-- -----------------------------------------------------------------------------
ALTER TABLE modelo_linhas_dre
  ADD CONSTRAINT modelo_linhas_dre_codigo_ck CHECK (btrim(codigo) <> ''),
  ADD CONSTRAINT modelo_linhas_dre_nome_ck CHECK (btrim(nome) <> ''),
  ADD CONSTRAINT modelo_linhas_dre_ordem_ck CHECK (ordem > 0),
  ADD CONSTRAINT modelo_linhas_dre_tipo_ck CHECK (tipo IN ('soma', 'subtotal')),
  -- Só a linha 'soma' recebe categorias e tem sinal; o subtotal é calculado.
  ADD CONSTRAINT modelo_linhas_dre_sinal_ck
    CHECK ((sinal IS NULL OR sinal IN ('positivo', 'negativo', 'misto'))
           AND (tipo = 'soma') = (sinal IS NOT NULL));

ALTER TABLE modelo_categorias
  ADD CONSTRAINT modelo_categorias_codigo_ck CHECK (btrim(codigo) <> ''),
  ADD CONSTRAINT modelo_categorias_nome_ck CHECK (btrim(nome) <> ''),
  ADD CONSTRAINT modelo_categorias_natureza_ck
    CHECK (natureza IN ('receita', 'deducao', 'custo', 'despesa', 'financeira', 'imposto_lucro', 'patrimonial')),
  -- Analítica não patrimonial exige linha da DRE; patrimonial e sintética nunca têm.
  ADD CONSTRAINT modelo_categorias_linha_dre_ck
    CHECK ((linha_dre_id IS NOT NULL) = (analitica AND natureza <> 'patrimonial')),
  ADD CONSTRAINT modelo_categorias_pai_ck CHECK (pai_id <> id);

ALTER TABLE linhas_dre
  ADD CONSTRAINT linhas_dre_codigo_ck CHECK (btrim(codigo) <> ''),
  ADD CONSTRAINT linhas_dre_nome_ck CHECK (btrim(nome) <> ''),
  ADD CONSTRAINT linhas_dre_ordem_ck CHECK (ordem > 0),
  ADD CONSTRAINT linhas_dre_tipo_ck CHECK (tipo IN ('soma', 'subtotal')),
  ADD CONSTRAINT linhas_dre_sinal_ck
    CHECK ((sinal IS NULL OR sinal IN ('positivo', 'negativo', 'misto'))
           AND (tipo = 'soma') = (sinal IS NOT NULL)),
  ADD CONSTRAINT linhas_dre_versao_ck CHECK (versao >= 1);

ALTER TABLE categorias
  ADD CONSTRAINT categorias_codigo_ck CHECK (btrim(codigo) <> ''),
  ADD CONSTRAINT categorias_nome_ck CHECK (btrim(nome) <> ''),
  ADD CONSTRAINT categorias_natureza_ck
    CHECK (natureza IN ('receita', 'deducao', 'custo', 'despesa', 'financeira', 'imposto_lucro', 'patrimonial')),
  -- S3.1: analítica não patrimonial exige linha da DRE; patrimonial e sintética nunca têm.
  ADD CONSTRAINT categorias_linha_dre_ck
    CHECK ((linha_dre_id IS NOT NULL) = (analitica AND natureza <> 'patrimonial')),
  ADD CONSTRAINT categorias_pai_ck CHECK (pai_id <> id),
  ADD CONSTRAINT categorias_versao_ck CHECK (versao >= 1);

ALTER TABLE centros_custo
  ADD CONSTRAINT centros_custo_codigo_ck CHECK (btrim(codigo) <> ''),
  ADD CONSTRAINT centros_custo_nome_ck CHECK (btrim(nome) <> ''),
  ADD CONSTRAINT centros_custo_pai_ck CHECK (pai_id <> id),
  ADD CONSTRAINT centros_custo_versao_ck CHECK (versao >= 1);

ALTER TABLE pessoas
  ADD CONSTRAINT pessoas_tipo_pessoa_ck CHECK (tipo_pessoa IN ('pf', 'pj')),
  ADD CONSTRAINT pessoas_nome_ck CHECK (btrim(nome) <> ''),
  -- Toda pessoa é cliente, fornecedor ou os dois.
  ADD CONSTRAINT pessoas_papel_ck CHECK (eh_cliente OR eh_fornecedor),
  -- D24, coerente com o tipo: CPF (11 dígitos) só na PF; CNPJ (12 letras maiúsculas/dígitos + 2 DV
  -- numéricos) só na PJ. Já normalizado pela classe Documento (o DV é conferido na aplicação).
  ADD CONSTRAINT pessoas_documento_ck
    CHECK (documento IS NULL
           OR (tipo_pessoa = 'pf' AND documento ~ '^[0-9]{11}$')
           OR (tipo_pessoa = 'pj' AND documento ~ '^[0-9A-Z]{12}[0-9]{2}$')),
  ADD CONSTRAINT pessoas_uf_ck CHECK (uf IS NULL OR uf ~ '^[A-Z]{2}$'),
  -- Nunca o dado bancário em claro: só o formato do CifradorAesGcm.
  ADD CONSTRAINT pessoas_dados_bancarios_ck
    CHECK (dados_bancarios_cifrados IS NULL OR dados_bancarios_cifrados ~ '^v1:[^:]+:[^:]+:[^:]+$'),
  ADD CONSTRAINT pessoas_versao_ck CHECK (versao >= 1);

-- -----------------------------------------------------------------------------
-- 3. Índices e chaves estrangeiras. (organizacao_id, id) único é o alvo das FKs compostas, que
--    impedem apontar para o pai, a linha da DRE ou (nas próximas migrations) a pessoa, a categoria
--    e o centro de custo de outra empresa.
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX "modelo_linhas_dre_codigo_uk" ON "modelo_linhas_dre"("codigo");
CREATE UNIQUE INDEX "modelo_linhas_dre_ordem_uk" ON "modelo_linhas_dre"("ordem");
CREATE UNIQUE INDEX "modelo_categorias_codigo_uk" ON "modelo_categorias"("codigo");
-- Filhas de uma categoria do modelo (gatilho e FK do pai ao apagar).
CREATE INDEX "modelo_categorias_pai_ix" ON "modelo_categorias"("pai_id");

CREATE UNIQUE INDEX "linhas_dre_organizacao_id_uk" ON "linhas_dre"("organizacao_id", "id");
CREATE UNIQUE INDEX "linhas_dre_codigo_uk" ON "linhas_dre"("organizacao_id", "codigo");
-- Ordem única por empresa, conferida só no COMMIT: reordenar (trocar duas linhas de lugar) cabe
-- numa transação sem posição provisória. Por ser adiável, não serve de alvo de ON CONFLICT.
ALTER TABLE "linhas_dre" ADD CONSTRAINT "linhas_dre_ordem_uk" UNIQUE ("organizacao_id", "ordem")
  DEFERRABLE INITIALLY DEFERRED;

CREATE UNIQUE INDEX "categorias_organizacao_id_uk" ON "categorias"("organizacao_id", "id");
-- Código único por empresa, inclusive entre as inativas.
CREATE UNIQUE INDEX "categorias_codigo_uk" ON "categorias"("organizacao_id", "codigo");
-- Filhas de uma categoria (árvore, gatilho, desativar).
CREATE INDEX "categorias_pai_ix" ON "categorias"("organizacao_id", "pai_id");
-- Categorias de uma linha da DRE (relatório da DRE, S10).
CREATE INDEX "categorias_linha_dre_ix" ON "categorias"("organizacao_id", "linha_dre_id") WHERE (linha_dre_id IS NOT NULL);

CREATE UNIQUE INDEX "centros_custo_organizacao_id_uk" ON "centros_custo"("organizacao_id", "id");
CREATE UNIQUE INDEX "centros_custo_codigo_uk" ON "centros_custo"("organizacao_id", "codigo");
CREATE INDEX "centros_custo_pai_ix" ON "centros_custo"("organizacao_id", "pai_id");

CREATE UNIQUE INDEX "pessoas_organizacao_id_uk" ON "pessoas"("organizacao_id", "id");
-- Documento único por empresa, ativas e inativas; documento nulo não conflita (NULLs distintos).
CREATE UNIQUE INDEX "pessoas_documento_uk" ON "pessoas"("organizacao_id", "documento");
-- Listagem por nome com cursor (nome, id).
CREATE INDEX "pessoas_nome_ix" ON "pessoas"("organizacao_id", "nome", "id");

ALTER TABLE "modelo_categorias" ADD CONSTRAINT "modelo_categorias_pai_fk" FOREIGN KEY ("pai_id") REFERENCES "modelo_categorias"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "modelo_categorias" ADD CONSTRAINT "modelo_categorias_linha_dre_fk" FOREIGN KEY ("linha_dre_id") REFERENCES "modelo_linhas_dre"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "linhas_dre" ADD CONSTRAINT "linhas_dre_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- FKs compostas: pai e linha da DRE sempre da mesma empresa.
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_pai_fk" FOREIGN KEY ("organizacao_id", "pai_id") REFERENCES "categorias"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_linha_dre_fk" FOREIGN KEY ("organizacao_id", "linha_dre_id") REFERENCES "linhas_dre"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "centros_custo" ADD CONSTRAINT "centros_custo_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "centros_custo" ADD CONSTRAINT "centros_custo_pai_fk" FOREIGN KEY ("organizacao_id", "pai_id") REFERENCES "centros_custo"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "pessoas" ADD CONSTRAINT "pessoas_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 4. Hierarquias: gatilhos AFTER ROW (rodam no fim do comando, então enxergam todas as linhas de
--    um INSERT/UPDATE de várias linhas: um ciclo criado num único comando também é pego). Recusa
--    com SQLSTATE 23514 (check_violation) e o nome da regra em CONSTRAINT, para a aplicação
--    traduzir. Sem limite de níveis (o "até 3 níveis" do docs/01 é sugestão, fica na API).
--    SECURITY DEFINER com search_path fixo: conferem pelas linhas da empresa da própria linha,
--    sem depender do que o contexto enxerga no RLS. Vale para todos (admin, sistema e dono).
-- -----------------------------------------------------------------------------

-- Sobe pelos pais a partir de p_id; true se voltar a p_id (ciclo) ou passar de 100 níveis (teto
-- contra recursão sem fim; falha fechado). A tabela precisa ter id e pai_id. regclass formatado
-- com %s já sai com aspas quando preciso (%I citaria de novo um nome qualificado). VOLATILE de
-- propósito: tira instantâneo novo depois da trava do gatilho (ver cabeçalho).
CREATE FUNCTION arvore_tem_ciclo(p_tabela regclass, p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_resultado boolean;
BEGIN
  EXECUTE format(
    'WITH RECURSIVE subida (ancestral, nivel) AS (
       SELECT t.pai_id, 1 FROM %1$s t WHERE t.id = $1
       UNION ALL
       SELECT t.pai_id, s.nivel + 1
         FROM subida s
         JOIN %1$s t ON t.id = s.ancestral
        WHERE s.ancestral <> $1 AND s.nivel < $2)
     SELECT EXISTS (SELECT 1 FROM subida WHERE ancestral = $1 OR nivel >= $2)',
    p_tabela)
    INTO v_resultado
    USING p_id, 100;
  RETURN v_resultado;
END$$;

-- categorias: trava da empresa; sem ciclo; pai sintético, com a mesma natureza e ativo se a filha
-- estiver ativa; com filhas, não vira analítica, não muda para natureza diferente da das filhas
-- e não é desativada com filha ativa; linha da DRE só do tipo soma.
CREATE FUNCTION categorias_conferir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pai record;
  v_tipo_linha text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('categorias'), hashtext(NEW.organizacao_id::text));

  IF NEW.pai_id IS NOT NULL THEN
    IF arvore_tem_ciclo(TG_RELID::regclass, NEW.id) THEN
      RAISE EXCEPTION 'categorias: a hierarquia não pode ter ciclo'
        USING ERRCODE = '23514', CONSTRAINT = 'categorias_sem_ciclo';
    END IF;
    SELECT c.analitica, c.natureza, c.ativo INTO v_pai
      FROM categorias c
     WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.pai_id;
    IF FOUND THEN
      IF v_pai.analitica THEN
        RAISE EXCEPTION 'categorias: a categoria pai deve ser sintética'
          USING ERRCODE = '23514', CONSTRAINT = 'categorias_pai_sintetico';
      END IF;
      IF v_pai.natureza <> NEW.natureza THEN
        RAISE EXCEPTION 'categorias: a categoria filha deve ter a mesma natureza do pai'
          USING ERRCODE = '23514', CONSTRAINT = 'categorias_mesma_natureza';
      END IF;
      IF NEW.ativo AND NOT v_pai.ativo THEN
        RAISE EXCEPTION 'categorias: categoria ativa exige pai ativo'
          USING ERRCODE = '23514', CONSTRAINT = 'categorias_pai_ativo';
      END IF;
    END IF;
  END IF;

  IF NEW.analitica AND EXISTS (SELECT 1 FROM categorias f
                                WHERE f.organizacao_id = NEW.organizacao_id AND f.pai_id = NEW.id) THEN
    RAISE EXCEPTION 'categorias: categoria com filhas deve ser sintética'
      USING ERRCODE = '23514', CONSTRAINT = 'categorias_pai_sintetico';
  END IF;
  IF EXISTS (SELECT 1 FROM categorias f
              WHERE f.organizacao_id = NEW.organizacao_id AND f.pai_id = NEW.id
                AND f.natureza <> NEW.natureza) THEN
    RAISE EXCEPTION 'categorias: a natureza deve ser a mesma das categorias filhas'
      USING ERRCODE = '23514', CONSTRAINT = 'categorias_mesma_natureza';
  END IF;
  IF NOT NEW.ativo AND EXISTS (SELECT 1 FROM categorias f
                                WHERE f.organizacao_id = NEW.organizacao_id AND f.pai_id = NEW.id
                                  AND f.ativo) THEN
    RAISE EXCEPTION 'categorias: não é possível desativar categoria com filha ativa'
      USING ERRCODE = '23514', CONSTRAINT = 'categorias_sem_filha_ativa';
  END IF;

  IF NEW.linha_dre_id IS NOT NULL THEN
    SELECT l.tipo INTO v_tipo_linha
      FROM linhas_dre l
     WHERE l.organizacao_id = NEW.organizacao_id AND l.id = NEW.linha_dre_id;
    IF FOUND AND v_tipo_linha <> 'soma' THEN
      RAISE EXCEPTION 'categorias: a linha da DRE da categoria deve ser do tipo soma'
        USING ERRCODE = '23514', CONSTRAINT = 'categorias_linha_dre_soma';
    END IF;
  END IF;

  RETURN NULL;
END$$;

CREATE TRIGGER categorias_conferir
  AFTER INSERT OR UPDATE OF pai_id, natureza, analitica, ativo, linha_dre_id ON categorias
  FOR EACH ROW EXECUTE FUNCTION categorias_conferir();

-- centros_custo: trava da empresa; sem ciclo; filho ativo exige pai ativo; não desativa com
-- filho ativo.
CREATE FUNCTION centros_custo_conferir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pai_ativo boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('centros_custo'), hashtext(NEW.organizacao_id::text));

  IF NEW.pai_id IS NOT NULL THEN
    IF arvore_tem_ciclo(TG_RELID::regclass, NEW.id) THEN
      RAISE EXCEPTION 'centros_custo: a hierarquia não pode ter ciclo'
        USING ERRCODE = '23514', CONSTRAINT = 'centros_custo_sem_ciclo';
    END IF;
    SELECT c.ativo INTO v_pai_ativo
      FROM centros_custo c
     WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.pai_id;
    IF FOUND AND NEW.ativo AND NOT v_pai_ativo THEN
      RAISE EXCEPTION 'centros_custo: centro de custo ativo exige pai ativo'
        USING ERRCODE = '23514', CONSTRAINT = 'centros_custo_pai_ativo';
    END IF;
  END IF;

  IF NOT NEW.ativo AND EXISTS (SELECT 1 FROM centros_custo f
                                WHERE f.organizacao_id = NEW.organizacao_id AND f.pai_id = NEW.id
                                  AND f.ativo) THEN
    RAISE EXCEPTION 'centros_custo: não é possível desativar centro de custo com filho ativo'
      USING ERRCODE = '23514', CONSTRAINT = 'centros_custo_sem_filho_ativo';
  END IF;

  RETURN NULL;
END$$;

CREATE TRIGGER centros_custo_conferir
  AFTER INSERT OR UPDATE OF pai_id, ativo ON centros_custo
  FOR EACH ROW EXECUTE FUNCTION centros_custo_conferir();

-- modelo_categorias: as mesmas regras de árvore, sem empresa (sem trava) e sem ativo. Sem UPDATE
-- para a aplicação; o gatilho também olha UPDATE para valer para o dono do schema.
CREATE FUNCTION modelo_categorias_conferir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pai record;
  v_tipo_linha text;
BEGIN
  IF NEW.pai_id IS NOT NULL THEN
    IF arvore_tem_ciclo(TG_RELID::regclass, NEW.id) THEN
      RAISE EXCEPTION 'modelo_categorias: a hierarquia não pode ter ciclo'
        USING ERRCODE = '23514', CONSTRAINT = 'modelo_categorias_sem_ciclo';
    END IF;
    SELECT c.analitica, c.natureza INTO v_pai FROM modelo_categorias c WHERE c.id = NEW.pai_id;
    IF FOUND THEN
      IF v_pai.analitica THEN
        RAISE EXCEPTION 'modelo_categorias: a categoria pai deve ser sintética'
          USING ERRCODE = '23514', CONSTRAINT = 'modelo_categorias_pai_sintetico';
      END IF;
      IF v_pai.natureza <> NEW.natureza THEN
        RAISE EXCEPTION 'modelo_categorias: a categoria filha deve ter a mesma natureza do pai'
          USING ERRCODE = '23514', CONSTRAINT = 'modelo_categorias_mesma_natureza';
      END IF;
    END IF;
  END IF;

  IF NEW.analitica AND EXISTS (SELECT 1 FROM modelo_categorias f WHERE f.pai_id = NEW.id) THEN
    RAISE EXCEPTION 'modelo_categorias: categoria com filhas deve ser sintética'
      USING ERRCODE = '23514', CONSTRAINT = 'modelo_categorias_pai_sintetico';
  END IF;
  IF EXISTS (SELECT 1 FROM modelo_categorias f WHERE f.pai_id = NEW.id AND f.natureza <> NEW.natureza) THEN
    RAISE EXCEPTION 'modelo_categorias: a natureza deve ser a mesma das categorias filhas'
      USING ERRCODE = '23514', CONSTRAINT = 'modelo_categorias_mesma_natureza';
  END IF;

  IF NEW.linha_dre_id IS NOT NULL THEN
    SELECT l.tipo INTO v_tipo_linha FROM modelo_linhas_dre l WHERE l.id = NEW.linha_dre_id;
    IF FOUND AND v_tipo_linha <> 'soma' THEN
      RAISE EXCEPTION 'modelo_categorias: a linha da DRE da categoria deve ser do tipo soma'
        USING ERRCODE = '23514', CONSTRAINT = 'modelo_categorias_linha_dre_soma';
    END IF;
  END IF;

  RETURN NULL;
END$$;

CREATE TRIGGER modelo_categorias_conferir
  AFTER INSERT OR UPDATE OF pai_id, natureza, analitica, linha_dre_id ON modelo_categorias
  FOR EACH ROW EXECUTE FUNCTION modelo_categorias_conferir();

-- Ninguém chama estas funções direto: os gatilhos rodam como o dono (SECURITY DEFINER) e
-- arvore_tem_ciclo só é chamada de dentro deles. Nada para PUBLIC nem para zflow_app.
REVOKE EXECUTE ON FUNCTION arvore_tem_ciclo(regclass, uuid), categorias_conferir(),
  centros_custo_conferir(), modelo_categorias_conferir() FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 5. RLS (falha fechado; sem FORCE, como nas anteriores). Toda política lista app_admin() e
--    app_sistema() explicitamente. Escrita nunca em somente leitura.
-- -----------------------------------------------------------------------------

-- Modelo: só a plataforma (admin) e o sistema leem e gravam; a empresa recebe uma cópia (S3.3) e
-- não lê o modelo. DELETE só para trocar o modelo (S3.2).
ALTER TABLE modelo_linhas_dre ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON modelo_linhas_dre FOR SELECT USING (app_admin() OR app_sistema());
CREATE POLICY gravar ON modelo_linhas_dre FOR INSERT
  WITH CHECK ((app_admin() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY apagar ON modelo_linhas_dre FOR DELETE
  USING ((app_admin() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE modelo_categorias ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON modelo_categorias FOR SELECT USING (app_admin() OR app_sistema());
CREATE POLICY gravar ON modelo_categorias FOR INSERT
  WITH CHECK ((app_admin() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY apagar ON modelo_categorias FOR DELETE
  USING ((app_admin() OR app_sistema()) AND NOT app_somente_leitura());

-- Tabelas de empresa (padrão docs/02 §5.2): a empresa do contexto, admin e sistema. A leitura
-- consolidada do grupo entra na migration 11.
ALTER TABLE linhas_dre ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON linhas_dre FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON linhas_dre FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON linhas_dre FOR UPDATE
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE categorias ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON categorias FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON categorias FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON categorias FOR UPDATE
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE centros_custo ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON centros_custo FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON centros_custo FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON centros_custo FOR UPDATE
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE pessoas ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON pessoas FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON pessoas FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON pessoas FOR UPDATE
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 6. GRANTs do papel da aplicação: explícitos, UPDATE só nas colunas que mudam. Sem DELETE nas
--    tabelas da empresa (desativar, nunca apagar). id, organizacao_id e created_at nunca mudam;
--    o tipo da linha da DRE também não (soma × subtotal muda o que a linha aceita).
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT, DELETE ON modelo_linhas_dre TO zflow_app;
GRANT SELECT, INSERT, DELETE ON modelo_categorias TO zflow_app;

GRANT SELECT, INSERT ON linhas_dre TO zflow_app;
GRANT UPDATE (codigo, nome, ordem, sinal, ativo, versao, updated_at) ON linhas_dre TO zflow_app;

GRANT SELECT, INSERT ON categorias TO zflow_app;
GRANT UPDATE (codigo, nome, pai_id, natureza, linha_dre_id, analitica, ativo, versao, updated_at)
  ON categorias TO zflow_app;

GRANT SELECT, INSERT ON centros_custo TO zflow_app;
GRANT UPDATE (codigo, nome, pai_id, ativo, versao, updated_at) ON centros_custo TO zflow_app;

GRANT SELECT, INSERT ON pessoas TO zflow_app;
GRANT UPDATE (tipo_pessoa, documento, nome, nome_fantasia, eh_cliente, eh_fornecedor, email,
              telefone, cep, logradouro, numero, complemento, bairro, cidade, uf, observacoes,
              dados_bancarios_cifrados, ativo, versao, updated_at) ON pessoas TO zflow_app;

COMMIT;
