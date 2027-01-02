-- =============================================================================
-- ZFlow · migration 10b recorrencias_atraso (S8.F1; P-78, D121, D119 i)
--   1. recorrencias.atraso_liberado_ate: até que vencimento a pessoa mandou gerar com mais de 30 dias de atraso.
--      Nasce nula; só uma pessoa na sessão muda, só na ativa, só para a frente e no máximo até hoje. Fica gravada
--      quando a recorrência anda, pausa ou termina;
--   2. categorias_em_uso passa a olhar também o rateio de recorrência ativa ou pausada;
--   3. o rateio da recorrência trava a categoria (FOR SHARE) e só aceita a analítica: a FK sozinha não espera quem
--      está mudando a categoria, e a mudança não veria o rateio ainda sem COMMIT.
-- Pular as atrasadas não pede nada novo: avançar a próxima data já é livre, com o bloqueio limpo no mesmo UPDATE.
-- Os 30 dias e o fuso da empresa ficam no service: aqui o teto é o dia seguinte em UTC, que cobre todo fuso.
-- Sem CHECK: a coluna não depende de outra (o início pode passar dela), e "hoje" não cabe num CHECK.
-- Recusas: 42501 na liberação; 23514 na categoria. Os textos são fixos: o service traduz pelo texto exato.
--
-- Trava: categoria depois da recorrência, a ordem global da migration 10. O service já trava as categorias antes,
-- com a mesma força: para ele, nada espera a mais.
--
-- Produção: ACCESS EXCLUSIVE em recorrencias e SHARE ROW EXCLUSIVE em recorrencia_rateios, por instantes: coluna
-- nula e sem padrão não reescreve nem lê a tabela. Sem backfill.
-- Trava ocupada por mais de 400 ms: a migration desiste (55P03) e nada muda; marque com
-- npx prisma migrate resolve --rolled-back 20270102150739_recorrencias_atraso e rode de novo.
-- Compatível com a API anterior: ela não conhece a coluna, e já trava e confere a categoria do mesmo jeito.
-- Rollback (como dono do schema, com a API anterior; perde as liberações):
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';
--   recriar recorrencias_proteger() com CREATE OR REPLACE e o texto da 20270101233323_recorrencias;
--   recriar categorias_em_uso() com CREATE OR REPLACE e o texto da 20261223165123_livro_movimentacoes;
--   ALTER TABLE recorrencias DROP COLUMN atraso_liberado_ate;
--   DROP TRIGGER recorrencia_rateios_travar_categoria ON recorrencia_rateios;
--   DROP FUNCTION recorrencia_rateios_travar_categoria();
--   DELETE FROM _prisma_migrations WHERE migration_name = '20270102150739_recorrencias_atraso';
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. A coluna. Só UPDATE: nasce nula, e o Prisma não a envia no INSERT.
-- -----------------------------------------------------------------------------
ALTER TABLE "recorrencias" ADD COLUMN "atraso_liberado_ate" DATE;
GRANT UPDATE (atraso_liberado_ate) ON recorrencias TO zflow_app;

-- -----------------------------------------------------------------------------
-- 2. Corpo da migration 10; muda só a liberação do atraso: nasce nula, e o bloco da D121.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION recorrencias_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_sessao uuid := app_usuario();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ativa' OR NEW.ocorrencias_geradas <> 0 OR NEW.bloqueio_codigo IS NOT NULL
       OR NEW.duplicidade_confirmada_por IS NOT NULL OR NEW.atraso_liberado_ate IS NOT NULL
       OR NEW.editores_sensiveis <> ARRAY[]::uuid[] THEN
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

  -- D121 b: liberar o atraso é decisão de uma pessoa, e não se desfaz. "Hoje" é do fuso da empresa, que pode
  -- estar um dia à frente do UTC.
  IF NEW.atraso_liberado_ate IS DISTINCT FROM OLD.atraso_liberado_ate THEN
    IF v_sessao IS NULL OR app_sistema() THEN
      RAISE EXCEPTION 'recorrencias: quem libera o atraso é o usuário da sessão' USING ERRCODE = '42501';
    END IF;
    IF OLD.status <> 'ativa' OR NEW.status <> 'ativa' THEN
      RAISE EXCEPTION 'recorrencias: só a recorrência ativa tem o atraso liberado' USING ERRCODE = '42501';
    END IF;
    IF NEW.atraso_liberado_ate IS NULL OR NEW.atraso_liberado_ate < OLD.atraso_liberado_ate
       OR NEW.atraso_liberado_ate > (now() AT TIME ZONE 'UTC')::date + 1 THEN
      RAISE EXCEPTION 'recorrencias: a liberação do atraso só avança, e no máximo até hoje'
        USING ERRCODE = '42501';
    END IF;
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

-- -----------------------------------------------------------------------------
-- 3. Categoria no rateio de recorrência viva também está em uso. Corpo da 20261223165123_livro_movimentacoes, com
--    mais um EXISTS. A mensagem fica igual: RECUSA_CATEGORIA_EM_USO (conflitos-do-plano.ts) a reconhece pelo texto
--    exato.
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
                 WHERE c.organizacao_id = NEW.organizacao_id AND c.categoria_id = NEW.id)
     OR EXISTS (SELECT 1
                  FROM recorrencia_rateios x
                  JOIN recorrencias rec ON rec.organizacao_id = x.organizacao_id AND rec.id = x.recorrencia_id
                 WHERE x.organizacao_id = NEW.organizacao_id
                   AND x.categoria_id = NEW.id
                   AND rec.status IN ('ativa', 'pausada')) THEN
    RAISE EXCEPTION 'categorias: categoria com rateio de título não cancelado não muda analitica nem natureza'
      USING ERRCODE = '23514', CONSTRAINT = 'categorias_em_uso';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 4. A outra ponta da corrida. Roda como quem chama (sem SECURITY DEFINER): de outra empresa, a categoria não
--    aparece, nada é travado nem respondido, e o RLS e a FK recusam em seguida. Depois de
--    recorrencia_rateios_proteger, que trava a recorrência: os gatilhos rodam em ordem alfabética.
-- -----------------------------------------------------------------------------
CREATE FUNCTION recorrencia_rateios_travar_categoria() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_analitica boolean;
BEGIN
  SELECT c.analitica INTO v_analitica FROM categorias c
   WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.categoria_id
     FOR SHARE;
  IF NOT v_analitica THEN
    RAISE EXCEPTION 'recorrencia_rateios: o rateio só aceita categoria analítica' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER recorrencia_rateios_travar_categoria BEFORE INSERT ON recorrencia_rateios
  FOR EACH ROW EXECUTE FUNCTION recorrencia_rateios_travar_categoria();

-- Ninguém chama a função direto. As recriadas mantêm o REVOKE de antes.
REVOKE EXECUTE ON FUNCTION recorrencia_rateios_travar_categoria() FROM PUBLIC;

COMMIT;
