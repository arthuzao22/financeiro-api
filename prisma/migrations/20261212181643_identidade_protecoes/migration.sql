-- =============================================================================
-- ZFlow · migration 02b identidade_protecoes (S1.1, correções das revisões de segurança e código)
-- Endurece a migration 20261212180426_identidade, que já estava aplicada no local (não se edita):
-- triggers que impedem autopromoção no vínculo, sessão revogada e token usado voltarem, mudança
-- de "ativo" do usuário; sessão só em empresa com vínculo ativo; leitura de colegas sem o
-- convidado; leitura de empresas sem vínculo suspenso nem grupo inativo; token só de usuário
-- ativo; search_path fixo no trigger de organizacoes; grupo inativo pode ficar sem titular.
--
-- Produção: tabelas novas e ainda vazias em produção; o DROP NOT NULL e o CHECK novo são só de
-- catálogo (o CHECK lê grupos_economicos, vazia). Sem backfill.
--
-- Rollback desta migration (como dono do schema):
--   DROP TRIGGER organizacao_usuarios_proteger ON organizacao_usuarios;
--   DROP TRIGGER sessoes_proteger ON sessoes;
--   DROP TRIGGER tokens_senha_proteger ON tokens_senha;
--   DROP TRIGGER usuarios_proteger ON usuarios;
--   DROP FUNCTION organizacao_usuarios_proteger(), sessoes_proteger(), tokens_senha_proteger(),
--     usuarios_proteger();
--   ALTER FUNCTION organizacoes_proteger_colunas() RESET search_path;
--   Recriar as políticas usuarios.ler/gravar, sessoes.gravar/alterar e organizacoes.ler e as
--   funções auth_token_senha_por_hash e app_mesmo_grupo com o texto da migration identidade.
--   ALTER TABLE grupos_economicos DROP CONSTRAINT grupos_economicos_titular_ck;
--   ALTER TABLE grupos_economicos ALTER COLUMN titular_organizacao_id SET NOT NULL;  -- só sem nulos
--   npx prisma migrate resolve --rolled-back 20261212181643_identidade_protecoes
--
-- Rollback CORRETO da migration identidade (o cabeçalho dela tem a ordem errada: as políticas
-- dependem de app_usuario_no_grupo(), então as tabelas saem ANTES das funções):
--   (primeiro o rollback desta migration, acima)
--   DROP TABLE grupo_usuarios, tokens_senha, organizacao_usuarios, sessoes, grupos_economicos,
--     organizacoes, usuarios CASCADE;   -- leva políticas, triggers, índices e FKs circulares
--   DROP FUNCTION auth_usuario_por_email(citext), auth_sessao_por_token(text),
--     auth_token_senha_por_hash(text), app_usuario_no_grupo(), app_mesmo_grupo(uuid, uuid),
--     organizacoes_proteger_colunas();
--   npx prisma migrate resolve --rolled-back 20261212180426_identidade
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Grupo dissolvido: sem titular só com status 'inativo' (libera a empresa titular para sair).
--    A FK composta da titular é MATCH SIMPLE: com titular nulo ela não é conferida.
-- -----------------------------------------------------------------------------
ALTER TABLE "grupos_economicos" ALTER COLUMN "titular_organizacao_id" DROP NOT NULL;
ALTER TABLE grupos_economicos
  ADD CONSTRAINT grupos_economicos_titular_ck CHECK (status = 'inativo' OR titular_organizacao_id IS NOT NULL);

