-- =============================================================================
-- ZFlow · migration 03b plataforma_planos_protecoes (S2.1, correções da revisão de segurança)
-- Endurece a 20261215002124_plataforma_planos, já aplicada no local (não se edita):
--   1. fatura paga/cancelada é terminal e congela valores; paga_em/cancelada_em nos dois sentidos;
--      NF pode ser registrada depois do pagamento, uma vez;
--   2. arquivos.sha256 e confirmado_em só passam de nulo a valor;
--   3. arquivos.enviado_por = usuário do contexto (nulo só pelo sistema);
--   4. notificacoes.lida_em só passa de nulo a um instante que já passou, e não volta;
--   5. arquivo da NF da fatura: da empresa da fatura (FK composta) ou da titular do grupo (trigger);
--   6. política de leitura da assinatura com (SELECT app_grupo_da_org()) (avaliada uma vez).
--
-- Produção: tabelas novas e ainda vazias; triggers, CHECKs, FKs e políticas são só de catálogo.
-- Sem backfill. Rollback (como dono do schema):
--   DROP TRIGGER faturas_plataforma_proteger ON faturas_plataforma;
--   DROP TRIGGER arquivos_proteger ON arquivos; DROP TRIGGER notificacoes_proteger ON notificacoes;
--   DROP FUNCTION faturas_plataforma_proteger(), arquivos_proteger(), notificacoes_proteger();
--   ALTER TABLE faturas_plataforma DROP CONSTRAINT faturas_plataforma_nf_pdf_org_fk,
--     DROP CONSTRAINT faturas_plataforma_nf_xml_org_fk, DROP CONSTRAINT faturas_plataforma_paga_ck,
--     DROP CONSTRAINT faturas_plataforma_cancelada_ck;
--   e recriar os dois CHECKs de um sentido e as políticas arquivos.gravar e
--   assinaturas_plataforma.ler com o texto da migration anterior;
--   npx prisma migrate resolve --rolled-back 20261215003918_plataforma_planos_protecoes
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 5a. FK composta: na fatura de EMPRESA, o arquivo da NF é dessa empresa. MATCH SIMPLE: com
--     organizacao_id nulo (fatura de grupo) ela não confere; o trigger do item 1 cobre o grupo.
--     As FKs simples da migration anterior ficam (existência do arquivo nos dois casos).
-- -----------------------------------------------------------------------------
-- AddForeignKey
ALTER TABLE "faturas_plataforma" ADD CONSTRAINT "faturas_plataforma_nf_pdf_org_fk" FOREIGN KEY ("organizacao_id", "nf_pdf_arquivo_id") REFERENCES "arquivos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "faturas_plataforma" ADD CONSTRAINT "faturas_plataforma_nf_xml_org_fk" FOREIGN KEY ("organizacao_id", "nf_xml_arquivo_id") REFERENCES "arquivos"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 1a. Datas de pagamento e cancelamento nos dois sentidos: paga_em só (e sempre) na paga;
--     cancelada_em só (e sempre) na cancelada.
-- -----------------------------------------------------------------------------
ALTER TABLE faturas_plataforma
  DROP CONSTRAINT faturas_plataforma_paga_ck,
  DROP CONSTRAINT faturas_plataforma_cancelada_ck,
  ADD CONSTRAINT faturas_plataforma_paga_ck CHECK ((status = 'paga') = (paga_em IS NOT NULL)),
  ADD CONSTRAINT faturas_plataforma_cancelada_ck CHECK ((status = 'cancelada') = (cancelada_em IS NOT NULL));

