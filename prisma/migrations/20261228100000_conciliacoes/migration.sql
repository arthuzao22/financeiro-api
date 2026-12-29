-- =============================================================================
-- ZFlow · migration 09b conciliacoes (S7.2b, docs/04 P14; RN-04, RN-17, RN-19, RN-20; D83 k, D97, D100)
-- Quais linhas do extrato são quais movimentações do livro.
--   1. conciliacoes (ativa -> desfeita, só isso) e conciliacao_itens (uma linha do extrato OU uma movimentação);
--   2. mesma empresa e mesma conta pelas FKs: as três passam por conta_id;
--   3. cada linha e cada movimentação em no máximo uma conciliação ativa (únicos parciais);
--   4. no COMMIT: ao menos uma linha e uma movimentação, somas com sinal iguais ao centavo (RN-20) e nenhuma
--      linha anulada;
--   5. os itens entram só na transação que cria a conciliação. Só INSERT;
--   6. desfazer (RN-19) exige justificativa, acontece uma vez e solta os itens aqui mesmo: a aplicação não tem
--      UPDATE em conciliacao_itens. As datas são do banco;
--   7. movimentação conciliada não se estorna (movimentacoes_nao_conciliada). A já estornada e o estorno se
--      conciliam: o pagamento devolvido aparece em duas linhas do extrato (D83 k);
--   8. importação com linha conciliada não se desfaz (extrato_linhas_anuladas, recriada).
-- 42501 = recusa de regra; 23514 = conteúdo inválido; 23503 = FK; 23505 = linha ou movimentação já conciliada.
-- Os textos das mensagens são fixos: o service traduz pelo texto exato.
--
-- Sem coluna de situação em extrato_linhas: conciliada é ter item ativo. Nada a manter coerente.
--
-- Trava: conciliar e desfazer travam a conta (FOR NO KEY UPDATE) até o COMMIT. É a trava que o estorno pega em
-- movimentacoes_lancar e que o desfazer da importação pega em importacoes_extrato_transicao; quem chega depois
-- espera e vê o que ficou gravado. O service trava a conta antes, na ordem global: título < parcelas < pessoa <
-- categorias < centros < conta < importação ou conciliação.
--
-- A conferência do COMMIT é da conciliação, não do item: por item, 10.000 itens a refariam 10.000 vezes. Cada
-- INSERT de itens faz um UPDATE sem mudança na conciliação, que agenda a conferência outra vez: nem com SET
-- CONSTRAINTS ... IMMEDIATE entra item sem ela. Grave os itens em poucos comandos, não um a um.
--
-- Planos: a conexão do pool guarda o plano das FKs. Feito com a tabela pequena, ele relê a conta inteira a cada
-- item. conciliacao_itens_planejar manda planejar a cada comando, até o fim da transação; as consultas dos
-- gatilhos que juntam tabelas usam EXECUTE (texto fixo) pela mesma razão.
--
-- Produção: tabelas novas e vazias, sem backfill. Até o COMMIT, SHARE ROW EXCLUSIVE em contas_financeiras,
-- usuarios e movimentacoes (ler segue, gravar espera) e ACCESS EXCLUSIVE em extrato_linhas (ler também espera),
-- por instantes. O que cresce com o livro é o índice novo de movimentacoes, por isso ela vem por último. Trava
-- ocupada por mais de 400 ms: a migration desiste (55P03) e nada muda; marque com
-- npx prisma migrate resolve --rolled-back 20261228100000_conciliacoes e rode de novo.
-- Compatível com a API anterior: ela não conhece as tabelas, e sem conciliação nada muda no estorno nem no
-- desfazer da importação.
-- Rollback (como dono do schema, junto com a API anterior; perde as conciliações):
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';
--   DROP TRIGGER movimentacoes_nao_conciliada ON movimentacoes;
--   recriar extrato_linhas_anuladas() com CREATE OR REPLACE e o texto da 20261227100000_extratos;
--   DROP TABLE conciliacao_itens, conciliacoes;
--   DROP FUNCTION movimentacoes_nao_conciliada(), conciliacoes_abrir(), conciliacoes_transicao(),
--     conciliacoes_soltar(), conciliacoes_fecha(), conciliacao_itens_planejar(), conciliacao_itens_entrar(),
--     conciliacao_itens_proteger(), conciliacao_itens_soltos();
--   DROP INDEX movimentacoes_conta_uk, extrato_linhas_conta_uk;
--   CREATE UNIQUE INDEX extrato_linhas_organizacao_id_uk ON extrato_linhas (organizacao_id, id);
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261228100000_conciliacoes';
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Id UUIDv7 gerado na aplicação.
-- -----------------------------------------------------------------------------
CREATE TABLE "conciliacoes" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "conta_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ativa',
    "criada_por" UUID NOT NULL,
    "desfeita_por" UUID,
    "desfeita_em" TIMESTAMPTZ(6),
    "justificativa_desfazer" TEXT,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conciliacoes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "conciliacao_itens" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "conciliacao_id" UUID NOT NULL,
    "conta_id" UUID NOT NULL,
    "extrato_linha_id" UUID,
    "movimentacao_id" UUID,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "conciliacao_itens_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs: tudo o que se decide olhando só a linha. RN-17: de 10 a 500 caracteres.
