# Plano de Desenvolvimento — zflow-api

Dez 11, 2026 · @ZANART

> Plano da **API e do banco de dados** do ZFlow. O painel (`zflow-web`) só começa quando a API de cada área estiver pronta e documentada: ele é construído lendo o contrato OpenAPI (`contrato/openapi.json`) e o catálogo de rotas de [`02-documentacao-tecnica.md`](02-documentacao-tecnica.md) §17.
> Produto e regras: [`01-especificacao-produto.md`](01-especificacao-produto.md). Arquitetura: [`02-documentacao-tecnica.md`](02-documentacao-tecnica.md). Classes, arquivos e contrato JSON de cada parte: [`04-plano-de-construcao-da-api.md`](04-plano-de-construcao-da-api.md).

## Visão geral

A API sai do zero em **14 sprints (S0 a S13)**, cada uma quebrada em **tarefas numeradas e pequenas** (`S4.3`, `S6.5`...). Uma tarefa é uma unidade fechada: um PR, um commit, verificação completa verde e documentação em dia. Nada passa para a tarefa seguinte sem a anterior estar pronta, e **nada passa para a sprint seguinte sem a sua aprovação** (portão no fim de cada sprint).

A base vem do ZGo (`C:\ProjetoMoto\moto-delivery-api`): infraestrutura, padrões de código, lint, segurança, auditoria, outbox, jobs e contrato. O domínio financeiro é novo. Nada de banco, tabela ou dado é compartilhado com o ZGo.

**Ordem e por quê** (de dentro para fora, como no ZGo):
1. **Fundação e acesso** (S0 a S2): sem tenant, permissão e módulo não existe rota segura.
2. **Cadastros** (S3): todo título precisa de pessoa, categoria e conta.
3. **Obrigações** (S4, S5): títulos e aprovação, antes de existir dinheiro.
4. **Dinheiro** (S6): o livro de movimentações é o coração; baixa, estorno e saldo.
5. **Banco real** (S7): extratos e conciliação leem o livro.
6. **Automação e grupo** (S8, S9): recorrências e intragrupo escrevem no livro.
7. **Leituras** (S10, S11): fluxo, DRE, dashboard e relatórios só leem; vêm por último para não serem refeitos.
8. **Integração e produção** (S12, S13): Asaas, cobrança da assinatura, endurecimento e deploy.

## Como cada tarefa é executada (protocolo)

Este é o controle de "coisa por coisa". Vale para você e para qualquer agente do Claude que trabalhar no repositório (vai no `CLAUDE.md`).

1. **Uma tarefa por vez.** Escolher a próxima tarefa não marcada da sprint atual, na ordem.
2. **Ler antes:** a tarefa neste plano, as regras `RN-xx` que ela cita (`01` §6) e as pendências `P-xx` de que ela depende. Pendência aberta que muda a tarefa → **parar e perguntar**.
3. **Implementar de dentro para fora:** domínio (com testes de unidade) → migration → repository → validador → service → mapper/controller/rota → OpenAPI → teste de integração.
4. **Verificação completa** (mesma ordem do CI): `db:verificar` · `audit` · `lint` · `typecheck` · `openapi:verificar` · `prettier --check` · `test` · `test:int` · `build`.
5. **Documentar:** catálogo de rotas (`02` §17), tabelas (`02` §4) se mudaram, e marcar `[x]` aqui.
6. **Parar e reportar:** o que foi feito, o resultado real da verificação (inclusive o que falhou), o commit proposto e qual é a próxima tarefa.
7. **Commit só com o seu OK** (pt-BR, Conventional Commits, `git add` com caminhos explícitos, mensagem citando a tarefa: `feat(titulos): S4.3 criar título com parcelas e rateio`). A próxima tarefa só começa com novo OK.

A equipe de agentes e as Skills que executam este protocolo estão em `C:\ProjetoFinanceiro\financeiro-api\.claude` (`/executar-tarefa`, `/portao-de-sprint`).

**Portão de sprint:** no fim de cada sprint, um resumo do que ficou pronto, das rotas novas no contrato e das pendências encontradas. A sprint seguinte só abre com a sua aprovação. Push e deploy só com confirmação explícita (regra do ZGo).

## Roadmap

| Sprint | Fase | Entrega principal | Desbloqueia no painel |
| --- | --- | --- | --- |
| S0 · Fundação | 0 | Repositório, banco, CI, infraestrutura copiada do ZGo | — |
| S1 · Identidade e tenant | 0 | Usuários, empresas, grupos, login, equipe, permissões | Login, app shell, equipe |
| S2 · Plataforma e módulos | 0 | Admin Zanart, auto-cadastro, planos, módulos, arquivos | Painel da plataforma, cadastro |
| S3 · Cadastros | 1 | Pessoas, plano de contas + DRE, centros de custo, contas | Telas de cadastro |
| S4 · Títulos | 1 | Pagar e receber, parcelas, rateio, duplicidade, anexos, NF | Contas a pagar/receber (sem baixa) |
| S5 · Aprovações | 1 | Regras, alçadas, central, notificações | Central de aprovações |
| S6 · Livro e baixas | 1 | Movimentações, baixas, estornos, transferências, saldos | Baixas, contas e saldos |
| S7 · Extratos e conciliação | 1 | OFX/CSV, pré-visualização, sugestões, conciliação | Extratos e conciliação |
| S8 · Recorrências | 1 | Geração automática com vigência de valor | Recorrências |
| S9 · Grupos econômicos | 1 | Consolidado (acesso), transferências e empréstimos intragrupo | Modo grupo, intragrupo |
| S10 · Fluxo, DRE e dashboard | 1 | Leituras individuais e consolidadas com drill-down | Dashboard, fluxo, DRE |
| S11 · Relatórios e exportação | 1 | 12 relatórios, Excel/CSV/PDF, auditoria | Relatórios |
| S12 · Cobrança (Asaas) | 2 | `ProvedorDeCobranca`, webhook, baixa automática | Cobranças |
| S13 · Produção | 2 | Faturamento da assinatura, segurança, deploy, migração Gbox | Minha assinatura |

**Duração:** referência de 1 semana por sprint para 1 desenvolvedor (como no ZGo); S6, S7 e S10 podem levar 1,5 semana. A data real sai das aprovações nos portões.

## Sequência de migrations

Cada migration nasce com `npm run db:migrate:criar -- --name <nome>` e é completada à mão (RLS, `GRANT`, `CHECK`, triggers, índices parciais) dentro de `BEGIN; ... COMMIT;`. Migration aplicada nunca é editada.

| # | Migration | Sprint | Conteúdo |
| --- | --- | --- | --- |
| 01 | `fundacao` | S0.5 | Extensões (`pgcrypto`, `citext`), funções de contexto (`app_org`, `app_usuario`, `app_admin`, `app_sistema`, `app_grupo`, `app_org_contraparte`, `app_somente_leitura`), `idempotencia`, `eventos_outbox`, `auditoria_logs` (trigger `recusar_alteracao()` sem UPDATE/DELETE/TRUNCATE), RLS das três tabelas, papel `zflow_app`, `GRANT`s base |
| 02 | `identidade` (+ `identidade_protecoes`, `identidade_convite`; `equipe_convidados` na S1.7) | S1.1 | `usuarios`, `sessoes`, `tokens_senha`, `grupos_economicos`, `organizacoes`, `organizacao_usuarios`, `grupo_usuarios`; RLS; `app_usuario_no_grupo()` e `app_mesmo_grupo()` (`SECURITY DEFINER`) |
| 03 | `plataforma_planos` | S2.1 | `planos`, `plano_modulos`, `assinaturas_plataforma`, `faturas_plataforma` (+ sequência do número), `notificacoes`, `arquivos` |
| 03b | `segundo_fator` (`20261215114114_segundo_fator`) | S2.4a | `usuarios_segundo_fator` (segredo cifrado, anti-replay, códigos em hash; RLS só do próprio usuário ou do sistema, sem DELETE), `sessoes.segundo_fator_em`, nova versão do trigger `sessoes_proteger` |
| 03c | `organizacoes_documento_parcial` (`20261215205634_organizacoes_documento_parcial`) | S2.5 | Único de `organizacoes.documento` só entre as não rejeitadas (D38 f) |
| 04 | `cadastros` (`20261216131318_cadastros`) | S3.1 | `modelo_linhas_dre`, `modelo_categorias`, `linhas_dre`, `categorias` (CHECK linha DRE), `centros_custo`, `pessoas`; gatilhos de hierarquia, RLS e GRANTs sem DELETE (D43; `docs/02` §4.2 e §5.8) |
| 04b | `modelo_plano_de_contas_inicial` (`20261216141235_modelo_plano_de_contas_inicial`) | S3.2 | Coluna `funcao` em `modelo_categorias` e `categorias` (CHECKs, únicos, `GRANT UPDATE (funcao)`) e conteúdo inicial provisório do modelo Zanart: 12 linhas da DRE e 82 categorias (D44; `docs/02` §4.2 e §5.8) |
| 05 | `contas_financeiras` (`20261216211932_contas_financeiras`) | S3.6 | `contas_financeiras` (CHECKs do tipo e do trio bancário, nome único `citext`, trio único por tipo, RLS em que o admin só lê, GRANT sem DELETE); escrita de `pessoas` e `centros_custo` sem `app_admin()`; `pessoas_dados_bancarios_ck` em base64url (D48; `docs/02` §4.2 e §5.8) |
| 06 | `titulos` (`20261217014252_titulos`) | S4.2 | `titulos`, `parcelas`, `titulo_rateios`; CHECKs de estado, competência, valores, encargos e situação × principal baixado (RN-13); índice único da linha digitável (RN-07a); índices de vencimento e duplicidade (RN-07b); FKs compostas; RLS em que o admin só lê; GRANT sem DELETE (`docs/02` §4.2 e §5.9) |
| 06b | `titulos_protecoes` (`20261217021007_titulos_protecoes`) | S4.2 | Gatilhos de estado inicial e de cancelado final em títulos e parcelas, `titulo_aceita_edicao()`, `criado_por` amarrado à sessão, número da parcela único só entre as não canceladas (exclusion constraint adiável), DELETE restrito do rateio enquanto o título aceita edição (D51; `docs/02` §5.9) |
| 06c | `titulos_anexos` | S4.8 | `titulo_anexos`, `notas_fiscais` (D51 f) |
| 07 | `aprovacoes` | S5.2 | `regras_aprovacao`, `regra_niveis`, `solicitacoes_aprovacao`, `aprovacao_decisoes` (sem UPDATE/DELETE; trigger criador ≠ aprovador) |
| 08 | `livro_movimentacoes` | S6.2 | `movimentacoes` (sem UPDATE/DELETE), `movimentacao_alocacoes`, `movimentacao_classificacoes`; `estorno_de_id` único; `chave_idempotencia` única; índices `(conta_id, data_efetiva)` |
| 09 | `extratos_conciliacao` | S7.2 | `mapeamentos_csv`, `importacoes_extrato`, `importacao_linhas`, `extrato_linhas` (únicos por FITID e impressão digital), `conciliacoes`, `conciliacao_itens` |
| 10 | `recorrencias` | S8.2 | `recorrencias`, `recorrencia_valores`, `recorrencia_geracoes` (único por data) |
| 11 | `grupos_rls_consolidado` | S9.1 | Políticas de leitura consolidada e de escrita intragrupo nas tabelas financeiras e na contraparte de `auditoria_logs` e `eventos_outbox` (§5.2 do 02); `operacoes_intragrupo`; `pessoas.organizacao_espelho_id` |
| 12 | `indices_leitura` | S10.1 | Índices de cobertura para fluxo, DRE e dashboard (com `organizacao_id` à frente) |
| 13 | `exportacoes` | S11.1 | `exportacoes` |
| 14 | `cobranca_integracoes` | S12.2 | `provedor_conexoes`, `provedor_credenciais_segredos` (FORCE RLS), `cobrancas`, `integracao_eventos` |

O nome real leva o carimbo de data do Prisma (`20261215000000_fundacao`). A numeração desta tabela vale sobre a do cabeçalho do SQL: os cabeçalhos de `segundo_fator` e `organizacoes_documento_parcial` dizem "migration 04" e "migration 05" (aqui, 03b e 03c); migration aplicada não é editada.

---

## Sprints detalhadas

> Em cada tarefa: **Banco** = o que entra no schema; **Rotas** = o que entra no contrato; **Testes** = o mínimo para a tarefa ser marcada. Toda rota de mutação tem `Idempotency-Key` e auditoria; toda rota de tenant tem teste de 404 para outra empresa e 403 para papel sem permissão.

### S0 — Fundação

Objetivo: um repositório que roda, testa e publica o contrato, com a infraestrutura do ZGo adaptada e nenhum domínio ainda.

