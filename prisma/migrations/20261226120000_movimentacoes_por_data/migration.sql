-- =============================================================================
-- ZFlow · migration 08g movimentacoes_por_data (S6.9a, docs/04 P13; decisão D85)
-- Índice do livro sem conta (GET /movimentacoes): cobre WHERE organizacao_id com ORDER BY data_efetiva
-- DESC, id DESC (lido de trás para frente) e o cursor (data_efetiva, id) < ($data, $id), sem ordenar em
-- memória. O fluxo de caixa e a DRE por caixa (S10) leem o mesmo recorte por período.
-- movimentacoes_conta_ix continua: atende a lista com conta, o extrato e a conferência de saldos.
--
-- Produção: CREATE INDEX (não CONCURRENTLY, que não roda dentro de transação) pega SHARE em
-- movimentacoes: leituras seguem; baixas, estornos e avulsas esperam até o COMMIT. A tabela é recente e
-- pequena nesta fase, a construção leva instantes. Sem backfill, sem mudança de dado.
-- Rollback (como dono do schema):
--   DROP INDEX "movimentacoes_data_ix";
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261226120000_movimentacoes_por_data';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- organizacao_id à frente, depois a ordem total (data_efetiva, id) do cursor.
CREATE INDEX "movimentacoes_data_ix" ON "movimentacoes"("organizacao_id", "data_efetiva", "id");

COMMIT;
