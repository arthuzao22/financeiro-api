-- =============================================================================
-- ZFlow · migration 07e notificacoes_deduplicacao (S5.6a, P-29, D60 h)
-- A busca "este aviso já foi gravado?" ganha índice:
--   1. o aviso de cadastro (S2.5) passa a ter dados.deduplicacao, como os demais;
--   2. notificacoes.deduplicacao: coluna gerada de dados ->> 'deduplicacao';
--   3. índice parcial (organizacao_id, tipo, deduplicacao).
--
-- Por que coluna e não índice de expressão: ->> não é leakproof, e com RLS o Postgres não usa cláusula
-- assim como condição de índice. A igualdade de texto é leakproof.
-- Por que o índice não é único: cada aviso tem uma linha por destinatário. Quem impede a repetição
-- continua sendo a trava consultiva do service.
-- GRANT e políticas não mudam: o SELECT da tabela cobre a coluna nova, e gravar nela é recusado pelo
-- próprio Postgres (428C9). O gatilho notificacoes_proteger só olha lida_em.
--
-- Produção: ACCESS EXCLUSIVE em notificacoes até o COMMIT, e a coluna gerada reescreve a tabela e os
-- índices. Aceitável agora, com a tabela pequena; com milhões de linhas, publicar em janela.
-- A API anterior continua funcionando: não conhece a coluna. Se o worker anterior gravar um aviso de
-- cadastro depois desta migration, a linha fica sem a chave; reentregue ao worker novo, o aviso repete.
-- Rollback (como dono do schema; o índice sai com a coluna, e a chave gravada em dados pode ficar):
--   ALTER TABLE notificacoes DROP COLUMN deduplicacao;
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261222192706_notificacoes_deduplicacao';
--   (migrate resolve --rolled-back só vale para migration que falhou; nesta, aplicada, dá erro.)
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- A trava forte já no início: subir de ROW EXCLUSIVE (UPDATE) para ela no meio poderia dar deadlock.
LOCK TABLE notificacoes IN ACCESS EXCLUSIVE MODE;

-- -----------------------------------------------------------------------------
-- 1. O aviso de cadastro era procurado por dados.organizacaoId (a empresa cadastrada; o aviso em si não
--    tem empresa). Sem isto, o job antigo entregue de novo não acharia o aviso e repetiria.
-- -----------------------------------------------------------------------------
UPDATE notificacoes
   SET dados = dados || jsonb_build_object('deduplicacao', dados ->> 'organizacaoId')
 WHERE organizacao_id IS NULL AND tipo = 'cadastro_confirmado'
   AND dados ->> 'organizacaoId' IS NOT NULL AND dados ->> 'deduplicacao' IS NULL;

-- -----------------------------------------------------------------------------
-- 2. A coluna. O Prisma escreve DEFAULT no lugar de GENERATED; no schema ela é @ignore (fora do Client).
-- -----------------------------------------------------------------------------
ALTER TABLE "notificacoes"
  ADD COLUMN "deduplicacao" TEXT GENERATED ALWAYS AS (dados ->> 'deduplicacao') STORED;

-- -----------------------------------------------------------------------------
-- 3. O índice, que também atende a organizacao_id IS NULL (aviso sem empresa).
-- -----------------------------------------------------------------------------
CREATE INDEX "notificacoes_deduplicacao_ix" ON "notificacoes"("organizacao_id", "tipo", "deduplicacao") WHERE (deduplicacao IS NOT NULL);

COMMIT;