- [x] **S0.1 Repositório.** O repositório `C:\ProjetoFinanceiro\financeiro-api` já existe e é a raiz do projeto (D19). Copiar do ZGo a estrutura sem os módulos de domínio: `package.json` (nome `zflow-api`, mesmos scripts e versões), `tsconfig*`, `eslint.config.js`, `.prettierrc`, `vitest.config.ts`, `.gitignore`, `.npmrc`, `.github/dependabot.yml`. Trocar `motofrete`/`zgo` por `zflow` em nomes, papéis e prefixos.
- [x] **S0.2 Ambiente local.** `docker-compose.yml` (Postgres 16 na 5432, Valkey na 6379); `docker/init/01-usuario-da-api.sql` com `zflow_owner`, papel `zflow_app` (NOLOGIN) e usuário `zflow_api`, banco de teste e shadow; `.env.example` só com placeholders.
- [x] **S0.3 Servidor.** `config/env.ts` (Zod), logger pino com redação (senha, token, documento, dados bancários, cookie, CSRF), `App` com Helmet, limite de 100 kB, request-id, erros padronizados, 404 e JSON inválido; módulo `saude` (`GET /api/v1/saude`).
  - Testes: 4 testes HTTP do ZGo adaptados.
- [x] **S0.4 Banco.** `infra/db/banco.ts` com `comTenant`, `comUsuario`, `comAdmin`, `comSistema`, `comContexto` (os de grupo entram na S9); `infra/db/sql.ts` (`identificador()` de lista fechada); `prisma.config.ts`.
- [x] **S0.5 Migration 01 `fundacao`.** Ver a tabela de migrations.
  - Testes: integração — sem contexto, uma tabela com RLS devolve 0 linhas (falha fechada); `auditoria_logs` recusa UPDATE e DELETE.
- [x] **S0.6 Base compartilhada.** `shared/errors` (classes e códigos), `shared/http` (resposta `{dados, meta}`), `shared/validators` (`ValidadorEntrada`, `comCorpo`, schemas comuns, `.strict()`).
- [x] **S0.7 Value objects financeiros.** `domain/valores`: `Dinheiro` (centavos em `bigint`; soma, subtração, divisão com arredondamento e distribuição de resto), `Percentual`, `Documento` (CPF/CNPJ com dígito verificador), `Competencia` (mês/ano), `DataDeNegocio` (data no fuso da organização).
  - Testes: unidade — distribuição de R$ 100,00 em 3 parcelas dá 33,33 + 33,33 + 33,34 (RN-06); recusa ponto flutuante; CNPJ inválido.
- [x] **S0.8 Estados e transições.** Copiar `MaquinaDeEstados`, `ExecutorDeTransicao`, `EstadoRepository` e `tabelas-com-estado` (lista vazia).
  - Testes: unidade da máquina (do ZGo, adaptados a uma máquina de exemplo).
- [x] **S0.9 Infra transversal.** `Auditor`, `OutboxPublisher`, middleware de idempotência, `worker.ts` com pg-boss (sem jobs), `RastreadorDeErros` (Sentry opcional), `infra/limpeza` (esqueleto).
  - Verificação: verde (`test` 765, `test:int` 103); `openapi:verificar` só passa com o gerador da S0.10 (ressalva aceita). Como ficou: `docs/04` P04.
  - Ficou para depois: (a) `outbox.monitorar` (5 min) e o job `limpeza` (diário, 04h; `docs/02` §10) entram com o primeiro job agendado ou antes do deploy do worker (S13). (b) Papel próprio do pg-boss (`zflow_jobs`, dono só do schema `pgboss`, `DATABASE_URL_JOBS`) no lugar de `DATABASE_URL_MIGRACAO`: obrigatório antes do primeiro job com entrada externa (S7) ou do deploy do worker; avaliar `FORCE ROW LEVEL SECURITY` junto. (c) O middleware de idempotência entra no pipeline na S1, que preenche `req.solicitante`; ordem: `autenticar` → `contextoOrg` → `exigirModulo` → `exigir` → `idempotencia`.
- [x] **S0.10 Contrato.** `openapi/` (`RotaDocumentada`, `gerar.ts`, `contrato.ts`), `npm run openapi` e `openapi:verificar`; `contrato/openapi.json` só com `saude`.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `openapi:verificar`, `prettier`, `test` 797, `test:int` 103, `build`). Como ficou: `docs/04` P05; uso do JSON: `contrato/README.md`.
  - Ficou para depois: (a) `permissao` e `modulo` da `RotaDocumentada` são `string` até os catálogos (`Permissao` na S1, `Modulo` na S2.2), quando passam ao tipo do catálogo. (b) Servir `GET /api/v1/openapi.json` não foi feito (não pedido); se for querido, só em dev ou atrás de sessão.
- [x] **S0.11 CI e empacotamento.** `.github/workflows/ci.yml` (mesma ordem do ZGo, com serviços Postgres e Valkey), `Dockerfile`, `test/preparar-banco-de-teste.ts`. `render.yaml` escrito, **sem deploy**.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `openapi:verificar`, `prettier`, `test` 798, `test:int` 103, `build`). A sequência do CI foi simulada localmente com Postgres 16 e Valkey descartáveis; `docker build` ok e `/api/v1/saude` 200 no contêiner. O `render.yaml` só foi escrito (sem deploy); o CI no GitHub só roda no primeiro push, que é seu. Configuração e serviços: `docs/02` §1.1; como ficou: `docs/04` P01.
  - Ficou para depois (bloqueantes do deploy, P20/S13.4): (a) os scripts `db:papeis` (`src/garantir-papeis.ts`), `db:conferir` e `plataforma:admin` apontam para arquivos que não existem: o `preDeployCommand` falharia. (b) O worker não vai a produção antes do papel `zflow_jobs` e de `DATABASE_URL_JOBS` (S0.9 b). (c) A credencial do dono fica no ambiente da API em tempo de execução (o `env.ts` deriva `DATABASE_URL` de `DATABASE_URL_MIGRACAO`): exige passo de migração separado ou decisão. (d) Fixar as actions por SHA e as imagens por digest; validar `PROXIES_CONFIAVEIS=1` no primeiro deploy; planos e região do Render a confirmar (região: P-18).
- [x] **S0.12 Regras para agentes.** `CLAUDE.md` na raiz (modelo do ZGo + o protocolo de execução acima) e `.claude/` adaptado (agentes, `rules/api.md`, `rules/banco-de-dados.md` com as regras financeiras, `rules/testes.md`, hook de bash só leitura). Docs `01`, `02` e `03` em `docs/`.
  - Verificação: `CLAUDE.md` e `.claude/` (10 agentes, 8 regras, 14 skills, hook só leitura com 61/61 casos) já estavam commitados; a S0.12 conferiu os caminhos citados (só faltam os de módulos futuros) e acrescentou a `rules/api.md` e `rules/testes.md` o que a S0.9 decidiu (ordem e limites da idempotência, máscara da auditoria, contexto do rastreador, `test:int` sem execução simultânea).

**Portão S0:** `npm run dev` responde em `/api/v1/saude`; CI verde no GitHub; RLS falha fechada comprovada.

Portão S0: aprovado em 12/12/2026, com ressalva. `/api/v1/saude` respondeu `ok` com o banco local (subido com `tsx src/server.ts` e as variáveis do ambiente, porque o `npm run dev` exige um `.env`); RLS falha fechada comprovada em `fundacao.int.test.ts`; verificação completa verde no `main` (798 unidade, 103 integração). **CI verde no GitHub fica pendente até o primeiro push** (decisão do usuário). Pendências registradas para antes do deploy: S0.9 (a)-(c), S0.11 (a)-(d) e P-18.

### S1 — Identidade, empresas, grupos e permissões

- [x] **S1.1 Migration 02 `identidade`.** Ver a tabela. Regras: `organizacoes.grupo_id` com no máximo um grupo (D17); `documento` único; status em `CHECK`.
  - Testes: integração — usuário da empresa A não lê a B; usuário sem vínculo com o grupo não lê o grupo.
  - Verificação: verde (`db:verificar`, `lint`, `typecheck`, `prettier`, `test` 798, `test:int` 160, `build`). Migrations `identidade`, `identidade_protecoes` e `identidade_convite` (aplicadas só no local). Tabelas: `docs/02` §4.2; RLS, funções, triggers e caminhos da autenticação: `docs/02` §5.4; titular do grupo: D25; como ficou: `docs/04` P06.
  - Ficou para depois: (a) FK `idempotencia.usuario_id → usuarios` (migration curta); os testes de idempotência e de limpeza passam a usar usuários reais. (b) SELECT por coluna em `usuarios` não foi feito; decisão: política de colega restrita + DTO sem `senha_hash`. (c) S1.4/S1.7: o aceite de convite só define a senha quando o `senha_hash` tem o marcador de senha inutilizável `'!'` (o convite sempre cria o usuário assim); quem já tem senha aceita logado, sem trocá-la; a marcação de e-mail verificado vai na mesma transação do consumo do token, sem savepoint; o link do convite nunca volta no corpo da resposta, só por e-mail. (d) S1.3: `senha_hash` com o marcador `'!'` é recusado como credencial inválida sem chamar o Argon2; sha256 do cookie antes de `auth_sessao_por_token`; resposta uniforme e Argon2 fictício para e-mail inexistente; `HasherDeSenha` tolerante a hash inválido (corrigido na S1.3: roda o Argon2 fictício). (e) S1.5: `contextoOrg` valida o vínculo antes de tocar a sessão. (f) Seed (S1.8) e `plataforma:admin` gravam com `comSistema`. (g) Autocadastro (S2.5): reserva e enumeração de CNPJ exigem rate limit e fluxo de contestação. (h) `ExecutorDeTransicao` exige `organizacao_id`: `organizacoes` e `grupos_economicos` (S2) vão precisar de adaptação.
- [x] **S1.2 Catálogo de permissões e papéis.** `domain/permissoes`: `PERMISSOES` (`02` §6.1), `PAPEIS` (admin_empresa, financeiro, aprovador, operador, leitura), `PERMISSOES_POR_PAPEL`, permissões de grupo e `Ator` (papel + extras − negadas; a interseção com módulos entra na S2.2).
  - Testes: unidade da resolução de permissões.
  - Verificação: verde (`lint`, `typecheck`, `prettier`, `test` 852, `openapi:verificar`, `build`); a tabela papel × permissão do `docs/02` §6.1 é lida pelo teste e comparada com o código, e `PAPEIS` com os CHECKs da migration. `Transicao.permissao` e `RotaDocumentada.permissao` passaram ao tipo `Permissao`. Anexos: D26.
- [x] **S1.3 Login web.** `modules/auth`: `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` (usuário, empresa ativa, papel, permissões, módulos, vínculos de empresa e grupo), `POST /auth/trocar-organizacao`. Cookie `sid` + CSRF, Argon2id, bloqueio após 5 falhas, rate limit por IP e e-mail.
  - Testes: login certo e errado, bloqueio, sessão expirada, CSRF ausente.
  - Verificação: verde (`lint`, `typecheck`, `prettier`, `test` 943, `test:int` 237, `openapi:verificar`, `build`). Contrato: `auth.login`, `auth.logout`, `auth.me`, `auth.trocarOrganizacao`, com `x-codigos` e `x-sem-idempotencia`; 429 também na saúde. Rotas: `docs/02` §17; sessão, CSRF, bloqueio e rate limit: `docs/02` §6; decisões: D27; como ficou: `docs/04` P06; pendências novas: P-20 (bloqueio de conta como ataque) e P-21 (domínio e `trust proxy` antes do deploy).
  - Ficou para depois: (a) duas transações por requisição autenticada (ler a sessão e conferir o vínculo); a S1.5 reaproveita a leitura no `contextoOrg`. (b) Porta `GeradorDeIds` (hoje `novoUuidV7` é chamado direto). (c) A ligação `NODE_ENV=production` → cookies `Secure`/`__Host-` não tem teste. (d) O Node local é 20 e a API exige 22. (e) Empresa suspensa revoga a sessão inteira, não só a troca de empresa (mantido de propósito).
