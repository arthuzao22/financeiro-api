-- =============================================================================
-- ZFlow · migration 10 recorrencias (S8.2, docs/04 P15; RN-08, RN-11; D114, D115, D116)
-- O modelo que gera um título por data de vencimento.
--   1. recorrencias (o modelo e o estado), recorrencia_rateios (em percentual), recorrencia_valores (histórico) e
--      recorrencia_geracoes (o título de cada data, único: o job nunca gera duas vezes);
--   2. ativa -> pausada | cancelada | encerrada; pausada -> ativa | cancelada. Cancelada e encerrada não mudam,
--      nem as partes delas;
--   3. no COMMIT: rateio em 100% e até 100 linhas, valor desde o início, desconto menor que todo valor ainda a
--      usar e contador igual às gerações;
--   4. RN-08: quem muda valor, rateio ou outro campo sensível fica em editores_sensiveis (quem criou já é
--      impedido). O título gerado nasce com a mesma lista: titulos_aprovacao, recriada, passa a aceitar título
--      que nasce com editores, só do sistema;
--   5. só o sistema registra geração, e só na próxima data de uma recorrência ativa;
--   6. possível duplicidade (D115 b): a geração espera (bloqueio_codigo). Quem confirma fica gravado com a
--      justificativa, e o job gera. Bloqueio e confirmação são da próxima data: quando ela muda, saem.
-- 42501 = recusa de regra; 23514 = conteúdo inválido; 23503 = FK; 23505 = repetido.
-- Os textos das mensagens são fixos: o service traduz pelo texto exato.
--
-- Trava: toda escrita nas partes trava a recorrência (FOR NO KEY UPDATE) até o COMMIT. Duas edições, ou edição e
-- geração, ficam em fila, e a conferência do COMMIT vê o que a outra gravou. Ela vem antes de todas na ordem
-- global: recorrência < título < parcelas < pessoa < categorias < centros < conta. O service e o job começam por
-- ela (SELECT ... FOR NO KEY UPDATE), antes de ler valor, rateio e editores: o UPDATE e o DELETE de uma parte
-- travam a linha da parte antes do gatilho, e o título trava a pessoa.
--
-- Fora do banco (service): se as datas batem com a frequência, a natureza das categorias, o papel da pessoa, os
-- cadastros inativos, se o título repete o valor e o vencimento do modelo, e que só o sistema encerra (D114 g): a
-- rota que pula a última data encerra na transação da pessoa.
--
-- Produção: tabelas novas e vazias, sem backfill. Até o COMMIT, SHARE ROW EXCLUSIVE em organizacoes, pessoas,
-- contas_financeiras, usuarios, categorias, centros_custo e titulos (ler segue, gravar espera), por instantes.
-- Trava ocupada por mais de 400 ms: a migration desiste (55P03) e nada muda; marque com
-- npx prisma migrate resolve --rolled-back 20270101233323_recorrencias e rode de novo.
-- Compatível com a API anterior: ela não conhece as tabelas, e nenhum título dela nasce com editores.
-- Rollback (como dono do schema, junto com a API anterior; perde as recorrências, os títulos gerados ficam):
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';   -- o DROP trava também a leitura das tabelas referenciadas
--   DROP TABLE recorrencia_geracoes, recorrencia_valores, recorrencia_rateios, recorrencias;
--   DROP FUNCTION recorrencias_proteger(), recorrencia_partes_proteger(), recorrencia_valores_proteger(),
--     recorrencia_geracoes_proteger(), recorrencias_fecha(), recorrencia_exigir_editor(uuid, uuid);
--   recriar titulos_aprovacao() com CREATE OR REPLACE e o texto da 20261224145944_aprovacoes_excesso_na_baixa;
--   DELETE FROM _prisma_migrations WHERE migration_name = '20270101233323_recorrencias';
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação.
-- -----------------------------------------------------------------------------
CREATE TABLE "recorrencias" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "tipo_titulo" TEXT NOT NULL,
    "pessoa_id" UUID NOT NULL,
    "descricao" TEXT NOT NULL,
    "conta_prevista_id" UUID,
    "competencia_meses" INTEGER NOT NULL DEFAULT 0,
    "multa_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "juros_mes_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "desconto_valor" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "desconto_dias" INTEGER,
    "frequencia" TEXT NOT NULL,
    "intervalo" INTEGER,
    "unidade_intervalo" TEXT,
    "dia_referencia" INTEGER,
    "inicio" DATE NOT NULL,
    "fim" DATE,
    "ocorrencias_max" INTEGER,
    "ocorrencias_geradas" INTEGER NOT NULL DEFAULT 0,
    "antecedencia_dias" INTEGER NOT NULL,
    "proxima_data" DATE,
    "status" TEXT NOT NULL DEFAULT 'ativa',
    "bloqueio_codigo" TEXT,
    "bloqueada_em" TIMESTAMPTZ(6),
    "duplicidade_confirmada_por" UUID,
    "duplicidade_justificativa" TEXT,
    "criado_por" UUID NOT NULL,
    "editores_sensiveis" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recorrencias_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recorrencia_rateios" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "recorrencia_id" UUID NOT NULL,
    "categoria_id" UUID NOT NULL,
    "centro_custo_id" UUID,
    "percentual" DECIMAL(7,4) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recorrencia_rateios_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recorrencia_valores" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "recorrencia_id" UUID NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "vigente_desde" DATE NOT NULL,
    "criado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recorrencia_valores_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recorrencia_geracoes" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "recorrencia_id" UUID NOT NULL,
    "data_referencia" DATE NOT NULL,
    "titulo_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recorrencia_geracoes_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs: tudo o que se decide olhando só a linha. Os limites são os do domínio (D114, D116).
