-- =============================================================================
-- ZFlow · migration 02c identidade_convite (S1.1, segunda passada de segurança)
-- Fecha duas brechas do convite e do autocadastro:
--   - a empresa não ativa o convidado nem volta um vínculo para 'convidado' (só o próprio
--     convidado aceita);
--   - pré-sequestro de conta: o usuário criado pela empresa nasce com senha inutilizável;
--   - o vínculo ativo do próprio usuário só vale no autocadastro (empresa pendente/auto, sem
--     nenhum outro vínculo) e o usuário do autocadastro nasce "zerado";
--   - o usuário não se marca como verificado sem consumir um token na mesma transação, e trocar
--     o e-mail zera a verificação.
--
-- MARCADOR DE SENHA INUTILIZÁVEL (usado pela S1.3/S1.4): senha_hash que COMEÇA com '!'
-- (ex.: '!convite'). Nenhum hash Argon2id começa com '!' (o formato PHC começa com '$argon2').
--   - Login: senha_hash começando com '!' é recusado sem chamar o Argon2 (credencial inválida).
--   - Aceitar convite: define a senha só quando o senha_hash atual começa com '!'; usuário que
--     já tinha senha (convidado para uma segunda empresa) aceita sem trocar a senha.
--   - A empresa (convite em comTenant) só cria usuário com o marcador.
--
-- Produção: só funções, trigger e política; tabelas ainda vazias. Sem trava longa nem backfill.
-- Rollback (como dono do schema):
--   Recriar organizacao_usuarios_proteger() e usuarios_proteger() com o texto da migration
--   20261212181643_identidade_protecoes (CREATE OR REPLACE; voltam a SECURITY INVOKER) e a
--   política usuarios.gravar com o texto dela (DROP POLICY gravar ON usuarios; CREATE POLICY ...).
--   npx prisma migrate resolve --rolled-back 20261213133514_identidade_convite
--   Rollback das migrations anteriores: ver o cabeçalho da 20261212181643_identidade_protecoes.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Vínculo com a empresa. SECURITY DEFINER para ler organizacoes e organizacao_usuarios sem
--    depender do que o contexto enxerga pelo RLS (a conferência do autocadastro precisa ver
--    todos os vínculos da empresa). Fora de admin/sistema:
--    INSERT: vínculo nasce 'convidado'; o vínculo não convidado do próprio usuário só no
--      autocadastro (empresa 'pendente' + origem 'auto' e nenhum outro vínculo nela).
--    UPDATE: sair de 'convidado' só pelo próprio convidado (aceite); ninguém volta para
--      'convidado'; o próprio usuário não muda papel/permissões e de status só faz o aceite.
--      O admin da empresa segue suspendendo, reativando e mudando o papel dos OUTROS membros.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION organizacao_usuarios_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF app_admin() OR app_sistema() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'convidado' THEN
      RETURN NEW;
    END IF;
    IF NEW.usuario_id IS DISTINCT FROM app_usuario() THEN
      RAISE EXCEPTION 'organizacao_usuarios: vínculo novo nasce convidado' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM organizacoes o
                    WHERE o.id = NEW.organizacao_id AND o.status = 'pendente' AND o.origem_cadastro = 'auto')
       OR EXISTS (SELECT 1 FROM organizacao_usuarios ou WHERE ou.organizacao_id = NEW.organizacao_id)
    THEN
      RAISE EXCEPTION 'organizacao_usuarios: vínculo próprio ativo só no autocadastro' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'convidado' AND NEW.status <> 'convidado' AND NEW.usuario_id IS DISTINCT FROM app_usuario() THEN
    RAISE EXCEPTION 'organizacao_usuarios: só o convidado aceita o convite' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'convidado' AND OLD.status <> 'convidado' THEN
    RAISE EXCEPTION 'organizacao_usuarios: vínculo não volta a convidado' USING ERRCODE = '42501';
  END IF;
  IF NEW.usuario_id = app_usuario()
     AND ((NEW.papel, NEW.permissoes_extra, NEW.permissoes_negadas)
            IS DISTINCT FROM (OLD.papel, OLD.permissoes_extra, OLD.permissoes_negadas)
          OR (NEW.status IS DISTINCT FROM OLD.status
              AND NOT (OLD.status = 'convidado' AND NEW.status = 'ativo')))
  THEN
    RAISE EXCEPTION 'organizacao_usuarios: o usuário não altera o próprio vínculo' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

-- -----------------------------------------------------------------------------
-- 2. usuarios.gravar: todo usuário criado fora de admin/sistema nasce "zerado" (sem e-mail
--    verificado, sem login, sem falha, sem bloqueio, ativo). O da empresa (convite) também com
--    a senha inutilizável (marcador '!'); o do autocadastro (o próprio id) define a própria
--    senha. Admin da plataforma só pelo sistema.
--    Troca de senha de OUTRO usuário pela empresa: impossível, a política alterar de usuarios
--    (migration identidade) só deixa o próprio usuário, o admin e o sistema.
-- -----------------------------------------------------------------------------
DROP POLICY gravar ON usuarios;
CREATE POLICY gravar ON usuarios FOR INSERT
  WITH CHECK ((app_admin() OR app_sistema()
               OR ((id = app_usuario() OR (app_org() IS NOT NULL AND left(senha_hash, 1) = '!'))
                   AND email_verificado_em IS NULL AND falhas_login = 0 AND bloqueado_ate IS NULL
                   AND ultimo_login_em IS NULL AND ativo))
              AND (NOT admin_plataforma OR app_sistema()));

-- -----------------------------------------------------------------------------
-- 3. usuarios_proteger (substitui a da migration anterior). Fora de admin/sistema:
--    - 'ativo' não muda;
--    - trocar o e-mail zera email_verificado_em (o e-mail novo ainda não foi provado);
--    - email_verificado_em só passa de nulo a preenchido, com o mesmo e-mail, se a MESMA
--      transação consumiu um token do usuário (link recebido no e-mail: verificar_email,
--      convite ou redefinir_senha). xmin da linha do token = transação atual.
--    SECURITY DEFINER para ler tokens_senha sem depender do RLS.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION usuarios_proteger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF app_admin() OR app_sistema() THEN
    RETURN NEW;
  END IF;
  IF NEW.ativo IS DISTINCT FROM OLD.ativo THEN
    RAISE EXCEPTION 'usuarios: ativo só muda pela plataforma' USING ERRCODE = '42501';
  END IF;
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    NEW.email_verificado_em := NULL;
    RETURN NEW;
  END IF;
  IF NEW.email_verificado_em IS DISTINCT FROM OLD.email_verificado_em
     AND NOT (OLD.email_verificado_em IS NULL AND NEW.email_verificado_em IS NOT NULL
              AND EXISTS (SELECT 1 FROM tokens_senha t
                           WHERE t.usuario_id = NEW.id AND t.usado_em IS NOT NULL
                             AND t.xmin = pg_current_xact_id()::text::xid))
  THEN
    RAISE EXCEPTION 'usuarios: e-mail só é verificado consumindo o token' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

COMMIT;
