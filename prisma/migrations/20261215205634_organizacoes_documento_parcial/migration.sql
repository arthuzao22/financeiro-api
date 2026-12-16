-- =============================================================================
-- ZFlow · migration 05 organizacoes_documento_parcial (S2.5, D38)
-- A empresa rejeitada continua terminal, mas deixa de reservar o documento: o único de
-- organizacoes.documento passa a valer só entre as não rejeitadas. Mesmo nome de índice
-- (organizacoes_documento_uk), então o 23505 continua citando o mesmo nome.
--
-- Atenção para a aplicação: INSERT ... ON CONFLICT (documento) precisa repetir o predicado do
-- índice (ON CONFLICT (documento) WHERE status <> 'rejeitada'); sem ele o PostgreSQL não infere
-- o índice parcial e recusa com 42P10.
--
-- Produção: DROP INDEX e CREATE UNIQUE INDEX (não CONCURRENTLY, porque está na transação)
-- travam organizacoes contra escrita durante a criação; a tabela é pequena (uma linha por
-- empresa), então é instantâneo. Não há backfill: as linhas atuais já cumprem o único total,
-- que é mais forte que o parcial. Deploy junto com a mudança do ON CONFLICT na aplicação.
-- Rollback (como dono do schema; falha se já houver documento repetido entre rejeitada e outra):
--   BEGIN;
--   DROP INDEX organizacoes_documento_uk;
--   CREATE UNIQUE INDEX organizacoes_documento_uk ON organizacoes (documento);
--   COMMIT;
--   npx prisma migrate resolve --rolled-back <pasta desta migration>
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- D38: o único total vira parcial; a rejeitada (estado terminal) fica fora do índice.
DROP INDEX "organizacoes_documento_uk";

CREATE UNIQUE INDEX "organizacoes_documento_uk" ON "organizacoes"("documento") WHERE (status <> 'rejeitada'::text);

COMMIT;