-- -----------------------------------------------------------------------------
ALTER TABLE recorrencias
  ADD CONSTRAINT recorrencias_tipo_titulo_ck CHECK (tipo_titulo IN ('pagar', 'receber')),
  ADD CONSTRAINT recorrencias_descricao_ck CHECK (descricao ~ '\S'),
  ADD CONSTRAINT recorrencias_competencia_meses_ck CHECK (competencia_meses IN (0, -1)),
  ADD CONSTRAINT recorrencias_encargos_ck CHECK (multa_pct BETWEEN 0 AND 100 AND juros_mes_pct BETWEEN 0 AND 100),
  ADD CONSTRAINT recorrencias_desconto_ck CHECK (
        desconto_valor >= 0
    AND (desconto_valor = 0) = (desconto_dias IS NULL)
    AND (desconto_dias IS NULL OR desconto_dias BETWEEN 0 AND 365)),
  ADD CONSTRAINT recorrencias_frequencia_ck
    CHECK (frequencia IN ('semanal', 'mensal', 'anual', 'personalizada')),
  -- CASE, e não AND/OR: com uma coluna nula, o CHECK daria nulo e passaria.
  ADD CONSTRAINT recorrencias_intervalo_ck CHECK (
    num_nonnulls(intervalo, unidade_intervalo) = CASE WHEN frequencia = 'personalizada' THEN 2 ELSE 0 END
    AND (intervalo IS NULL OR intervalo BETWEEN 1 AND
          CASE unidade_intervalo WHEN 'dias' THEN 365 WHEN 'semanas' THEN 52 WHEN 'meses' THEN 60 ELSE 0 END)),
  -- Só em meses, e é o dia do início: menor que ele só porque o mês do início é mais curto.
  ADD CONSTRAINT recorrencias_dia_referencia_ck CHECK (
    dia_referencia IS NULL OR (
          dia_referencia BETWEEN 1 AND 31
      AND (frequencia IN ('mensal', 'anual') OR unidade_intervalo IS NOT DISTINCT FROM 'meses')
      AND extract(day FROM inicio) = least(dia_referencia,
            extract(day FROM date_trunc('month', inicio::timestamp) + interval '1 month - 1 day')))),
  ADD CONSTRAINT recorrencias_termino_ck CHECK (
        num_nonnulls(fim, ocorrencias_max) <= 1
    AND (fim IS NULL OR fim >= inicio)
    AND (ocorrencias_max IS NULL OR ocorrencias_max BETWEEN 1 AND 360)),
  ADD CONSTRAINT recorrencias_antecedencia_ck CHECK (antecedencia_dias BETWEEN 0 AND 90),
  ADD CONSTRAINT recorrencias_status_ck CHECK (status IN ('ativa', 'pausada', 'cancelada', 'encerrada')),
  ADD CONSTRAINT recorrencias_proxima_data_ck CHECK (
        (proxima_data IS NOT NULL) = (status IN ('ativa', 'pausada'))
    AND (proxima_data IS NULL OR (proxima_data >= inicio AND (fim IS NULL OR proxima_data <= fim)))),
  -- Com data a gerar, ainda cabe um título.
  ADD CONSTRAINT recorrencias_ocorrencias_geradas_ck CHECK (
        ocorrencias_geradas >= 0
    AND (ocorrencias_max IS NULL
         OR ocorrencias_geradas <= ocorrencias_max - CASE WHEN proxima_data IS NULL THEN 0 ELSE 1 END)),
  ADD CONSTRAINT recorrencias_bloqueio_ck CHECK (
        num_nonnulls(bloqueio_codigo, bloqueada_em) IN (0, 2)
    AND (bloqueio_codigo IS NULL OR (status = 'ativa' AND bloqueio_codigo ~ '^[a-z][a-z_]{0,59}$'))),
  -- RN-17: de 10 a 500 caracteres.
  ADD CONSTRAINT recorrencias_duplicidade_ck CHECK (
        num_nonnulls(duplicidade_confirmada_por, duplicidade_justificativa) IN (0, 2)
    AND (duplicidade_justificativa IS NULL
         OR (status = 'ativa' AND char_length(duplicidade_justificativa) <= 500
             AND char_length(regexp_replace(duplicidade_justificativa, '^\s+|\s+$', '', 'g')) >= 10))),
  ADD CONSTRAINT recorrencias_editores_sensiveis_ck CHECK (array_position(editores_sensiveis, NULL) IS NULL),
  ADD CONSTRAINT recorrencias_versao_ck CHECK (versao >= 1);