-- -----------------------------------------------------------------------------
-- 2. Vínculo com a empresa: ninguém se autopromove. Fora de admin/sistema:
--    - a empresa só cria vínculo 'convidado' (o 'ativo' nasce do aceite), salvo o vínculo do
--      próprio usuário do contexto (autocadastro, docs/04 P08: admin_empresa ativo em comTenant);
--    - o próprio usuário não muda papel nem permissões, e só muda o próprio status de
--      'convidado' para 'ativo' (aceitar convite). Os outros membros seguem a regra do service.
-- -----------------------------------------------------------------------------
CREATE FUNCTION organizacao_usuarios_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF app_admin() OR app_sistema() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status <> 'convidado' AND NEW.usuario_id IS DISTINCT FROM app_usuario() THEN
    RAISE EXCEPTION 'organizacao_usuarios: vínculo novo nasce convidado' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.usuario_id = app_usuario()
     AND ((NEW.papel, NEW.permissoes_extra, NEW.permissoes_negadas)
            IS DISTINCT FROM (OLD.papel, OLD.permissoes_extra, OLD.permissoes_negadas)
          OR (NEW.status IS DISTINCT FROM OLD.status
              AND NOT (OLD.status = 'convidado' AND NEW.status = 'ativo')))
  THEN
    RAISE EXCEPTION 'organizacao_usuarios: o usuário não altera o próprio vínculo' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER organizacao_usuarios_proteger BEFORE INSERT OR UPDATE ON organizacao_usuarios
  FOR EACH ROW EXECUTE FUNCTION organizacao_usuarios_proteger();

-- -----------------------------------------------------------------------------
-- 3. Sessão: revogada não volta nem muda (para ninguém); quem não é o dono da sessão (a empresa
--    ativa dela) só preenche revogada_em, não estende expira_em nem troca a empresa.
-- -----------------------------------------------------------------------------
CREATE FUNCTION sessoes_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.revogada_em IS NOT NULL THEN
    RAISE EXCEPTION 'sessoes: sessão revogada não muda' USING ERRCODE = '42501';
  END IF;
  IF NOT (app_admin() OR app_sistema()) AND OLD.usuario_id IS DISTINCT FROM app_usuario()
     AND (NEW.organizacao_ativa_id, NEW.ultimo_uso_em, NEW.expira_em)
         IS DISTINCT FROM (OLD.organizacao_ativa_id, OLD.ultimo_uso_em, OLD.expira_em)
  THEN
    RAISE EXCEPTION 'sessoes: só o dono altera a sessão; os outros só a revogam' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER sessoes_proteger BEFORE UPDATE ON sessoes
  FOR EACH ROW EXECUTE FUNCTION sessoes_proteger();

-- -----------------------------------------------------------------------------
-- 4. Token usado não volta (uso único), para ninguém.
-- -----------------------------------------------------------------------------
CREATE FUNCTION tokens_senha_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.usado_em IS NOT NULL THEN
    RAISE EXCEPTION 'tokens_senha: token usado não muda' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER tokens_senha_proteger BEFORE UPDATE ON tokens_senha
  FOR EACH ROW EXECUTE FUNCTION tokens_senha_proteger();

-- -----------------------------------------------------------------------------
-- 5. Usuário: só a plataforma (admin) e o worker (sistema) ativam ou desativam um usuário.
-- -----------------------------------------------------------------------------
CREATE FUNCTION usuarios_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (app_admin() OR app_sistema()) AND NEW.ativo IS DISTINCT FROM OLD.ativo THEN
    RAISE EXCEPTION 'usuarios: ativo só muda pela plataforma' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER usuarios_proteger BEFORE UPDATE ON usuarios
  FOR EACH ROW EXECUTE FUNCTION usuarios_proteger();

-- Mesmo endurecimento do search_path no trigger da migration identidade.
ALTER FUNCTION organizacoes_proteger_colunas() SET search_path = pg_catalog, public, pg_temp;

-- -----------------------------------------------------------------------------
-- 6. Políticas refeitas
-- -----------------------------------------------------------------------------

-- usuarios.ler: colega só com vínculo não convidado na empresa ativa (o convidado ainda não
-- aceitou: nome e telefone dele não aparecem para a empresa).
DROP POLICY ler ON usuarios;
CREATE POLICY ler ON usuarios FOR SELECT
  USING (id = app_usuario() OR app_admin() OR app_sistema()
         OR EXISTS (SELECT 1 FROM organizacao_usuarios ou
                     WHERE ou.usuario_id = usuarios.id AND ou.organizacao_id = app_org()
                       AND ou.status <> 'convidado'));

-- usuarios.gravar: a empresa (convite) só cria usuário "zerado": sem e-mail verificado, sem
-- login, sem falha, sem bloqueio e ativo. O próprio id (autocadastro), o admin e o sistema
-- seguem livres; admin da plataforma só pelo sistema.
DROP POLICY gravar ON usuarios;
CREATE POLICY gravar ON usuarios FOR INSERT
  WITH CHECK ((id = app_usuario() OR app_admin() OR app_sistema()
               OR (app_org() IS NOT NULL AND email_verificado_em IS NULL AND falhas_login = 0
                   AND bloqueado_ate IS NULL AND ultimo_login_em IS NULL AND ativo))
              AND (NOT admin_plataforma OR app_sistema()));