-- -----------------------------------------------------------------------------
ALTER TABLE conciliacoes
  ADD CONSTRAINT conciliacoes_status_ck CHECK (status IN ('ativa', 'desfeita')),
  ADD CONSTRAINT conciliacoes_desfeita_ck CHECK (
        num_nonnulls(desfeita_por, desfeita_em, justificativa_desfazer)
          = CASE WHEN status = 'desfeita' THEN 3 ELSE 0 END
    AND (justificativa_desfazer IS NULL
         OR (char_length(justificativa_desfazer) <= 500
             AND char_length(regexp_replace(justificativa_desfazer, '^\s+|\s+$', '', 'g')) >= 10))),
  ADD CONSTRAINT conciliacoes_versao_ck CHECK (versao >= 1);

ALTER TABLE conciliacao_itens
  ADD CONSTRAINT conciliacao_itens_lado_ck CHECK (num_nonnulls(extrato_linha_id, movimentacao_id) = 1);

-- -----------------------------------------------------------------------------
-- 3. Índices. Os únicos dos itens valem só entre os ativos: desfazer libera linha e movimentação.
--    extrato_linhas_conta_uk toma o lugar de extrato_linhas_organizacao_id_uk, que a 09 criou para esta FK e
--    ninguém usa.
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX "conciliacoes_conta_uk" ON "conciliacoes"("organizacao_id", "conta_id", "id");
CREATE INDEX "conciliacao_itens_conciliacao_ix" ON "conciliacao_itens"("organizacao_id", "conciliacao_id", "id");
CREATE UNIQUE INDEX "conciliacao_itens_linha_uk" ON "conciliacao_itens"("organizacao_id", "extrato_linha_id") WHERE (ativo AND (extrato_linha_id IS NOT NULL));
CREATE UNIQUE INDEX "conciliacao_itens_movimentacao_uk" ON "conciliacao_itens"("organizacao_id", "movimentacao_id") WHERE (ativo AND (movimentacao_id IS NOT NULL));
CREATE UNIQUE INDEX "extrato_linhas_conta_uk" ON "extrato_linhas"("organizacao_id", "conta_id", "id");
DROP INDEX "extrato_linhas_organizacao_id_uk";