ALTER TABLE recorrencia_rateios
  ADD CONSTRAINT recorrencia_rateios_percentual_ck CHECK (percentual > 0 AND percentual <= 100);

ALTER TABLE recorrencia_valores
  ADD CONSTRAINT recorrencia_valores_valor_ck CHECK (valor > 0);

-- -----------------------------------------------------------------------------
-- 3. Índices.
-- -----------------------------------------------------------------------------
CREATE INDEX "recorrencias_pessoa_ix" ON "recorrencias"("organizacao_id", "pessoa_id");
CREATE INDEX "recorrencias_status_ix" ON "recorrencias"("organizacao_id", "status", "id");
CREATE INDEX "recorrencias_a_gerar_ix" ON "recorrencias"("proxima_data", "id") WHERE (status = 'ativa'::text);
CREATE UNIQUE INDEX "recorrencias_organizacao_id_uk" ON "recorrencias"("organizacao_id", "id");
CREATE INDEX "recorrencia_rateios_categoria_ix" ON "recorrencia_rateios"("organizacao_id", "categoria_id");
CREATE INDEX "recorrencia_rateios_centro_custo_ix" ON "recorrencia_rateios"("organizacao_id", "centro_custo_id") WHERE (centro_custo_id IS NOT NULL);
CREATE UNIQUE INDEX "recorrencia_rateios_destino_uk" ON "recorrencia_rateios"("organizacao_id", "recorrencia_id", "categoria_id", "centro_custo_id") NULLS NOT DISTINCT;
CREATE UNIQUE INDEX "recorrencia_valores_vigencia_uk" ON "recorrencia_valores"("organizacao_id", "recorrencia_id", "vigente_desde");
CREATE UNIQUE INDEX "recorrencia_geracoes_data_uk" ON "recorrencia_geracoes"("organizacao_id", "recorrencia_id", "data_referencia");
CREATE UNIQUE INDEX "recorrencia_geracoes_titulo_uk" ON "recorrencia_geracoes"("organizacao_id", "titulo_id");

