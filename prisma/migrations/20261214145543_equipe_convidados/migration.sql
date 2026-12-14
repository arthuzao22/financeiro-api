-- =============================================================================
-- ZFlow · migration equipe_convidados (S1.7 Equipe, decisão D32)
-- O RLS de usuarios (migration identidade_protecoes, política "ler") esconde da empresa o
-- usuário cujo vínculo ainda é 'convidado'. A listagem da equipe precisa mostrar para quem foi
-- o convite: esta função devolve SÓ o e-mail desses convites, da empresa do contexto.
-- Não devolve nome, telefone nem nada que revele se a conta já existia antes do convite.
--
-- Produção: só uma função nova (catálogo). Sem trava em tabela, sem backfill.
-- Rollback (como dono do schema):
--   DROP FUNCTION equipe_emails_convidados(uuid[]);
--   npx prisma migrate resolve --rolled-back 20261214145543_equipe_convidados
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. E-mail dos convites pendentes, entre os vínculos pedidos. SECURITY DEFINER para ler
--    usuarios sem a política "ler" (que esconde o convidado); o filtro faz o papel do RLS:
--    - só vínculos da empresa do contexto (app_org()); sem empresa no contexto, vazio;
--    - só status 'convidado' (vínculo ativo/suspenso já é lido pelo RLS normal);
--    - só os ids pedidos (array nulo ou vazio → vazio).
--    search_path fixo (pg_temp por último) contra sequestro de função/operador.
-- -----------------------------------------------------------------------------
CREATE FUNCTION equipe_emails_convidados(p_vinculos uuid[])
RETURNS TABLE (vinculo_id uuid, email citext)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ou.id, u.email
    FROM organizacao_usuarios ou
    JOIN usuarios u ON u.id = ou.usuario_id
   WHERE app_org() IS NOT NULL
     AND ou.organizacao_id = app_org()
     AND ou.status = 'convidado'
     AND ou.id = ANY (p_vinculos)
$$;

-- Funções novas nascem executáveis por PUBLIC: só a aplicação pode chamá-la (padrão auth_*).
REVOKE EXECUTE ON FUNCTION equipe_emails_convidados(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION equipe_emails_convidados(uuid[]) TO zflow_app;

COMMIT;
