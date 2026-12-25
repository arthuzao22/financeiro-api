-- =============================================================================
-- ZFlow · migration 08e titulos_comprovantes (S6.4f1, docs/04 P13; D74 i, D78; RN-05)
-- titulo_anexos ganha movimentacao_id, opcional: a baixa que o comprovante prova.
--   1. FK composta: movimentação de outra empresa, ou que não existe, é 23503. Só o tipo comprovante se liga;
--   2. a movimentação tem de ter pago uma parcela deste título (23514). Baixa estornada passa: é prova do que
--      ocorreu (D78 b). Estorno, transferência, tarifa, rendimento e ajuste não têm alocação e são recusados.
--      Parcela cancelada também conta;
--   3. a ligação só nasce no INSERT: não muda nem para o dono. Trocar é desvincular e anexar de novo (D78 g);
--   4. as datas passam a ser do banco (achado da S4.8): zflow_app não envia created_at nem updated_at no
--      INSERT, e no UPDATE desvinculado_em e updated_at são sempre now(), qualquer que seja o valor enviado.
--      É o que a API já grava: a data de cada linha não muda.
-- INSERT por coluna, como no livro (08) e na 08d-5: coluna nova em titulo_anexos precisa de GRANT INSERT
-- próprio. desvinculado_* também fica de fora: o anexo nasce vinculado.
-- A conferência do item 2 é na hora, e não no COMMIT: na baixa com comprovante, grave antes a alocação.
--
-- Fora do banco (service): teto de 5 comprovantes por baixa e permissões (D78 c, e). O mesmo arquivo em duas
-- baixas do título (D78 f) já é recusado por titulo_anexos_ativo_uk.
--
-- Produção: ACCESS EXCLUSIVE em titulo_anexos (o detalhe do título espera) e SHARE ROW EXCLUSIVE em
-- movimentacoes (ler segue; baixa nova espera), até o COMMIT. A coluna nasce nula, sem reescrever a tabela;
-- o CHECK, a FK e o índice leem titulo_anexos. Sem backfill. Se não conseguir uma trava em 400 ms, desiste
-- sem mudar nada: prisma migrate resolve --rolled-back e publicar de novo.
-- Compatível com a API anterior: o INSERT dela só envia as seis colunas de antes, e no UPDATE o now() dela é
-- trocado por outro igual. No ar antes do código da S6.4f que grava a ligação.
-- Rollback (como dono do schema; não com o código da S6.4f no ar). Perde a ligação dos comprovantes já
-- gravados; os anexos ficam:
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';
--   DROP TRIGGER titulo_anexos_movimentacao ON titulo_anexos;
--   DROP FUNCTION titulo_anexos_movimentacao();
--   recriar titulo_anexos_proteger() com o texto da 20261219183838_titulos_anexos (com CREATE OR REPLACE);
--   REVOKE INSERT ON titulo_anexos FROM zflow_app;  -- tira também os de coluna
--   GRANT INSERT ON titulo_anexos TO zflow_app;
--   ALTER TABLE titulo_anexos DROP COLUMN movimentacao_id;  -- leva a FK, o CHECK e o índice
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261225040203_titulos_comprovantes';
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. Coluna, CHECK e FK num comando só: pega as duas travas antes de tudo. Sem movimentação, a FK não se
--    aplica (MATCH SIMPLE).
-- -----------------------------------------------------------------------------
ALTER TABLE titulo_anexos
  ADD COLUMN movimentacao_id UUID,
  ADD CONSTRAINT titulo_anexos_comprovante_ck CHECK (movimentacao_id IS NULL OR tipo = 'comprovante'),
  ADD CONSTRAINT titulo_anexos_movimentacao_fk FOREIGN KEY (organizacao_id, movimentacao_id)
    REFERENCES movimentacoes (organizacao_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Os comprovantes da baixa. Parcial: a maioria dos anexos não tem movimentação.
CREATE INDEX "titulo_anexos_movimentacao_ix" ON "titulo_anexos"("organizacao_id", "movimentacao_id") WHERE (movimentacao_id IS NOT NULL);

-- -----------------------------------------------------------------------------
-- 2. INSERT por coluna: todas, menos as datas e o desvínculo.
-- -----------------------------------------------------------------------------
REVOKE INSERT ON titulo_anexos FROM zflow_app;
GRANT INSERT (id, organizacao_id, titulo_id, arquivo_id, tipo, vinculado_por, movimentacao_id)
  ON titulo_anexos TO zflow_app;

-- -----------------------------------------------------------------------------
-- 3. Corpo da 06h; mudam a lista do que não muda (movimentacao_id) e as datas do UPDATE. O CREATE OR REPLACE
--    mantém o dono e o REVOKE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION titulo_anexos_proteger() RETURNS trigger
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
        NEW.created_at, NEW.movimentacao_id)
       IS DISTINCT FROM
       (OLD.id, OLD.organizacao_id, OLD.titulo_id, OLD.arquivo_id, OLD.tipo, OLD.vinculado_por,
        OLD.created_at, OLD.movimentacao_id) THEN
      RAISE EXCEPTION 'titulo_anexos: só o desvínculo muda' USING ERRCODE = '42501';
    END IF;
    -- 08e: a hora é do banco. Sem desvinculado_em enviado, segue nulo e o CHECK do par decide.
    IF NEW.desvinculado_em IS NOT NULL THEN
      NEW.desvinculado_em := now();
    END IF;
    NEW.updated_at := now();
  END IF;
  IF titulo_esta_cancelado(NEW.organizacao_id, NEW.titulo_id) THEN
    RAISE EXCEPTION 'titulo_anexos: título cancelado não aceita anexo' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 4. A movimentação pagou este título. AFTER, como no livro: roda depois do RLS e da FK, e não responde nada
--    sobre linha de outra empresa. Só no INSERT: a ligação não muda, e o livro é imutável.
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulo_anexos_movimentacao() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM movimentacao_alocacoes a
         JOIN parcelas p ON p.organizacao_id = a.organizacao_id AND p.id = a.parcela_id
        WHERE a.organizacao_id = NEW.organizacao_id AND a.movimentacao_id = NEW.movimentacao_id
          AND p.titulo_id = NEW.titulo_id) THEN
    RAISE EXCEPTION 'titulo_anexos: a movimentação não pagou este título' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

CREATE TRIGGER titulo_anexos_movimentacao AFTER INSERT ON titulo_anexos
  FOR EACH ROW WHEN (NEW.movimentacao_id IS NOT NULL)
  EXECUTE FUNCTION titulo_anexos_movimentacao();

-- Ninguém chama a função direto: o gatilho roda como o dono (SECURITY DEFINER).
REVOKE EXECUTE ON FUNCTION titulo_anexos_movimentacao() FROM PUBLIC;

COMMIT;
