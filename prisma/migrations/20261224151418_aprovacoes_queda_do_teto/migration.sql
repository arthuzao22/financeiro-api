-- =============================================================================
-- ZFlow · migration aprovacoes_queda_do_teto (S6.4c2, docs/04 P13; D72 b, D75 f), complemento da 08d
-- derrubar_tetos_de_encargos lê antes e só escreve quando há teto a derrubar. O UPDATE da 08d, mesmo sem
-- alcançar linha, tomava a trava de escrita (ROW EXCLUSIVE) de solicitacoes_aprovacao em toda parcela e
-- linha de rateio gravada: criar um título que não passa por aprovação esperava quem estivesse com a
-- tabela travada. O efeito é o mesmo: com o título travado pelo service, nada muda entre ler e escrever.
--
-- Produção: só troca de função. Não trava tabela, não lê nem muda dado; compatível com a API anterior.
-- Rollback (como dono do schema; não perde dado):
--   recriar derrubar_tetos_de_encargos(uuid, uuid) com o texto da
--     20261224145944_aprovacoes_excesso_na_baixa (com CREATE OR REPLACE);
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261224151418_aprovacoes_queda_do_teto';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Sem SECURITY DEFINER, como na 08d: só os gatilhos da edição sensível a chamam, e eles já rodam como o
-- dono, sem RLS; por isso a empresa vai no WHERE. O CREATE OR REPLACE mantém o dono e o REVOKE.
CREATE OR REPLACE FUNCTION derrubar_tetos_de_encargos(p_org uuid, p_titulo uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM solicitacoes_aprovacao s
              WHERE s.organizacao_id = p_org AND s.titulo_id = p_titulo AND s.parcela_id IS NOT NULL
                AND s.status = 'aprovada' AND s.teto_derrubado_em IS NULL) THEN
    UPDATE solicitacoes_aprovacao s
       SET teto_derrubado_em = now()
     WHERE s.organizacao_id = p_org AND s.titulo_id = p_titulo AND s.parcela_id IS NOT NULL
       AND s.status = 'aprovada' AND s.teto_derrubado_em IS NULL;
  END IF;
END$$;

COMMIT;
