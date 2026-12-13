-- =============================================================================
-- ZFlow · migration 02 identidade (S1.1, docs/04 P06)
-- usuarios, sessoes, tokens_senha, grupos_economicos, organizacoes, organizacao_usuarios e
-- grupo_usuarios; CHECKs de estado; RLS de todas; funções de grupo (app_usuario_no_grupo,
-- app_mesmo_grupo) e de autenticação (auth_*) em SECURITY DEFINER; GRANTs sem DELETE (salvo
-- sessoes e tokens_senha, só para a limpeza do worker).
--
-- Produção: só cria objetos novos; nenhuma tabela existente é alterada (sem trava nem backfill).
-- Rollback (como dono do schema, só se nada depender dela):
--   DROP FUNCTION auth_usuario_por_email(citext), auth_sessao_por_token(text),
--     auth_token_senha_por_hash(text), app_usuario_no_grupo(), app_mesmo_grupo(uuid, uuid);
--   DROP TABLE grupo_usuarios, tokens_senha, organizacao_usuarios, sessoes CASCADE;
--   DROP TABLE grupos_economicos, organizacoes, usuarios CASCADE;  -- FKs circulares
--   DROP FUNCTION organizacoes_proteger_colunas();
--   Depois: npx prisma migrate resolve --rolled-back 20261212180426_identidade
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tabelas (colunas espelham o schema.prisma). Ids são UUIDv7 gerados na aplicação.
-- -----------------------------------------------------------------------------

-- Identidade global: sem organizacao_id. O papel fica nos vínculos.
CREATE TABLE "usuarios" (
    "id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "email" CITEXT NOT NULL,
    "telefone" TEXT,
    "senha_hash" TEXT NOT NULL,
    "admin_plataforma" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "email_verificado_em" TIMESTAMPTZ(6),
    "ultimo_login_em" TIMESTAMPTZ(6),
    "falhas_login" INTEGER NOT NULL DEFAULT 0,
    "bloqueado_ate" TIMESTAMPTZ(6),
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- Sessão web (cookie sid). Diferente do ZGo, sem tipo/dispositivo/rotação: o ZFlow não tem app.
CREATE TABLE "sessoes" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "organizacao_ativa_id" UUID,
    "user_agent" TEXT,
    "ip" INET,
    "criada_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimo_uso_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expira_em" TIMESTAMPTZ(6) NOT NULL,
    "revogada_em" TIMESTAMPTZ(6),

    CONSTRAINT "sessoes_pkey" PRIMARY KEY ("id")
);

-- organizacao_id só no convite para uma empresa (FK composta com o vínculo, item 3).
CREATE TABLE "tokens_senha" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "organizacao_id" UUID,
    "finalidade" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expira_em" TIMESTAMPTZ(6) NOT NULL,
    "usado_em" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tokens_senha_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "grupos_economicos" (
    "id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "titular_organizacao_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ativo',
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grupos_economicos_pkey" PRIMARY KEY ("id")
);

-- grupo_id é uma coluna (não N:N): a empresa está em no máximo um grupo (D17).
CREATE TABLE "organizacoes" (
    "id" UUID NOT NULL,
    "razao_social" TEXT NOT NULL,
    "nome_fantasia" TEXT NOT NULL,
    "documento" TEXT NOT NULL,
    "email" CITEXT,
    "telefone" TEXT,
    "cep" TEXT,
    "logradouro" TEXT,
    "numero" TEXT,
    "complemento" TEXT,
    "bairro" TEXT,
    "cidade" TEXT,
    "uf" CHAR(2),
    "fuso" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "grupo_id" UUID,
    "origem_cadastro" TEXT NOT NULL,
    "aprovado_por" UUID,
    "aprovado_em" TIMESTAMPTZ(6),
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizacoes_pkey" PRIMARY KEY ("id")
);

