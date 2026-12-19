-- =============================================================================
-- ZFlow · migration titulos_cancelamento (S4.7, docs/04 P11; RN-05, decisão D57; pendência (a) da S4.2)
-- Rede de segurança do cancelamento do título no banco (o service recusa antes com 422
-- titulo_com_baixas e cancela título e parcelas na mesma transação):
--   1. o título só vai a cancelado sem parcela com principal baixado (valor_baixado > 0): RN-05;
--   2. no COMMIT, título cancelado não tem parcela com status diferente de cancelada (D57).
-- Sem mudança de coluna. Recusa: SQLSTATE 42501 com mensagem fixa (o padrão dos gatilhos de
-- títulos), para todos (app, sistema e dono do schema).
-- Escolha: gatilhos e funções novos e próprios, em vez de recriar titulos_proteger(). Assim o corpo
-- já testado de titulos_proteger (e os textos de RECUSAS_POR_CORRIDA, conferidos em pg_proc) fica
-- intacto; a recusa nova não corre o risco de perder um trecho da função antiga.
--
-- Produção: CREATE TRIGGER pega SHARE ROW EXCLUSIVE em titulos e em parcelas por instantes (só
-- catálogo; leituras seguem, escritas esperam o COMMIT da migration). Sem backfill, sem mudança de
-- dado. Título já cancelado com parcela viva ou com baixa não é conferido agora (o service da S4.7
-- ainda não estava no ar; títulos cancelados só existem no banco local); o gatilho adiável só
-- confere quando o status do título ou de uma parcela dele muda.
-- Custo: toda mudança de status de parcela (baixa, estorno) enfileira uma conferência no COMMIT,
-- uma leitura do título pela chave (titulos_organizacao_id_uk); o cancelamento lê as parcelas do
-- título por parcelas_titulo_ix (organizacao_id, titulo_id, numero).
-- Rollback (como dono do schema):
--   DROP TRIGGER titulos_cancelar_sem_baixa ON titulos;
--   DROP TRIGGER titulos_cancelado_sem_parcela_viva ON titulos;
--   DROP TRIGGER parcelas_cancelado_sem_parcela_viva ON parcelas;
--   DROP FUNCTION titulos_cancelar_sem_baixa(), titulos_cancelado_sem_parcela_viva();
--   npx prisma migrate resolve --rolled-back 20261219141534_titulos_cancelamento
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. RN-05: ir a cancelado com alguma parcela com principal baixado é recusado na hora (BEFORE).
--    O WHEN limita à transição para cancelado (cancelado → cancelado já é recusado por
--    titulos_proteger). Concorrência: a função é volátil, então em READ COMMITTED vê as baixas já
--    confirmadas; uma baixa ainda não confirmada é coberta pela trava das parcelas (FOR UPDATE) que
--    o service tira antes e, no fim, pelo item 2 com o CHECK parcelas_situacao_ck (parcela
--    cancelada tem valor_baixado = 0).
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulos_cancelar_sem_baixa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1
               FROM parcelas p
              WHERE p.organizacao_id = NEW.organizacao_id
                AND p.titulo_id = NEW.id
                AND p.valor_baixado > 0) THEN
    RAISE EXCEPTION 'titulos: título com baixa não pode ser cancelado' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER titulos_cancelar_sem_baixa
  BEFORE UPDATE OF status ON titulos
  FOR EACH ROW
  WHEN (NEW.status = 'cancelado' AND OLD.status <> 'cancelado')
  EXECUTE FUNCTION titulos_cancelar_sem_baixa();

-- -----------------------------------------------------------------------------
-- 2. D57: título cancelado ⇒ todas as parcelas dele canceladas, conferido no COMMIT (o service
--    cancela o título e depois as parcelas, na mesma transação). Constraint trigger adiável: lê o
--    estado final (não o NEW de quando a linha mudou). Dispara quando o título vira cancelado e
--    quando uma parcela nasce, muda de status ou de título sem estar cancelada (parcela nova em
--    título cancelado já é recusada por parcelas_proteger; aqui é a segunda trava).
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulos_cancelado_sem_parcela_viva() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_titulo uuid;
BEGIN
  -- Uma atribuição por tabela: o PL/pgSQL só prepara a que executa (titulos não tem titulo_id).
  IF TG_TABLE_NAME = 'titulos' THEN
    v_titulo := NEW.id;
  ELSE
    v_titulo := NEW.titulo_id;
  END IF;
  IF EXISTS (SELECT 1
               FROM titulos t
              WHERE t.organizacao_id = NEW.organizacao_id
                AND t.id = v_titulo
                AND t.status = 'cancelado')
     AND EXISTS (SELECT 1
                   FROM parcelas p
                  WHERE p.organizacao_id = NEW.organizacao_id
                    AND p.titulo_id = v_titulo
                    AND p.status <> 'cancelada') THEN
    RAISE EXCEPTION 'titulos: título cancelado com parcela não cancelada' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

CREATE CONSTRAINT TRIGGER titulos_cancelado_sem_parcela_viva
  AFTER UPDATE OF status ON titulos
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.status = 'cancelado')
  EXECUTE FUNCTION titulos_cancelado_sem_parcela_viva();

CREATE CONSTRAINT TRIGGER parcelas_cancelado_sem_parcela_viva
  AFTER INSERT OR UPDATE OF status, titulo_id ON parcelas
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.status <> 'cancelada')
  EXECUTE FUNCTION titulos_cancelado_sem_parcela_viva();

-- -----------------------------------------------------------------------------
-- 3. Ninguém chama as funções direto: os gatilhos rodam como o dono (SECURITY DEFINER).
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION titulos_cancelar_sem_baixa(), titulos_cancelado_sem_parcela_viva() FROM PUBLIC;

COMMIT;