-- -----------------------------------------------------------------------------
-- 4. FKs compostas (organizacao_id, conta_id, x_id): nada liga empresas nem contas diferentes. A de
--    movimentacoes fica no passo 13.
-- -----------------------------------------------------------------------------
ALTER TABLE "conciliacoes" ADD CONSTRAINT "conciliacoes_conta_fk" FOREIGN KEY ("organizacao_id", "conta_id") REFERENCES "contas_financeiras"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "conciliacoes" ADD CONSTRAINT "conciliacoes_criada_por_fk" FOREIGN KEY ("criada_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "conciliacoes" ADD CONSTRAINT "conciliacoes_desfeita_por_fk" FOREIGN KEY ("desfeita_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "conciliacao_itens" ADD CONSTRAINT "conciliacao_itens_conciliacao_fk" FOREIGN KEY ("organizacao_id", "conta_id", "conciliacao_id") REFERENCES "conciliacoes"("organizacao_id", "conta_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "conciliacao_itens" ADD CONSTRAINT "conciliacao_itens_linha_fk" FOREIGN KEY ("organizacao_id", "conta_id", "extrato_linha_id") REFERENCES "extrato_linhas"("organizacao_id", "conta_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 5. RLS (falha fechado). Lê a empresa, o admin (suporte) e o sistema; grava a empresa ou o sistema, nunca em
--    somente leitura. criada_por é o usuário da sessão; outro, só o sistema. Sem política de UPDATE nos
--    itens nem de DELETE em nenhuma.
-- -----------------------------------------------------------------------------
ALTER TABLE conciliacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON conciliacoes FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON conciliacoes FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema())
              AND (criada_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());
CREATE POLICY alterar ON conciliacoes FOR UPDATE
  USING (organizacao_id = app_org() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

ALTER TABLE conciliacao_itens ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON conciliacao_itens FOR SELECT
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON conciliacao_itens FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 6. GRANT por coluna, sem DELETE. Coluna nova precisa de GRANT próprio. status, versao e ativo entram no
--    INSERT porque o Prisma envia o valor padrão deles; os gatilhos não aceitam outro estado. updated_at: o
--    executor de transições o envia, e o gatilho o troca pelo now() do banco.
-- -----------------------------------------------------------------------------
GRANT SELECT ON conciliacoes, conciliacao_itens TO zflow_app;
GRANT INSERT (id, organizacao_id, conta_id, status, criada_por, versao) ON conciliacoes TO zflow_app;
GRANT UPDATE (status, desfeita_por, justificativa_desfazer, versao, updated_at) ON conciliacoes TO zflow_app;
GRANT INSERT (id, organizacao_id, conciliacao_id, conta_id, extrato_linha_id, movimentacao_id, ativo)
  ON conciliacao_itens TO zflow_app;

-- -----------------------------------------------------------------------------
-- 7. Nada se apaga, com o gatilho genérico da fundação: vale também para o dono.
-- -----------------------------------------------------------------------------
CREATE TRIGGER conciliacoes_sem_delete BEFORE DELETE ON conciliacoes
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER conciliacoes_sem_truncate BEFORE TRUNCATE ON conciliacoes
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER conciliacao_itens_sem_delete BEFORE DELETE ON conciliacao_itens
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER conciliacao_itens_sem_truncate BEFORE TRUNCATE ON conciliacao_itens
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- -----------------------------------------------------------------------------
-- 8. A conciliação nasce ativa, em conta ativa, com a conta travada. BEFORE: a FK pede KEY SHARE na conta, e
--    pegar a trava forte depois dela daria impasse entre duas conciliações. Roda como quem chama (sem SECURITY
--    DEFINER): não trava nem responde nada sobre conta de outra empresa, que o RLS e a FK recusam em seguida.
-- -----------------------------------------------------------------------------
CREATE FUNCTION conciliacoes_abrir() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_ativo boolean;
BEGIN
  IF NEW.status <> 'ativa' THEN
    RAISE EXCEPTION 'conciliacoes: a conciliação nasce ativa' USING ERRCODE = '42501';
  END IF;
  SELECT c.ativo INTO v_ativo
    FROM contas_financeiras c
   WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.conta_id
     FOR NO KEY UPDATE;
  IF NOT v_ativo THEN
    RAISE EXCEPTION 'conciliacoes: conta inativa não se concilia' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER conciliacoes_abrir BEFORE INSERT ON conciliacoes
  FOR EACH ROW EXECUTE FUNCTION conciliacoes_abrir();

-- -----------------------------------------------------------------------------
-- 9. O único UPDATE que muda algo é desfazer, uma vez, também em conta inativa. O UPDATE sem mudança passa: é o
--    de conciliacao_itens_entrar, e só agenda a conferência do COMMIT. Os CHECKs exigem os três campos.
-- -----------------------------------------------------------------------------
CREATE FUNCTION conciliacoes_transicao() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.organizacao_id, NEW.conta_id, NEW.criada_por, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.organizacao_id, OLD.conta_id, OLD.criada_por, OLD.created_at) THEN
    RAISE EXCEPTION 'conciliacoes: a origem da conciliação não muda' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'desfeita' THEN
    RAISE EXCEPTION 'conciliacoes: a conciliação já foi desfeita' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'ativa' THEN
    RAISE EXCEPTION 'conciliacoes: a conciliação ativa só muda ao ser desfeita' USING ERRCODE = '42501';
  END IF;
  IF NEW.desfeita_por IS DISTINCT FROM app_usuario() AND NOT app_sistema() THEN
    RAISE EXCEPTION 'conciliacoes: quem desfaz é o usuário da sessão' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM contas_financeiras c
    WHERE c.organizacao_id = OLD.organizacao_id AND c.id = OLD.conta_id FOR NO KEY UPDATE;
  NEW.desfeita_em := now();
  NEW.updated_at := now();
  RETURN NEW;
END$$;

CREATE TRIGGER conciliacoes_transicao BEFORE UPDATE ON conciliacoes
  FOR EACH ROW EXECUTE FUNCTION conciliacoes_transicao();

-- Solta todos os itens. Roda como o dono: a aplicação não muda item.
CREATE FUNCTION conciliacoes_soltar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE conciliacao_itens i SET ativo = false
   WHERE i.organizacao_id = NEW.organizacao_id AND i.conciliacao_id = NEW.id;
  RETURN NULL;
END$$;

-- O nome vem antes de conciliacoes_fecha: com SET CONSTRAINTS IMMEDIATE, solta os itens e só então confere.
CREATE TRIGGER conciliacoes_desligar AFTER UPDATE ON conciliacoes
  FOR EACH ROW WHEN (OLD.status = 'ativa' AND NEW.status = 'desfeita')
  EXECUTE FUNCTION conciliacoes_soltar();

-- -----------------------------------------------------------------------------
-- 10. No COMMIT, a conciliação fecha (RN-20). Linhas, movimentações e itens não mudam de valor, então a soma
--     conferida aqui vale para sempre. As junções vão só pela chave primária: a FK já garantiu empresa e conta.
-- -----------------------------------------------------------------------------
CREATE FUNCTION conciliacoes_fecha() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_status text;
  v_total record;
BEGIN
  -- O estado de agora, não o de quando o gatilho foi agendado.
  SELECT c.status INTO v_status FROM conciliacoes c WHERE c.id = NEW.id;
  EXECUTE $consulta$
    SELECT count(l.id) AS linhas, count(m.id) AS movimentacoes, count(*) FILTER (WHERE i.ativo) AS ativos,
           sum(l.valor) AS do_extrato,
           sum(CASE m.sentido WHEN 'entrada' THEN m.valor ELSE -m.valor END) AS do_livro,
           bool_or(l.anulada_em IS NOT NULL) AS anulada
      FROM conciliacao_itens i
      LEFT JOIN extrato_linhas l ON l.id = i.extrato_linha_id
      LEFT JOIN movimentacoes m ON m.id = i.movimentacao_id
     WHERE i.organizacao_id = $1 AND i.conciliacao_id = $2
  $consulta$ INTO v_total USING NEW.organizacao_id, NEW.id;

  IF v_total.linhas = 0 OR v_total.movimentacoes = 0 THEN
    RAISE EXCEPTION 'conciliacoes: a conciliação precisa de ao menos uma linha do extrato e uma movimentação'
      USING ERRCODE = '23514';
  END IF;
  IF v_total.do_extrato <> v_total.do_livro THEN
    RAISE EXCEPTION 'conciliacoes: a soma das linhas do extrato não é igual à das movimentações'
      USING ERRCODE = '23514';
  END IF;
  IF v_total.ativos
     <> (CASE v_status WHEN 'ativa' THEN v_total.linhas + v_total.movimentacoes ELSE 0 END) THEN
    RAISE EXCEPTION 'conciliacoes: os itens não acompanham o estado da conciliação' USING ERRCODE = '42501';
  END IF;
  -- A desfeita pode ter linha anulada depois.
  IF v_status = 'ativa' AND v_total.anulada THEN
    RAISE EXCEPTION 'conciliacoes: linha de extrato anulada não se concilia' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER conciliacoes_fecha AFTER INSERT OR UPDATE ON conciliacoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION conciliacoes_fecha();

-- -----------------------------------------------------------------------------
-- 11. Os itens entram só com a conciliação, na mesma transação (created_at é o início dela e só o banco o
--     grava), e saem só com ela desfeita.
-- -----------------------------------------------------------------------------
-- Antes das FKs. Vale até o fim da transação, como um SET LOCAL.
CREATE FUNCTION conciliacao_itens_planejar() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM set_config('plan_cache_mode', 'force_custom_plan', true);
  RETURN NULL;
END$$;

CREATE TRIGGER conciliacao_itens_planejar BEFORE INSERT ON conciliacao_itens
  FOR EACH STATEMENT EXECUTE FUNCTION conciliacao_itens_planejar();

CREATE FUNCTION conciliacao_itens_entrar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fora boolean;
BEGIN
  EXECUTE $consulta$
    SELECT EXISTS (SELECT 1 FROM (SELECT DISTINCT n.conciliacao_id FROM novas n) d
                     JOIN conciliacoes c ON c.id = d.conciliacao_id
                    WHERE c.status <> 'ativa' OR c.created_at <> now())
  $consulta$ INTO v_fora;
  IF v_fora THEN
    RAISE EXCEPTION 'conciliacao_itens: o item entra só na transação que cria a conciliação'
      USING ERRCODE = '42501';
  END IF;
  -- Sem mudança: agenda conciliacoes_fecha de novo, agora com estes itens (ver o cabeçalho).
  EXECUTE $consulta$
    UPDATE conciliacoes c SET status = c.status
     WHERE c.id IN (SELECT n.conciliacao_id FROM novas n)
  $consulta$;
  RETURN NULL;
END$$;

CREATE TRIGGER conciliacao_itens_entrar AFTER INSERT ON conciliacao_itens
  REFERENCING NEW TABLE AS novas
  FOR EACH STATEMENT EXECUTE FUNCTION conciliacao_itens_entrar();

CREATE FUNCTION conciliacao_itens_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_item conciliacao_itens%ROWTYPE := NEW;
BEGIN
  v_item.ativo := true;
  IF NEW.ativo OR v_item IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'conciliacao_itens: o item da conciliação não muda' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER conciliacao_itens_proteger BEFORE UPDATE ON conciliacao_itens
  FOR EACH ROW EXECUTE FUNCTION conciliacao_itens_proteger();

CREATE FUNCTION conciliacao_itens_soltos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_ativa boolean;
BEGIN
  EXECUTE $consulta$
    SELECT EXISTS (SELECT 1 FROM (SELECT DISTINCT n.conciliacao_id FROM depois n) d
                     JOIN conciliacoes c ON c.id = d.conciliacao_id
                    WHERE c.status <> 'desfeita')
  $consulta$ INTO v_ativa;
  IF v_ativa THEN
    RAISE EXCEPTION 'conciliacao_itens: o item só se solta ao desfazer a conciliação' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER conciliacao_itens_soltos AFTER UPDATE ON conciliacao_itens
  REFERENCING NEW TABLE AS depois
  FOR EACH STATEMENT EXECUTE FUNCTION conciliacao_itens_soltos();

-- -----------------------------------------------------------------------------
-- 12. extrato_linhas_anuladas: o texto da 09 mais a linha conciliada (D97). Quem desfaz a importação já travou a
--     conta. O CREATE OR REPLACE mantém o dono, o gatilho e o REVOKE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION extrato_linhas_anuladas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conciliada boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM (SELECT DISTINCT n.organizacao_id, n.importacao_id, n.anulada_em FROM depois n) d
               JOIN importacoes_extrato i ON i.organizacao_id = d.organizacao_id AND i.id = d.importacao_id
              WHERE i.desfeita_em IS DISTINCT FROM d.anulada_em) THEN
    RAISE EXCEPTION 'extrato_linhas: a linha só se anula ao desfazer a importação' USING ERRCODE = '42501';
  END IF;
  EXECUTE $consulta$
    SELECT EXISTS (SELECT 1 FROM depois n
                     JOIN conciliacao_itens i ON i.organizacao_id = n.organizacao_id
                                             AND i.extrato_linha_id = n.id AND i.ativo)
  $consulta$ INTO v_conciliada;
  IF v_conciliada THEN
    RAISE EXCEPTION 'extrato_linhas: linha conciliada não se anula; desfaça a conciliação antes'
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