- [x] **S1.4 Senha e convite.** `POST /auth/esqueci-senha`, `POST /auth/redefinir-senha`, aceitar convite; `EnviadorDeEmail` (SMTP; em dev, no log).
  - Verificação: verde (`lint`, `typecheck`, `prettier`, `test` 1007, `test:int` 309, `openapi:verificar`, `build`). Contrato: `auth.esqueciSenha`, `auth.redefinirSenha`, `auth.aceitarConvite` (as três com `x-sem-idempotencia`) e `auth.aceitarConviteLogado` (sessão + CSRF + `Idempotency-Key`). Rotas: `docs/02` §17; caminhos e contextos: `docs/02` §5.4; senha, link e rate limit: `docs/02` §6; fila de e-mail: `docs/02` §10; decisões: D28, D29; como ficou: `docs/04` P06.
  - Ficou para depois: (a) índice `(usuario_id, finalidade, created_at)` em `tokens_senha` para o histórico do ritmo da redefinição. (b) A troca de e-mail (quando existir) precisa anular os tokens pendentes. (c) S1.7: o nome da empresa no e-mail de convite precisa de limite e sanitização; o convite segue a D29. (d) Um link emitido cujo envio falhou em todas as tentativas fica válido sem ter chegado a ninguém. (e) O esgotamento do balde de esqueci-senha da vítima, somado ao bloqueio provocado, entra como parte do risco da P-20, mitigado pela D28.
- [x] **S1.5 Middlewares de acesso.** `autenticar`, `csrf`, `contextoOrg` (empresa da sessão validada contra o vínculo), `exigir(permissao)`. `contextoGrupo` fica pronto aqui e é usado a partir da S9.
  - Observação (S0.8): o `Solicitante` fixa a origem `painel` nas transições das rotas (hoje é parâmetro livre); o worker usa ator de sistema próprio. (resolvido na S1.5)
  - Verificação: verde (`lint`, `typecheck`, `prettier`, `test` 1056, `test:int` 328, `openapi:verificar`, `build`). Contrato: nenhuma rota nova; o gerador acrescenta o 403 (`sem_organizacao_ativa`, `sem_permissao` e, com `grupo.consolidado.ver`, `sem_vinculo_grupo`) às rotas com `permissao`. Comportamento: `docs/02` §6 e §13; como ficou: `docs/04` P06.
  - Ficou para depois: (a) **Antes da S5/S7:** reconferir o vínculo ativo e o papel dentro da transação do `comTenant` nas ações de dinheiro (`FOR SHARE` ou função `app_vinculo_ativo()`). Hoje a autorização vale por requisição e o RLS das tabelas de empresa não confere o vínculo. Decisão do arquiteto e do banco. (b) **S9:** a conferência de `grupo.intragrupo.operar` (o teste do catálogo hoje recusa rota com essa permissão) e o gestor só de grupo, sem vínculo de empresa (o `contextoGrupo` usa o grupo da empresa ativa). (c) **S2.2:** `exigirModulo` entra entre o contexto e o `exigir` e ganha papel no registro da ordem. (d) **S9:** `banco.comGrupo` ainda não existe. (e) A observação da S0.8 (origem `painel`) foi resolvida aqui: o `contextoOrg`/`contextoGrupo` fixa `origem: 'painel'` no `Solicitante`.
- [x] **S1.6 Organização.** `GET/PATCH /organizacao` (dados da própria empresa, fuso).
  - Verificação: verde (`lint`, `typecheck`, `prettier`, `test` 1243, `test:int` 424, `openapi:verificar`, `build`). Contrato: `organizacao.obter` e `organizacao.atualizar` (tag `Organização`, com `x-codigos`). Rotas e formatos: `docs/02` §17; DTO por papel: `docs/02` §6.2; auditoria `organizacao.atualizar`: `docs/02` §9; decisões: D30, D31; como ficou: `docs/04` P07.
  - Ficou para depois: (a) sem trava otimista no PATCH (o §7 não exige; dá para pôr `versao` opcional no corpo depois). (b) O worker tem fuso fixo `America/Sao_Paulo`: os jobs de vencidos (S6/S8) precisam do fuso de cada empresa (decisão do arquiteto). (c) Relatórios e DRE (S10/S11) agrupam só por colunas `date`, nunca por `timestamptz` convertido. (d) `x-modulo` e `exigirModulo` entram na S2.2. (e) O Node local é 20 e o CI é 22: o fuso só foi conferido no 20.
- [x] **S1.7 Equipe.** `GET /equipe`, `POST /equipe/convites`, `PATCH /equipe/:id` (papel, extras, negadas), `POST /equipe/:id/suspender` (revoga sessões), reativar. Auditoria `equipe.*`.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1347, `test:int` 562, `build`). Migration `equipe_convidados`. Decisão: D32. Contrato: `equipe.listar`, `equipe.convidar`, `equipe.alterar`, `equipe.suspender` e `equipe.reativar` (tag `Equipe`, com `x-codigos`). Rotas: `docs/02` §17; auditoria: `docs/02` §9; convite no worker: `docs/02` §10; como ficou: `docs/04` P07.
  - Ficou para depois: (a) cancelar um convite pendente (P-22). (b) O nome global da conta nova é definido por quem convida (P-23). (c) `exigirModulo` e `x-modulo` na S2.2. (d) Índice `(organizacao_id, created_at, id)` em `organizacao_usuarios`, se a equipe crescer (listagem por cursor). (e) A S1.9 deve cobrir o usuário suspenso perdendo a sessão na hora (já testado na S1.7).