-- -----------------------------------------------------------------------------
-- 1b/5b. Trigger da fatura (vale para todos, inclusive admin, sistema e dono: correção de fatura
--     terminal é cancelar e emitir outra, nunca reescrever). SQLSTATE 42501 nas regras de estado.
--     - 'paga' e 'cancelada' são terminais: o status não muda mais;
--     - fora de 'emitida'/'vencida': titular, competência, total, itens, vencimento, paga_em,
--       cancelada_em e motivo ficam congelados;
--     - NF na fatura PAGA: a nota costuma sair depois do pagamento, então pode ser REGISTRADA uma
--       vez (nf_numero nulo → preenchido, com os demais campos nf_*). Registrada, não muda mais.
--       Em 'emitida'/'vencida' a NF pode ser registrada e corrigida. Na CANCELADA, nada de NF.
--     - arquivo da NF (PDF/XML): da empresa da fatura ou, na fatura de grupo, da empresa titular
--       do grupo (SQLSTATE 23503). SECURITY DEFINER para ler arquivos e grupos sem o RLS.
-- -----------------------------------------------------------------------------
CREATE FUNCTION faturas_plataforma_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  dona uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IN ('paga', 'cancelada') THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'faturas_plataforma: fatura % é terminal', OLD.status USING ERRCODE = '42501';
    END IF;
    IF (NEW.organizacao_id, NEW.grupo_id, NEW.competencia, NEW.total, NEW.itens, NEW.vencimento,
        NEW.paga_em, NEW.cancelada_em, NEW.motivo_cancelamento)
       IS DISTINCT FROM
       (OLD.organizacao_id, OLD.grupo_id, OLD.competencia, OLD.total, OLD.itens, OLD.vencimento,
        OLD.paga_em, OLD.cancelada_em, OLD.motivo_cancelamento) THEN
      RAISE EXCEPTION 'faturas_plataforma: fatura % não muda de valor', OLD.status USING ERRCODE = '42501';
    END IF;
    IF (NEW.nf_numero, NEW.nf_emitida_em, NEW.nf_codigo_verificacao, NEW.nf_link, NEW.nf_pdf_arquivo_id,
        NEW.nf_xml_arquivo_id, NEW.nf_registrada_em)
       IS DISTINCT FROM
       (OLD.nf_numero, OLD.nf_emitida_em, OLD.nf_codigo_verificacao, OLD.nf_link, OLD.nf_pdf_arquivo_id,
        OLD.nf_xml_arquivo_id, OLD.nf_registrada_em)
       AND (OLD.status = 'cancelada' OR OLD.nf_numero IS NOT NULL) THEN
      RAISE EXCEPTION 'faturas_plataforma: NF da fatura % não muda', OLD.status USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.nf_pdf_arquivo_id IS NULL AND NEW.nf_xml_arquivo_id IS NULL THEN
    RETURN NEW;
  END IF;
  dona := coalesce(NEW.organizacao_id,
                   (SELECT g.titular_organizacao_id FROM grupos_economicos g WHERE g.id = NEW.grupo_id));
  IF EXISTS (SELECT 1
               FROM unnest(ARRAY[NEW.nf_pdf_arquivo_id, NEW.nf_xml_arquivo_id]) AS a(id)
              WHERE a.id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM arquivos x WHERE x.id = a.id AND x.organizacao_id = dona)) THEN
    RAISE EXCEPTION 'faturas_plataforma: arquivo da NF não é da empresa titular da fatura'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER faturas_plataforma_proteger BEFORE INSERT OR UPDATE ON faturas_plataforma
  FOR EACH ROW EXECUTE FUNCTION faturas_plataforma_proteger();

-- -----------------------------------------------------------------------------
-- 2. Arquivo: sha256 e confirmado_em só passam de nulo a valor (para todos).
-- -----------------------------------------------------------------------------
CREATE FUNCTION arquivos_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (OLD.sha256 IS NOT NULL AND NEW.sha256 IS DISTINCT FROM OLD.sha256)
     OR (OLD.confirmado_em IS NOT NULL AND NEW.confirmado_em IS DISTINCT FROM OLD.confirmado_em) THEN
    RAISE EXCEPTION 'arquivos: sha256 e confirmado_em não são regravados' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER arquivos_proteger BEFORE UPDATE ON arquivos
  FOR EACH ROW EXECUTE FUNCTION arquivos_proteger();

-- -----------------------------------------------------------------------------
-- 3. arquivos.gravar: enviado_por é sempre o usuário do contexto (empresa e admin); nulo ou outro
--    usuário só pelo sistema (worker, seed).
-- -----------------------------------------------------------------------------
DROP POLICY gravar ON arquivos;
CREATE POLICY gravar ON arquivos FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema())
              AND (enviado_por = app_usuario() OR app_sistema())
              AND NOT app_somente_leitura());

-- -----------------------------------------------------------------------------
-- 4. Notificação: lida_em só passa de nulo a um instante que já passou, e não volta nem muda.
--    clock_timestamp() (hora real da instrução), não now() (início da transação): o instante
--    gerado pela aplicação durante a transação passaria do now(). Recomendação ao repository:
--    gravar lida_em = now() no próprio SQL (sem relógio da aplicação).
-- -----------------------------------------------------------------------------
CREATE FUNCTION notificacoes_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.lida_em IS DISTINCT FROM OLD.lida_em
     AND NOT (OLD.lida_em IS NULL AND NEW.lida_em IS NOT NULL AND NEW.lida_em <= clock_timestamp()) THEN
    RAISE EXCEPTION 'notificacoes: lida_em só passa de nulo a um instante passado' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER notificacoes_proteger BEFORE UPDATE ON notificacoes
  FOR EACH ROW EXECUTE FUNCTION notificacoes_proteger();

-- Funções de trigger não são chamadas direto; mesmo assim, nada para PUBLIC.
REVOKE EXECUTE ON FUNCTION faturas_plataforma_proteger(), arquivos_proteger(), notificacoes_proteger()
  FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 6. assinaturas_plataforma.ler: (SELECT app_grupo_da_org()) vira InitPlan (uma chamada por
--    consulta, não por linha). Resto igual à migration anterior.
-- -----------------------------------------------------------------------------
DROP POLICY ler ON assinaturas_plataforma;
CREATE POLICY ler ON assinaturas_plataforma FOR SELECT
  USING (organizacao_id = app_org()
         OR grupo_id = (SELECT app_grupo_da_org())
         OR (grupo_id = app_grupo() AND app_usuario_no_grupo())
         OR app_admin() OR app_sistema());

COMMIT;