-- sessoes: a empresa ativa da sessão precisa de vínculo ATIVO do mesmo usuário (ou a sessão
-- já está sendo revogada, ou é admin/sistema). A subconsulta respeita o RLS de
-- organizacao_usuarios: o usuário vê os próprios vínculos; a empresa, os dela.
DROP POLICY gravar ON sessoes;
CREATE POLICY gravar ON sessoes FOR INSERT
  WITH CHECK ((usuario_id = app_usuario() OR app_sistema())
              AND (organizacao_ativa_id IS NULL OR app_admin() OR app_sistema()
                   OR EXISTS (SELECT 1 FROM organizacao_usuarios ou
                               WHERE ou.organizacao_id = sessoes.organizacao_ativa_id
                                 AND ou.usuario_id = sessoes.usuario_id AND ou.status = 'ativo')));

DROP POLICY alterar ON sessoes;
CREATE POLICY alterar ON sessoes FOR UPDATE
  USING (usuario_id = app_usuario() OR organizacao_ativa_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((usuario_id = app_usuario() OR organizacao_ativa_id = app_org() OR app_admin() OR app_sistema())
              AND (organizacao_ativa_id IS NULL OR revogada_em IS NOT NULL OR app_admin() OR app_sistema()
                   OR EXISTS (SELECT 1 FROM organizacao_usuarios ou
                               WHERE ou.organizacao_id = sessoes.organizacao_ativa_id
                                 AND ou.usuario_id = sessoes.usuario_id AND ou.status = 'ativo')));

-- organizacoes.ler: vínculo suspenso não dá leitura; gestor só lê as empresas de grupo ATIVO.
DROP POLICY ler ON organizacoes;
CREATE POLICY ler ON organizacoes FOR SELECT
  USING (id = app_org() OR app_admin() OR app_sistema()
         OR EXISTS (SELECT 1 FROM organizacao_usuarios ou
                     WHERE ou.organizacao_id = organizacoes.id AND ou.usuario_id = app_usuario()
                       AND ou.status <> 'suspenso')
         OR grupo_id IN (SELECT gu.grupo_id
                           FROM grupo_usuarios gu
                           JOIN grupos_economicos g ON g.id = gu.grupo_id
                          WHERE gu.usuario_id = app_usuario() AND gu.status = 'ativo'
                            AND g.status = 'ativo'));

-- -----------------------------------------------------------------------------
-- 7. Funções refeitas (CREATE OR REPLACE mantém dono, SECURITY DEFINER só se repetido, e os
--    GRANT/REVOKE de EXECUTE da migration identidade).
-- -----------------------------------------------------------------------------

-- Token só de usuário ativo (usuário desativado não redefine senha nem aceita convite).
CREATE OR REPLACE FUNCTION auth_token_senha_por_hash(p_token_hash text)
RETURNS TABLE (id uuid, usuario_id uuid, organizacao_id uuid, finalidade text, expira_em timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id, t.usuario_id, t.organizacao_id, t.finalidade, t.expira_em
    FROM tokens_senha t
    JOIN usuarios u ON u.id = t.usuario_id
   WHERE t.token_hash = p_token_hash
     AND t.usado_em IS NULL
     AND t.expira_em > now()
     AND u.ativo
$$;

-- Intragrupo só entre duas empresas DIFERENTES, ambas ativas, do mesmo grupo ativo.
CREATE OR REPLACE FUNCTION app_mesmo_grupo(a uuid, b uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a IS DISTINCT FROM b AND EXISTS (
    SELECT 1
      FROM organizacoes x
      JOIN organizacoes y ON y.grupo_id = x.grupo_id
      JOIN grupos_economicos g ON g.id = x.grupo_id
     WHERE x.id = a
       AND y.id = b
       AND x.status = 'ativa'
       AND y.status = 'ativa'
       AND g.status = 'ativo')
$$;

COMMIT;
