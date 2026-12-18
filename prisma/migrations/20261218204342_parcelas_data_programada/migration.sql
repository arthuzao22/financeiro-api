-- =============================================================================
-- ZFlow · migration parcelas_data_programada (S4.6, docs/04 P11; decisão D55 h)
-- Janelas hoje/semana do GET /parcelas (sempre sobre aberta/parcial):
--   (vencimento >= d AND COALESCE(data_programada, vencimento) <= ate)
--   OR (data_programada >= d AND data_programada <= ate)
-- O primeiro ramo usa a parcial parcelas_vencimento_ix (organizacao_id, vencimento). O segundo
-- (vencida agendada para hoje/semana) não tem limite em vencimento: sem este índice, a busca
-- varreria todas as parcelas abertas/parciais da empresa até d. Aqui ele lê só as agendadas
-- que ainda devem, por intervalo de data_programada, e o planejador junta os dois ramos
-- (BitmapOr) antes de ordenar por (vencimento, id).
--
-- Produção: CREATE INDEX (não CONCURRENTLY, que não roda dentro de transação) pega SHARE em
-- parcelas: leituras seguem, escritas em parcelas esperam até o COMMIT. Índice parcial pequeno
-- (só agendadas em aberto), construção em instantes nesta fase. Sem backfill, sem mudança de dado.
-- Rollback (como dono do schema):
--   DROP INDEX "parcelas_data_programada_ix";
--   npx prisma migrate resolve --rolled-back 20261218204342_parcelas_data_programada
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Agendadas que ainda devem, por empresa (RLS à frente) e data programada.
CREATE INDEX "parcelas_data_programada_ix" ON "parcelas"("organizacao_id", "data_programada") WHERE ((status = ANY (ARRAY['aberta'::text, 'parcial'::text])) AND (data_programada IS NOT NULL));

COMMIT;