-- -----------------------------------------------------------------------------
-- 13. O livro, por último (ver "Produção"). Movimentação conciliada não se estorna (D83 k). O nome vem depois de
--     movimentacoes_lancar, que trava a conta: a conciliação que estava em curso já terminou e aparece aqui.
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX "movimentacoes_conta_uk" ON "movimentacoes"("organizacao_id", "conta_id", "id");
ALTER TABLE "conciliacao_itens" ADD CONSTRAINT "conciliacao_itens_movimentacao_fk" FOREIGN KEY ("organizacao_id", "conta_id", "movimentacao_id") REFERENCES "movimentacoes"("organizacao_id", "conta_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE FUNCTION movimentacoes_nao_conciliada() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp SET plan_cache_mode = force_custom_plan AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM conciliacao_itens i
              WHERE i.organizacao_id = NEW.organizacao_id AND i.movimentacao_id = NEW.estorno_de_id
                AND i.ativo) THEN
    RAISE EXCEPTION 'movimentacoes: movimentação conciliada não se estorna; desfaça a conciliação antes'
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER movimentacoes_nao_conciliada AFTER INSERT ON movimentacoes
  FOR EACH ROW WHEN (NEW.tipo = 'estorno')
  EXECUTE FUNCTION movimentacoes_nao_conciliada();

-- -----------------------------------------------------------------------------
-- 14. Ninguém chama as funções direto.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION conciliacoes_abrir(), conciliacoes_transicao(), conciliacoes_soltar(),
  conciliacoes_fecha(), conciliacao_itens_planejar(), conciliacao_itens_entrar(),
  conciliacao_itens_proteger(), conciliacao_itens_soltos(), movimentacoes_nao_conciliada() FROM PUBLIC;

COMMIT;
