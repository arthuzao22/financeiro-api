-- =============================================================================
-- ZFlow · migration 06d titulos_campos_protegidos (S4.5, docs/04 P11; decisão D54 n; RN-05, RN-13)
-- Endurece a 20261217021007_titulos_protecoes (06b), já aplicada (não se edita), recriando as
-- funções dos gatilhos com o mesmo corpo e um trecho a mais no ramo UPDATE:
--   1. parcela: numero, valor, vencimento, multa_pct, juros_mes_pct, desconto_valor e desconto_ate
--      só mudam enquanto o título aceita edição (titulo_aceita_edicao: aguardando_aprovacao, aberto
--      ou rejeitado e nenhuma parcela com principal baixado) e a própria linha não sai com baixa;
--   2. título: valor_total só muda enquanto o título aceita edição e continua num status editável.
-- A comparação IS DISTINCT FROM vem primeiro: baixa (valor_baixado, status), agendamento
-- (data_programada, conta_prevista_id) e transições não chamam a função e seguem livres
-- (S4.6/S6). Descrição, documento, competência, pessoa e linha digitável ficam com o serviço
-- (S6 decide o que muda com baixa). Recusa: SQLSTATE 42501, para todos (inclusive sistema e dono).
--
-- Produção: CREATE OR REPLACE FUNCTION só troca o catálogo (os gatilhos já apontam para as
-- funções); sem trava de tabela além da breve do catálogo, sem backfill, sem mudança de dado.
-- Linha já gravada fora da regra (não deveria existir: a 06b só aceita parcela nova em título
-- editável) não é conferida; só o próximo UPDATE do campo protegido é recusado.
-- Rollback (como dono do schema): recriar parcelas_proteger() e titulos_proteger() com o texto da
--   20261217021007_titulos_protecoes (CREATE OR REPLACE FUNCTION, mesmo SECURITY DEFINER e
--   search_path; o REVOKE de EXECUTE se mantém), depois
--   npx prisma migrate resolve --rolled-back 20261218153015_titulos_campos_protegidos
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Título: nasce aberto (sem regra de aprovação) ou aguardando_aprovacao, sem aprovado_em;
--    cancelado é final (06b). Novo: valor_total (Σ das parcelas não canceladas, recalculado na
--    edição) só muda em título que aceita edição e que continua editável no mesmo UPDATE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulos_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('aberto', 'aguardando_aprovacao') OR NEW.aprovado_em IS NOT NULL THEN
      RAISE EXCEPTION 'titulos: título nasce aberto ou aguardando_aprovacao, sem aprovação'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'cancelado' THEN
    RAISE EXCEPTION 'titulos: título cancelado não muda' USING ERRCODE = '42501';
  END IF;
  IF NEW.valor_total IS DISTINCT FROM OLD.valor_total
     AND (NEW.status NOT IN ('aguardando_aprovacao', 'aberto', 'rejeitado')
          OR NOT titulo_aceita_edicao(OLD.organizacao_id, OLD.id)) THEN
    RAISE EXCEPTION 'titulos: valor_total só muda em título que aceita edição'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 2. Parcela: nasce aberta e sem baixa, só em título que aceita edição; cancelada é final (06b).
--    Novo: os campos de valor e prazo só mudam em título que aceita edição. NEW.valor_baixado > 0
--    fecha o mesmo UPDATE que baixa e altera valor (a função ainda veria a linha antiga sem baixa).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION parcelas_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'aberta' OR NEW.valor_baixado <> 0 THEN
      RAISE EXCEPTION 'parcelas: parcela nasce aberta e sem baixa' USING ERRCODE = '42501';
    END IF;
    IF NOT titulo_aceita_edicao(NEW.organizacao_id, NEW.titulo_id) THEN
      RAISE EXCEPTION 'parcelas: o título não aceita parcela nova' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'cancelada' THEN
    RAISE EXCEPTION 'parcelas: parcela cancelada não muda' USING ERRCODE = '42501';
  END IF;
  IF (NEW.numero, NEW.valor, NEW.vencimento, NEW.multa_pct, NEW.juros_mes_pct,
      NEW.desconto_valor, NEW.desconto_ate)
     IS DISTINCT FROM (OLD.numero, OLD.valor, OLD.vencimento, OLD.multa_pct, OLD.juros_mes_pct,
                       OLD.desconto_valor, OLD.desconto_ate)
     AND (NEW.valor_baixado > 0 OR NOT titulo_aceita_edicao(OLD.organizacao_id, OLD.titulo_id)) THEN
    RAISE EXCEPTION 'parcelas: valor, vencimento, número e encargos só mudam em título que aceita edição'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 3. CREATE OR REPLACE mantém dono e privilégios; o REVOKE repete a 06b por clareza.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION titulos_proteger(), parcelas_proteger() FROM PUBLIC;

COMMIT;