- [x] **S1.8 Seed local.** Admin da plataforma, 1 grupo, 2 empresas do grupo + 1 empresa avulsa, um usuário por papel. Idempotente; só no banco local.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test`, `test:int`, `build`). Sem migration. Comando, dados, guarda e idempotência: `docs/02` §1.1; como ficou: `docs/04` P07.
  - Ficou para depois: (a) os scripts `plataforma:admin` e `db:conferir` do `package.json` apontam para arquivos que não existem (`src/criar-admin-plataforma.ts`, `src/conferir-banco.ts`). (b) O seed não troca a senha de usuários que já existem: para mudar, recrie o banco local. (c) O seed não cria plano nem módulos (S2).
- [x] **S1.9 Suíte de acesso.** 401 sem sessão, 403 por papel, 404 entre empresas, usuário suspenso perde a sessão na hora.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1397, `test:int` 662, `build`). Sem migration nem rota. O que a suíte cobre e a regra para rota nova com `:id`: `docs/02` §16; como ficou: `docs/04` P07.
  - Ficou para depois: (a) S2: a suspensão de empresa pela plataforma deve revogar em massa as sessões com aquela empresa ativa. Hoje, a sessão só cai na requisição seguinte; uma sessão parada durante a suspensão volta a valer quando a empresa é reativada. (b) S9: a matriz de grupo (`contextoGrupo`, `gestor_grupo`). (c) S2: rotas de admin da plataforma entram na suíte.

**Portão S1:** login e troca de empresa funcionando; contrato com `auth`, `organizacao` e `equipe` — **o painel já pode começar o app shell e o login**.

Portão S1: aprovado em 14/12/2026. S1.1–S1.9 prontas; verificação completa verde no `main` (1397 unidade, 662 integração); 4 migrations (`identidade`, `identidade_protecoes`, `identidade_convite`, `equipe_convidados`) só no banco local; 15 rotas nas tags `Autenticação`, `Organização` e `Equipe`. Decisões D26–D32. Ressalvas: CI no GitHub ainda sem push; Node local 20 (CI 22); a suspensão de empresa pela plataforma deve revogar as sessões em massa (S2.4). Para a S2: P-19 (2FA do admin da plataforma) entra na S2.4; P-01 e P-16 decididas até o portão S2.

### S2 — Plataforma, planos e módulos

- [x] **S2.1 Migration 03 `plataforma_planos`.** Ver a tabela. `assinaturas_plataforma` adaptada do ZGo: `plano_id`, `mensalidade`, `modulos_extra[]`, vigência, dia de vencimento e titular `organizacao_id` **ou** `grupo_id` (`CHECK` de exatamente um; exclusion constraint contra vigências sobrepostas do mesmo titular — D16). `faturas_plataforma` com o mesmo titular.
  - Testes: integração — duas vigências sobrepostas recusadas; assinatura sem titular ou com os dois recusada.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1397, `test:int` 707, `build`). Migrations `plataforma_planos` e `plataforma_planos_protecoes` (aplicadas só no local). Decisão: D33. Tabelas: `docs/02` §4.2; RLS, funções e proteções: `docs/02` §5.5; como ficou: `docs/04` P08.
  - Ficou para depois: (a) S2.3: auditar e guardar histórico ao retirar um módulo de um plano (a retirada muda as assinaturas vigentes); resolvido na S2.3 pela D35 (f). (b) S2.6: o DTO da assinatura para a empresa sai sem `observacoes` (feito na S2.6, D39 e); o erro `42501` de fatura terminal vira 409 e o DTO da fatura seguem para a S13 (faturamento). (c) A NF da fatura de grupo fica legível por toda a empresa titular (o arquivo é dela): avaliar restrição. (d) Estorno de fatura paga não existe: exige estado novo e decisão. (e) ~~S2.8: gravar `lida_em = now()` no próprio SQL.~~ Resolvida na S2.8 (`NotificacoesRepository`, D41 b). (f) A RN-23 e a P-16 ficam fora do banco (S2.2 e S2.6).
- [x] **S2.2 Módulos.** `domain/modulos`: catálogo dos 13 módulos (`01` §4), módulos sempre ativos, mapa permissão → módulo; `Ator` passa a ter permissões efetivas ∩ módulos da assinatura vigente; middleware `exigirModulo()` (`403 modulo_inativo`). `ResolvedorDeAssinatura`: a empresa é coberta pela assinatura do grupo (se houver vigente) ou pela própria (RN-23).
  - Testes: módulo fora do plano some de `/auth/me` e a rota responde 403; religar devolve o acesso sem perda de dados; empresa de grupo com assinatura usa o plano do grupo.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1491, `test:int` 730, `build`). Sem migration. Decisão: D34. Contrato: nenhuma rota nova; `x-modulo: nucleo` em `organizacao.*` e `equipe.*`; `modulos` com enum no `Me`. Módulos, cadeia e mapa permissão → módulo: `docs/02` §6; erro: §13; rotas: §17; como ficou: `docs/04` P08.
  - Ficou para depois: (a) medir o custo das 3 transações por requisição de empresa; no futuro, ler os módulos dentro da transação do `autenticar` (exige função `SECURITY DEFINER`). (b) S9: rotas com `contextoGrupo` declaram `modulo: 'grupos'`. (c) P-16 continua aberta (consolidado de grupo sem assinatura de grupo). (d) Testes que gravam a vigência com `current_date` podem falhar perto da meia-noite UTC.
- [x] **S2.3 Planos (plataforma).** `GET/POST/PATCH /plataforma/planos` com os módulos de cada plano. Seed dos planos propostos em P-01 (marcados como provisórios).
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1558, `test:int` 821, `build`). Sem migration. Decisão: D35. Contrato: `plataforma.planos.listar`, `plataforma.planos.obter`, `plataforma.planos.criar` e `plataforma.planos.editar` (tag `Plataforma: planos e assinaturas`). Acesso: `docs/02` §6; auditoria: §9; erros: §13; rotas: §17; como ficou: `docs/04` P08.
  - Ressalva: não publicar antes da S2.4 (2FA, P-19). Atualizada em 15/12/2026: a S2.4 inteira (S2.4a e S2.4b) está pronta; `/plataforma` pode ser publicado depois de cadastrar a `SEGUNDO_FATOR_CHAVE_CIFRA` no Render (API e worker; `docs/02` §15.1).
  - Ficou para depois: (a) ~~S2.6: a criação de assinatura faz `SELECT ... FOR SHARE` em `planos` (corrida com a retirada de módulo).~~ Resolvida na S2.6 (`AssinaturasDaPlataformaRepository.travarPlano`). (b) Avaliar se `app_admin()` deve conferir `usuarios.admin_plataforma` no próprio banco (hoje confia na flag de contexto). (c) Teste de retirada de módulo em plano assinado por grupo. (d) Preços da P-01.
- [x] **S2.4 Empresas e grupos (plataforma).** `/plataforma/organizacoes`: listar, criar com convite do primeiro admin, aprovar, rejeitar, suspender, reativar. `/plataforma/grupos`: criar, incluir e retirar empresa, nomear gestor. Tudo com `comAdmin()` e auditoria.
  - S2.4a (2FA do admin, P-19): pronta. `GET /auth/segundo-fator`, cadastro, confirmação, verificação e regeneração dos códigos de recuperação; `exigirSegundoFator` logo depois do `exigirAdminPlataforma` em toda rota `/plataforma`; reset pelo script `plataforma:resetar-2fa`.
    - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1666, `test:int` 907, `build`). Migration `20261215114114_segundo_fator`. Decisão: D36. Contrato: `auth.segundoFator.obter`, `auth.segundoFator.iniciarCadastro`, `auth.segundoFator.confirmarCadastro`, `auth.segundoFator.verificar` e `auth.segundoFator.regenerarCodigos` (tag `Autenticação`); 403 das rotas `plataforma.planos.*` com `segundo_fator_nao_cadastrado` e `segundo_fator_exigido`. Tabela: `docs/02` §4.2; RLS e triggers: §5.6; fluxo e cadeia: §6; auditoria: §9; erros: §13; chave e rotação: §15.1; rotas: §17; como ficou: `docs/04` P08.
    - Ficou para depois: (a) bloqueio ou alerta depois de N falhas de 2FA por dia. (b) Aviso por e-mail no cadastro, no reset e na regeneração dos códigos. (c) Script de recifragem para a rotação da chave (sem ele, a `SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR` não pode ser removida; `docs/02` §15.1). (d) 2FA para os papéis críticos de empresa (D36 i). (e) O script `plataforma:admin` do `package.json` aponta para `src/criar-admin-plataforma.ts`, que não existe.
  - S2.4b (empresas e grupos): pronta. `/plataforma/organizacoes` (listar com filtro e busca, obter, criar com convite do primeiro admin, aprovar, rejeitar, suspender com revogação das sessões na empresa, reativar, reenviar o convite) e `/plataforma/grupos` (listar, obter, criar com a titular, incluir e retirar empresa, nomear e destituir gestor). Empresa rejeitada é terminal (D36 j); `destituirGestor` incluído (D36 k).
    - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1761, `test:int` 1097, `build`). Sem migration. Decisão: D37. Contrato: `plataforma.organizacoes.listar`, `.obter`, `.criar`, `.aprovar`, `.rejeitar`, `.suspender`, `.reativar`, `.reenviarConvite` e `plataforma.grupos.listar`, `.obter`, `.criar`, `.incluirEmpresa`, `.retirarEmpresa`, `.nomearGestor`, `.destituirGestor` (tag `Plataforma: empresas`). Estados: `docs/02` §8; auditoria: §9; erros: §13; rotas: §17; como ficou: `docs/04` P08.
    - Ficou para depois: (a) S9: o consolidado do grupo filtra empresa que não está `ativa` (D37 f). (b) Índice trigram para a busca de empresas (`?busca`), quando a base crescer. (c) Retirar empresa de grupo com operação intragrupo pendente (P11). (d) A aprovação ainda não dispara a cópia do plano de contas (P10). (e) Contestação de empresa rejeitada (S2.5).
- [x] **S2.5 Auto-cadastro.** `POST /cadastro` público (rate limit, verificação de e-mail): cria empresa `pendente` + usuário admin; avisa a plataforma. Empresa pendente não acessa nada além de `/auth/me`.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1778, `test:int` 1151, `build`). Migration `20261215205634_organizacoes_documento_parcial`. Decisão: D38. Contrato: `cadastro.criar` e `cadastro.confirmar` (tag `Cadastro`); `cadastrosEmAnalise` no `Me` (login, `/auth/me` e troca); `cadastroConfirmado` na `OrganizacaoDaPlataforma` e 422 `cadastro_nao_confirmado` em `plataforma.organizacoes.aprovar`. Índice: `docs/02` §4.2; caminhos de banco: §5.4; regras: §6; estados: §8; auditoria: §9; filas: §10; erros: §13; rotas: §17; como ficou: `docs/04` P08.
  - Ficou para depois: (a) Expirar o auto-cadastro não confirmado, que reserva o CNPJ (P-24). (b) Texto e versão dos termos de uso (P-25). (c) Tempo de resposta igual entre os ramos do `POST /cadastro` (levar o trabalho restante para o worker). (d) Retenção e limpeza dos payloads com e-mail em claro (`cadastro.documento_existente` no outbox e na fila `auth.enviar-email-por-endereco`). (e) Índice em `eventos_outbox` para a contagem do teto de avisos (hoje lê `payload->>'email'` sem índice). (f) O painel exibe o `nome_fantasia` da notificação `cadastro_confirmado` só como texto (veio de formulário público).
- [x] **S2.6 Assinaturas (plataforma).** `GET/POST /plataforma/organizacoes/:id/assinaturas` e `GET/POST /plataforma/grupos/:id/assinaturas` (nova vigência; a anterior fecha). Ao incluir no grupo uma empresa com assinatura própria, encerrar a dela no fim do mês pago (P-16). `GET /organizacao/assinatura` mostra a assinatura que cobre a empresa (própria ou do grupo). Faturamento automático só na S13.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1861, `test:int` 1282, `build`). Sem migration. Decisão: D39 (P-16 resolvida). Contrato: `plataforma.assinaturas.listarDaOrganizacao`, `.criarDaOrganizacao`, `.encerrarDaOrganizacao`, `.listarDoGrupo`, `.criarDoGrupo`, `.encerrarDoGrupo` e `organizacao.assinatura` (tag `Plataforma: planos e assinaturas`); 409 `assinatura_propria_agendada` em `plataforma.grupos.incluirEmpresa`. Vigência: `docs/02` §8; auditoria: §9; erros: §13; rotas: §17; como ficou: `docs/04` P08.
  - Ficou para depois: (a) Cancelar assinatura agendada (P-26); por ora, trocar as condições pela mesma data. (b) Cobrança do mês de entrada no grupo (P-27, S13). (c) O `42501` de fatura terminal → 409 e o DTO da fatura seguem para a S13 (S2.1 b). (d) Rota para ativar ou inativar grupo (hoje o grupo nasce `ativo` e `inativo` não tem rota). (e) ~~`DataDeNegocio.somarDias` anda dia a dia: só para deslocamentos curtos.~~ Resolvida na S4.1 (dia juliano, sem laço). (f) O histórico de assinaturas (`GET .../assinaturas`) não tem paginação.
- [x] **S2.7 Arquivos.** Porta `ArmazenamentoDeArquivos` (copiada do ZGo): `POST /arquivos/envios` (URL assinada com tipo e tamanho), confirmar, `GET /arquivos/:id/url`. Bucket privado.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1893, `test:int` 1361, `build`). Sem migration. Decisão: D40. Contrato: `arquivos.pedirEnvio`, `arquivos.confirmar` e `arquivos.url` (tag `Arquivos`). Rate limit: `docs/02` §6; erros: §13; segurança: §15; rotas: §17; como ficou: `docs/04` P09.
  - Ficou para depois: (a) Arquivos pendentes órfãos: teto por empresa e job que remove o blob dos pendentes com mais de 1 h (P-28, S13). (b) Teste manual com um store Vercel Blob real em staging, conferindo os cabeçalhos de `text/plain` e `text/csv`. (c) `pedirEnvioComoPlataforma` e a leitura da NF entre empresas (S13). (d) `exigirConfirmado` ao ligar o arquivo ao anexo (S4). (e) O 503 `limite_indisponivel` do `POST /arquivos/envios` não tem teste.
- [x] **S2.8 Notificações.** `GET /notificacoes`, marcar como lida; gravação via outbox (usada a partir da S5).
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1920, `test:int` 1425, `build`). Sem migration. Decisão: D41. Contrato: `notificacoes.listar`, `notificacoes.contar`, `notificacoes.marcarLida` e `notificacoes.marcarTodas` (tag `Notificações`). Campo reservado: `docs/02` §4.2; acesso e 2FA do admin: §6; evento `notificacao.criar`: §10; erros: §13; rotas: §17; como ficou: `docs/04` P09.
  - Ficou para depois: (a) Outbox sem erro permanente: payload inválido gasta as 10 tentativas; e índice para a deduplicação de notificações antes da S5 publicar em escala (P-29). (b) `usuarioIds` vazio é recusado pelo payload e o evento volta ao outbox (até a 10ª tentativa), em vez de ser descartado.
- [x] **S2.9 Suporte e auditoria (plataforma).** `/plataforma/suporte/:id/*` (só leitura, motivo obrigatório, `acesso_excepcional`), `GET /plataforma/auditoria`.
  - Verificação: verde (`db:verificar`, `audit`, `lint`, `typecheck`, `prettier`, `openapi:verificar`, `test` 1953, `test:int` 1506, `build`). Sem migration. Decisão: D42. Contrato: `plataforma.suporte.equipe`, `plataforma.suporte.arquivos` (tag `Plataforma: suporte`) e `plataforma.auditoria.listar` (tag `Plataforma: auditoria`). `comSuporte`: `docs/02` §5.7; cadeia: §6; ações: §9; erros: §13; rotas: §17; como ficou: `docs/04` P08.
  - Ficou para depois: (a) Índices dos filtros da auditoria e `userAgent`/`operador` dentro de `depois` (P-30, S11.5). (b) Extrair o helper de paginação por cursor, repetido em 6 services. (c) Avaliar `NOT app_somente_leitura()` nas políticas que aceitam `app_admin()` (migration futura; hoje o READ ONLY do `comSuporte` é a garantia). (d) Confirmar se o log HTTP do Render grava a query string (filtros da auditoria na URL).

**Portão S2:** Zanart cadastra empresa e grupo, liga plano, módulos refletem no `/auth/me`. **Decidir P-01 (planos) e P-16 (convivência da assinatura própria com a do grupo) até aqui.**

Portão S2: aprovado em 16/12/2026. S2.1–S2.9 prontas; verificação completa verde no `main` (1953 unidade, 1506 integração); migrations `plataforma_planos`, `plataforma_planos_protecoes`, `segundo_fator` e `organizacoes_documento_parcial` só no banco local; rotas de plataforma (planos, empresas, grupos, assinaturas, suporte, auditoria), 2FA, auto-cadastro, `/organizacao/assinatura`, `/arquivos` e `/notificacoes` no contrato. Decisões D34–D42; P-16 resolvida (D39). **P-01 adiada pelo usuário:** a divisão de módulos dos planos fica como está (provisória) e o preço (hoje `0.00`) é decidido até a S13. Ressalvas: CI no GitHub ainda sem push; antes do deploy, `SEGUNDO_FATOR_CHAVE_CIFRA` e `BLOB_READ_WRITE_TOKEN` no Render e o script `plataforma:admin` (aponta para arquivo ausente); Vercel Blob sem teste em staging; auto-cadastro sem CAPTCHA. Pendências abertas P-24 a P-30.

### S3 — Cadastros do núcleo

> Depende da planilha Gbox (P-14) para validar o plano de contas padrão. Sem ela, entra a versão proposta e marcada como provisória.

- [x] **S3.1 Migration 04 `cadastros`.** Ver a tabela. `CHECK`: categoria analítica não patrimonial exige `linha_dre_id`; código único por empresa; hierarquia sem ciclo (trigger).
  - Testes: integração — `src/infra/db/__tests__/cadastros-plano-de-contas.int.test.ts` e `cadastros-pessoas-e-isolamento.int.test.ts` (67 testes: CHECKs, únicos, árvore sem ciclo, pai sintético, mesma natureza, pai ativo, linha `soma`, ordem adiável, isolamento entre empresas, modelo só da plataforma, sem DELETE).
  - Verificação: completa verde no `main` (1953 unidade, 1573 integração). Migration `20261216131318_cadastros` (aplicada só no local). Sem rotas (contrato sem mudança). Decisão: D43; pendência nova: P-31. Tabelas: `docs/02` §4.2; RLS, GRANTs e gatilhos: `docs/02` §5.8.
  - Ficou para depois: (a) S3.4: o CHECK de `dados_bancarios_cifrados` aceita qualquer texto sem `:` nas partes (apertar para base64url numa migration futura); `dadosBancariosCifrados` em `CAMPOS_SENSIVEIS` ou auditar como `dadosBancarios`; `.max()` nos validators; chave `CADASTROS_CHAVE_CIFRA`. (b) S3.5/S3.7: pegar a trava da árvore (`pg_advisory_xact_lock(hashtext('<tabela>'), hashtext(org))`, com `<tabela>` = `categorias` ou `centros_custo`) antes do primeiro UPDATE em lote (evita impasse); `SET CONSTRAINTS linhas_dre_ordem_uk IMMEDIATE` dentro da escrita convertida (o 23505 adiado vira 500 no COMMIT) e nunca `upsert` por ordem; os repositories gravam só o escalar `paiId` (sem `connect`/`disconnect`). (c) S3.3: a cópia do modelo roda em `comAdmin`/`comSistema` (a empresa não lê `modelo_*`) e insere direto, sem upsert. (d) S4: categoria com lançamento não muda natureza nem analítica (confirmar com o finance-analyst). (e) Avaliar tirar `app_admin()` da escrita de `pessoas` e `centros_custo` (menor privilégio). (f) `pg_trgm` se a busca de pessoas por trecho pesar.
- [x] **S3.2 Modelo Zanart.** Seed de `modelo_linhas_dre` (estrutura de `01` §5.5) e `modelo_categorias` (plano padrão, com natureza e linha da DRE). Rotas da plataforma para manter o modelo: `GET/PUT /plataforma/modelo-plano-de-contas`.
  - Testes: unidade — `src/domain/plano-de-contas/__tests__/modelo-do-plano-de-contas.test.ts` (as 16 regras entre itens, versão canônica, ordem topológica) e `src/modules/plano-de-contas/__tests__/trocar-modelo.validator.test.ts` (formato e limites); integração — `src/modules/plano-de-contas/__tests__/modelo-da-plataforma.int.test.ts` e `modelo-da-plataforma-bordas.int.test.ts` (GET, PUT, 409 `estado_alterado`, mesmo conteúdo sem gravar, 422 `modelo_invalido`, auditoria, acesso só do admin com 2FA) e `src/infra/db/__tests__/modelo-plano-de-contas-inicial.int.test.ts` (conteúdo inicial, CHECKs e únicos de `funcao`).
  - Verificação: completa verde (2001 unidade, 1651 integração). Migration `20261216141235_modelo_plano_de_contas_inicial` (coluna `funcao` + conteúdo inicial provisório; aplicada só no local). Contrato: `plataforma.modeloPlanoDeContas.obter` e `plataforma.modeloPlanoDeContas.trocar` (tag `Plataforma: modelo do plano de contas`). Decisão: D44 (P-14 com nota: modelo provisório). Catálogo: `docs/02` §17; tabelas: §4.2 e §5.8; erro `modelo_invalido`: §13.
  - Ficou para depois: (a) S3.3: a cópia em `comAdmin`/`comSistema` pega a trava compartilhada com a mesma chave `TRAVA_DO_MODELO`, leva a `funcao` e recusa modelo vazio. (b) S3.5: reatribuir a `funcao` de uma categoria da empresa como ação auditada, com `cadastros.gerenciar` e a regra de natureza (o GRANT `UPDATE (funcao)` já existe; o gatilho não confere a função). (c) Schema de `detalhes` por código de erro no `RotaDocumentada` (hoje `detalhes.problemas` só está descrito no summary da rota). (d) P-14: quando a planilha Gbox chegar, trocar o modelo pelo PUT. (e) Conferir o limite de 100 kB do corpo com 200 categorias de nomes multibyte (acentos) no tamanho máximo.
- [x] **S3.3 Cópia na criação.** Ao criar/aprovar uma empresa, copiar o modelo para `linhas_dre` e `categorias` dela (mesma transação). Editar a da empresa não toca o modelo.
  - Testes: critério "Núcleo" de `01` §9. Integração — `src/modules/plano-de-contas/__tests__/copia-do-modelo.int.test.ts` (11: empresa nova com 12 linhas e 82 categorias, ids só da empresa, auditoria `plano_de_contas.copiado`, pendente sem plano e aprovar copiando, idempotência, suspender e reativar sem nova cópia, editar o plano da empresa sem tocar o modelo nem as outras, RLS entre empresas, troca do modelo simultânea sem mistura, 422 `modelo_plano_de_contas_vazio` em criar e aprovar) e `copia-do-modelo-fluxos.int.test.ts` (5: auto-cadastro pela rota até a aprovação, criação esperando a trava exclusiva do modelo, duas aprovações simultâneas com uma cópia só, empresa lê o próprio plano e não o modelo, admin sem 2FA sem gravar nada); seed — `src/infra/db/seed/__tests__/executar-seed.int.test.ts` (cada empresa recebe a cópia uma vez só).
  - Verificação: completa verde no `main` (2001 unidade, 1668 integração). Sem migration. Contrato: 422 `modelo_plano_de_contas_vazio` em `plataforma.organizacoes.criar` e `plataforma.organizacoes.aprovar`. Decisão: D45. Catálogo: `docs/02` §17; auditoria: §9; erro: §13; trava: §5.8.
  - Ficou para depois: (a) S3.4/S3.5: as rotas de empresa (pessoas, plano de contas) não precisam conferir o status da empresa: empresa fora de `ativa` derruba a sessão já no `autenticar` (401 `sessao_invalida`) e, sem empresa ativa, o `contextoOrg` responde 403 `sem_organizacao_ativa`; só conferir que as rotas novas usam essa cadeia. (b) Opcional: `lock_timeout` curto na cópia e tradução para 409/503 se ela esperar demais pela trava do modelo (hoje espera a troca terminar). (c) A auditoria `plataforma.organizacao.aprovada` não diz se a cópia foi pulada (empresa que já tinha plano); só a ausência de `plano_de_contas.copiado` mostra. (d) O teste `src/modules/equipe/__tests__/acesso.int.test.ts` (`:id "nao-e-uuid"`) roda perto do limite de 5 s e falha às vezes com a máquina carregada. (e) Os números 12/82/11 dos testes mudam quando a P-14 trocar o modelo.
- [x] **S3.4 Pessoas.** `GET/POST/PATCH /pessoas`, ativar/desativar; cliente e/ou fornecedor; documento único por empresa; dados bancários/Pix cifrados e só no DTO de quem tem `cadastros.gerenciar`.
  - Testes: unidade — `src/domain/pessoas/__tests__/chave-pix.test.ts`, `src/modules/pessoas/__tests__/cofre-de-dados-bancarios.test.ts` (ida e volta, AAD de outra pessoa falha, chave anterior decifra), `validadores-de-pessoas.test.ts`, `pessoa.mapper.test.ts`, `src/config/__tests__/env.test.ts` (chave obrigatória em produção) e `src/composicao/__tests__/cifradores.test.ts`; integração — `src/modules/pessoas/__tests__/pessoas.int.test.ts` (10: critério "Núcleo (cadastros)" do `01` §9, PF com CPF, PJ com CNPJ alfanumérico, sem documento, cliente e fornecedor, documento repetido, dados bancários por permissão, PATCH, ativar e desativar, listagem), `pessoas-validacao.int.test.ts` (57: os 400 de formato e entre campos, inclusive a chave Pix nos 5 tipos), `pessoas-bordas.int.test.ts` (38: concorrência, sigilo dos dados bancários na resposta, na idempotência e na auditoria, dado que não decifra, PATCH sem mudança, cursor, busca, idempotência, acesso) e a matriz de acesso `src/__tests__/acesso` (fornecedor de `/pessoas/:id`).
  - Verificação: completa verde no `main` (2072 unidade, 1831 integração). Sem migration. Contrato: `pessoas.listar`, `pessoas.obter`, `pessoas.criar`, `pessoas.alterar`, `pessoas.desativar` e `pessoas.ativar` (tag `Cadastros: pessoas`). Variáveis novas: `CADASTROS_CHAVE_CIFRA` e `CADASTROS_CHAVE_CIFRA_ANTERIOR`. Decisão: D46. Catálogo: `docs/02` §17; auditoria: §9; erros: §13; chave e rotação: §15.2.
  - Ficou para depois: (a) ~~S3.6 (`database-engineer`): migration tirando `app_admin()` da escrita de `pessoas` e `centros_custo` e apertando `pessoas_dados_bancarios_ck` para base64url (`NOT VALID` + `VALIDATE`).~~ Resolvida na S3.6 (`20261216211932_contas_financeiras`, D48 j). (b) Script de recifragem para a rotação da `CADASTROS_CHAVE_CIFRA` (até lá, a `_ANTERIOR` fica; `docs/02` §15.2). (c) HMAC com chave do servidor no hash do corpo da idempotência (todas as rotas; hoje SHA-256 sem chave). (d) Garantir `NODE_ENV=production` em todo serviço publicado (inclusive staging); senão a chave é efêmera. (e) E-mail, telefone, endereço e observações vão em claro para a auditoria: rever com a P-15. (f) ~~S3.6: o campo `banco` está em `CAMPOS_SENSIVEIS` do logger (nas contas financeiras, nomear diferente para não mascarar o código do banco).~~ Resolvida na S3.6: o campo se chama `bancoCodigo` (D48 f). (g) A busca não ignora acentos ("Jose" não acha "José"); `pg_trgm`/`unaccent` se pesar; `pessoas_nome_ix` sem uso, rever na S4.4. (h) S4: tipo e documento podem mudar depois de haver título? Desativar pessoa com título aberto? Pessoa inativa recusada em título novo (S4.3). (i) Extrair `literalDoLike` e o texto multilinha de `schemas-comuns` no terceiro uso. (j) 409 `requisicao_em_andamento` e 429 não exercitados em `/pessoas` (o middleware comum já é coberto).
- [x] **S3.5 Plano de contas.** `GET /categorias` (árvore), `POST/PATCH /categorias`, mover, desativar (recusa se houver filha ativa); `GET/POST/PATCH /dre/estrutura` (linhas da DRE da empresa).
  - Testes: unidade — `src/domain/plano-de-contas/__tests__/arvore-de-categorias.test.ts` (pré-ordem, nível, ciclo, profundidade, `comProposta`), `conferencia-da-categoria.test.ts` (as 16 regras aceitando e recusando, e a ordem), `src/modules/plano-de-contas/__tests__/validadores-do-plano.test.ts` (sinal × tipo, campo a mais, repetição no reordenar, PATCH vazio), `mappers-do-plano.test.ts` (`acoesPermitidas`), `retratos-do-plano.test.ts` e `src/infra/sqlstate/__tests__/violacao-de-unicidade.test.ts` (`restricaoDaUnicidade`); integração — `src/modules/plano-de-contas/__tests__/plano-de-contas.int.test.ts` (caminho feliz das 13 rotas e o 23505 do `SET CONSTRAINTS ... IMMEDIATE` com `linhas_dre_ordem_uk`), `categorias.int.test.ts` (categoria sem linha DRE recusada com `categoria_sem_linha_dre`, patrimonial aceita sem linha, as regras da árvore e da linha, código repetido, PATCH sem mudança, mover, ativar e desativar, D47 a com o par auditado), `atribuir-funcao.int.test.ts`, `estrutura-dre.int.test.ts`, `plano-de-contas-bordas.int.test.ts` (corridas sob a trava, 403, `acoesPermitidas` vazias, idempotência, RLS, o modelo intocado) e a matriz de acesso `src/__tests__/acesso` (fornecedores de `/categorias/:id` e `/dre/estrutura/:id`).
  - Verificação: completa verde no `main` (2188 unidade, 2041 integração). Sem migration. 13 rotas: `categorias.listar`, `categorias.criar`, `categorias.alterar`, `categorias.mover`, `categorias.desativar`, `categorias.ativar`, `categorias.atribuirFuncao`, `dre.estrutura.listar`, `dre.estrutura.criar`, `dre.estrutura.reordenar`, `dre.estrutura.alterar`, `dre.estrutura.desativar` e `dre.estrutura.ativar` (tag `Cadastros: plano de contas`). Decisão: D47; P-31 resolvida pela D47. Catálogo: `docs/02` §17; auditoria: §9; erros: §13; trava: §5.8.
  - Ficou para depois: (a) `GET /categorias` sem paginação (rever acima de ~1.000 categorias) e sem teto de categorias por empresa. (b) S10: o roteador `/dre` do relatório não pode capturar `/dre/estrutura` (montar o relatório sem engolir o prefixo). (c) S4: categoria com lançamento não muda natureza nem analítica; categoria inativa recusada em título novo. (d) `conferirPosicoes` e `conferirOrdemFinal` (`EstruturaDreService`) sem teste de unidade (cobertas pela integração); a profundidade 99 (`categoria_profundidade_excedida`) só é testada na unidade. (e) Sugestões da revisão: `CAMPOS_DA_CATEGORIA` mora no repository (mover para perto dos retratos); ~~o tipo dos middlewares (`MiddlewaresDoPlano`) repete o das pessoas~~ (resolvido na S3.6: `cadeiasDeCadastro`); `Versionada`, `estadoAlterado` e `auditar` duplicados nos dois services. (f) O fornecedor de acesso (`src/__tests__/acesso/fornecedores-de-recurso.ts`) cria linha de ordem 10, que colide com o plano copiado se o `criarEmpresa` dos testes passar a copiar o plano.
- [x] **S3.6 Migration 05 + contas financeiras.** `GET/POST/PATCH /contas` (banco, caixa, gateway, aplicação), saldo inicial e data de corte (editáveis só enquanto a conta não tem movimentação), desativar.
  - Testes: unidade — `src/domain/contas-financeiras/__tests__/tipo-de-conta-financeira.test.ts` (tipo × trio), `politica-da-conta.test.ts` (`conta_em_uso` só com tipo, saldo ou data; hoje aceita e amanhã recusa; desativar com 0, 1 e −1 centavo), `src/modules/contas-financeiras/__tests__/validadores-de-contas.test.ts` (trio, PATCH com tipo sem trio, só a versão, campo a mais), `conta.mapper.test.ts` (`acoesPermitidas`, `"-1500.00"`, nunca `"-0.00"`, `emUso`) e `retratos-da-conta.test.ts` (grupos da auditoria); integração — `src/modules/contas-financeiras/__tests__/contas.int.test.ts` (caminho feliz das 6 rotas, saldo com sinal nos limites, `saldoAtual` = `saldoInicial` na criação, delta do saldo inicial, RN-01 com verificador "em uso"), `contas-validacao.int.test.ts` (os 400), `contas-bordas.int.test.ts` (nome e trio repetidos entre ativas e inativas, mesmo trio em outro tipo e em outra empresa, corridas no POST, PATCH e desativar, PATCH sem mudança sem auditoria, desativar com ±0,01, transição inválida, data de corte na virada UTC × São Paulo e em outro fuso, idempotência sem aplicar o delta duas vezes, 403, `acoesPermitidas` vazias, 404 entre empresas, cenários 16 a 19 do parecer), `src/infra/db/__tests__/contas-financeiras.int.test.ts` (CHECKs, valores exatos, únicos com `citext`, RLS, admin só lê, somente leitura, DELETE 42501, GRANTs), `cadastros-pessoas-e-isolamento.int.test.ts` (cifrado no formato novo; admin não grava pessoas nem centros de custo) e a matriz de acesso `src/__tests__/acesso` (fornecedor de `/contas/:id`).
  - Verificação: completa verde no `main` (2280 unidade, 2265 integração). Migration `20261216211932_contas_financeiras` (aplicada só no local). 6 rotas: `contas.listar`, `contas.obter`, `contas.criar`, `contas.alterar`, `contas.desativar` e `contas.ativar` (tag `Contas`). Sem variável nova. Decisão: D48. Catálogo: `docs/02` §17; tabela: §4.2; RLS: §5.8; auditoria: §9; erros: §13.
  - Ficou para depois: (a) S6.2: FK composta `movimentacoes (organizacao_id, conta_id)` → `contas_financeiras_organizacao_id_uk`; gatilho que recusa mudar `saldo_inicial`, `data_saldo_inicial` e `tipo` de conta com movimentação; movimentação antes da data de corte → 422 `movimentacao_antes_do_corte`; movimentação em conta inativa → 422 `conta_inativa`; avaliar gatilho que proteja `saldo_atual` (hoje o GRANT de UPDATE aceita qualquer valor; só o `ContasRepository.atualizar` o muda, pelo delta). (b) S6.3: trocar `SemUsoAteOLivro` por um `EXISTS` em `movimentacoes`; o livro trava a conta (`FOR UPDATE`) antes de mexer no saldo; traduzir o `22003` (estouro do `numeric(15,2)`) do delta; `AND saldo_atual = 0` opcional no UPDATE do desativar; cenários 20 a 23 do parecer financeiro e a contagem de movimentações no cenário 19. (c) S6.9: montar `GET /contas/saldos` antes de `/:id`. (d) S7: linha de extrato também conta como uso; `"1234"` × `"1234-5"` no trio (hoje são contas diferentes para o índice único). (e) ~~S4.2: FK `parcelas (organizacao_id, conta_prevista_id)` → contas~~ (resolvida na S4.2: `parcelas_conta_prevista_fk`); conta inativa pode ser a conta prevista? (S4.3/S4.6, regra do service). (f) S8/S10: o saldo inicial entra no fluxo como linha de abertura, nunca como entrada (L10 do parecer, D48 i). (g) Os CHECKs de nome usam `btrim(...) <> ''` e aceitam no banco um nome só de tab (a API recusa); trocar por `~ '\S'` numa migration futura. (h) O relógio não é injetável pela rota: a virada UTC × São Paulo foi testada chamando o service com relógio fixo. (i) Um leitor de fuso comum quando surgir o 2º uso (S4/S6); hoje `ContasRepository.fusoDaEmpresa`. (j) Piso opcional da data de corte (hoje qualquer data passada é aceita).
- [x] **S3.7 Centros de custo.** `GET/POST/PATCH /centros-custo` (hierarquia simples), desativar.
  - Testes: unidade — `src/domain/arvore/__tests__/arvore.test.ts` (a `Arvore` genérica: pré-ordem, nível, ciclo, profundidade, `comProposta`, código em uso; os testes da `ArvoreDeCategorias` da S3.5 seguem verdes sem mudança), `src/domain/centros-de-custo/__tests__/conferencia-do-centro-de-custo.test.ts` (as 5 regras aceitando e recusando, e a ordem), `src/modules/centros-de-custo/__tests__/validadores-de-centros-de-custo.test.ts` (`.strict()`, PATCH vazio, `paiId` e `ativo` no PATCH → 400), `centro-de-custo.mapper.test.ts` (`acoesPermitidas`) e `retratos-do-centro-de-custo.test.ts`; integração — `src/modules/centros-de-custo/__tests__/centros-de-custo.int.test.ts` (caminho feliz das 6 rotas com auditoria), `centros-de-custo-regras.int.test.ts` (GET vazio, pré-ordem com `nivel` e filtro; pai inexistente, de outra empresa e inativo; código repetido inclusive inativo; PATCH sem mudança; mover para a raiz, ciclo e pai = si; desativar com filho ativo e folha; ativar com pai inativo; `transicao_invalida`; `estado_alterado`), `centros-de-custo-bordas.int.test.ts` (corridas sob a trava: mover cruzado → um 422 `centro_custo_ciclo`, dois PATCH na mesma versão → 200 e 409; 403 só com `cadastros.ver`; `acoesPermitidas` vazias; idempotência; RLS entre empresas) e a matriz de acesso `src/__tests__/acesso` (fornecedor de `/centros-custo/{id}`).
  - Verificação: completa verde no `main` (2390 unidade, 2366 integração). Sem migration (tabela, gatilho `centros_custo_conferir` e RLS da S3.1/S3.6). 6 rotas: `centrosCusto.listar`, `centrosCusto.criar`, `centrosCusto.alterar`, `centrosCusto.mover`, `centrosCusto.desativar` e `centrosCusto.ativar` (tag `Cadastros: centros de custo`). Sem variável nova. Decisão: D49. Catálogo: `docs/02` §17; auditoria: §9; erros: §13.
  - Ficou para depois: (a) S4: centro inativo não recebe rateio novo; desativar centro com título (rateio) em aberto (D49 d). (b) Teto de quantidade e paginação do GET dos cadastros em árvore (`/categorias` e `/centros-custo`): hoje a lista vem inteira (achado Baixo da segurança, CWE-770). (c) S9: a política `ler` de `centros_custo` ainda aceita `app_admin()`; rever quando o suporte e o consolidado ganharem leitura. (d) Refatoração: a conta de profundidade está duplicada nas duas regras de profundidade (categoria e centro) → levar para a `Arvore`; os helpers `estadoAlterado`, `alvoNaVersao`, `conferirPartida` e `traduzindo...` se repetem em categorias, contas e centros → candidato a helper em `src/shared/`.

**Portão S3:** cadastros completos no contrato — **painel pode fazer todas as telas de cadastro.**

Portão S3: aprovado em 16/12/2026. S3.1–S3.7 prontas; verificação completa verde no `main` (2390 unidade, 2366 integração); migrations `cadastros`, `modelo_plano_de_contas_inicial` e `contas_financeiras` só no banco local; 33 operações novas no contrato (`/pessoas`, `/categorias`, `/dre/estrutura`, `/contas`, `/centros-custo` e `/plataforma/modelo-plano-de-contas`). Decisões D43–D49; P-31 resolvida (D47). P-14 segue aberta com o modelo provisório (D44). Nenhuma pendência bloqueia a S4; se a S4.1 precisar de valor padrão de encargos (P-05), perguntar antes.

### S4 — Títulos (pagar e receber)

- [x] **S4.1 Domínio.** `Parcelamento` (N parcelas, intervalo, resto na última), `Rateio` (percentual ou valor, fecha 100%/total), `RegraDeEncargos` (multa %, juros % ao mês pró-rata por dia, desconto até data), `LinhaDigitavel` (normaliza, valida os dígitos verificadores, extrai valor, vencimento e banco — padrão FEBRABAN, D50 d), máquinas `titulo` e `parcela` (`02` §8).
  - Testes: unidade — `src/domain/titulos/__tests__/parcelamento.test.ts` e `parcelamento-bordas.test.ts` (D21 com 10000/3, 200/3, 100000/12 e 3/3; recusa de 1/3, 2/3, 0 e 361 parcelas; mensal com dia 31, fevereiro bissexto e virada de ano; 30 dias; manual ordenado pelo vencimento), `rateio.test.ts` e `rateio-bordas.test.ts` (percentual de 4 casas com a última levando o resto, 100 · 66,6667/33,3333 → 67 · 33, R$ 0,01 em 50/50 e R$ 0,03 em 5 × 20% recusados, 99,99% não fecha, por valor, partes iguais, de 1 a 100 linhas, par repetido), `regra-de-encargos.test.ts` e `regra-de-encargos-bordas.test.ts` (cenários do parecer em centavos: desconto até a data, multa 2000 + juros 33 no dia seguinte, 45 dias → 2000 + 1500, meio-para-par nos dois componentes, fim de semana até a segunda, limites de 100%, desconto só quitando de uma vez (D50 c'), cada pagamento parcial arredondando por conta própria), `linha-digitavel.test.ts` e `linha-digitavel-bordas.test.ts` (linhas A a E do parecer, bancário de 47 e arrecadação de 48 dígitos, formatadas e só dígitos, fator nos dois ciclos e no empate, todas as recusas com o motivo e sem a linha), `maquinas.test.ts` e `maquinas-matriz.test.ts` (matriz completa das duas máquinas, `semBaixasGuard`, `situacaoApos`, `estaVencida`), `datas-e-juros.test.ts`; `src/domain/valores/__tests__/calendario-juliano.test.ts` (dia juliano nas bordas de 0001 a 9999, `somarDias`, `diasAte`, `somarMeses`, `diaDaSemana`) e `dinheiro-pro-rata.test.ts` (uma rodada meio-para-par).
  - Verificação: completa verde no `main` (2828 unidade, 2366 integração). Sem migration, sem rota e sem mudança no contrato. Sem variável nova. Arquivos: `src/domain/titulos/` (novo) e `src/domain/valores/calendario.ts`, `data-de-negocio.ts` (`somarDias` pelo dia juliano, `somarMeses`, `diasAte`, `diaDaSemana`) e `dinheiro.ts` (`aplicarProRata`). Decisão: D50 (com o complemento c'). Máquinas: `docs/02` §8; erros: §13; peças: `docs/04` P11.
  - Ficou para depois: (a) S4.3: o service chama `RegraDeEncargos.conferir` na criação do título (o desconto contra cada parcela); o validator do rateio limita de 1 a 100 linhas (`min(1).max(100)`, com teste de 400; o domínio trata fora disso como erro de programação); perguntas a você antes da S4.3: título com linha digitável só pode ter 1 parcela? A API gera o parcelamento ou o painel manda as parcelas prontas? Natureza da categoria × tipo do título (pagar com categoria de receita) fica livre e auditado, como na D47? (b) S6/P13: desconto em baixa parcial é ajuste manual auditado (P-05); a baixa manda o principal cheio e o desconto abate à parte (RN-13); cada pagamento parcial arredonda multa e juros por conta própria, o que pode dar até 1 centavo de diferença por pagamento em relação a um pagamento único (D50 c'). (c) P-32 (feriados nos encargos, até a S6) e P-33 (código de barras de 44 dígitos, na S4.3 ou depois). (d) O "leitor de boletos já existente" citado no plano não foi encontrado: o texto da S4.1 aqui e da P11 no `docs/04` passou a dizer padrão FEBRABAN (D50 d); se o componente aparecer, comparar com as linhas A a E dos testes.
- [x] **S4.2 Migration 06 `titulos`.** Ver a tabela. Registrar `titulos` e `parcelas` em `tabelas-com-estado`.
  - Testes: integração — `src/infra/db/__tests__/titulos.int.test.ts` (CHECKs das três tabelas com valores exatos e nos limites: competência no dia 1, `numeric(15,2)` até 9.999.999.999.999,99, percentual de 4 casas, motivo se e só se cancelado, `aprovado_em`, situação × principal baixado em centavos; proteções da D51: estado inicial, cancelado final, `criado_por` = usuário do contexto, parcela nova só em título que aceita edição, número único entre as ativas no COMMIT (23P01) e a edição 3 → 2 → 3 parcelas cancelando e renumerando na mesma transação, rateio só enquanto o título aceita edição; RN-07a pelo banco; par categoria + centro; FKs compostas entre empresas; RLS, admin que só lê, somente leitura, sistema e DELETE recusado em título e parcela) com o cenário `cenario-de-titulos.ts`, e `src/infra/transicoes/__tests__/transicoes-de-titulos.int.test.ts` (o `ExecutorDeTransicao` contra as tabelas reais: `valor_baixado` junto com o status, centavos de borda, trava otimista e corrida, RLS entre empresas, `aprovado_em` ao aprovar e ao voltar para aprovação, cancelar com motivo, cancelado final pelo gatilho, lista fechada de colunas); unidade — `src/infra/transicoes/__tests__/executor-de-transicao.test.ts` (`TABELAS_COM_ESTADO` com `titulos` e `parcelas`); ajustes em `cenario-de-cadastros.ts` (`usuarioId` no contexto) e `identidade.int.test.ts` (`titulo_aceita_edicao` sem `EXECUTE` para a aplicação).
  - Verificação: completa verde no `main` (2828 unidade, 2443 integração). Migrations `20261217014252_titulos` e `20261217021007_titulos_protecoes` (aplicadas só no local); models `Titulo`, `Parcela` e `TituloRateio` no `schema.prisma`. `TABELAS_COM_ESTADO`: `titulos` (`aprovado_em`, `cancelado_motivo`) e `parcelas` (`valor_baixado`). Sem rota e sem mudança no contrato. Sem variável nova. Decisão: D51. Tabelas: `docs/02` §4.2; RLS e gatilhos: §5.9; peças: `docs/04` P11.
  - Ficou para depois: (a) S4.7: guarda no banco da RN-05 (`titulos_proteger` recusar ir a `cancelado` com parcela com `valor_baixado > 0`; achado médio da segurança); até lá, o service da S4.7 recusa antes com 422 `titulo_com_baixas`. (b) S4.5: trava de campos da parcela com baixa parcial; teste da auditoria do rateio antes e depois; colunas extras por ação no executor (`aprovado_em` só em `aprovar` e `voltar_para_aprovacao`; hoje a lista é por tabela); tradução do `23P01` de `parcelas_numero_ativo_ex`. (c) S5 (migration 07): `aprovado_em` só com decisão aprovada no banco. (d) S6 (migration 08): `valor_baixado` = soma das alocações não estornadas; a baixa trava o título antes das parcelas (D51 g). (e) S4.4: índice de ordenação e cursor da listagem; o vencimento das parcelas liquidadas e canceladas (fora de `parcelas_vencimento_ix`). (f) S8: índice de `conta_prevista_id`. (g) Endurecimento (baixo): `titulos_proteger` como `SECURITY INVOKER` (não lê outra tabela); nos gatilhos de INSERT de parcelas e rateios, deixar o RLS recusar antes de consultar `titulo_aceita_edicao` (hoje a função responde sim ou não para um título de outra empresa: oráculo entre empresas, sem dado). (h) S9 (migration 11): a política intragrupo de `titulos` mantém `criado_por = app_usuario() OR app_sistema()`. A pergunta a você antes da S4.3 segue registrada na S4.1 (a).
- [ ] **S4.3 Criar título.** `POST /titulos` (tipo, pessoa, competência, parcelas, rateio, encargos, linha digitável opcional, conta prevista). Aplica RN-07a (409 `linha_digitavel_duplicada`) e RN-07b (`422 possivel_duplicidade` com as existentes; reenvio com `confirmarDuplicidade` + `justificativa` → auditoria `titulo.confirmar_duplicidade`). Nasce `aberto` (a aprovação entra na S5).
  - Testes: critérios de "Contas a pagar" (criação) e de RN-07a/b.
- [ ] **S4.4 Consultar títulos.** `GET /titulos` (filtros: tipo, status, vencidos, período de vencimento e de competência, pessoa, categoria, centro de custo, texto; paginação por cursor; totais do filtro), `GET /titulos/:id` (parcelas, rateio, `acoesPermitidas`; anexos e NF só a partir da S4.8, D51 f), `GET /parcelas` (visão por parcela: "a pagar hoje", "nesta semana").
- [ ] **S4.5 Editar título.** `PATCH /titulos/:id` com `versao` (409 em corrida). Parcelas e rateio editáveis enquanto não houver baixa. Auditoria com antes/depois.
  - Nota (D51): cada parcela do corpo traz `id` opcional (com `id` = altera a parcela aberta; parcela que some do corpo = cancelada, nunca apagada; sem `id` = parcela nova); as ativas são renumeradas 1..n pelo vencimento. O rateio é trocado inteiro (apaga e insere) e a auditoria `titulo.editar` leva o rateio antes e depois. Ordem das travas: título `FOR NO KEY UPDATE` + `versao`, depois as parcelas `FOR UPDATE ORDER BY id`.
- [ ] **S4.6 Agendar.** `PATCH /parcelas/:id/agendamento` (data programada e conta prevista).
- [ ] **S4.7 Cancelar.** `POST /titulos/:id/cancelar` (motivo obrigatório; recusa `titulo_com_baixas`).
- [ ] **S4.8 Anexos e NF.** Migration `titulos_anexos` (`titulo_anexos` e `notas_fiscais`, D51 f; ver a tabela). `POST/DELETE(desvincular) /titulos/:id/anexos`, `PUT /titulos/:id/nota-fiscal` (número, data, código, link, PDF, XML — padrão do ZGo). Acrescenta anexos e NF ao `GET /titulos/:id`.
- [ ] **S4.9 Leitura de linha digitável.** `POST /titulos/ler-linha-digitavel` → valor, vencimento, banco e se já existe título com ela.

**Portão S4:** pagar e receber completos sem baixa — **painel pode fazer listas, detalhe e formulário de títulos.**

### S5 — Aprovações

- [ ] **S5.1 Domínio.** `MotorDeAprovacao`: escolhe a regra que se aplica (valor, categoria, centro de custo, tipo; sobreposição por P-10), monta os níveis, valida a segregação (RN-08) e o avanço de nível; máquina `solicitacao_aprovacao`.
  - Testes: unidade — sobreposição de regras, criador tentando aprovar, mesma pessoa em dois níveis, mínimo de aprovações por nível.
- [ ] **S5.2 Migration 07 `aprovacoes`.** Ver a tabela. Trigger que recusa decisão do criador do título (segunda barreira, além do service).
- [ ] **S5.3 Regras.** `GET/POST/PATCH /aprovacoes/regras` (níveis, aprovadores, prioridade, ativar/desativar). A solicitação guarda o `regra_snapshot`.
- [ ] **S5.4 Ligar aos títulos.** Criar título a pagar com regra → `aguardando_aprovacao` + solicitação (RN-09). Editar campo sensível de título aprovado → volta para aprovação (RN-10/P-07). Cancelar → cancela a solicitação. Recusa de baixa fica pronta para a S6 (`aprovacao_pendente`).
- [ ] **S5.5 Central.** `GET /aprovacoes` (pendentes do usuário, filtros), `POST /aprovacoes/:id/aprovar`, `POST /aprovacoes/:id/rejeitar` (justificativa), `POST /aprovacoes/lote`, `GET /titulos/:id/aprovacoes` (histórico).
- [ ] **S5.6 Avisos.** Outbox → `notificacoes` para os aprovadores do nível; job `aprovacoes.lembrar` (resumo diário por e-mail).
- [ ] **S5.7 Reenvio.** Título rejeitado: corrigir e `POST /titulos/:id/reenviar-aprovacao`.
  - Testes: critérios "Aprovações" de `01` §9.

**Portão S5:** central de aprovações no contrato. **Decidir P-07, P-09 e P-10 até aqui.**

### S6 — Livro de movimentações, baixas e saldos

> Sprint mais crítica do produto. Cada tarefa tem teste de concorrência quando mexe em saldo.

- [ ] **S6.1 Domínio.** `Baixa` (distribui o valor pago entre principal, juros, multa e desconto; RN-13; tolerância P-09), `Estorno`, `Transferencia`; regras de efeito no status da parcela.
  - Testes: unidade — baixa parcial, baixa com encargos, excesso, desconto maior que o permitido.
- [ ] **S6.2 Migration 08 `livro_movimentacoes`.** Ver a tabela. Triggers sem UPDATE/DELETE; `estorno_de_id` único; `chave_idempotencia` única por empresa.
  - Testes: integração — UPDATE e DELETE recusados pelo banco.
- [ ] **S6.3 Saldo.** `RepositorioDeSaldo`: lock das contas em ordem fixa (`SELECT ... FOR UPDATE` por id), atualização de `saldo_atual` na mesma transação.
- [ ] **S6.4 Pagar.** `POST /titulos/:id/baixas` (tipo pagar): conta, data efetiva, valor, encargos, comprovante. Recusa `aprovacao_pendente` e `baixa_acima_do_saldo`; acima do aprovado além da tolerância → nova solicitação (`baixa_acima_do_aprovado`).
- [ ] **S6.5 Receber.** Mesma rota (tipo receber) com encargos sugeridos pela regra do título (P-05) e ajuste auditado.
- [ ] **S6.6 Baixa múltipla.** `POST /baixas` (uma movimentação quitando várias parcelas da mesma pessoa).
- [ ] **S6.7 Estorno.** `POST /movimentacoes/:id/estornar` (justificativa): movimentação inversa, devolve as alocações, reabre a parcela, ajusta o saldo; recusa `estorno_existente` e movimentação conciliada (precisa desconciliar antes).
- [ ] **S6.8 Movimentações avulsas.** `POST /transferencias` (entre contas da mesma empresa, par vinculado), `POST /movimentacoes` (tarifa, rendimento, ajuste de saldo — sempre classificadas; ajuste exige justificativa).
- [ ] **S6.9 Consultas.** `GET /movimentacoes` (filtros e cursor), `GET /contas/:id/extrato` (livro com saldo dia a dia), `GET /contas/saldos`.
- [ ] **S6.10 Conferência.** Job `saldos.conferir` (diário): `saldo_atual` × soma do livro; divergência gera alerta.
  - Testes: critérios de baixa e de saldo; **duas baixas simultâneas na mesma parcela → uma passa, a outra 409**; estorno duplo recusado; transferência soma zero.

**Portão S6:** dinheiro funcionando de ponta a ponta — **painel pode fazer baixas, contas, saldos e extrato interno.**

### S7 — Extratos e conciliação

> Precisa de arquivos OFX/CSV reais do Sicoob (e de outro banco) para os testes. Pedir antes de começar.

- [ ] **S7.1 Domínio.** `LeitorOfx`, `LeitorCsv` (com `MapeamentoCsv`), normalização de descrição, `ImpressaoDigital`, `PontuadorDeConciliacao` (valor exato, data ±N dias, semelhança de texto com nome/documento da pessoa).
  - Testes: unidade com arquivos reais anonimizados.
- [ ] **S7.2 Migration 09 `extratos_conciliacao`.** Ver a tabela.
- [ ] **S7.3 Importar.** `POST /importacoes` (conta + arquivo enviado + mapeamento) → job `extratos.processar` → `GET /importacoes/:id` com a pré-visualização (novas, já importadas, possíveis duplicadas).
- [ ] **S7.4 Confirmar ou descartar.** `POST /importacoes/:id/confirmar` (com a decisão sobre as possíveis duplicadas) → job grava `extrato_linhas`; `POST /importacoes/:id/descartar`.
  - Testes: reimportar o mesmo OFX não cria linha (RN-07c); nada entra sem confirmação.
- [ ] **S7.5 Mapeamentos CSV.** `GET/POST/PATCH /mapeamentos-csv` + modelos prontos (Sicoob primeiro).
- [ ] **S7.6 Sugestões.** Job `conciliacao.sugerir` (após importação e após baixas) + `GET /conciliacao/sugestoes?conta=`.
- [ ] **S7.7 Conciliar.** `POST /conciliacao` (N:N, soma igual — RN-20), aceitar sugestão em lote, `POST /extratos/:linhaId/criar-movimentacao` (classificada, já conciliada).
- [ ] **S7.8 Desconciliar.** `POST /conciliacao/:id/desfazer` (justificativa, RN-19).
- [ ] **S7.9 Consultas.** `GET /extratos` (filtro por situação de conciliação), `GET /conciliacao/pendentes` (contador do menu).
  - Testes: critérios "Bancário e conciliação".

**Portão S7:** extratos e conciliação no contrato.

### S8 — Recorrências

- [ ] **S8.1 Domínio.** `GeradorDeDatas` (semanal, mensal, anual, personalizado; dia 31 em mês curto → último dia; fim por data ou quantidade), `ValorVigente`.
  - Testes: unidade com bordas de calendário.
- [ ] **S8.2 Migration 10 `recorrencias`.** Ver a tabela.
- [ ] **S8.3 Cadastro.** `GET/POST/PATCH /recorrencias`, `POST /recorrencias/:id/pausar|retomar|cancelar`, `POST /recorrencias/:id/valores` (valor com vigência), `GET /recorrencias/:id/titulos`.
- [ ] **S8.4 Geração.** Job `recorrencias.gerar` (diário): gera pela antecedência, passa pelo `TitulosService` (duplicidade e aprovação valem — RN-11), idempotente por `recorrencia_geracoes`.
  - Testes: critérios "Recorrências" (rodar o job duas vezes não duplica).

**Portão S8.**

### S9 — Grupos econômicos

- [ ] **S9.1 Migration 11 `grupos_rls_consolidado`.** Políticas de leitura consolidada e escrita intragrupo (`02` §5.2); `operacoes_intragrupo`; `pessoas.organizacao_espelho_id`.
  - Testes: integração — sem vínculo de grupo: 0 linhas; `comGrupo` recusa escrita; intragrupo só entre empresas do mesmo grupo.
- [ ] **S9.2 Contextos.** `banco.comGrupo()` e `banco.comIntragrupo()`; middleware `contextoGrupo`; `POST /auth/trocar-para-grupo`.
- [ ] **S9.3 Pessoa espelho.** Cada empresa do grupo vira automaticamente uma pessoa (cliente/fornecedor) nas outras do grupo.
- [ ] **S9.4 Transferência intragrupo.** `POST /intragrupo/transferencias` (exige permissão nas duas empresas — RN-16; espelhado — RN-14; auditoria nas duas).
- [ ] **S9.5 Empréstimo intragrupo.** `POST /intragrupo/emprestimos` (movimentações + títulos espelhados em categorias patrimoniais).
- [ ] **S9.6 Estorno e consulta.** `POST /intragrupo/:id/estornar` (as duas pontas), `GET /intragrupo`.
  - Testes: critérios "Grupos econômicos" (falha numa ponta = nada gravado).

**Portão S9:** **painel pode fazer o modo grupo e as operações intragrupo.**

### S10 — Fluxo de caixa, DRE e dashboard

> Só leitura. Nenhuma tabela nova de dados; só índices.

- [ ] **S10.1 Migration 12 `indices_leitura`.**
- [ ] **S10.2 Domínio.** `MontadorDeFluxo` (realizado só com movimentações — RN-03; previsto com parcelas abertas; vencidos à parte — P-06; transferências internas somam zero), `MontadorDeDRE` (competência — RN-02; patrimoniais fora; encargos pela data da baixa), `Eliminacao` intragrupo (RN-15).
  - Testes: unidade com cenários fechados (cada um em centavos).
- [ ] **S10.3 Fluxo.** `GET /fluxo-de-caixa` (período, granularidade diária/semanal/mensal, contas), `GET /fluxo-de-caixa/projecao?dias=7|15|30|90`, `GET /fluxo-de-caixa/previsto-realizado` (por categoria).
- [ ] **S10.4 DRE.** `GET /dre` (competência inicial/final, colunas por mês, acumulado), `GET /dre/linhas/:id/composicao` (drill-down).
- [ ] **S10.5 Consolidado.** As mesmas rotas em `/grupos/atual/...` (contexto de grupo), com colunas por empresa e eliminação; `GET /grupos/atual/comparativo`.
- [ ] **S10.6 Dashboard.** `GET /dashboard` (indicadores de `01` §5.9) e `GET /dashboard/:indicador/composicao` (drill-down de cada indicador com os mesmos filtros).
  - Testes: critérios "Fluxo", "DRE" e "Dashboard" (todo indicador fecha com a soma do drill-down).

**Portão S10:** **painel pode fazer dashboard, fluxo de caixa e DRE.**

### S11 — Relatórios, exportação e auditoria

- [ ] **S11.1 Migration 13 `exportacoes`.**
- [ ] **S11.2 Relatórios.** `GET /relatorios/{contas-a-pagar, contas-a-receber, inadimplencia, fluxo-de-caixa, dre, dre-consolidada, despesas-por-categoria, despesas-por-fornecedor, receitas-por-cliente, movimentacoes-bancarias, conciliacoes-pendentes, auditoria}` com filtros, cursor e totais.
- [ ] **S11.3 Exportadores.** `infra/exportacao`: xlsx, csv e pdf atrás de uma porta `Exportador` (dependências novas justificadas: uma biblioteca de xlsx e uma de pdf).
- [ ] **S11.4 Exportações.** `POST /exportacoes` (relatório + filtros + formato) → job `exportacoes.gerar` → notificação; `GET /exportacoes`, `GET /exportacoes/:id/url`; job `exportacoes.limpar`.
- [ ] **S11.5 Auditoria.** `GET /auditoria` (filtros por entidade, usuário, ação, período) e `GET /<entidade>/:id/historico` padronizado. Nota (S2.9, D42 e): filtro `acessoExcepcional` e autor 'Suporte Zanart' nos acessos do suporte; P-30.
  - Testes: critérios "Relatórios" (totais da exportação = totais da tela).

**Portão S11:** **MVP financeiro completo na API.**

### S12 — Cobrança (Asaas)

> Só entra se P-03 confirmar. Precisa de conta sandbox no Asaas.

- [ ] **S12.1 Portas.** `ProvedorDeCobranca`, `ProvedorDePagamento` e `ProvedorFiscal` em `domain/integracoes` (`02` §11). Só a de cobrança ganha adaptador.
- [ ] **S12.2 Migration 14 `cobranca_integracoes`.**
- [ ] **S12.3 Conexão.** `POST /integracoes/asaas` (chave cifrada, conta gateway vinculada), testar conexão, desligar.
- [ ] **S12.4 Emitir e cancelar.** `POST /parcelas/:id/cobrancas` (boleto, Pix, híbrido), `POST /cobrancas/:id/cancelar`, `GET /cobrancas`.
- [ ] **S12.5 Webhook.** `POST /webhooks/asaas` → inbox → job `cobrancas.triagem` → baixa bruta + taxa como despesa (RN-21), idempotente (RN-22).
- [ ] **S12.6 Conferência.** Job `cobrancas.conferir` (diário) para webhook perdido; estorno do provedor → estorno da baixa.
  - Testes: critérios "Cobrança".

### S13 — Produção

- [ ] **S13.1 Cobrança da assinatura.** Jobs `plataforma.faturar-mes` e `plataforma.faturas-vencidas` do ZGo, adaptados a planos e ao titular (empresa ou grupo): uma fatura por assinatura vigente, nunca por empresa coberta pelo grupo.
- [ ] **S13.2 Suíte de segurança.** Checklist de `02` §15 inteiro, com `seguranca.int.test.ts`.
- [ ] **S13.3 Observabilidade.** Sentry, alertas de outbox, saldo divergente e inbox parada.
- [ ] **S13.4 Deploy.** Blueprint no Render (API, worker, Postgres com PITR, Key Value), domínio `api-zflow.zanart.com.br` (a confirmar), primeiro teste de restauração. **Só com sua confirmação.**
- [ ] **S13.5 Importador Gbox.** `POST /importacoes/planilha` (pessoas, categorias, títulos em aberto, saldos iniciais) com pré-visualização, como o extrato.
- [ ] **S13.6 Primeiro cliente.** Migração com conferência: totais da planilha = totais do ZFlow na data de corte.

---

## Pendências por sprint

| Pendência | Precisa estar decidida até | Quem |
| --- | --- | --- |
| ~~Pasta do projeto~~ | Decidida em 11/12/2026: `C:\ProjetoFinanceiro\financeiro-api` (D19) | — |
| Subdomínios (`zflow.zanart.com.br`, `api-zflow.zanart.com.br`) | S13.4 | Você |
| ~~P-04, P-12, P-13~~ | Decididas em 11/12/2026 (D16, D17, D18) | — |
| P-01 (planos e módulos) | Adiada no portão S2 (16/12/2026): módulos provisórios em uso; preço até a S13 | Você |
| ~~P-16 (assinatura própria × do grupo)~~ | Resolvida pela D39 em 15/12/2026 (S2.6) | — |
| ~~P-19 (2FA do admin da plataforma sem tarefa; proposta: junto da S2.4)~~ | Resolvida pela D36 em 15/12/2026 (S2.4a) | — |
| P-14 planilha Gbox (plano de contas padrão) | S3.2 (modelo provisório aplicado, D44; a planilha troca o conteúdo pelo PUT) | Você manda a planilha |
| P-05 (encargos sugeridos), P-07, P-09, P-10 | S5 / S6 | Você |
| Arquivos OFX/CSV reais (Sicoob e mais um banco) | S7.1 | Você manda |
| P-06 (vencidos na projeção), P-11 (inadimplência) | S10 | Você |
| P-03 (cobrança no MVP) e conta sandbox Asaas | S12 | Você |
| P-02 (provedor de pagamento), P-08 (fechamento de período) | Depois do MVP | Você |
| P-18 (região dos dados e LGPD: Render e Vercel Blob fora do Brasil) | S13.4 (antes do primeiro deploy) | Você |
| ~~P-20 (bloqueio de conta usado como ataque: progressivo, aviso por e-mail ou destravar pela redefinição)~~ | Resolvida pela D28 em 13/12/2026 (aviso por e-mail + a redefinição destrava) | — |
| P-21 (painel e API no mesmo site registrável por causa do `SameSite=Lax`; `PROXIES_CONFIAVEIS` no Render) | S13 (antes do deploy) | Você |
| P-22 (cancelar convite pendente), P-23 (nome da conta nova definido por quem convida) | A definir (surgiram na S1.7) | Você |
| P-24 (expirar auto-cadastro não confirmado, que reserva o CNPJ) | Junto com o agendamento da limpeza (antes do lançamento público) | Você |
| P-25 (texto e versão dos termos de uso; hoje `TERMOS_VERSAO` provisória) | Antes do lançamento público | Você |
| P-26 (cancelar assinatura agendada; proposta: estado `cancelada`, sem DELETE) | A definir (surgiu na S2.6) | Você |
| P-27 (cobrança do mês de entrada no grupo; proposta: a fatura do grupo ignora o membro com assinatura própria vigente no mês) | S13 (faturamento) | Você |
| P-28 (arquivos pendentes órfãos; proposta: teto de pendentes por empresa e job que remove o blob dos pendentes com mais de 1 h, sem DELETE da linha) | S13 (com o agendamento da limpeza); números a decidir | Você |
| P-29 (outbox sem erro permanente: payload inválido gasta 10 tentativas; índice para a deduplicação de notificações; proposta: classificar o erro permanente no despachante) | S5 (antes de publicar notificações em escala) | Você |
| P-30 (auditoria: índices dos filtros `usuarioId`, `acao`, `acessoExcepcional` e período; `userAgent`/`operador` gravados em `depois` aparecem na consulta) | S11.5 | Você |
| ~~P-31 (coerência natureza da categoria × linha da DRE)~~ | Resolvida pela D47 em 16/12/2026 (livre e auditada no MVP) | — |
| P-32 (feriados nos encargos: hoje só o fim de semana adia os encargos para a segunda) | S6 (antes de sugerir encargos na baixa) | Você |
| P-33 (código de barras de 44 dígitos na leitura do boleto) | S4.3 (rota de leitura) ou depois | Você |

## Definição de pronto

Uma tarefa só é marcada quando:

- [ ] Verificação completa verde (lint e typecheck sem `eslint-disable`)
- [ ] Domínio com testes de unidade; service com caminho feliz e cada erro previsto
- [ ] Isolamento: outra empresa recebe 404, papel sem permissão recebe 403, módulo inativo recebe 403
- [ ] Regras `RN-xx` tocadas testadas com o código no nome do teste
- [ ] Ação financeira grava auditoria com antes/depois
- [ ] Migration (se houver) criada pelo script, completada à mão, `db:verificar` sem diferença
- [ ] OpenAPI regenerado e commitado; rota no catálogo (`02` §17)

## Riscos e dependências

| Risco | Impacto | Mitigação | Até |
| --- | --- | --- | --- |
| Plano de contas padrão não servir ao 1º cliente | Retrabalho no seed e na DRE | Validar com a planilha Gbox antes da S3.2 | S3 |
| Formatos de OFX/CSV dos bancos variam | Importação falha em produção | Testes com arquivos reais de cada banco usado | S7 |
| Regras de aprovação ambíguas (P-07, P-09, P-10) | Retrabalho na S5/S6 | Decidir no portão da S4 | S5 |
| Livro de movimentações com bug de saldo | Perda de confiança no produto | Testes de concorrência, triggers de imutabilidade, job de conferência diária | S6 |
| Escopo crescer durante as sprints | MVP empurrado | Ideia nova vai para "Depois do MVP"; só entra o que bloqueia | Sempre |
| Desenvolvedor único | Parada total | Tarefas pequenas, `main` sempre verde, documentação em dia | Sempre |

## Depois do MVP (resumo)

Fechamento de período (P-08) · `ProvedorDePagamento` (P-02) · emissão fiscal (`ProvedorFiscal`) · Sicoob (cobrança e extrato por API) · Open Finance · orçamento e metas · CNAB.
