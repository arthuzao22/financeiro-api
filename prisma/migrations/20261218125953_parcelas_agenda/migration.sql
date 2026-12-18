-- =============================================================================
-- ZFlow · migration parcelas_agenda (S4.4, docs/04 P11; decisão D53)
-- Índice da agenda de parcelas (GET /parcelas) em qualquer status, inclusive situacao=todas e
-- canceladas: cobre WHERE organizacao_id = app_org() com ORDER BY vencimento, id e o cursor
-- (vencimento, id) > ($v, $id) da paginação, sem ordenar em memória. A parcial
-- parcelas_vencimento_ix (só aberta/parcial) continua para vencidos, fluxo previsto e
-- inadimplência. Sem índice novo em titulos (a lista usa titulos_organizacao_id_uk de trás para
-- frente) e sem índice da data prevista COALESCE(data_programada, vencimento) (fica para a S4.6).
--
-- Produção: CREATE INDEX (não CONCURRENTLY, que não roda dentro de transação) pega SHARE em
-- parcelas: leituras seguem, escritas em parcelas esperam até o COMMIT. A tabela é recente e
-- pequena nesta fase, a construção leva instantes. Sem backfill, sem mudança de dado.
-- Rollback (como dono do schema):
--   DROP INDEX "parcelas_agenda_ix";
--   npx prisma migrate resolve --rolled-back 20261218125953_parcelas_agenda
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Agenda: organizacao_id à frente (RLS), depois a ordem total (vencimento, id) do cursor.
CREATE INDEX "parcelas_agenda_ix" ON "parcelas" ("organizacao_id", "vencimento", "id");

COMMIT;