-- Arrays de permissões: o Prisma gera a coluna sem NOT NULL; o default '{}' evita o nulo na
-- inserção e o CHECK do item 2 recusa o nulo explícito.
CREATE TABLE "organizacao_usuarios" (
    "id" UUID NOT NULL,
    "organizacao_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "papel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ativo',
    "permissoes_extra" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "permissoes_negadas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizacao_usuarios_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "grupo_usuarios" (
    "id" UUID NOT NULL,
    "grupo_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "papel" TEXT NOT NULL DEFAULT 'gestor_grupo',
    "status" TEXT NOT NULL DEFAULT 'ativo',
    "permissoes_extra" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "permissoes_negadas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "versao" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grupo_usuarios_pkey" PRIMARY KEY ("id")
);

-- -----------------------------------------------------------------------------
-- 2. CHECKs: estados (espelham src/domain/estados e o catálogo de papéis da S1.2) e formatos.
-- -----------------------------------------------------------------------------
ALTER TABLE organizacoes
  ADD CONSTRAINT organizacoes_status_ck CHECK (status IN ('pendente', 'ativa', 'suspensa', 'rejeitada')),
  ADD CONSTRAINT organizacoes_origem_cadastro_ck CHECK (origem_cadastro IN ('plataforma', 'auto')),
  -- D24: CPF com 11 dígitos ou CNPJ com 12 letras maiúsculas/dígitos + 2 DV numéricos, já
  -- normalizado pela classe Documento (o dígito verificador é conferido na aplicação).
  ADD CONSTRAINT organizacoes_documento_ck CHECK (documento ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$'),
  ADD CONSTRAINT organizacoes_uf_ck CHECK (uf IS NULL OR uf ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT organizacoes_versao_ck CHECK (versao >= 1);

ALTER TABLE grupos_economicos
  ADD CONSTRAINT grupos_economicos_status_ck CHECK (status IN ('ativo', 'inativo')),
  ADD CONSTRAINT grupos_economicos_versao_ck CHECK (versao >= 1);

ALTER TABLE organizacao_usuarios
  ADD CONSTRAINT organizacao_usuarios_papel_ck
    CHECK (papel IN ('admin_empresa', 'financeiro', 'aprovador', 'operador', 'leitura')),
  ADD CONSTRAINT organizacao_usuarios_status_ck CHECK (status IN ('convidado', 'ativo', 'suspenso')),
  ADD CONSTRAINT organizacao_usuarios_permissoes_ck
    CHECK (permissoes_extra IS NOT NULL AND permissoes_negadas IS NOT NULL),
  ADD CONSTRAINT organizacao_usuarios_versao_ck CHECK (versao >= 1);

ALTER TABLE grupo_usuarios
  ADD CONSTRAINT grupo_usuarios_papel_ck CHECK (papel IN ('gestor_grupo')),
  ADD CONSTRAINT grupo_usuarios_status_ck CHECK (status IN ('ativo', 'suspenso')),
  ADD CONSTRAINT grupo_usuarios_permissoes_ck
    CHECK (permissoes_extra IS NOT NULL AND permissoes_negadas IS NOT NULL),
  ADD CONSTRAINT grupo_usuarios_versao_ck CHECK (versao >= 1);

ALTER TABLE usuarios
  ADD CONSTRAINT usuarios_falhas_login_ck CHECK (falhas_login >= 0),
  ADD CONSTRAINT usuarios_versao_ck CHECK (versao >= 1);

ALTER TABLE sessoes
  ADD CONSTRAINT sessoes_expira_ck CHECK (expira_em > criada_em);

ALTER TABLE tokens_senha
  ADD CONSTRAINT tokens_senha_finalidade_ck
    CHECK (finalidade IN ('redefinir_senha', 'convite', 'verificar_email')),
  -- A empresa só acompanha o convite.
  ADD CONSTRAINT tokens_senha_organizacao_ck CHECK (organizacao_id IS NULL OR finalidade = 'convite'),
  ADD CONSTRAINT tokens_senha_expira_ck CHECK (expira_em > created_at);

-- -----------------------------------------------------------------------------
-- 3. Índices e chaves estrangeiras
-- -----------------------------------------------------------------------------
-- E-mail único sem diferença de caixa (citext).
CREATE UNIQUE INDEX "usuarios_email_uk" ON "usuarios"("email");
-- Busca da sessão pelo cookie; sessões abertas do usuário (logout geral, troca de senha) e da
-- empresa (suspensão do vínculo revoga); varredura da limpeza.
CREATE UNIQUE INDEX "sessoes_token_hash_uk" ON "sessoes"("token_hash");
CREATE INDEX "sessoes_usuario_ativas_ix" ON "sessoes"("usuario_id") WHERE (revogada_em IS NULL);
CREATE INDEX "sessoes_organizacao_ativas_ix" ON "sessoes"("organizacao_ativa_id") WHERE (revogada_em IS NULL);
CREATE INDEX "sessoes_expira_ix" ON "sessoes"("expira_em");
-- Token pelo link; tokens pendentes do usuário (invalidar os anteriores); limpeza.
CREATE UNIQUE INDEX "tokens_senha_token_hash_uk" ON "tokens_senha"("token_hash");
CREATE INDEX "tokens_senha_usuario_pendentes_ix" ON "tokens_senha"("usuario_id") WHERE (usado_em IS NULL);
CREATE INDEX "tokens_senha_expira_ix" ON "tokens_senha"("expira_em");
CREATE INDEX "grupos_economicos_titular_ix" ON "grupos_economicos"("titular_organizacao_id");
-- Documento único na plataforma (uma empresa = um CNPJ/CPF).
CREATE UNIQUE INDEX "organizacoes_documento_uk" ON "organizacoes"("documento");
-- Empresas do grupo (políticas de leitura consolidada, migration 11).
CREATE INDEX "organizacoes_grupo_ix" ON "organizacoes"("grupo_id") WHERE (grupo_id IS NOT NULL);
CREATE INDEX "organizacoes_status_ix" ON "organizacoes"("status");
-- Alvo da FK composta da empresa titular (id já é único; o par é exigido pela FK).
CREATE UNIQUE INDEX "organizacoes_id_grupo_uk" ON "organizacoes"("id", "grupo_id");
-- Um vínculo por (empresa, usuário) e por (grupo, usuário); vínculos do usuário (login, /auth/me).
CREATE UNIQUE INDEX "organizacao_usuarios_uk" ON "organizacao_usuarios"("organizacao_id", "usuario_id");
CREATE INDEX "organizacao_usuarios_usuario_ix" ON "organizacao_usuarios"("usuario_id");
CREATE UNIQUE INDEX "grupo_usuarios_uk" ON "grupo_usuarios"("grupo_id", "usuario_id");
CREATE INDEX "grupo_usuarios_usuario_ix" ON "grupo_usuarios"("usuario_id");

ALTER TABLE "sessoes" ADD CONSTRAINT "sessoes_usuario_fk" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "sessoes" ADD CONSTRAINT "sessoes_organizacao_ativa_fk" FOREIGN KEY ("organizacao_ativa_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "tokens_senha" ADD CONSTRAINT "tokens_senha_usuario_fk" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- FK composta: o convite para uma empresa existe só para um vínculo (empresa, usuário) dela.
ALTER TABLE "tokens_senha" ADD CONSTRAINT "tokens_senha_vinculo_fk" FOREIGN KEY ("organizacao_id", "usuario_id") REFERENCES "organizacao_usuarios"("organizacao_id", "usuario_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- FK composta: a empresa titular pertence ao próprio grupo (organizacoes.grupo_id = id). Adiável
-- até o COMMIT porque grupo e empresa se referenciam: cria-se o grupo, liga-se a empresa e o
-- COMMIT confere. Também impede tirar a titular do grupo sem trocar a titular antes.
ALTER TABLE "grupos_economicos" ADD CONSTRAINT "grupos_economicos_titular_fk" FOREIGN KEY ("titular_organizacao_id", "id") REFERENCES "organizacoes"("id", "grupo_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "organizacoes" ADD CONSTRAINT "organizacoes_grupo_fk" FOREIGN KEY ("grupo_id") REFERENCES "grupos_economicos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "organizacoes" ADD CONSTRAINT "organizacoes_aprovado_por_fk" FOREIGN KEY ("aprovado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "organizacao_usuarios" ADD CONSTRAINT "organizacao_usuarios_organizacao_fk" FOREIGN KEY ("organizacao_id") REFERENCES "organizacoes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "organizacao_usuarios" ADD CONSTRAINT "organizacao_usuarios_usuario_fk" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "grupo_usuarios" ADD CONSTRAINT "grupo_usuarios_grupo_fk" FOREIGN KEY ("grupo_id") REFERENCES "grupos_economicos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "grupo_usuarios" ADD CONSTRAINT "grupo_usuarios_usuario_fk" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- 4. Funções de grupo (docs/02 §5.2). SECURITY DEFINER: rodam como o dono das tabelas (sem
--    RLS) para conferir vínculo e grupo sem depender do que o contexto enxerga. search_path
--    fixo com pg_temp por último (sem tabela temporária que se passe por uma de public).
--    Sem contexto, app_grupo()/app_usuario() são nulos e as duas devolvem false (falha fechado).
-- -----------------------------------------------------------------------------

-- O usuário do contexto tem vínculo ATIVO com o grupo do contexto, e o grupo está ativo.
-- O grupo nunca vem do cliente: o middleware contextoGrupo o resolve da sessão (§5.3).
CREATE FUNCTION app_usuario_no_grupo() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM grupo_usuarios gu
      JOIN grupos_economicos g ON g.id = gu.grupo_id
     WHERE gu.grupo_id = app_grupo()
       AND gu.usuario_id = app_usuario()
       AND gu.status = 'ativo'
       AND g.status = 'ativo')
$$;

-- As duas empresas estão no mesmo grupo ativo (escrita espelhada intragrupo, migration 11).
CREATE FUNCTION app_mesmo_grupo(a uuid, b uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM organizacoes x
      JOIN organizacoes y ON y.grupo_id = x.grupo_id
      JOIN grupos_economicos g ON g.id = x.grupo_id
     WHERE x.id = a
       AND y.id = b
       AND g.status = 'ativo')
$$;

-- -----------------------------------------------------------------------------
-- 5. Funções de autenticação: a única leitura de identidade ANTES de existir app.usuario_id
--    (login, cookie da requisição, link de senha/convite). SECURITY DEFINER com retorno
--    mínimo: a aplicação não precisa de comSistema numa requisição nem de política que abra
--    usuarios/sessoes/tokens_senha sem contexto. Depois de identificar o usuário, todo o resto
--    roda em comUsuario/comTenant com o RLS normal.
-- -----------------------------------------------------------------------------

-- Login, esqueci a senha e convite (existe usuário com este e-mail?). A aplicação confere a
-- senha (Argon2id), o bloqueio e o ativo; nada de sessão aqui.
CREATE FUNCTION auth_usuario_por_email(p_email citext)
RETURNS TABLE (id uuid, senha_hash text, ativo boolean, falhas_login integer, bloqueado_ate timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.senha_hash, u.ativo, u.falhas_login, u.bloqueado_ate
    FROM usuarios u
   WHERE u.email = p_email
$$;

-- Middleware autenticar: sessão pelo hash do cookie. Só devolve sessão aberta, dentro da
-- validade e de usuário ativo (usuário desativado perde a sessão na hora).
CREATE FUNCTION auth_sessao_por_token(p_token_hash text)
RETURNS TABLE (id uuid, usuario_id uuid, organizacao_ativa_id uuid, expira_em timestamptz,
               ultimo_uso_em timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id, s.usuario_id, s.organizacao_ativa_id, s.expira_em, s.ultimo_uso_em
    FROM sessoes s
    JOIN usuarios u ON u.id = s.usuario_id
   WHERE s.token_hash = p_token_hash
     AND s.revogada_em IS NULL
     AND s.expira_em > now()
     AND u.ativo
$$;

-- Redefinir senha, verificar e-mail e aceitar convite: token pelo hash do link, só se não
-- usado e dentro da validade. O consumo (UPDATE usado_em WHERE usado_em IS NULL) é na aplicação.
CREATE FUNCTION auth_token_senha_por_hash(p_token_hash text)
RETURNS TABLE (id uuid, usuario_id uuid, organizacao_id uuid, finalidade text, expira_em timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id, t.usuario_id, t.organizacao_id, t.finalidade, t.expira_em
    FROM tokens_senha t
   WHERE t.token_hash = p_token_hash
     AND t.usado_em IS NULL
     AND t.expira_em > now()
$$;

-- Funções novas nascem executáveis por PUBLIC: só a aplicação pode chamá-las.
REVOKE EXECUTE ON FUNCTION app_usuario_no_grupo(), app_mesmo_grupo(uuid, uuid),
  auth_usuario_por_email(citext), auth_sessao_por_token(text), auth_token_senha_por_hash(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_usuario_no_grupo(), app_mesmo_grupo(uuid, uuid),
  auth_usuario_por_email(citext), auth_sessao_por_token(text), auth_token_senha_por_hash(text)
  TO zflow_app;

-- -----------------------------------------------------------------------------
-- 6. Trigger: a empresa não muda o próprio status, grupo, documento, origem nem aprovação.
--    Essas colunas mudam só pela plataforma (comAdmin) ou pelo worker (comSistema). O GRANT
--    por coluna não distingue o contexto, por isso o trigger. SQLSTATE 42501 (sem privilégio).
-- -----------------------------------------------------------------------------
CREATE FUNCTION organizacoes_proteger_colunas() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (app_admin() OR app_sistema())
     AND (NEW.status, NEW.grupo_id, NEW.documento, NEW.origem_cadastro, NEW.aprovado_por, NEW.aprovado_em)
         IS DISTINCT FROM
         (OLD.status, OLD.grupo_id, OLD.documento, OLD.origem_cadastro, OLD.aprovado_por, OLD.aprovado_em)
  THEN
    RAISE EXCEPTION 'organizacoes: status, grupo, documento, origem e aprovação só mudam pela plataforma'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER organizacoes_proteger_colunas BEFORE UPDATE ON organizacoes
  FOR EACH ROW EXECUTE FUNCTION organizacoes_proteger_colunas();

-- -----------------------------------------------------------------------------
-- 7. RLS (falha fechado). Sem FORCE, como na fundação: o dono (migrations, funções SECURITY
--    DEFINER) não passa pelo RLS; a aplicação conecta como membro de zflow_app e passa.
--    Toda política lista app_admin() e app_sistema() explicitamente (docs/02 §2.3).
--    INSERT ... RETURNING exige passar também na política de SELECT: onde a linha nova ainda não
--    é visível ao contexto, a aplicação grava sem RETURNING (createMany), como na auditoria.
-- -----------------------------------------------------------------------------

-- usuarios: o próprio usuário; colegas de empresa (lista da equipe, nomes nas telas); admin e
-- sistema. Inserção: autocadastro (o próprio id), convite numa empresa, admin e sistema; só o
-- sistema cria admin da plataforma. Alteração: o próprio, admin e sistema.
ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON usuarios FOR SELECT
  USING (id = app_usuario() OR app_admin() OR app_sistema()
         OR EXISTS (SELECT 1 FROM organizacao_usuarios ou
                     WHERE ou.usuario_id = usuarios.id AND ou.organizacao_id = app_org()));
CREATE POLICY gravar ON usuarios FOR INSERT
  WITH CHECK ((id = app_usuario() OR app_org() IS NOT NULL OR app_admin() OR app_sistema())
              AND (NOT admin_plataforma OR app_sistema()));
CREATE POLICY alterar ON usuarios FOR UPDATE
  USING (id = app_usuario() OR app_admin() OR app_sistema())
  WITH CHECK (id = app_usuario() OR app_admin() OR app_sistema());

-- sessoes: o dono da sessão cria (login em comUsuario), lê e revoga; a empresa ativa da sessão
-- lê e revoga (suspender o vínculo derruba as sessões abertas nela); admin e sistema. Só o
-- sistema apaga, e só sessão vencida ou revogada (limpeza).
ALTER TABLE sessoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON sessoes FOR SELECT
  USING (usuario_id = app_usuario() OR organizacao_ativa_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON sessoes FOR INSERT
  WITH CHECK (usuario_id = app_usuario() OR app_sistema());
CREATE POLICY alterar ON sessoes FOR UPDATE
  USING (usuario_id = app_usuario() OR organizacao_ativa_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK (usuario_id = app_usuario() OR organizacao_ativa_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY sistema_apaga_encerrada ON sessoes FOR DELETE
  USING (app_sistema() AND (revogada_em IS NOT NULL OR expira_em < now()));

-- tokens_senha: o próprio usuário (esqueci a senha, redefinir); a empresa do convite; admin e
-- sistema. Só o sistema apaga, e só token usado ou vencido (limpeza).
ALTER TABLE tokens_senha ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON tokens_senha FOR SELECT
  USING (usuario_id = app_usuario() OR organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON tokens_senha FOR INSERT
  WITH CHECK (usuario_id = app_usuario() OR organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY alterar ON tokens_senha FOR UPDATE
  USING (usuario_id = app_usuario() OR organizacao_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK (usuario_id = app_usuario() OR organizacao_id = app_org() OR app_admin() OR app_sistema());
CREATE POLICY sistema_apaga_encerrado ON tokens_senha FOR DELETE
  USING (app_sistema() AND (usado_em IS NOT NULL OR expira_em < now()));

-- grupos_economicos: só quem tem vínculo ATIVO com o grupo (gestor), o admin e o sistema leem.
-- Ser usuário de uma empresa do grupo não basta (RN-16). Só a plataforma cria e altera.
ALTER TABLE grupos_economicos ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON grupos_economicos FOR SELECT
  USING (app_admin() OR app_sistema()
         OR EXISTS (SELECT 1 FROM grupo_usuarios gu
                     WHERE gu.grupo_id = grupos_economicos.id
                       AND gu.usuario_id = app_usuario() AND gu.status = 'ativo'));
CREATE POLICY gravar ON grupos_economicos FOR INSERT
  WITH CHECK (app_admin() OR app_sistema());
CREATE POLICY alterar ON grupos_economicos FOR UPDATE
  USING (app_admin() OR app_sistema()) WITH CHECK (app_admin() OR app_sistema());

-- organizacoes: a empresa ativa; as empresas em que o usuário tem vínculo (login, /auth/me e
-- troca de organização em comUsuario, como no ZGo); as empresas dos grupos em que ele é gestor
-- ativo (seletor e comparativo do consolidado); admin e sistema.
-- Inserção: admin, sistema e o autocadastro (P08), que roda em comTenant com o id novo da
-- empresa e só cria empresa 'pendente', 'auto' e sem grupo. Alteração: a própria empresa
-- (colunas protegidas pelo trigger do item 6), admin e sistema; nunca em somente leitura.
ALTER TABLE organizacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON organizacoes FOR SELECT
  USING (id = app_org() OR app_admin() OR app_sistema()
         OR EXISTS (SELECT 1 FROM organizacao_usuarios ou
                     WHERE ou.organizacao_id = organizacoes.id AND ou.usuario_id = app_usuario())
         OR grupo_id IN (SELECT gu.grupo_id FROM grupo_usuarios gu
                          WHERE gu.usuario_id = app_usuario() AND gu.status = 'ativo'));
CREATE POLICY gravar ON organizacoes FOR INSERT
  WITH CHECK ((app_admin() OR app_sistema()
               OR (id = app_org() AND status = 'pendente' AND origem_cadastro = 'auto'
                   AND grupo_id IS NULL AND aprovado_por IS NULL AND aprovado_em IS NULL))
              AND NOT app_somente_leitura());
CREATE POLICY alterar ON organizacoes FOR UPDATE
  USING (id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());

-- organizacao_usuarios: a empresa ativa vê e grava os vínculos dela (equipe, convite, aceitar
-- convite em comTenant da empresa do convite); o usuário vê os próprios vínculos (login,
-- /auth/me, troca de organização) mas não os altera; admin e sistema.
ALTER TABLE organizacao_usuarios ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON organizacao_usuarios FOR SELECT
  USING (organizacao_id = app_org() OR usuario_id = app_usuario() OR app_admin() OR app_sistema());
CREATE POLICY gravar ON organizacao_usuarios FOR INSERT
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());
CREATE POLICY alterar ON organizacao_usuarios FOR UPDATE
  USING (organizacao_id = app_org() OR app_admin() OR app_sistema())
  WITH CHECK ((organizacao_id = app_org() OR app_admin() OR app_sistema()) AND NOT app_somente_leitura());

-- grupo_usuarios: o usuário vê os próprios vínculos; o gestor ativo vê os vínculos do grupo do
-- contexto (comGrupo); admin e sistema. Só a plataforma cria e altera (nomear gestor, P08).
ALTER TABLE grupo_usuarios ENABLE ROW LEVEL SECURITY;
CREATE POLICY ler ON grupo_usuarios FOR SELECT
  USING (usuario_id = app_usuario() OR app_admin() OR app_sistema()
         OR (grupo_id = app_grupo() AND app_usuario_no_grupo()));
CREATE POLICY gravar ON grupo_usuarios FOR INSERT
  WITH CHECK (app_admin() OR app_sistema());
CREATE POLICY alterar ON grupo_usuarios FOR UPDATE
  USING (app_admin() OR app_sistema()) WITH CHECK (app_admin() OR app_sistema());

-- -----------------------------------------------------------------------------
-- 8. GRANTs do papel da aplicação: explícitos por tabela, UPDATE só nas colunas que mudam.
--    Sem DELETE nas tabelas de cadastro (suspender/inativar, nunca apagar); DELETE só em sessoes
--    e tokens_senha, restrito pela política à limpeza do worker.
-- -----------------------------------------------------------------------------
-- admin_plataforma fora do UPDATE: a aplicação nunca promove ninguém a admin da plataforma.
GRANT SELECT, INSERT ON usuarios TO zflow_app;
GRANT UPDATE (nome, email, telefone, senha_hash, ativo, email_verificado_em, ultimo_login_em,
              falhas_login, bloqueado_ate, versao, updated_at) ON usuarios TO zflow_app;

GRANT SELECT, INSERT, DELETE ON sessoes TO zflow_app;
GRANT UPDATE (organizacao_ativa_id, ultimo_uso_em, expira_em, revogada_em) ON sessoes TO zflow_app;

GRANT SELECT, INSERT, DELETE ON tokens_senha TO zflow_app;
GRANT UPDATE (usado_em) ON tokens_senha TO zflow_app;

GRANT SELECT, INSERT ON grupos_economicos TO zflow_app;
GRANT UPDATE (nome, titular_organizacao_id, status, versao, updated_at) ON grupos_economicos TO zflow_app;

GRANT SELECT, INSERT ON organizacoes TO zflow_app;
GRANT UPDATE (razao_social, nome_fantasia, documento, email, telefone, cep, logradouro, numero,
              complemento, bairro, cidade, uf, fuso, status, grupo_id, aprovado_por, aprovado_em,
              versao, updated_at) ON organizacoes TO zflow_app;

GRANT SELECT, INSERT ON organizacao_usuarios TO zflow_app;
GRANT UPDATE (papel, status, permissoes_extra, permissoes_negadas, versao, updated_at)
  ON organizacao_usuarios TO zflow_app;

GRANT SELECT, INSERT ON grupo_usuarios TO zflow_app;
GRANT UPDATE (papel, status, permissoes_extra, permissoes_negadas, versao, updated_at)
  ON grupo_usuarios TO zflow_app;

COMMIT;