-- -----------------------------------------------------------------------------
-- 4. FKs compostas (organizacao_id, x_id): nada liga empresas diferentes.
-- -----------------------------------------------------------------------------
ALTER TABLE "recorrencias" ADD CONSTRAINT "recorrencias_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencias" ADD CONSTRAINT "recorrencias_pessoa_fk" FOREIGN KEY ("organizacao_id", "pessoa_id") REFERENCES "pessoas"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencias" ADD CONSTRAINT "recorrencias_conta_prevista_fk" FOREIGN KEY ("organizacao_id", "conta_prevista_id") REFERENCES "contas_financeiras"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencias" ADD CONSTRAINT "recorrencias_criado_por_fk" FOREIGN KEY ("criado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencias" ADD CONSTRAINT "recorrencias_duplicidade_confirmada_por_fk" FOREIGN KEY ("duplicidade_confirmada_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencia_rateios" ADD CONSTRAINT "recorrencia_rateios_recorrencia_fk" FOREIGN KEY ("organizacao_id", "recorrencia_id") REFERENCES "recorrencias"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencia_rateios" ADD CONSTRAINT "recorrencia_rateios_categoria_fk" FOREIGN KEY ("organizacao_id", "categoria_id") REFERENCES "categorias"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencia_rateios" ADD CONSTRAINT "recorrencia_rateios_centro_custo_fk" FOREIGN KEY ("organizacao_id", "centro_custo_id") REFERENCES "centros_custo"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencia_valores" ADD CONSTRAINT "recorrencia_valores_recorrencia_fk" FOREIGN KEY ("organizacao_id", "recorrencia_id") REFERENCES "recorrencias"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencia_valores" ADD CONSTRAINT "recorrencia_valores_criado_por_fk" FOREIGN KEY ("criado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencia_geracoes" ADD CONSTRAINT "recorrencia_geracoes_recorrencia_fk" FOREIGN KEY ("organizacao_id", "recorrencia_id") REFERENCES "recorrencias"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "recorrencia_geracoes" ADD CONSTRAINT "recorrencia_geracoes_titulo_fk" FOREIGN KEY ("organizacao_id", "titulo_id") REFERENCES "titulos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 5. RLS (falha fechado). Lê a empresa, o admin (suporte) e o sistema. Criar, mudar o rateio e o valor são de
--    uma pessoa na empresa dela, com o nome dela; o sistema só altera o modelo (contador, próxima data, estado) e
--    registra a geração. Ninguém grava em somente leitura.
-- -----------------------------------------------------------------------------
ALTER TABLE recorrencias ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON recorrencias FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON recorrencias FOR INSERT
  WITH CHECK (organizacao_id = app_org() AND criado_por = app_usuario() AND NOT app_somente_leitura());
CREATE POLICY alterar ON recorrencias FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE recorrencia_rateios ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON recorrencia_rateios FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON recorrencia_rateios FOR INSERT
  WITH CHECK (organizacao_id = app_org() AND NOT app_somente_leitura());
-- A edição troca o rateio inteiro (apaga e insere), como no título.
CREATE POLICY apagar ON recorrencia_rateios FOR DELETE
  USING (organizacao_id = app_org() AND NOT app_somente_leitura());

ALTER TABLE recorrencia_valores ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON recorrencia_valores FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON recorrencia_valores FOR INSERT
  WITH CHECK (organizacao_id = app_org() AND criado_por = app_usuario() AND NOT app_somente_leitura());
CREATE POLICY alterar ON recorrencia_valores FOR UPDATE
  USING (organizacao_id = app_org())
  WITH CHECK (organizacao_id = app_org() AND NOT app_somente_leitura());

ALTER TABLE recorrencia_geracoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON recorrencia_geracoes FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON recorrencia_geracoes FOR INSERT
  WITH CHECK (app_sistema() AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 6. GRANT por coluna. Coluna nova precisa de GRANT próprio. status, versao, ocorrencias_geradas e
--    editores_sensiveis entram no INSERT porque o Prisma envia o valor padrão deles; menos em versao, o gatilho não aceita outro.
--    bloqueada_em e as datas de gravação são só do banco (updated_at: o executor de transições o envia, e o
--    gatilho o troca). DELETE só no rateio.
-- -----------------------------------------------------------------------------
GRANT SELECT ON recorrencias, recorrencia_rateios, recorrencia_valores, recorrencia_geracoes TO zflow_app;
GRANT INSERT (id, organizacao_id, tipo_titulo, pessoa_id, descricao, conta_prevista_id, competencia_meses,
              multa_pct, juros_mes_pct, desconto_valor, desconto_dias, frequencia, intervalo, unidade_intervalo,
              dia_referencia, inicio, fim, ocorrencias_max, ocorrencias_geradas, antecedencia_dias, proxima_data,
              status, criado_por, editores_sensiveis, versao) ON recorrencias TO zflow_app;
GRANT UPDATE (pessoa_id, descricao, conta_prevista_id, competencia_meses, multa_pct, juros_mes_pct,
              desconto_valor, desconto_dias, frequencia, intervalo, unidade_intervalo, dia_referencia, inicio,
              fim, ocorrencias_max, ocorrencias_geradas, antecedencia_dias, proxima_data, status,
              bloqueio_codigo, duplicidade_confirmada_por, duplicidade_justificativa, editores_sensiveis, versao,
              updated_at) ON recorrencias TO zflow_app;
GRANT INSERT (id, organizacao_id, recorrencia_id, categoria_id, centro_custo_id, percentual)
  ON recorrencia_rateios TO zflow_app;
GRANT DELETE ON recorrencia_rateios TO zflow_app;
GRANT INSERT (id, organizacao_id, recorrencia_id, valor, vigente_desde, criado_por)
  ON recorrencia_valores TO zflow_app;
GRANT UPDATE (valor) ON recorrencia_valores TO zflow_app;
GRANT INSERT (id, organizacao_id, recorrencia_id, data_referencia, titulo_id)
  ON recorrencia_geracoes TO zflow_app;

-- -----------------------------------------------------------------------------
-- 7. Nada se apaga, com o gatilho genérico da fundação: vale também para o dono. O rateio é a exceção (5).
-- -----------------------------------------------------------------------------
CREATE TRIGGER recorrencias_sem_delete BEFORE DELETE ON recorrencias
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER recorrencias_sem_truncate BEFORE TRUNCATE ON recorrencias
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER recorrencia_valores_sem_delete BEFORE DELETE ON recorrencia_valores
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER recorrencia_valores_sem_truncate BEFORE TRUNCATE ON recorrencia_valores
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER recorrencia_geracoes_imutavel BEFORE UPDATE OR DELETE ON recorrencia_geracoes
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER recorrencia_geracoes_sem_truncate BEFORE TRUNCATE ON recorrencia_geracoes
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER recorrencia_rateios_sem_truncate BEFORE TRUNCATE ON recorrencia_rateios
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- -----------------------------------------------------------------------------
-- 8. A recorrência. Nasce ativa, sem geração e sem editor. Os campos sensíveis são os do título (RN-10): a quem,
--    quanto e quando se paga. Mudar um deles exige que quem está na sessão tenha criado a recorrência ou esteja
--    na lista, que só cresce, com o próprio usuário. Voltar a próxima data também: geraria um título a mais. Pular
--    e retomar só avançam, e são livres.
-- -----------------------------------------------------------------------------
CREATE FUNCTION recorrencias_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_sessao uuid := app_usuario();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ativa' OR NEW.ocorrencias_geradas <> 0 OR NEW.bloqueio_codigo IS NOT NULL
       OR NEW.duplicidade_confirmada_por IS NOT NULL OR NEW.editores_sensiveis <> ARRAY[]::uuid[] THEN
      RAISE EXCEPTION 'recorrencias: a recorrência nasce ativa, sem geração e sem edição'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('cancelada', 'encerrada') THEN
    RAISE EXCEPTION 'recorrencias: recorrência cancelada ou encerrada não muda' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.organizacao_id, NEW.tipo_titulo, NEW.criado_por, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.organizacao_id, OLD.tipo_titulo, OLD.criado_por, OLD.created_at) THEN
    RAISE EXCEPTION 'recorrencias: a origem da recorrência não muda' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'pausada' AND NEW.status = 'encerrada' THEN
    RAISE EXCEPTION 'recorrencias: recorrência pausada só volta a ativa ou é cancelada'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.editores_sensiveis IS DISTINCT FROM OLD.editores_sensiveis
     AND (v_sessao IS NULL OR v_sessao = ANY (OLD.editores_sensiveis)
          OR NEW.editores_sensiveis IS DISTINCT FROM array_append(OLD.editores_sensiveis, v_sessao)) THEN
    RAISE EXCEPTION 'recorrencias: a edição sensível é do usuário da sessão' USING ERRCODE = '42501';
  END IF;
  IF ((NEW.pessoa_id, NEW.multa_pct, NEW.juros_mes_pct, NEW.desconto_valor, NEW.desconto_dias, NEW.frequencia,
      NEW.intervalo, NEW.unidade_intervalo, NEW.dia_referencia, NEW.inicio, NEW.fim, NEW.ocorrencias_max)
     IS DISTINCT FROM
     (OLD.pessoa_id, OLD.multa_pct, OLD.juros_mes_pct, OLD.desconto_valor, OLD.desconto_dias, OLD.frequencia,
      OLD.intervalo, OLD.unidade_intervalo, OLD.dia_referencia, OLD.inicio, OLD.fim, OLD.ocorrencias_max)
      OR NEW.proxima_data < OLD.proxima_data)
     AND (v_sessao = NEW.criado_por OR v_sessao = ANY (NEW.editores_sensiveis)) IS NOT TRUE THEN
    RAISE EXCEPTION 'recorrencias: mudar campo sensível exige registrar o editor' USING ERRCODE = '42501';
  END IF;

  -- Bloqueio e confirmação são da próxima data: na seguinte, nada foi tentado nem confirmado ainda.
  IF NEW.proxima_data IS DISTINCT FROM OLD.proxima_data
     AND num_nonnulls(NEW.bloqueio_codigo, NEW.duplicidade_confirmada_por) > 0 THEN
    RAISE EXCEPTION 'recorrencias: mudar a próxima data exige limpar o bloqueio e a confirmação'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.duplicidade_confirmada_por IS NOT NULL
     AND (NEW.duplicidade_confirmada_por, NEW.duplicidade_justificativa)
         IS DISTINCT FROM (OLD.duplicidade_confirmada_por, OLD.duplicidade_justificativa)
     AND NEW.duplicidade_confirmada_por IS DISTINCT FROM v_sessao THEN
    RAISE EXCEPTION 'recorrencias: quem confirma a duplicidade é o usuário da sessão' USING ERRCODE = '42501';
  END IF;

  -- Desde quando espera: a primeira vez. Outro código é outro motivo, com data nova.
  IF NEW.bloqueio_codigo IS DISTINCT FROM OLD.bloqueio_codigo THEN
    NEW.bloqueada_em := CASE WHEN NEW.bloqueio_codigo IS NOT NULL THEN now() END;
  ELSE
    NEW.bloqueada_em := OLD.bloqueada_em;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END$$;

CREATE TRIGGER recorrencias_proteger BEFORE INSERT OR UPDATE ON recorrencias
  FOR EACH ROW EXECUTE FUNCTION recorrencias_proteger();

-- -----------------------------------------------------------------------------
-- 9. As partes. Todas travam a recorrência primeiro e só entram, mudam ou saem com ela viva. Rodam como quem
--    chama (sem SECURITY DEFINER): de outra empresa, a recorrência não aparece, nada é travado nem respondido, e o
--    RLS e a FK recusam em seguida.
-- -----------------------------------------------------------------------------
-- Rateio e valor são campos sensíveis (RN-10). Na criação, quem grava é quem criou.
CREATE FUNCTION recorrencia_exigir_editor(p_org uuid, p_recorrencia uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_recorrencia recorrencias%ROWTYPE;
BEGIN
  SELECT * INTO v_recorrencia FROM recorrencias r
   WHERE r.organizacao_id = p_org AND r.id = p_recorrencia
     FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_recorrencia.status NOT IN ('ativa', 'pausada') THEN
    RAISE EXCEPTION 'recorrencias: recorrência cancelada ou encerrada não muda' USING ERRCODE = '42501';
  END IF;
  IF (app_usuario() = v_recorrencia.criado_por
      OR app_usuario() = ANY (v_recorrencia.editores_sensiveis)) IS NOT TRUE THEN
    RAISE EXCEPTION 'recorrencias: mudar campo sensível exige registrar o editor' USING ERRCODE = '42501';
  END IF;
END$$;

CREATE FUNCTION recorrencia_partes_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM recorrencia_exigir_editor(OLD.organizacao_id, OLD.recorrencia_id);
    RETURN OLD;
  END IF;
  PERFORM recorrencia_exigir_editor(NEW.organizacao_id, NEW.recorrencia_id);
  RETURN NEW;
END$$;

-- O rateio se troca apagando e inserindo: não há UPDATE.
CREATE TRIGGER recorrencia_rateios_proteger BEFORE INSERT OR DELETE ON recorrencia_rateios
  FOR EACH ROW EXECUTE FUNCTION recorrencia_partes_proteger();
CREATE TRIGGER recorrencia_rateios_sem_update BEFORE UPDATE ON recorrencia_rateios
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER recorrencia_valores_entrar BEFORE INSERT ON recorrencia_valores
  FOR EACH ROW EXECUTE FUNCTION recorrencia_partes_proteger();

-- O valor errado se corrige no lugar só enquanto nenhum título saiu a partir da vigência: depois, a correção
-- apagaria o valor com que o título saiu. Uma linha nova preserva os dois, e pode valer desde antes dele.
CREATE FUNCTION recorrencia_valores_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.id, NEW.organizacao_id, NEW.recorrencia_id, NEW.vigente_desde, NEW.criado_por, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organizacao_id, OLD.recorrencia_id, OLD.vigente_desde, OLD.criado_por, OLD.created_at) THEN
    RAISE EXCEPTION 'recorrencia_valores: só o valor se corrige' USING ERRCODE = '42501';
  END IF;
  PERFORM recorrencia_exigir_editor(OLD.organizacao_id, OLD.recorrencia_id);
  IF EXISTS (SELECT 1 FROM recorrencia_geracoes g
              WHERE g.organizacao_id = OLD.organizacao_id AND g.recorrencia_id = OLD.recorrencia_id
                AND g.data_referencia >= OLD.vigente_desde) THEN
    RAISE EXCEPTION 'recorrencia_valores: valor já usado em título gerado não muda' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER recorrencia_valores_proteger BEFORE UPDATE ON recorrencia_valores
  FOR EACH ROW EXECUTE FUNCTION recorrencia_valores_proteger();

-- O título da geração é do mesmo tipo, do criador da recorrência, e traz todos os impedidos dela (D115 c).
CREATE FUNCTION recorrencia_geracoes_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_recorrencia recorrencias%ROWTYPE;
BEGIN
  SELECT * INTO v_recorrencia FROM recorrencias r
   WHERE r.organizacao_id = NEW.organizacao_id AND r.id = NEW.recorrencia_id
     FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF v_recorrencia.status <> 'ativa' OR v_recorrencia.proxima_data IS DISTINCT FROM NEW.data_referencia THEN
    RAISE EXCEPTION 'recorrencia_geracoes: só se gera a próxima data de uma recorrência ativa'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM titulos t
              WHERE t.organizacao_id = NEW.organizacao_id AND t.id = NEW.titulo_id
                AND (t.tipo <> v_recorrencia.tipo_titulo OR t.criado_por <> v_recorrencia.criado_por
                     OR NOT t.editores_sensiveis @> v_recorrencia.editores_sensiveis)) THEN
    RAISE EXCEPTION 'recorrencia_geracoes: o título não traz o tipo, o criador e os editores da recorrência'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER recorrencia_geracoes_proteger BEFORE INSERT ON recorrencia_geracoes
  FOR EACH ROW EXECUTE FUNCTION recorrencia_geracoes_proteger();

-- -----------------------------------------------------------------------------
-- 10. No COMMIT, a recorrência fecha. A mesma conferência serve às quatro tabelas.
-- -----------------------------------------------------------------------------
CREATE FUNCTION recorrencias_fecha() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp SET plan_cache_mode = force_custom_plan AS $$
DECLARE
  v_linha jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  v_org uuid := v_linha ->> 'organizacao_id';
  v_id uuid := CASE WHEN TG_TABLE_NAME = 'recorrencias' THEN v_linha ->> 'id' ELSE v_linha ->> 'recorrencia_id' END;
  v_recorrencia recorrencias%ROWTYPE;
  v_rateio record;
  v_geracoes record;
BEGIN
  -- O estado de agora, não o de quando o gatilho foi agendado.
  SELECT * INTO v_recorrencia FROM recorrencias r WHERE r.organizacao_id = v_org AND r.id = v_id;

  SELECT count(*) AS linhas, sum(x.percentual) AS total INTO v_rateio
    FROM recorrencia_rateios x WHERE x.organizacao_id = v_org AND x.recorrencia_id = v_id;
  IF v_rateio.total IS DISTINCT FROM 100 OR v_rateio.linhas > 100 THEN
    RAISE EXCEPTION 'recorrencias: o rateio precisa somar 100%%, em até 100 linhas' USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM recorrencia_valores x
                  WHERE x.organizacao_id = v_org AND x.recorrencia_id = v_id
                    AND x.vigente_desde <= v_recorrencia.inicio) THEN
    RAISE EXCEPTION 'recorrencias: falta o valor desde o início' USING ERRCODE = '23514';
  END IF;
  -- Dos valores que ainda valem para alguma data a gerar: o vigente na próxima e os seguintes.
  IF v_recorrencia.proxima_data IS NOT NULL AND EXISTS (
       SELECT 1 FROM recorrencia_valores x
        WHERE x.organizacao_id = v_org AND x.recorrencia_id = v_id
          AND x.valor <= v_recorrencia.desconto_valor
          AND x.vigente_desde >= (SELECT max(y.vigente_desde) FROM recorrencia_valores y
                                   WHERE y.organizacao_id = v_org AND y.recorrencia_id = v_id
                                     AND y.vigente_desde <= v_recorrencia.proxima_data)) THEN
    RAISE EXCEPTION 'recorrencias: o desconto precisa ser menor que o valor' USING ERRCODE = '23514';
  END IF;

  SELECT count(*) AS total, max(g.data_referencia) AS ultima INTO v_geracoes
    FROM recorrencia_geracoes g WHERE g.organizacao_id = v_org AND g.recorrencia_id = v_id;
  IF v_geracoes.total <> v_recorrencia.ocorrencias_geradas OR v_recorrencia.proxima_data <= v_geracoes.ultima THEN
    RAISE EXCEPTION 'recorrencias: o contador e a próxima data não acompanham os títulos gerados'
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER recorrencias_fecha AFTER INSERT OR UPDATE ON recorrencias
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION recorrencias_fecha();
CREATE CONSTRAINT TRIGGER recorrencia_rateios_fecha AFTER INSERT OR DELETE ON recorrencia_rateios
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION recorrencias_fecha();
CREATE CONSTRAINT TRIGGER recorrencia_valores_fecha AFTER INSERT OR UPDATE ON recorrencia_valores
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION recorrencias_fecha();
CREATE CONSTRAINT TRIGGER recorrencia_geracoes_fecha AFTER INSERT ON recorrencia_geracoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION recorrencias_fecha();

-- -----------------------------------------------------------------------------
-- 11. O título gerado nasce com os impedidos da recorrência (RN-08, D115 c). Corpo da 08d; muda só a recusa do
--     INSERT, que deixa de valer para o sistema. Quem está na sessão continua sem poder criar título com editores.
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
    IF NEW.editores_sensiveis IS DISTINCT FROM ARRAY[]::uuid[] AND NOT app_sistema() THEN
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
-- 12. Ninguém chama as funções direto. recorrencia_exigir_editor roda como quem grava: precisa do EXECUTE.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION recorrencias_proteger(), recorrencia_partes_proteger(),
  recorrencia_valores_proteger(), recorrencia_geracoes_proteger(), recorrencias_fecha(),
  recorrencia_exigir_editor(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION recorrencia_exigir_editor(uuid, uuid) TO zflow_app;

COMMIT;
