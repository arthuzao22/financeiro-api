# 02 — Documentação técnica: ZFlow

> Versão 0.1 · 11/12/2026 · @ZANART
> Arquitetura, entidades, segurança, estados, fluxos e integrações do ZFlow. As regras de negócio (`RN-xx`), conflitos (`C-xx`) e pendências (`P-xx`) estão em [`01-especificacao-produto.md`](01-especificacao-produto.md).
> Base: padrões do **ZGo** (`C:\ProjetoMoto`), lidos em 11/12/2026: `CLAUDE.md`, `.claude/rules/*`, `moto-delivery-api/docs/02-documentacao-tecnica.md` e `moto-delivery-web/docs/frontend/01` e `02`.

---

## 1. Visão geral

| Peça | Stack (igual ao ZGo) |
| --- | --- |
| `zflow-api` | Node 22+ · TypeScript estrito · Express 5 · Prisma 7 · PostgreSQL 16 com RLS · pg-boss (fila no Postgres) · outbox · Zod 4 · pino · Vitest · Socket.IO só para avisar mudanças |
| `zflow-web` | React 19 + Vite · Tailwind v4 + shadcn/ui (tema Zanart) · TanStack Query · React Router 7 · openapi-fetch · react-hook-form + Zod |
| Worker | Mesmo repositório da API (`npm run worker`): outbox, jobs agendados, importações, exportações, recorrências, integrações |
| Redis (Valkey) | Só estado efêmero: rate limit e adaptador do Socket.IO. Fila, sessões e idempotência ficam no Postgres |
| Deploy | Render (como o ZGo). Subdomínios sugeridos: `zflow.zanart.com.br` (painel) e `api-zflow.zanart.com.br` (API), a confirmar |

**Princípios herdados do ZGo (não mudam):**
- **A API é a única dona das regras.** O painel usa só os tipos do contrato OpenAPI e só mostra as ações de `acoesPermitidas`.
- **Ordem de uma mudança:** API (schema, rota, teste) → `npm run openapi` → `contrato/openapi.json` → web `npm run gerar:api`.
- **Multi-tenant:** o tenant vem da sessão, nunca do corpo; consulta de tenant só dentro de `banco.comTenant()`; o RLS falha fechado.
- **Lint sem exceção** (`noInlineConfig`), camadas barradas pelo `eslint-plugin-boundaries`, função até 30 linhas, sem `as`/`any`/`!`.
- **Simplicidade:** nada de camada ou dependência nova sem justificativa. Copie o padrão do módulo vizinho.

**Bancos separados (D1):** o ZFlow tem banco, papéis de banco, Redis e storage próprios. Nenhuma tabela é compartilhada com o ZGo. O que se reaproveita é **código**, não dados.

### 1.1 Configuração, CI e deploy (S0.11)

**Variáveis de ambiente.** A lista completa, com comentários, está no `.env.example`; o esquema validado na subida é o `src/config/env.ts` (se faltar algo, a API e o worker não iniciam). Comportamentos que não aparecem no exemplo:

| Variável | Regra |
| --- | --- |
| `DATABASE_URL` | Login `zflow_api` (membro de `zflow_app`, sujeito ao RLS). Explícita, sempre vence |
| `APP_DB_USUARIO`, `APP_DB_SENHA` | **Só no Render.** Sem `DATABASE_URL`, o `env.ts` monta a URL da aplicação a partir de `DATABASE_URL_MIGRACAO`, trocando usuário e senha por estes (usuário padrão `zflow_api`; senha com no mínimo 24 caracteres, gerada pelo Render). Localmente ficam comentadas |
| `WEB_ORIGEM` | Em produção precisa ser `https` (o padrão é o localhost do Vite, que é recusado) |
| `SMTP_URL`, `REDIS_URL` | Obrigatórias em produção (API e worker) |
| `SEGUNDO_FATOR_CHAVE_CIFRA`, `SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR` | A primeira é obrigatória em produção (API e worker, o mesmo valor nos dois). Regras e rotação no §15 (S2.4a) |
| `PROXIES_CONFIAVEIS` | `1` no Render (um proxy na frente da API); `0` em desenvolvimento |
| `NODE_VERSION` | `22` no Render (grupo `zflow-comum`) |
| Variável vazia | Vale como não definida (o painel do Render cria opcionais com `""`) |

**Seed local (S1.8).** `npm run db:seed` (`tsx --env-file-if-exists=.env src/seed.ts`) grava dados de demonstração no banco local, depois do `docker compose up -d` e das migrations. Entrypoint em `src/seed.ts`, composição em `src/composicao/seed.ts`, peças em `src/infra/db/seed/` (`ConfiguracaoDoSeed`, `ExecutorDeSeed`, `RepositorioDoSeed`, `PLANO_DO_SEED`).

- **Guarda (antes de conectar).** Recusa `NODE_ENV=production`. A URL é a da aplicação (a mesma regra do `env.ts`: `DATABASE_URL`, ou a montada a partir de `DATABASE_URL_MIGRACAO`) e o host precisa ser `localhost`, `127.0.0.1` ou `::1`. A query string só aceita `schema`, `sslmode`, `connect_timeout` e `application_name`: qualquer outro parâmetro é recusado, porque o driver o aplica à conexão (`?host=` ou `?hostaddr=` trocariam o servidor). Exige `SEED_SENHA` (no `.env.example`), que passa pela `PoliticaDeSenha` e nunca aparece no log nem no resumo. Recusa sai em `stderr` como `Seed recusado: <motivo>`, com código de saída 1.
- **Gravação.** Uma transação só em `banco.comSistema` (o único contexto que deixa nascer admin da plataforma, vínculo ativo sem convite, empresa `ativa` e grupo; §5.4), com `pg_advisory_xact_lock` para duas execuções não se cruzarem. O hash da senha é gerado antes da transação.
- **Idempotência.** Pelas chaves naturais (e-mail do usuário, CNPJ da empresa, nome do grupo, par usuário–empresa e usuário–grupo). O que já existe não é alterado: nem a senha, nem o papel, nem o status do vínculo (o seed não reativa ninguém). Para trocar a senha dos usuários do seed, recrie o banco local.
- **O que cria.** Todos os usuários com e-mail verificado e a senha de `SEED_SENHA`; domínio `@zflow.local`.

| Dado | Detalhe |
| --- | --- |
| Admin da plataforma | `admin@zflow.local`, sem vínculo com empresa |
| `Grupo Demo` | Ativo; titular **Demo Matriz** (CNPJ `11222333000181`) e **Demo Filial** (`11222333000262`) |
| Gestor do grupo | `gestor.grupo@zflow.local`, com `leitura` na filial (o `contextoGrupo` parte da empresa ativa, então ele precisa de um vínculo numa empresa do grupo) |
| **Demo Avulsa** | Sem grupo (`44555666000181`) |
| Um usuário por papel, na matriz | `admin.empresa@`, `financeiro@`, `aprovador@`, `operador@` e `leitura@` |
| Admins das outras empresas | `admin.filial@` (filial) e `admin.avulsa@` (avulsa) |

O resumo no terminal lista grupo, empresas e usuários com `criado` ou `existente` e a contagem de vínculos criados; nunca leva senha, hash nem documento. Plano e módulos não são criados (S2).

**CI** (`.github/workflows/ci.yml`, em `pull_request` e push na `main`; token só de leitura). Job `verificar`, com serviços Postgres 16 e Valkey 8 e o mesmo `docker/init/01-usuario-da-api.sql` do ambiente local, na ordem do `CLAUDE.md`: `db:verificar` · `audit` · `lint` · `typecheck` · `openapi:verificar` · `prettier --check` · `test` · `test:int` · `build`. Job `imagem`: `docker build --target runtime` (sem push). O `Dockerfile` tem os alvos `ferramentas` (dependências completas, build) e `runtime` (só produção, usuário `node`, health check em `/api/v1/saude`); o Render não usa a imagem.

**Render** (`render.yaml`, escrito na S0.11, **sem deploy**; o deploy é da S13.4, com sua confirmação). Tudo em `virginia` (região: P-18 do `docs/01`), deploy só com o CI verde (`autoDeployTrigger: checksPass`):

| Serviço | O que é |
| --- | --- |
| `zflow-db` | Postgres 16 pago (PITR), usuário `zflow_owner` (dono do schema), `ipAllowList` vazio (só rede privada) |
| `zflow-kv` | Key Value (Valkey) pago, `volatile-lru`, só rede privada |
| `zflow-api` | Web service Node: `healthCheckPath` `/api/v1/saude`, `preDeployCommand` `npm run db:papeis && npm run db:migrate`, `npm start` |
| `zflow-worker` | Background worker: `npm run start:worker` (`dist/worker.js`). Não publicar antes do papel `zflow_jobs` |
| `zflow-comum` | Grupo de variáveis: `NODE_ENV`, `NODE_VERSION`, `COOKIE_SEGREDO` e `APP_DB_SENHA` (geradas) |

Bloqueantes antes do primeiro deploy: `docs/03` S0.11 ("Ficou para depois").

---

## 2. O que vem do ZGo

### 2.1 Copiar e adaptar (infraestrutura)

| ZGo | No ZFlow | Adaptação |
| --- | --- | --- |
| `infra/db/banco.ts` (`comTenant`, `comUsuario`, `comAdmin`, `comContexto`) | Igual | **+ `comGrupo()`** (leitura consolidada) e **`comIntragrupo()`** (escrita espelhada) — §5 |
| `infra/seguranca/*` (argon2, CSRF, token opaco, `cifra-de-segredos`) | Igual | Cifra guarda chaves do Asaas e, no futuro, certificado A1 |
| `infra/auditoria/Auditor` | Igual | Catálogo de ações financeiras (§9) |
| `infra/idempotencia`, `infra/outbox`, `infra/jobs` (pg-boss), `infra/limpeza` | Igual | Novos jobs (§10) |
| `infra/transicoes` (`ExecutorDeTransicao`, `UPDATE ... WHERE status`, `versao + 1`) | Igual | Novas máquinas (§8) |
| `infra/armazenamento` (URL assinada, bucket privado) | Igual | Anexos, extratos e exportações |
| `infra/email`, `infra/observabilidade` (Sentry), `infra/redis` | Igual | — |
| `infra/integracoes` (inbox `integracao_eventos`, triagem, fila de saída, credenciais cifradas) | **Molde** | Provedores Asaas (cobrança) e, no futuro, fiscal e pagamento (§11) |
| `shared/errors`, `shared/http`, `shared/validators` | Igual | Novos códigos de erro (§13) |
| `middlewares/*` (request-id, autenticar, csrf, contexto-org, rate limit, exigir, idempotencia) | Igual | **+ `exigirModulo()`** e **+ `contextoGrupo`** |
| `openapi/*` (`RotaDocumentada`, `gerar.ts`) | Igual | — |
| `domain/estados/maquina-de-estados.ts` | Igual | Novas máquinas |
| `domain/permissoes` | **Reescrever** | Catálogo financeiro + módulos (§6) |
| Módulos `auth`, `organizacoes`, `equipe`, `auditoria`, `arquivos`, `saude`, `notificacoes`, `assinaturas` | Copiar e adaptar | `organizacoes` perde `tipo` empresa/restaurante e ganha grupo; `assinaturas` troca preço por entrega por **plano + módulos** |
| `.claude/` (agentes, regras, skills, hook de bash só leitura) | Copiar e adaptar | Regras de `banco-de-dados.md` e `api.md` ganham as regras financeiras |

### 2.2 Não copiar
Entregas, rotas, ofertas, motoboys, turnos, caixa do motoboy, parcerias, localização, mapas, iFood, `lancamentos`/`fechamentos`/`faturas_restaurante` (são do domínio de motofrete; o ZFlow tem o próprio modelo financeiro, §4).

### 2.3 Diferenças deliberadas em relação ao ZGo

| Tema | ZGo | ZFlow | Por quê |
| --- | --- | --- | --- |
| Dinheiro no banco | `numeric(12,2)` | **`numeric(15,2)`** | Consolidação de grupos e saldos acumulados; teto de R$ 9,9 trilhões em vez de R$ 9,9 bilhões |
| Tenant | Organização | Organização **+ grupo econômico** | D7 |
| Disponibilidade de função | Por tipo de organização | **Por módulo do plano** | D4 |
| Livro financeiro | `lancamentos` (cálculo de entregas) | `movimentacoes` imutável + `titulos`/`parcelas` | RN-01, RN-04 |
| `idempotencia` | Sem RLS | **RLS por usuário** (`usuario_id = app_usuario()`); o sistema lê e apaga, não grava | A resposta guardada pode conter dados; só o dono a lê |
| `app_admin()` | Inclui `app_sistema()` | **Funções separadas**; toda política lista `OR app_sistema()` explicitamente; o admin **não** lê o outbox | O admin da plataforma não herda os acessos do worker |
| `eventos_outbox` | DELETE e UPDATE amplos | DELETE só de evento processado (política `sistema_apaga_processado`); UPDATE só em `processado_em`, `tentativas`, `ultimo_erro` | O evento em si não muda nem some antes de publicado |
| Gravação de auditoria e outbox | Com `RETURNING` | **Sem `RETURNING`** (`createMany` ou INSERT simples) no `Auditor` e no outbox | O `RETURNING` passa pela política de SELECT e falha fora do contexto de sistema |
| `sessoes` | `tipo` (painel/app), `dispositivo_id`, `substituida_por` (rotação do app) | **Só sessão web** (cookie `sid`): sem `tipo`, `dispositivo_id` nem `substituida_por` | O ZFlow não tem app |
| Tabelas de identidade (`usuarios`, `sessoes`, `tokens_senha`, `organizacoes`, vínculos, grupos) | Sem RLS | **Com RLS** (§5.4). A leitura antes de existir usuário no contexto (login, cookie, link de senha ou convite) passa só pelas funções `auth_*` (`SECURITY DEFINER`, retorno mínimo) | Nenhuma política precisa abrir identidade sem contexto, e a aplicação não usa `comSistema` numa requisição |

---

## 3. Estrutura dos repositórios

```
C:\ProjetoFinanceiro\financeiro-api\   repositório Git da API zflow-api, que também é a raiz do projeto (D19)
├── CLAUDE.md                    regras para os agentes (modelo do ZGo)
├── .claude/                     agentes, rules, skills, hooks
├── docs/01 · 02 · 03 · 04
├── prisma/schema.prisma + migrations/
├── contrato/openapi.json        (gerado)
└── src/
    ├── domain/                  regras puras (sem Prisma): estados, dinheiro, rateio, parcelamento,
    │                            juros, aprovacao, conciliacao (pontuação), dre, fluxo, permissoes
    ├── infra/                   db, seguranca, auditoria, outbox, jobs, transicoes, armazenamento,
    │                            integracoes/{asaas}, extratos/{ofx,csv}, exportacao/{xlsx,csv,pdf}
    ├── modules/                 um por área (§3.1)
    ├── composicao/              `new` de tudo, ligado no container
    ├── middlewares/ · openapi/ · realtime/ · shared/
    └── server.ts · worker.ts

zflow-web/                       repositório separado do painel (fase futura, local a definir)
    └── src/
        ├── api/                 schema.d.ts (gerado), tipos, executar, mensagens-de-erro, eventos
        ├── app/                 rotas, providers, contadores do menu
        ├── components/          ui · data · form · layout · theme · brand · graficos
        ├── features/<area>/     api/ · components/ · pages/ · formularios/ · estados.ts
        ├── lib/                 formatar, centavos, datas
        └── styles/globals.css   tokens Zanart (cópia exata do ZGo)
```

### 3.1 Módulos da API

| Módulo (`src/modules/`) | Módulo do produto | Rotas (prefixo) |
| --- | --- | --- |
| `auth`, `organizacoes`, `equipe`, `notificacoes`, `arquivos`, `saude` | Núcleo | `/auth`, `/organizacao`, `/equipe`, `/notificacoes`, `/arquivos`, `/saude` |
| `grupos` | Grupos econômicos | `/grupos` |
| `pessoas`, `centros-de-custo`, `plano-de-contas`, `contas-financeiras` | Núcleo | `/pessoas`, `/centros-custo`, `/categorias`, `/dre/estrutura`, `/contas` |
| `titulos` (pagar e receber, parcelas, rateio, anexos, duplicidade) | Pagar / Receber | `/titulos` |
| `baixas` (pagamentos e recebimentos, estornos) | Pagar / Receber | `/titulos/:id/baixas`, `/movimentacoes/:id/estornar` |
| `movimentacoes` (livro, transferências, ajustes, saldos) | Bancário | `/movimentacoes`, `/transferencias`, `/contas/:id/saldos` |
| `extratos` (importação e pré-visualização) | Bancário | `/importacoes`, `/extratos` |
| `conciliacao` | Bancário | `/conciliacao` |
| `intragrupo` (transferências e empréstimos) | Grupos | `/intragrupo` |
| `aprovacoes` (regras, solicitações, decisões) | Aprovações | `/aprovacoes/regras`, `/aprovacoes` |
| `recorrencias` | Pagar / Receber | `/recorrencias` |
| `fluxo-de-caixa`, `dre`, `dashboard` | Fluxo / DRE | `/fluxo-de-caixa`, `/dre`, `/dashboard` (+ `/grupos/:id/...` consolidado) |
| `relatorios`, `exportacoes` | Relatórios | `/relatorios/*`, `/exportacoes` |
| `auditoria` | Auditoria | `/auditoria` |
| `notas-fiscais` | Fiscal | `/titulos/:id/nota-fiscal` |
| `cobrancas` | Cobrança | `/cobrancas`, `/webhooks/asaas` |
| `plataforma` (organizações, grupos, planos, assinaturas, faturas, suporte) | Assinaturas | `/plataforma/*` |

Anatomia de cada módulo, igual ao ZGo: só o `*.routes.ts` na raiz; `controllers/`, `services/`, `repositories/`, `mappers/`, `validators/`, `regras/`, `openapi/`, `__tests__/`. Um módulo fala com outro **só pelo service** dele.

---

## 4. Banco de dados

### 4.1 Convenções (herdadas do ZGo)
- Tabela no plural em `snake_case` pt-BR (`@@map`), campo `camelCase` no Prisma com `@map`.
- `uuid` (UUIDv7 gerado na aplicação); `timestamptz` em UTC; datas de negócio (`competencia`, `vencimento`, `data_efetiva`) em `date`, interpretadas no fuso da organização.
- **Dinheiro:** `numeric(15,2)` no banco → `Prisma.Decimal` → classe `Dinheiro` (centavos inteiros em `bigint`) no domínio → string decimal na API (`"1234.56"`). Ponto flutuante é recusado na entrada. `Dinheiro.deNumeric` é só para colunas `numeric(15,2)`; a entrada da API passa por `DinheiroSchema` (sem sinal) ou `DinheiroComSinalSchema` (D22).
- **Percentual:** `numeric(7,4)` (0 a 999,9999 pontos percentuais, D23) → classe `Percentual` (1% = `10000n`) → string decimal na API (`"12.5"`).
- **Documento (CPF/CNPJ):** `text` com o valor normalizado (só dígitos e letras maiúsculas; CNPJ alfanumérico aceito, D24). Em log e texto sai mascarado (`Documento.toString()`/`toJSON()`).
- Estados em `text` + `CHECK` espelhando `src/domain/estados`.
- Toda tabela de tenant tem `organizacao_id`, política RLS e **FK composta** `(organizacao_id, x_id)`.
- Toda tabela mutável tem `versao int` (trava otimista) e `created_at`/`updated_at`.
- Papel da aplicação (`zflow_app`) **sem DELETE** nas tabelas financeiras e operacionais; `movimentacoes`, `conciliacoes_eventos`, `aprovacao_decisoes` e `auditoria_logs` **sem UPDATE** também (trigger recusa). As tabelas técnicas `idempotencia` e `eventos_outbox` têm DELETE restrito por RLS, só para a limpeza do worker (§2.3). Exceção nas financeiras: `titulo_rateios` tem DELETE restrito (política `apagar` + gatilho), só enquanto o título aceita edição, para a S4.5 trocar o rateio inteiro (D51 a, §5.9); `titulos` e `parcelas` seguem sem DELETE.
- Imutabilidade por trigger genérico `recusar_alteracao()` (migration 01), reaproveitado nas migrations 07 e 08; em `auditoria_logs` ele recusa UPDATE, DELETE e também TRUNCATE (trigger de comando).
- `REVOKE CREATE ON SCHEMA public FROM PUBLIC`: só o dono do schema cria objetos.
- Migration aplicada nunca é editada; SQL manual (RLS, GRANT, CHECK, trigger, índice parcial) dentro de `BEGIN; ... COMMIT;`.

### 4.2 Tabelas por domínio

**Plataforma e acesso** (adaptadas do ZGo)
| Tabela | Campos principais |
| --- | --- |
| `usuarios` | Identidade global (sem `organizacao_id`; o papel fica nos vínculos): `nome`, `email` (`citext`, único sem diferença de caixa), `telefone?`, `senha_hash` (começando com `'!'` = **senha inutilizável**: o usuário criado pelo convite nasce assim; nenhum hash Argon2id começa com `'!'`), `admin_plataforma` (fora do GRANT de UPDATE: a aplicação nunca promove ninguém), `ativo`, `email_verificado_em?` (trocar o e-mail zera; §5.4), `ultimo_login_em?`, `falhas_login` (≥ 0), `bloqueado_ate?`, `versao` |
| `sessoes` | Sessão web (cookie `sid`, §2.3): `usuario_id`, `token_hash` (único; sha256 do cookie), `organizacao_ativa_id?`, `user_agent?`, `ip?` (`inet`), `criada_em`, `ultimo_uso_em`, `expira_em` (> `criada_em`), `revogada_em?`, `segundo_fator_em?` (S2.4a, D36: quando esta sessão confirmou o 2FA; só passa de nulo para um valor, §5.6). Índices parciais das sessões abertas por usuário e por empresa; índice de `expira_em` para a limpeza |
| `usuarios_segundo_fator` | Migration `segundo_fator` (S2.4a, D36). Chave `usuario_id` (FK → `usuarios`; uma linha por usuário). `segredo_cifrado` (AES-256-GCM, formato `v1:<iv>:<tag>:<dado>` garantido por CHECK; nunca em claro), `ativado_em?` (nulo = cadastro pendente), `ultimo_passo?` (`bigint` ≥ 0; último passo TOTP aceito, só cresce), `codigos_recuperacao_hash[]` (nunca nulo, sem elemento nulo, só 64 caracteres hex: o HMAC-SHA256 de cada código), `versao`, `created_at`, `updated_at`. Fica fora de `usuarios` porque a política de colegas lê `usuarios`. Sem DELETE. Proteções: §5.6 |
| `tokens_senha` | `usuario_id`, `organizacao_id?`, `finalidade` (`redefinir_senha`, `convite`, `verificar_email`), `token_hash` (único), `expira_em`, `usado_em?` (uso único). `organizacao_id` só no `convite` (CHECK), com **FK composta** `(organizacao_id, usuario_id)` → vínculo em `organizacao_usuarios`: o convite existe só para um vínculo da empresa |
| `idempotencia` | Igual ao ZGo, com RLS por usuário (§2.3) |
| `organizacoes` | `id`, `razao_social`, `nome_fantasia`, `documento` (CNPJ/CPF normalizado, NOT NULL, CHECK de formato D24; **único entre as empresas não rejeitadas**: índice único parcial `organizacoes_documento_uk ... WHERE status <> 'rejeitada'`, migration `20261215205634_organizacoes_documento_parcial`, S2.5, D38 f. A rejeitada libera o documento. Todo `INSERT ... ON CONFLICT (documento)` precisa repetir `WHERE status <> 'rejeitada'`, senão o Postgres não infere o índice e recusa com 42P10), contato e endereço (`uf` com 2 letras maiúsculas), `fuso` (padrão `America/Sao_Paulo`; nome IANA), `status` (`pendente`, `ativa`, `suspensa`, `rejeitada`; padrão `pendente`), `grupo_id?` (coluna única: no máximo um grupo, D17), `origem_cadastro` (`plataforma`, `auto`), `aprovado_por?`, `aprovado_em?`, `versao`. `status`, `grupo_id`, `documento`, `origem_cadastro` e aprovação só mudam pela plataforma ou pelo sistema (trigger, §5.4). No banco, os textos de contato e endereço não têm limite; tamanhos e formatos (textos até 150/100/20, `cep` só com 8 dígitos, `telefone`, `fuso` IANA) são conferidos na API (S1.6, §17 Organização) |
| `organizacao_usuarios` | `organizacao_id`, `usuario_id` (único por par), `papel` (`admin_empresa`, `financeiro`, `aprovador`, `operador`, `leitura`), `status` (`convidado`, `ativo`, `suspenso`; só o próprio convidado sai de `convidado`, e nenhum vínculo volta a `convidado`, §5.4), `permissoes_extra[]`, `permissoes_negadas[]` (nunca nulos), `versao` |
| `grupos_economicos` | `id`, `nome`, `titular_organizacao_id?`, `status` (`ativo`, `inativo`), `versao`. Grupo ativo **sempre** tem titular, e a titular é membro do grupo (FK composta `(titular_organizacao_id, id)` → `organizacoes (id, grupo_id)`, adiável até o COMMIT); só o grupo inativo (dissolvido) fica sem titular (D25) |
| `grupo_usuarios` | `grupo_id`, `usuario_id` (único por par), `papel` (`gestor_grupo`), `status` (`ativo`, `suspenso`), `permissoes_extra[]`, `permissoes_negadas[]`, `versao` |
| `planos` | Migration `plataforma_planos` (S2.1, D33): `codigo` (único, não vazio), `nome` (não vazio), `mensalidade` (`numeric(15,2)`, ≥ 0), `ativo`, `versao`. Sem DELETE: plano fora de uso fica `ativo = false`. O `codigo` não muda (fora do GRANT de UPDATE) |
| `plano_modulos` | (`plano_id`, `modulo`) como chave. `modulo` só aceita os códigos de `modulos_do_catalogo()` (D33). Única tabela da plataforma com DELETE (tirar um módulo do plano), e só pela plataforma |
| `assinaturas_plataforma` | Do ZGo, trocando `preco_por_entrega`/`franquia` por `plano_id` + `mensalidade` negociada (≥ 0) + `modulos_extra[]` (nunca nulo; só códigos do catálogo). **Titular:** `organizacao_id?` **ou** `grupo_id?` (`CHECK` de exatamente um, D16). Vigência `vigente_de`, `vigente_ate?` (nulo = sem fim; `vigente_ate ≥ vigente_de`), **inclusiva nas duas pontas**. `dia_vencimento` de 1 a 28 (padrão 10), `observacoes?`, `criada_por`, `versao`. **Exclusion constraints** (`btree_gist`), uma por tipo de titular: `daterange(vigente_de, vigente_ate, '[]')` de duas assinaturas do mesmo titular não se sobrepõem. Com a borda `'[]'`, a vigência seguinte começa **no dia seguinte** ao `vigente_ate` da anterior (começar no mesmo dia é recusado). Titular e criador não mudam. A RN-23 (empresa coberta por exatamente uma assinatura: a do grupo ou a própria) e a P-16 ficam fora do banco (titulares diferentes; S2.2 e S2.6) |
| `faturas_plataforma` | Igual ao ZGo (com registro de NF), com o mesmo titular da assinatura (`organizacao_id?` ou `grupo_id?`, `CHECK` de exatamente um). `numero` `P-<n>` (sequência `faturas_plataforma_numero_seq`, único; pode ter lacunas). `competencia` (1º dia do mês), **única por titular e competência** entre as não canceladas. `status` (`emitida`, `paga`, `vencida`, `cancelada`; padrão `emitida`), `total` (≥ 0), `itens` (jsonb), `vencimento`, `paga_em?` (preenchido **se e só se** `paga`), `cancelada_em?` (**se e só se** `cancelada`), `motivo_cancelamento?`, `gerada_por?`, `versao`. NF: `nf_numero?`, `nf_emitida_em?` e `nf_registrada_em?` andam juntos; sem número, nenhum outro `nf_*` (`nf_codigo_verificacao`, `nf_link`, `nf_pdf_arquivo_id`, `nf_xml_arquivo_id`). Fatura de grupo: a NF sai contra a empresa titular do grupo (`grupos_economicos.titular_organizacao_id`). Fora do `TABELAS_COM_ESTADO` (o titular pode ser grupo, sem `organizacao_id`). Proteções: §5.5 |
| `notificacoes` | Igual ao ZGo: `usuario_id`, `organizacao_id?` (com empresa, FK composta para o vínculo em `organizacao_usuarios`), `tipo`, `titulo` (não vazio), `corpo?`, `dados` (jsonb), `lida_em?`. Índices por usuário e das não lidas. Só o worker cria (outbox; primeiro uso na S2.5: tipo `cadastro_confirmado`, sem empresa, §10); o usuário só marca como lida (S2.8). **`dados.deduplicacao` é reservado** (S2.8, D41 d): guarda a chave de deduplicação gravada pelo worker; o payload do evento não pode mandá-lo e o DTO não o mostra |
| `arquivos` | Igual ao ZGo: `organizacao_id` (sempre uma empresa), `chave_storage` (única), `mime`, `tamanho_bytes` (> 0), `sha256?`, `categoria` (`anexo_titulo`, `anexo_baixa`, `extrato`, `exportacao`, `nota_fiscal`, `outro`), `enviado_por?`, `confirmado_em?`. Único `(organizacao_id, id)`, alvo das FKs compostas da NF da fatura. Sem DELETE; só `sha256` e `confirmado_em` mudam |
| `auditoria_logs`, `eventos_outbox` | Iguais ao ZGo |

**Cadastros**
| Tabela | Campos principais |
| --- | --- |
| `modelo_linhas_dre` | Migration `cadastros` (S3.1, D43). Estrutura padrão da DRE Zanart, **global** (sem `organizacao_id`, sem `ativo`, sem `versao`): `codigo` (único, não vazio), `nome` (não vazio), `ordem` (> 0, única), `tipo` (`soma`, `subtotal`), `sinal?` (`positivo`, `negativo`, `misto`; preenchido **se e só se** `tipo = 'soma'`, `modelo_linhas_dre_sinal_ck`). Só a plataforma lê e grava; a empresa não lê o modelo (recebe uma cópia ao ser criada ou aprovada, S3.3, D45). Sem UPDATE: trocar o modelo (S3.2) é apagar e inserir de novo |
| `modelo_categorias` | Plano de contas padrão Zanart, global: `codigo` (único, não vazio), `nome`, `pai_id?` (FK `modelo_categorias_pai_fk`), `natureza`, `linha_dre_id?` (FK para `modelo_linhas_dre`), `analitica`, `funcao?` (migration `modelo_plano_de_contas_inicial`, S3.2, D44 c: lista fechada de 11 funções, `modelo_categorias_funcao_ck`; só em analítica, `modelo_categorias_funcao_analitica_ck`; única no modelo, `modelo_categorias_funcao_uk`). Mesmos CHECKs e regras de árvore de `categorias` (abaixo), sem `ativo` e sem trava por empresa (gatilho `modelo_categorias_conferir`; constraints `modelo_categorias_*`). Sem UPDATE, como o modelo da DRE. Conteúdo inicial provisório (12 linhas, 82 categorias) gravado pela migration (D44 a, b); trocado depois só pelo `PUT /plataforma/modelo-plano-de-contas` (§17) |
| `linhas_dre` | `organizacao_id`, `codigo` (único por empresa, não vazio), `nome` (não vazio), `ordem` (> 0; **única por empresa e adiável**: `linhas_dre_ordem_uk` `UNIQUE (organizacao_id, ordem) DEFERRABLE INITIALLY DEFERRED`, conferida no COMMIT para reordenar sem posição provisória; por ser adiável, não serve de alvo de `ON CONFLICT`), `tipo` (`soma`, `subtotal`; **não muda**, fora do GRANT de UPDATE), `sinal?` (`positivo`, `negativo`, `misto`; preenchido se e só se `tipo = 'soma'`, `linhas_dre_sinal_ck`), `ativo`, `versao`. **Sinal (D43 a):** o valor chega com o sinal da origem (receber/entrada +, pagar/saída −; desconto obtido +, concedido −); `sinal` só descreve a linha. O `subtotal` é o acumulado das linhas `soma` de `ordem` menor e não recebe categoria |
| `categorias` | `organizacao_id`, `codigo` (único por empresa, entre ativas e inativas), `nome`, `pai_id?`, `natureza` (`receita`, `deducao`, `custo`, `despesa`, `financeira`, `imposto_lucro`, `patrimonial`; a classe `Natureza` do domínio, P10, vai espelhar esta lista), `linha_dre_id?`, `analitica`, `funcao?` (S3.2, D44 c: papel fixo usado pelos lançamentos automáticos; mesma lista fechada do modelo, `categorias_funcao_ck`; só em analítica, `categorias_funcao_analitica_ck`; única por empresa entre ativas e inativas, `categorias_funcao_uk` `(organizacao_id, funcao)`; a coerência função × natureza fica no domínio, não no banco; `GRANT UPDATE (funcao)` já existe para a reatribuição auditada da S3.5), `ativo`, `versao`. **CHECK `categorias_linha_dre_ck`:** `linha_dre_id` preenchida **se e só se** analítica e não patrimonial (D43 b). FKs compostas `categorias_pai_fk` `(organizacao_id, pai_id)` e `categorias_linha_dre_fk` `(organizacao_id, linha_dre_id)`: pai e linha sempre da mesma empresa. Gatilho `categorias_conferir` (§5.8): sem ciclo, pai sintético, mesma natureza do pai, pai ativo, sem desativar com filha ativa, linha do tipo `soma`. Coerência natureza × linha da DRE: livre (P-31). Linha da DRE inativa com categoria ativa: regra do service da S3.5 (D43 g) |
| `centros_custo` | `organizacao_id`, `codigo` (único por empresa), `nome`, `pai_id?` (FK composta `centros_custo_pai_fk`), `ativo`, `versao`. Gatilho `centros_custo_conferir` (§5.8): sem ciclo, filho ativo exige pai ativo, sem desativar com filho ativo. A API confere o mesmo antes, sob a mesma trava, e recusa a partir de 99 níveis (S3.7, D49; rotas na §17) |
| `pessoas` | `organizacao_id`, `tipo_pessoa` (`pf`, `pj`), `documento?`, `nome` (não vazio), `nome_fantasia?`, `eh_cliente`, `eh_fornecedor` (pelo menos um: `pessoas_papel_ck`), `email?` (`citext`), `telefone?`, endereço (`cep?`, `logradouro?`, `numero?`, `complemento?`, `bairro?`, `cidade?`, `uf?` com 2 letras maiúsculas), `observacoes?`, `dados_bancarios_cifrados?`, `ativo`, `versao`. **Documento (D24, D43 e):** CPF de 11 dígitos só na PF, CNPJ (12 letras maiúsculas ou dígitos + 2 DV numéricos) só na PJ (`pessoas_documento_ck`; o DV é conferido pela classe `Documento`); **único por empresa entre ativas e inativas** (`pessoas_documento_uk`); sem documento não conflita. **Dados bancários e Pix:** um JSON cifrado pela aplicação (`CifradorAesGcm`, AES-256-GCM, formato `v1:<iv>:<tag>:<dado>`, `pessoas_dados_bancarios_ck`; desde a S3.6, D48 j, o CHECK exige base64url sem `=`, IV de 16 caracteres e tag de 22: `'^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]+$'`), com AAD `pessoas.dados_bancarios:<organizacao_id>:<pessoa_id>` (o texto cifrado não serve noutra linha); a chave é `CADASTROS_CHAVE_CIFRA` (S3.4, §15.2). Índice `pessoas_nome_ix` `(organizacao_id, nome, id)`: **sem uso hoje**, porque a listagem da S3.4 ordena por `date_trunc('milliseconds', created_at) DESC, id DESC` (o mesmo corte do cursor); rever na S4.4. `organizacao_espelho_id?` (quando a pessoa é outra empresa do grupo) entra na migration 11 (S9.1) |
| `contas_financeiras` | Migration `contas_financeiras` (S3.6, D48; §5.8). `organizacao_id`, `tipo` (`banco`, `caixa`, `gateway`, `aplicacao`; `contas_financeiras_tipo_ck`, espelha `TIPOS_DE_CONTA_FINANCEIRA`), `nome` (`citext`, não vazio: `contas_financeiras_nome_ck`), `banco_codigo?` (COMPE, 3 dígitos), `agencia?` (até 5 dígitos e o dígito opcional), `conta?` (até 20 dígitos e o dígito opcional de 1 ou 2) — mesmos formatos das pessoas (`*_banco_codigo_ck`, `*_agencia_ck`, `*_conta_ck`), em claro (dado da própria empresa); `saldo_inicial` (`numeric(15,2)`, com sinal: saldo na abertura do dia de corte), `data_saldo_inicial` (`date`, o dia de corte), `saldo_atual` (`numeric(15,2)`, com sinal; materializado, §7: nasce igual ao `saldo_inicial` e, ao trocar o saldo inicial, anda pelo delta `saldo_atual + (novo − antigo)`; a partir da S6, pelo livro), `ativo`, `versao` (≥ 1), `created_at`, `updated_at`. **Trio bancário** (`contas_financeiras_dados_bancarios_ck`): `banco_codigo`, `agencia` e `conta` juntos ou nenhum; obrigatório em `banco`, proibido em `caixa`, opcional em `gateway` e `aplicacao`. Saldos sem CHECK de valor (aceitam sinal nos 4 tipos, D22). **Índices únicos:** `contas_financeiras_organizacao_id_uk` `(organizacao_id, id)` (alvo das FKs compostas de movimentações S6, parcelas S4 e extratos S7); `contas_financeiras_nome_uk` `(organizacao_id, nome)` (ativas e inativas, sem diferenciar maiúsculas → 409 `conta_nome_existente`; cobre a listagem por nome); `contas_financeiras_bancaria_uk` `(organizacao_id, tipo, banco_codigo, agencia, conta)` (→ 409 `conta_bancaria_existente`; NULLs distintos: conta sem trio não conflita). FK `contas_financeiras_organizacao_fk` → `organizacoes`. Sem gatilho (`updated_at` pela aplicação) |

**Títulos (obrigações)**
| Tabela | Campos principais |
| --- | --- |
| `titulos` | Migration `titulos` (S4.2, D51; §5.9). `organizacao_id`, `tipo` (`pagar`, `receber`; `titulos_tipo_ck`; **não muda**, fora do GRANT de UPDATE), `pessoa_id` (FK composta `titulos_pessoa_fk`), `descricao` (não vazia, `~ '\S'`), `documento_numero?` (não vazio quando há), `linha_digitavel?` (forma canônica: só dígitos, 47 ou 48, `titulos_linha_digitavel_ck`), `competencia` (`date`, 1º dia do mês, `titulos_competencia_ck`), `valor_total` (`numeric(15,2)`, > 0), `status` (`aguardando_aprovacao`, `aberto`, `rejeitado`, `liquidado`, `cancelado`; `titulos_status_ck`, espelha `STATUS_DO_TITULO`; sem padrão: o service escolhe o inicial), `criado_por` (FK simples `titulos_criado_por_fk` → `usuarios`, porque no intragrupo, S9, o criador pode não ter vínculo com a contraparte; **não muda**), `aprovado_em?` (só em `aberto`, `liquidado` ou `cancelado`, `titulos_aprovado_em_ck`: voltar para aprovação zera), `cancelado_motivo?` (preenchido e não vazio **se e só se** `cancelado`, `titulos_cancelado_motivo_ck`, RN-05), `versao` (≥ 1), `created_at`, `updated_at`. Único `titulos_organizacao_id_uk` `(organizacao_id, id)` (alvo das FKs compostas de parcelas e rateios; depois aprovações, alocações e cobranças). `recorrencia_id?` e `operacao_intragrupo_id?` entram nas migrations das próprias tabelas (S8.2 e S9.1). Proteções por gatilho: §5.9 |
| `parcelas` | `organizacao_id`, `titulo_id` (FK composta `parcelas_titulo_fk`; não muda), `numero` (1 a 360, `parcelas_numero_ck`; único entre as **não canceladas** do título: exclusion constraint adiável `parcelas_numero_ativo_ex`, §5.9), `valor` (> 0), `vencimento`, `data_programada?`, `conta_prevista_id?` (FK composta `parcelas_conta_prevista_fk` → `contas_financeiras`), `valor_baixado` (principal, materializado; de 0 ao `valor`, `parcelas_valor_baixado_ck`), `status` (`aberta`, `parcial`, `liquidada`, `cancelada`; `parcelas_status_ck`, espelha `STATUS_DA_PARCELA`), regra de encargos (D50 c): `multa_pct` e `juros_mes_pct` (`numeric(7,4)`, 0 a 100, padrão 0), `desconto_valor` (`numeric(15,2)`, **NOT NULL**, padrão 0 = sem desconto; ≥ 0 e menor que o `valor`), `desconto_ate?` (preenchido **se e só se** há desconto, `parcelas_desconto_ate_ck`; ≤ `vencimento`, `parcelas_desconto_ate_vencimento_ck`), `versao` (≥ 1), `created_at`, `updated_at`. **Situação × principal** (`parcelas_situacao_ck`, RN-13, `situacaoApos`): `aberta` com 0; `parcial` com 0 < baixado < valor; `liquidada` com baixado = valor; `cancelada` com 0. Único `parcelas_organizacao_id_uk` `(organizacao_id, id)` (alvo das alocações da S6 e das cobranças da S11) |
| `titulo_rateios` | `organizacao_id`, `titulo_id` (FK composta `titulo_rateios_titulo_fk`; não muda), `categoria_id` (FK composta `titulo_rateios_categoria_fk`), `centro_custo_id?` (FK composta `titulo_rateios_centro_custo_fk`), `valor` (> 0), `percentual?` (`numeric(7,4)`, 0 < p ≤ 100; nulo no modo por valor), `created_at`, `updated_at`. **Sem `versao`**: a linha faz parte do título, e a trava otimista é a `versao` do título. Par categoria + centro único no título (`titulo_rateios_destino_uk`, `NULLS NOT DISTINCT`: duas linhas da mesma categoria sem centro conflitam). O modo (todas com percentual ou nenhuma) e o fechamento (100% e o `valor_total`, D50 b) envolvem várias linhas e ficam no service, na mesma transação. DELETE restrito enquanto o título aceita edição (§5.9) |
| `titulo_anexos` | **S4.8** (migration própria; D51 f): `titulo_id`, `arquivo_id`, `tipo` (`nf`, `boleto`, `comprovante`, `outro`) |
| `notas_fiscais` | **S4.8** (migration própria; D51 f): `titulo_id`, `numero`, `emitida_em`, `codigo_verificacao?`, `link?`, `pdf_arquivo_id?`, `xml_arquivo_id?` (padrão `nf_*` do ZGo) |

Índices-chave (migration `titulos`, S4.2):
- `titulos_linha_digitavel_uk` `UNIQUE (organizacao_id, linha_digitavel) WHERE linha_digitavel IS NOT NULL AND status <> 'cancelado'` → **RN-07a no banco** (o rejeitado continua contando; o cancelado libera a linha). Violação: `23505` com o nome do índice → 409 `linha_digitavel_duplicada` (S4.3). Todo `ON CONFLICT (organizacao_id, linha_digitavel)` precisa repetir o `WHERE`, senão o Postgres recusa com `42P10`.
- `parcelas_duplicidade_ix` `(organizacao_id, valor, vencimento) WHERE status <> 'cancelada'` → consulta da **RN-07b**. Sem `pessoa_id`: a pessoa vem do título, pelo join `(organizacao_id, titulo_id)` (D51 f).
- `parcelas_vencimento_ix` `(organizacao_id, vencimento) WHERE status IN ('aberta','parcial')` → vencidos, a pagar/receber no período, fluxo previsto, inadimplência.
- `parcelas_titulo_ix` `(organizacao_id, titulo_id, numero)` → FK para `titulos` e leitura das parcelas do título (canceladas inclusive).
- `titulos_pessoa_ix` `(organizacao_id, pessoa_id)`, `titulos_competencia_ix` `(organizacao_id, competencia)`, `titulos_tipo_status_ix` `(organizacao_id, tipo, status)`, `titulo_rateios_categoria_ix` `(organizacao_id, categoria_id)` e `titulo_rateios_centro_custo_ix` `(organizacao_id, centro_custo_id) WHERE centro_custo_id IS NOT NULL` → filtros da S4.4 (e, depois, DRE por competência). O índice de ordenação e cursor da listagem e o de `conta_prevista_id` entram quando as consultas existirem (S4.4 e S8).

**Livro de movimentações (dinheiro efetivo)**
| Tabela | Campos principais |
| --- | --- |
| `movimentacoes` | `organizacao_id`, `conta_id`, `data_efetiva`, `valor` (sempre positivo), `sentido` (`entrada`, `saida`), `tipo` (`pagamento`, `recebimento`, `transferencia`, `intragrupo`, `tarifa`, `ajuste_saldo`, `estorno`), `descricao`, `estorno_de_id?` (UNIQUE: estorna uma vez só), `par_id?` (transferência / intragrupo), `contraparte_organizacao_id?`, `intragrupo` (bool), `origem` (`manual`, `conciliacao`, `provedor`, `recorrencia`), `chave_idempotencia` (UNIQUE por org), `criado_por` — **sem UPDATE e sem DELETE** |
| `movimentacao_alocacoes` | `movimentacao_id`, `parcela_id`, `principal`, `juros`, `multa`, `desconto` — liga a baixa às parcelas (uma movimentação pode quitar várias parcelas) |
| `movimentacao_classificacoes` | `movimentacao_id`, `categoria_id`, `centro_custo_id?`, `valor` — para movimentações sem título (tarifa, ajuste) e para juros/multa/desconto da baixa (RN-02) |

**Bancário**
| Tabela | Campos principais |
| --- | --- |
| `importacoes_extrato` | `organizacao_id`, `conta_id`, `arquivo_id`, `formato` (`ofx`, `csv`), `mapeamento_csv?`, `status`, `resumo` (novas, já importadas, possíveis duplicadas), `confirmada_por?` |
| `importacao_linhas` | Linhas lidas na pré-visualização, com `situacao` (`nova`, `ja_importada`, `possivel_duplicada`) e `decisao` |
| `extrato_linhas` | `organizacao_id`, `conta_id`, `importacao_id`, `data`, `valor` (com sinal), `descricao`, `documento?`, `fitid?`, `impressao_digital`, `situacao_conciliacao` (`nao_conciliada`, `parcial`, `conciliada`) — UNIQUE `(conta_id, fitid)` e `(conta_id, impressao_digital)` |
| `conciliacoes` | `organizacao_id`, `status` (`ativa`, `desfeita`), `criada_por`, `desfeita_por?`, `justificativa_desfazer?` |
| `conciliacao_itens` | `conciliacao_id`, `extrato_linha_id?`, `movimentacao_id?` (N:N; somas iguais — RN-20) |
| `mapeamentos_csv` | Modelo de colunas por conta/banco |

**Grupo econômico**
| Tabela | Campos principais |
| --- | --- |
| `operacoes_intragrupo` | `grupo_id`, `tipo` (`transferencia`, `emprestimo`), `origem_organizacao_id`, `destino_organizacao_id`, `valor`, `data`, `status`, `mov_origem_id`, `mov_destino_id`, `titulo_credor_id?`, `titulo_devedor_id?`, `criado_por` — visível às duas empresas (política própria) |

**Aprovações**
| Tabela | Campos principais |
| --- | --- |
| `regras_aprovacao` | `organizacao_id`, `nome`, `prioridade`, `ativo`, condições: `valor_minimo?`, `valor_maximo?`, `categoria_ids[]`, `centro_custo_ids[]`, `tipo_titulo` |
| `regra_niveis` | `regra_id`, `ordem`, `aprovacoes_minimas`, `aprovadores_usuario_ids[]`, `aprovadores_papel?` |
| `solicitacoes_aprovacao` | `organizacao_id`, `titulo_id`, `regra_id`, `regra_snapshot` (jsonb: a regra como era), `nivel_atual`, `status`, `motivo` (`criacao`, `alteracao`, `excesso_na_baixa`) |
| `aprovacao_decisoes` | `solicitacao_id`, `nivel`, `usuario_id`, `decisao` (`aprovar`, `rejeitar`), `justificativa?` — sem UPDATE/DELETE |

**Recorrências**
| Tabela | Campos principais |
| --- | --- |
| `recorrencias` | `organizacao_id`, `tipo_titulo`, `pessoa_id`, modelo (descrição, rateio, conta prevista, regra de juros), `frequencia` (`semanal`, `mensal`, `anual`, `personalizada`), `intervalo`, `unidade_intervalo`, `dia_referencia`, `inicio`, `fim?`, `ocorrencias_max?`, `ocorrencias_geradas`, `antecedencia_dias`, `proxima_data`, `status` |
| `recorrencia_valores` | `recorrencia_id`, `valor`, `vigente_desde` — histórico de valor |
| `recorrencia_geracoes` | `recorrencia_id`, `data_referencia`, `titulo_id` — UNIQUE `(recorrencia_id, data_referencia)` → **o job nunca gera duas vezes** |

**Cobrança e integrações**
| Tabela | Campos principais |
| --- | --- |
| `provedor_conexoes` | `organizacao_id`, `provedor` (`asaas`, futuro `sicoob`), `tipo` (`cobranca`, `pagamento`, `fiscal`), `conta_id` (conta gateway), `status`, `config` |
| `provedor_credenciais_segredos` | Segredos cifrados (padrão `integracao_credenciais_segredos` do ZGo, FORCE RLS, só o sistema) |
| `cobrancas` | `organizacao_id`, `parcela_id`, `provedor`, `provedor_cobranca_id` (UNIQUE), `forma` (`boleto`, `pix`, `boleto_pix`), `linha_digitavel?`, `pix_copia_cola?`, `url?`, `status`, `valor`, `vencimento` |
| `integracao_eventos` | Inbox do ZGo: `provedor`, `evento_id` (UNIQUE), `payload`, `status` (`recebido`, `processado`, `ignorado`, `falhou`) |

**Relatórios**
| Tabela | Campos principais |
| --- | --- |
| `exportacoes` | `organizacao_id`, `usuario_id`, `relatorio`, `filtros`, `formato`, `status`, `arquivo_id?`, `expira_em` |

### 4.3 Relacionamentos (núcleo)

```mermaid
erDiagram
  GRUPOS_ECONOMICOS ||--o{ ORGANIZACOES : agrupa
  ORGANIZACOES ||--o{ CONTAS_FINANCEIRAS : tem
  ORGANIZACOES ||--o{ TITULOS : tem
  PESSOAS ||--o{ TITULOS : "cliente/fornecedor"
  TITULOS ||--|{ PARCELAS : divide
  TITULOS ||--|{ TITULO_RATEIOS : classifica
  CATEGORIAS ||--o{ TITULO_RATEIOS : ""
  LINHAS_DRE ||--o{ CATEGORIAS : agrega
  CONTAS_FINANCEIRAS ||--o{ MOVIMENTACOES : registra
  MOVIMENTACOES ||--o{ MOVIMENTACAO_ALOCACOES : baixa
  PARCELAS ||--o{ MOVIMENTACAO_ALOCACOES : ""
  MOVIMENTACOES |o--o| MOVIMENTACOES : "estorno / par"
  CONTAS_FINANCEIRAS ||--o{ EXTRATO_LINHAS : importa
  CONCILIACOES ||--|{ CONCILIACAO_ITENS : liga
  EXTRATO_LINHAS ||--o{ CONCILIACAO_ITENS : ""
  MOVIMENTACOES ||--o{ CONCILIACAO_ITENS : ""
  TITULOS ||--o{ SOLICITACOES_APROVACAO : passa
  SOLICITACOES_APROVACAO ||--o{ APROVACAO_DECISOES : registra
  RECORRENCIAS ||--o{ TITULOS : gera
  OPERACOES_INTRAGRUPO ||--|{ MOVIMENTACOES : espelha
```

---

## 5. Multiempresa, grupos e RLS

### 5.1 Contextos de banco

| Método | Define | Uso |
| --- | --- | --- |
| `comTenant(ator)` | `app.org_id`, `app.usuario_id` | Tudo que é de uma empresa (padrão) |
| `comUsuario(usuarioId)` | só `app.usuario_id` | Login, troca de organização |
| `comGrupo(ator)` | `app.grupo_id`, `app.usuario_id`, `app.somente_leitura = on` | **Consolidados** (só SELECT). O service ainda filtra pelas empresas do grupo |
| `comIntragrupo(ator, {origem, destino})` | `app.org_id = origem`, `app.org_contraparte = destino`, `app.grupo_id` | Operação intragrupo: grava nas duas empresas na **mesma transação** |
| `comAdmin(admin)` | `app.admin = on` | Plataforma (com auditoria) |
| `comSuporte(admin, auditar, ler)` | `app.admin = on`, `app.usuario_id`, `app.somente_leitura = on`; depois da auditoria, `SET TRANSACTION READ ONLY` | Suporte da plataforma (S2.9, D42): leitura de dados de uma empresa com acesso excepcional auditado (§5.7) |
| `comSistema()` | `app.sistema = on` | Worker (outbox, jobs, provedores) |

### 5.2 Políticas
- **Padrão** (todas as tabelas de tenant): `organizacao_id = app_org() OR app_admin() OR app_sistema()`.
- **Leitura consolidada** (títulos, parcelas, rateios, movimentações, contas, categorias, linhas da DRE, operações intragrupo): `OR (app_grupo() IS NOT NULL AND organizacao_id IN (SELECT id FROM organizacoes WHERE grupo_id = app_grupo()) AND app_usuario_no_grupo())`. `app_usuario_no_grupo()` é `SECURITY DEFINER` e confere `grupo_usuarios` ativo — o grupo nunca vem do cliente.
- **Escrita intragrupo** (`movimentacoes`, `titulos`, `parcelas`, `titulo_rateios`, `operacoes_intragrupo`): `INSERT` permitido em `app_org_contraparte()` **só** se as duas empresas forem do mesmo grupo (`app_mesmo_grupo(app_org(), app_org_contraparte())`). Nenhum `UPDATE` cruzado.
- `comGrupo` com `app.somente_leitura = on` → políticas de `INSERT/UPDATE` recusam tudo.
- **Segredos dos provedores:** `FORCE ROW LEVEL SECURITY`, só `app_sistema()`.
- `auditoria_logs`: leem a empresa dona, o admin e o sistema. INSERT só com `organizacao_id` da própria empresa (ou NULL, ex.: login, troca de organização) e `usuario_id` do próprio usuário (ou NULL), salvo admin/sistema (o sistema grava em nome de qualquer usuário). Aceita gravação com `app_somente_leitura()`. Sem alteração (trigger + GRANT).
- `eventos_outbox`: INSERT só da própria empresa (ou sistema/admin) e nunca com `app_somente_leitura()`; só o sistema lê, atualiza e apaga (§2.3).
- A gravação na empresa contraparte (`app_org_contraparte()`) nessas duas tabelas entra na migration 11 (S9.1).

### 5.3 Defesa em camadas
1. Middleware `contexto-org` / `contexto-grupo` resolve a empresa ou o grupo **da sessão**, validados contra `organizacao_usuarios` / `grupo_usuarios` a cada requisição.
2. `exigir('<permissao>')` e `exigirModulo('<modulo>')`.
3. Service filtra por empresa/grupo e confere o escopo do recurso.
4. RLS devolve zero linhas se algo acima falhar. Recurso de outra empresa responde **404** (não revela existência).

### 5.4 Identidade (migrations `identidade`, `identidade_protecoes` e `identidade_convite`, S1.1)

Todas as tabelas de identidade têm RLS (sem `FORCE`, como na fundação) e toda política lista `app_admin()` e `app_sistema()` explicitamente. GRANTs para `zflow_app`: SELECT e INSERT, UPDATE só nas colunas que mudam; **DELETE só em `sessoes` e `tokens_senha`**, e a política restringe ao sistema apagando o que já encerrou (limpeza).

**Políticas (resumo)**

| Tabela | Lê | Cria | Altera |
| --- | --- | --- | --- |
| `usuarios` | o próprio; colegas com vínculo **não convidado** na empresa ativa; admin; sistema | fora de admin/sistema, só usuário "zerado" (ativo, sem e-mail verificado, login, falha nem bloqueio): o próprio id (autocadastro; a política aceita a senha que ele define, mas desde a S2.5 a aplicação grava a inutilizável `'!'` e a senha só nasce na confirmação, D38 c) ou a empresa ativa (convite, só com a senha inutilizável `'!'`); admin; sistema. `admin_plataforma = true` só pelo sistema | o próprio, admin, sistema |
| `sessoes` | o dono; a empresa ativa da sessão; admin; sistema | o dono (ou sistema), com empresa ativa só se o usuário tem vínculo **ativo** nela | o dono; a empresa ativa (só para revogar); admin; sistema. Empresa ativa nova exige vínculo ativo |
| `tokens_senha` | o próprio usuário; a empresa do convite; admin; sistema | idem | idem |
| `grupos_economicos` | quem tem vínculo **ativo** no grupo (RN-16: ser usuário de empresa do grupo não basta); admin; sistema | admin, sistema | admin, sistema |
| `organizacoes` | a empresa ativa; empresas com vínculo do usuário **não suspenso**; empresas dos grupos **ativos** em que ele é gestor ativo; admin; sistema | admin; sistema; autocadastro em `comTenant` com o id novo, só `pendente`, `auto`, sem grupo e sem aprovação | a própria empresa (colunas protegidas pelo trigger), admin, sistema; nunca em `app_somente_leitura()` |
| `organizacao_usuarios` | a empresa ativa; o próprio usuário; admin; sistema | a empresa ativa, admin, sistema; nunca em somente leitura | idem |
| `grupo_usuarios` | o próprio usuário; o gestor ativo, no grupo do contexto (`comGrupo`); admin; sistema | admin, sistema | admin, sistema |

**Funções** (`SECURITY DEFINER`, `search_path` fixo com `pg_temp` por último; `EXECUTE` revogado de `PUBLIC` e concedido só a `zflow_app`):

| Função | Devolve |
| --- | --- |
| `app_usuario_no_grupo()` | O usuário do contexto tem vínculo ativo com o grupo do contexto, e o grupo está ativo. Sem contexto, `false` |
| `app_mesmo_grupo(a, b)` | `a` e `b` são empresas **diferentes**, ambas `ativa`, do mesmo grupo ativo (escrita intragrupo, migration 11) |
| `auth_usuario_por_email(email)` | `id`, `senha_hash`, `ativo`, `falhas_login`, `bloqueado_ate` (login, esqueci a senha, convite) |
| `auth_sessao_por_token(token_hash)` | `id`, `usuario_id`, `organizacao_ativa_id`, `expira_em`, `ultimo_uso_em`, só de sessão aberta, válida e de usuário ativo (usuário desativado perde a sessão na hora) |
| `auth_token_senha_por_hash(token_hash)` | `id`, `usuario_id`, `organizacao_id`, `finalidade`, `expira_em`, só de token não usado, válido e de usuário ativo. O consumo (`UPDATE usado_em ... WHERE usado_em IS NULL`) é na aplicação |
| `equipe_emails_convidados(vinculos uuid[])` | Migration `equipe_convidados` (S1.7). `vinculo_id` e `email` **só** dos vínculos pedidos que estão `convidado` na empresa do contexto (`app_org()`); sem empresa no contexto ou lista vazia, nada. Existe porque a política "ler" de `usuarios` esconde o convidado da empresa; não devolve nome nem outro dado que revele se a conta já existia |

**Triggers de proteção** (recusam com SQLSTATE `42501`; todos com `search_path` fixo; os de `organizacao_usuarios` e `usuarios` são `SECURITY DEFINER`, para ler `organizacoes`, vínculos e `tokens_senha` sem depender do RLS do contexto):

- `organizacoes`: `status`, `grupo_id`, `documento`, `origem_cadastro`, `aprovado_por` e `aprovado_em` só mudam com `app_admin()` ou `app_sistema()`.
- `organizacao_usuarios`: fora de admin/sistema, vínculo novo nasce `convidado`. O vínculo não convidado do próprio usuário do contexto só é aceito no autocadastro: empresa `pendente` com origem `auto` e sem nenhum outro vínculo. Só o próprio convidado tira o vínculo de `convidado` (aceite), e ninguém volta um vínculo para `convidado`. O próprio usuário não muda papel nem permissões, e de status só faz o aceite (`convidado` → `ativo`); o admin da empresa segue suspendendo, reativando e mudando o papel dos outros membros.
- `sessoes`: sessão revogada não muda mais (para ninguém); quem não é o dono só preenche `revogada_em`.
- `tokens_senha`: token usado não muda mais (para ninguém).
- `usuarios` (fora de admin/sistema): `ativo` não muda; trocar o `email` zera `email_verificado_em`; `email_verificado_em` só passa de nulo a preenchido, com o mesmo e-mail, se **a mesma transação** consumiu um token do usuário (`verificar_email`, `convite` ou `redefinir_senha`; a regra compara o `xmin` da linha do token com a transação atual, então o consumo e a marcação não podem estar separados por savepoint). Qualquer outra mudança dessa coluna é recusada.

**Efeito prático:** correção manual no banco, o seed local (S1.8) e o comando `plataforma:admin` escrevem com `comSistema` (o admin da plataforma só nasce assim).

**Caminho de banco de cada operação de autenticação**

| Operação | Caminho |
| --- | --- |
| Login | `auth_usuario_por_email` (sem contexto) → `senha_hash` com o marcador `'!'` é recusado como credencial inválida **sem conferir o hash real**: roda o Argon2 fictício, para o tempo ser o mesmo de uma senha errada (§6) → confere senha, bloqueio e `ativo` na aplicação → `comUsuario` grava a sessão e lê os vínculos |
| Autenticar a requisição | sha256 do cookie `sid` → `auth_sessao_por_token` |
| Esqueci a senha (S1.4) | Uma transação só, sem contexto de usuário (`comUsuario(null)`): `auth_usuario_por_email` → se o usuário está ativo, grava no outbox o evento `auth.redefinicao_solicitada` (sem empresa; o payload leva **só o `usuarioId`**, nunca o token). A resposta é a mesma exista o e-mail ou não. O token **não** nasce aqui (D29) |
| Emitir o link de redefinição (worker, S1.4) | Job `auth.enviar-email` (§10) → `comUsuario` do próprio usuário: lê e-mail e `ativo`, confere o ritmo (`PoliticaDeTokenSenha`: link pendente com menos de 2 min ou 5 na última hora → não emite), anula os links pendentes da mesma finalidade e grava o novo token com `createMany` (só o sha256). O token em claro vai só para o e-mail |
| Redefinir senha (S1.4) | `auth_token_senha_por_hash` (sem contexto) → `comUsuario` do dono do token, numa transação, sem savepoint: consome o token, troca a senha (zera `falhas_login` e `bloqueado_ate`, D28; marca o e-mail como verificado), anula os outros links de redefinição, revoga todas as sessões e audita `auth.redefinir_senha` |
| Convite (S1.7, D32) | Uma transação em `comTenant` da empresa: trava a linha da empresa (`FOR NO KEY UPDATE`; os convites da empresa entram em fila e a contagem do ritmo não corre) → `auth_usuario_por_email`; sem conta, cria o usuário "zerado" com a senha inutilizável `'!'` → sem vínculo, cria o `convidado`; vínculo `convidado`, atualiza papel e permissões (reenvio); `ativo`/`suspenso`, 409 `membro_existente` → teto de concessão e ritmo (contado pela auditoria `equipe.convidar`/`equipe.reenviar_convite`) → auditoria → se a conta está ativa, outbox `equipe.convite_enviado` (payload só `{ usuarioId, organizacaoId }`). O token segue a D29: nasce no worker, em `comUsuario`, só com o sha256 gravado (substitui o `createMany` na transação da API previsto antes) |
| Emitir o link de convite (worker, S1.7) | Job `auth.enviar-email` tipo `convite` (§10) → `comUsuario` do convidado: lê e-mail e `ativo`; lê o convite pendente (vínculo `convidado` em empresa `ativa`, com o nome fantasia); confere o teto de 10 links de convite em 24 h para o usuário, somando todas as empresas → anula os links de convite pendentes da mesma empresa e grava o novo. Conta inativa, convite não pendente ou teto atingido: conclui sem enviar |
| Listar a equipe (S1.7) | `comTenant`: os vínculos pelo RLS normal; o e-mail dos `convidado` vem de `equipe_emails_convidados` |
| Suspender membro (S1.7) | `comTenant`: trava os admins ativos (ordem de id) e o vínculo → `UPDATE ... WHERE status = 'ativo' AND versao = :lida` → revoga as sessões abertas do usuário cuja empresa ativa é esta (a política de `sessoes` deixa a empresa ativa só preencher `revogada_em`) → auditoria `equipe.suspender` |
| Aceitar convite, conta nova (S1.4) | `auth_token_senha_por_hash` → `comUsuario` confere se a senha ainda é a inutilizável `'!'` (senão 422 `convite_exige_login`) → `comTenant` com a empresa do token (`organizacao_id`) e o próprio convidado, numa transação, sem savepoint: consome o token, define a senha **só** se o `senha_hash` atual tem o marcador `'!'` (marca o e-mail como verificado), ativa o vínculo (só o próprio convidado, só em empresa `ativa`, D29) e audita `auth.aceitar_convite` |
| Aceitar convite logado (S1.4) | `auth_token_senha_por_hash` → o token precisa ser do usuário da sessão → `comTenant` com a empresa do token, numa transação: consome o token, marca o e-mail como verificado (se ainda não estava), ativa o vínculo e audita `auth.aceitar_convite`. A senha não muda |
| Autocadastro (S2.5, D38) | Honeypot `site` preenchido: nada. Senão, uma transação `comTenant` com os ids novos (empresa, usuário e vínculo; UUIDv7 gerados na aplicação): `auth_usuario_por_email`; **e-mail com conta** → nada é criado (o aviso vai depois, abaixo) → `INSERT` da empresa `pendente`/`auto` (fuso padrão, sem grupo e sem aprovação) com `ON CONFLICT (documento) WHERE status <> 'rejeitada' DO NOTHING`; **documento já usado** → nada é criado → usuário "zerado" com a senha inutilizável `'!'` (sem `skipDuplicates`: e-mail gravado no meio do caminho sai como 23505 e desfaz tudo) → vínculo próprio `admin_empresa` `ativo` como primeiro e único da empresa → auditoria `cadastro.criado` → outbox `cadastro.verificacao_solicitada` (da empresa nova; payload só `{ usuarioId }`). 23505 (corrida de e-mail ou documento): relê o e-mail sem contexto e escolhe o aviso. Os avisos dos ramos sem criação (`cadastro.conta_existente`, payload `{ usuarioId }`; `cadastro.documento_existente`, payload `{ email }`) vão numa segunda transação, sem empresa (`comUsuario(null)`): a política do outbox só aceita a empresa do contexto. A resposta é sempre 202 |
| Emitir o link de verificação (worker, S2.5) | Job `auth.enviar-email` tipo `verificacao_cadastro` → `comUsuario` do próprio usuário: conta ativa, **ainda sem senha** e com cadastro `auto` `pendente` (o mais recente, `VinculosRepository.obterCadastroPendente`) → anula os links `verificar_email` pendentes e grava o novo (48 h, só o sha256). Sem isso, conclui sem enviar. O tipo `cadastro_conta_existente` faz o mesmo teste e, se não couber a verificação, manda o aviso de conta existente; antes, o teto de 5 avisos por destinatário em 24 h (contado em `eventos_outbox`, `comSistema`) |
| Confirmar o cadastro (S2.5) | `auth_token_senha_por_hash` (finalidade `verificar_email`; senão 422 `token_invalido`) → `comUsuario` do dono do token, numa transação, sem savepoint (o trigger de `usuarios` exige o consumo na mesma transação): consome o token, define a senha **só** se o `senha_hash` ainda tem o marcador `'!'`, marca o e-mail como verificado, anula os outros links `verificar_email`, lê o cadastro `pendente` do usuário (pode não haver), audita `cadastro.confirmado` e publica `cadastro.confirmado` (sem empresa; payload `{ usuarioId, organizacaoId }`, `organizacaoId` nulo sem cadastro pendente) |
| Avisar a plataforma (worker, S2.5) | Job `notificar-plataforma-cadastro` → `comSistema`: a empresa ainda é `pendente`/`auto` (senão nada) → trava de transação (`pg_advisory_xact_lock`) pela chave `cadastro_confirmado` + `organizacaoId` → se já existe notificação dessa empresa, nada → uma linha em `notificacoes` (sem empresa) para cada usuário com `admin_plataforma` e `ativo` |
| `cadastroConfirmado` (plataforma, S2.5) | Calculado na leitura da empresa: origem diferente de `auto`, ou o **primeiro vínculo** da empresa (ordem de criação) é de usuário com `email_verificado_em` preenchido. O e-mail só fica verificado consumindo um link no banco (trigger de `usuarios`) |

### 5.5 Plataforma, planos e assinaturas (migrations `plataforma_planos` e `plataforma_planos_protecoes`, S2.1)

Mesmo padrão da §5.4: RLS sem `FORCE`, toda política lista `app_admin()` e `app_sistema()`, GRANTs explícitos para `zflow_app` com UPDATE só nas colunas que mudam e **sem DELETE** (salvo `plano_modulos`). Titular, criador e chave do arquivo nunca mudam.

**Políticas (resumo)**

| Tabela | Lê | Cria | Altera |
| --- | --- | --- | --- |
| `planos`, `plano_modulos` | qualquer contexto autenticado (usuário ou empresa); admin; sistema | admin, sistema | admin, sistema (`plano_modulos`: só INSERT e DELETE) |
| `assinaturas_plataforma` | a empresa do contexto: a própria e a do **grupo ativo** dela (`(SELECT app_grupo_da_org())`, avaliada uma vez por consulta); o gestor ativo, as do grupo do contexto (`comGrupo`); admin; sistema | admin, sistema | admin, sistema |
| `faturas_plataforma` | a empresa do contexto, só as **próprias**; as do grupo, só o gestor ativo do grupo do contexto (a empresa membro não vê a fatura do grupo); admin; sistema | admin, sistema | admin, sistema |
| `notificacoes` | o destinatário: as sem empresa e as da empresa do contexto (as de outra empresa do mesmo usuário ficam de fora); admin; sistema | só o sistema (worker, via outbox) | o destinatário (só `lida_em`, GRANT por coluna), admin, sistema |
| `arquivos` | a empresa dona; admin; sistema | a própria empresa, o admin (a NF da fatura vai para a empresa cobrada) e o sistema; `enviado_por` = usuário do contexto (nulo ou outro usuário só pelo sistema); nunca em somente leitura | a empresa dona, admin, sistema (só `sha256` e `confirmado_em`); nunca em somente leitura |

**Funções** (`search_path` fixo; `EXECUTE` revogado de `PUBLIC` e concedido só a `zflow_app`):

| Função | Devolve |
| --- | --- |
| `modulos_do_catalogo()` | Os 13 códigos de módulo (D33). `IMMUTABLE`, usada nos CHECKs de `plano_modulos.modulo` e `assinaturas_plataforma.modulos_extra`. Mudar a lista é migration nova; remover um código não revalida as linhas antigas (limpe os dados antes) |
| `app_grupo_da_org()` | `SECURITY DEFINER`. O grupo **ativo** da empresa do contexto (`app_org()`), para a empresa membro ler a assinatura do grupo. É `SECURITY DEFINER` porque `grupos_economicos` só é visível ao gestor. Sem `app_org()` ou com grupo inativo, nula (falha fechado) |

**Triggers e constraints de proteção** (valem para todos, inclusive admin, sistema e dono do schema; regra de estado recusa com SQLSTATE `42501`):

- **Fatura terminal** (`faturas_plataforma_proteger`, `SECURITY DEFINER`): `paga` e `cancelada` são terminais, o `status` não muda mais. Nelas ficam congelados titular, `competencia`, `total`, `itens`, `vencimento`, `paga_em`, `cancelada_em` e `motivo_cancelamento`. Corrigir fatura terminal é cancelar e emitir outra, nunca reescrever. Os CHECKs `paga_ck` e `cancelada_ck` valem nos dois sentidos (`paga_em` preenchido **se e só se** `paga`; `cancelada_em` **se e só se** `cancelada`).
- **NF da fatura:** na `emitida` ou `vencida`, a NF pode ser registrada e corrigida; na `paga`, pode ser **registrada uma vez** (a nota costuma sair depois do pagamento; `nf_numero` nulo → preenchido, com os demais `nf_*`) e depois não muda; na `cancelada`, qualquer mudança de NF é recusada.
- **Arquivo da NF** (PDF e XML): pertence à empresa titular da fatura. Na fatura de empresa, pela FK composta `(organizacao_id, nf_*_arquivo_id)` → `arquivos (organizacao_id, id)`; na fatura de grupo, pelo trigger, que confere a empresa titular do grupo (`grupos_economicos.titular_organizacao_id`). Fora disso, SQLSTATE `23503`.
- **Arquivo** (`arquivos_proteger`): `sha256` e `confirmado_em` só passam de NULL para um valor; regravar é recusado.
- **Notificação** (`notificacoes_proteger`): `lida_em` só passa de NULL para um instante que já passou (`≤ clock_timestamp()`), e não volta nem muda. O repository grava `lida_em = now()` no próprio SQL, só quando ainda é nulo (S2.8, D41 b).
- **Arquivo enviado:** `enviado_por` é o usuário do contexto (política de INSERT, acima).

Testes: `src/infra/db/__tests__/plataforma-planos.int.test.ts`.

### 5.6 Segundo fator (migration `segundo_fator`, S2.4a)

Migration `20261215114114_segundo_fator` (D36). Cria `usuarios_segundo_fator` e a coluna `sessoes.segundo_fator_em` (§4.2) e troca o trigger `sessoes_proteger` por `CREATE OR REPLACE` (mesmo nome, sem janela sem proteção). O rollback está no cabeçalho da migration.

**Política de `usuarios_segundo_fator`** (RLS sem `FORCE`, como nas anteriores): ler, criar e alterar só com `usuario_id = app_usuario()` ou `app_sistema()`. Nem colega, nem empresa, nem `app_admin()` sem ser o próprio. **Sem política nem GRANT de DELETE.** GRANTs para `zflow_app`: SELECT e INSERT; UPDATE só em `segredo_cifrado`, `ativado_em`, `ultimo_passo`, `codigos_recuperacao_hash`, `versao` e `updated_at` (`usuario_id` e `created_at` nunca mudam). Em `sessoes`, `segundo_fator_em` entra no UPDATE por coluna.

**Triggers de proteção** (SQLSTATE `42501`; valem também para o dono do schema):

- `usuarios_segundo_fator_proteger`:
  - `ultimo_passo` só cresce, para todos (o passo é do relógio, não do segredo): voltar a nulo ou a um passo menor é recusado.
  - Fora do sistema, o cadastro nasce pendente (`ativado_em` nulo), e `ativado_em` só passa de nulo para um valor.
  - Fora do sistema, o segredo só muda com o cadastro pendente.
  - O sistema (o reset pelo operador, §6) pode trocar o segredo e zerar `ativado_em`.
- `sessoes_proteger` (versão nova): mantém as regras da §5.4 e acrescenta: `segundo_fator_em` só passa de nulo para um valor (para todos), e só o dono da sessão ou o sistema o preenche (o admin não marca a sessão de outro como confirmada).

**CHECKs:** segredo só no formato cifrado `v1:<iv>:<tag>:<dado>`; `ultimo_passo` nulo ou ≥ 0; códigos nunca nulos, sem elemento nulo e só hex minúsculo de 64 caracteres.

**Caminho de banco**

| Operação | Caminho |
| --- | --- |
| Rotas `/auth/segundo-fator/*` | `comUsuario` do próprio usuário. Nas escritas, a linha é travada (`SELECT ... FOR UPDATE`) antes de conferir o código |
| `exigirSegundoFator` | `comUsuario`: lê o cadastro (`ativado_em`) e a marca da sessão atual (`segundo_fator_em`, sessão não revogada), a cada requisição, sem cache |
| Aceitar um TOTP | `UPDATE ... SET ultimo_passo = :passo WHERE ativado_em IS NOT NULL AND (ultimo_passo IS NULL OR ultimo_passo < :passo)`: duas requisições com o mesmo código não passam juntas |
| Usar um código de recuperação | `UPDATE ... SET codigos_recuperacao_hash = array_remove(...) WHERE :hash = ANY(codigos_recuperacao_hash)`: o código sai da lista na mesma instrução |
| Reset (`plataforma:resetar-2fa`) | Uma transação `comSistema`: segredo novo cifrado (a coluna não aceita nulo), `ativado_em` nulo, códigos vazios, `ultimo_passo` mantido; revoga todas as sessões do usuário; auditoria |

Testes: `src/infra/db/__tests__/segundo-fator.int.test.ts`.

### 5.7 Suporte da plataforma (`Banco.comSuporte`, S2.9)

Sem migration. O suporte lê dados de uma empresa numa **única transação** (`src/infra/db/banco.ts`, D42 b):

1. contexto `{ admin: true, somenteLeitura: true }` em nome do usuário do admin;
2. `auditar(tx)`: o service confere a empresa (inexistente → 404, nada gravado) e grava a auditoria com `acesso_excepcional = true`. A política `gravar` de `auditoria_logs` aceita o admin e não olha o `somente_leitura`;
3. `SET TRANSACTION READ ONLY`: dali em diante o Postgres recusa qualquer escrita (SQLSTATE `25006`);
4. `ler(tx)`: a consulta, sempre com `WHERE organizacao_id = :organizacaoId` explícito, porque o admin passa pela RLS.

- **Lacuna das políticas de admin.** Várias políticas aceitam `app_admin()` sem `NOT app_somente_leitura()` (`usuarios`, `sessoes`, `planos`, `assinaturas_plataforma`...). O `somente_leitura` sozinho não impede a escrita do admin; o READ ONLY do passo 3 é a garantia. Acrescentar `NOT app_somente_leitura()` nessas políticas fica para uma migration futura ("Ficou para depois" da S2 no `docs/03`).
- **Atomicidade.** Se a leitura falhar, a auditoria também é desfeita (não houve acesso). Se a auditoria falhar, a leitura nem roda.

Testes: `src/infra/db/__tests__/banco-suporte.int.test.ts` e `src/modules/plataforma/__tests__/suporte.int.test.ts`.

### 5.8 Cadastros (migrations `cadastros`, S3.1, e `contas_financeiras`, S3.6)

Migration `20261216131318_cadastros` (D43). Cria `modelo_linhas_dre`, `modelo_categorias`, `linhas_dre`, `categorias`, `centros_custo` e `pessoas` (colunas e CHECKs na §4.2). Só cria objetos novos; o rollback está no cabeçalho da migration. Textos obrigatórios não aceitam só espaços (`*_codigo_ck`, `*_nome_ck`); o limite de tamanho fica na API.

**Políticas** (RLS sem `FORCE`; leitura com `app_admin()` e `app_sistema()`; escrita nunca com `app_somente_leitura()`). Situação depois da migration `contas_financeiras` (S3.6, abaixo):

| Tabela | Lê | Cria | Altera | Apaga |
| --- | --- | --- | --- | --- |
| `modelo_linhas_dre`, `modelo_categorias` | admin, sistema (a empresa **não** lê o modelo) | admin, sistema | ninguém (sem política nem GRANT de UPDATE) | admin, sistema (trocar o modelo, S3.2) |
| `linhas_dre`, `categorias` | a empresa do contexto; admin; sistema (a leitura consolidada do grupo, §5.2, entra na migration 11) | a empresa do contexto, admin, sistema | a empresa do contexto, admin, sistema | ninguém (sem política nem GRANT de DELETE; desativar com `ativo = false`) |
| `centros_custo`, `pessoas`, `contas_financeiras` | a empresa do contexto; admin (suporte); sistema | a empresa do contexto, sistema (**sem admin** desde a S3.6, D48 j) | a empresa do contexto, sistema (sem admin) | ninguém (sem política nem GRANT de DELETE) |

**GRANTs para `zflow_app`:** no modelo, SELECT, INSERT e DELETE. Nas tabelas da empresa, SELECT e INSERT, e UPDATE só nas colunas que mudam: `id`, `organizacao_id` e `created_at` nunca mudam, e o `tipo` da linha da DRE também não (soma × subtotal muda o que a linha aceita).

**Gatilhos de hierarquia** (`AFTER ROW`, `SECURITY DEFINER` com `search_path` fixo; valem para todos, inclusive admin, sistema e dono do schema). Recusam com SQLSTATE **`23514`** (`check_violation`) e o nome da regra em `CONSTRAINT`, para a aplicação traduzir. Por rodarem no fim do comando, pegam também o ciclo criado num único `UPDATE` de várias linhas. `EXECUTE` das funções revogado de `PUBLIC`.

| Gatilho (função) | Dispara em | Constraint na recusa |
| --- | --- | --- |
| `categorias_conferir` | INSERT; UPDATE de `pai_id`, `natureza`, `analitica`, `ativo`, `linha_dre_id` | `categorias_sem_ciclo`; `categorias_pai_sintetico` (pai analítico, ou categoria com filhas virando analítica); `categorias_mesma_natureza` (filha diferente do pai, ou pai diferente das filhas); `categorias_pai_ativo` (filha ativa com pai inativo); `categorias_sem_filha_ativa` (desativar com filha ativa); `categorias_linha_dre_soma` (linha do tipo `subtotal`) |
| `centros_custo_conferir` | INSERT; UPDATE de `pai_id`, `ativo` | `centros_custo_sem_ciclo`; `centros_custo_pai_ativo`; `centros_custo_sem_filho_ativo` |
| `modelo_categorias_conferir` | INSERT; UPDATE de `pai_id`, `natureza`, `analitica`, `linha_dre_id` | `modelo_categorias_sem_ciclo`; `modelo_categorias_pai_sintetico`; `modelo_categorias_mesma_natureza`; `modelo_categorias_linha_dre_soma` |

- `arvore_tem_ciclo(regclass, uuid)` sobe pelos pais; devolve verdadeiro se voltar ao ponto de partida ou passar de 100 níveis (teto contra recursão sem fim, falha fechado). O banco não limita os níveis: "até 3 níveis sugeridos" (`docs/01` §5.5) fica na API.
- **Concorrência:** os gatilhos da empresa pegam `pg_advisory_xact_lock(hashtext('categorias'|'centros_custo'), hashtext(organizacao_id::text))` antes de conferir e supõem READ COMMITTED. O service que move ou desativa em lote (S3.5/S3.7) pega a **mesma** trava antes do primeiro UPDATE, para não haver impasse entre duas transações de vários comandos.

**Outras constraints que a aplicação traduz:** `23514` dos CHECKs (`categorias_linha_dre_ck`, `pessoas_documento_ck`, `pessoas_papel_ck`, `linhas_dre_sinal_ck`...), `23505` dos únicos (`categorias_codigo_uk`, `centros_custo_codigo_uk`, `linhas_dre_codigo_uk`, `pessoas_documento_uk`; `linhas_dre_ordem_uk` só no COMMIT, por ser adiável) e `23503` das FKs compostas (pai ou linha de outra empresa). O mapeamento para os códigos de erro da API entra nas rotas (S3.4, S3.5, S3.7).

Testes: `src/infra/db/__tests__/cadastros-plano-de-contas.int.test.ts` e `src/infra/db/__tests__/cadastros-pessoas-e-isolamento.int.test.ts` (cenário em `cenario-de-cadastros.ts`).

**Como a S3.5 usa a trava e os erros (D47 c).** Toda escrita do plano da empresa, de categoria **e** de linha da DRE, pega `CategoriasRepository.travarArvore` (a mesma chave `hashtext('categorias')` dos gatilhos e da cópia) como primeiro comando da transação, lê a árvore e as linhas e confere tudo no domínio (`ConferenciaDaCategoria`, 16 regras) antes de gravar; os UPDATEs levam `WHERE versao = <lida>`, sem `FOR UPDATE`. Assim os gatilhos e CHECKs só servem de rede de segurança. **O `23514` não é traduzido:** o Prisma 7 com o adapter-pg não repassa o nome da constraint de um `check_violation`; se algum escapar da conferência (bug), sai 500. O mesmo vale para o `23503`. Os `23505` são traduzidos pelo nome do índice (`restricaoDaUnicidade`, `src/infra/sqlstate/violacao-de-unicidade.ts`): `categorias_codigo_uk` → 409 `categoria_codigo_existente`, `linhas_dre_codigo_uk` → 409 `linha_dre_codigo_existente`, `linhas_dre_ordem_uk` → 409 `linha_dre_ordem_existente`, `categorias_funcao_uk` → 409 `estado_alterado`. A ordem das linhas é conferida com `SET CONSTRAINTS linhas_dre_ordem_uk IMMEDIATE` logo depois de gravar, para o `23505` sair dentro da transação (409) e não no COMMIT (500). O parágrafo acima ("Outras constraints que a aplicação traduz") vale só para os `23505`.

**Migration `20261216141235_modelo_plano_de_contas_inicial` (S3.2, D44).** Acrescenta a coluna `funcao` em `modelo_categorias` e `categorias` (CHECKs e únicos na §4.2) e grava o conteúdo inicial provisório do modelo (12 linhas da DRE, 82 categorias, ids UUIDv7 literais para dar o mesmo resultado em todo banco). **GRANT novo:** `UPDATE (funcao) ON categorias` para `zflow_app` (reatribuição auditada na S3.5). No modelo continua sem UPDATE: o PUT apaga e insere. Os gatilhos não conferem a função (a coerência função × natureza fica no domínio). Rollback no cabeçalho da migration. Teste: `src/infra/db/__tests__/modelo-plano-de-contas-inicial.int.test.ts`.

**Trava do modelo.** `pg_advisory_xact_lock(hashtext('modelo_plano_de_contas'), 0)` (constante `TRAVA_DO_MODELO` em `src/modules/plano-de-contas/repositories/modelo.repository.ts`): a troca (S3.2) pega a exclusiva; a cópia para a empresa (S3.3, D45 c) pega a compartilhada com a mesma chave, depois da trava da árvore da empresa (`pg_advisory_xact_lock(hashtext('categorias'), hashtext(organizacao_id::text))`), e lê o modelo num único SQL. Várias cópias correm juntas; a troca espera as cópias em andamento, e a cópia espera a troca.

**Migration `20261216211932_contas_financeiras` (S3.6, D48; migration 05).** Três partes, numa transação só (rollback no cabeçalho do SQL):

1. **`contas_financeiras`** (colunas, CHECKs e índices na §4.2). RLS sem `FORCE`: `ler` (SELECT) com `organizacao_id = app_org() OR app_admin() OR app_sistema()`; `gravar` (INSERT) e `alterar` (UPDATE) com `(organizacao_id = app_org() OR app_sistema()) AND NOT app_somente_leitura()` — o admin da plataforma lê para suporte, mas não grava conta da empresa. **GRANT:** SELECT e INSERT; UPDATE só em `tipo`, `nome`, `banco_codigo`, `agencia`, `conta`, `saldo_inicial`, `data_saldo_inicial`, `saldo_atual`, `ativo`, `versao`, `updated_at` (`id`, `organizacao_id` e `created_at` nunca). Sem DELETE. O GRANT de UPDATE em `saldo_atual` aceita qualquer valor: hoje só o `ContasRepository.atualizar` o muda, e sempre pelo delta do saldo inicial (`saldo_atual + (novo − antigo)`); a proteção por gatilho fica para avaliar na S6.2 (`docs/03` S3.6). A leitura consolidada do grupo entra na migration 11.
2. **Menor privilégio em `pessoas` e `centros_custo`:** as políticas `gravar` e `alterar` foram recriadas sem `app_admin()` (a `ler` não mudou). A plataforma continua lendo para suporte (§5.7).
3. **`pessoas_dados_bancarios_ck`** passou a exigir o formato exato do `CifradorAesGcm` (`v1:` + IV de 16 caracteres + tag de 22 + dado não vazio, tudo base64url sem `=`), criado `NOT VALID` e validado em seguida. Texto fora do formato derruba a migration inteira (sem efeito parcial).

Os CHECKs de nome (`btrim(nome::text) <> ''`, como os da S3.1) aceitam no banco um nome feito só de tab ou quebra de linha; a API recusa antes (`textoDeCadastro`). A concorrência das escritas é pela trava da linha (`SELECT ... FOR UPDATE` no PATCH, desativar e ativar) e pela `versao`; a criação não trava (os índices únicos dão o 409). O `23505` dos índices `contas_financeiras_nome_uk` e `contas_financeiras_bancaria_uk` vira 409 pelo nome (`conflitos-da-conta.ts`, via `restricaoDaUnicidade`). Testes: `src/infra/db/__tests__/contas-financeiras.int.test.ts` (CHECKs, valores nos limites, únicos com `citext`, RLS entre empresas, admin que lê e não grava, somente leitura, DELETE recusado, GRANTs) e `cadastros-pessoas-e-isolamento.int.test.ts` (formato novo do cifrado; admin não grava pessoas nem centros de custo).

### 5.9 Títulos (migrations `titulos` e `titulos_protecoes`, S4.2)

Migration `20261217014252_titulos` (06) cria `titulos`, `parcelas` e `titulo_rateios` (colunas, CHECKs e índices na §4.2). A complementar `20261217021007_titulos_protecoes` (D51) acrescenta os gatilhos, troca o único do número da parcela pela exclusion constraint e abre o DELETE restrito do rateio. Só objetos novos, tabelas vazias, sem backfill; o rollback está no cabeçalho de cada SQL.

**Políticas** (RLS sem `FORCE`; leitura com `app_admin()` e `app_sistema()`; escrita nunca com `app_somente_leitura()`; o admin da plataforma só lê):

| Tabela | Lê | Cria | Altera | Apaga |
| --- | --- | --- | --- | --- |
| `titulos` | a empresa do contexto; admin (suporte); sistema | a empresa do contexto, só com `criado_por = app_usuario()`; o sistema, com qualquer criador (recorrência, intragrupo, provedor; RN-08, D51 d) | a empresa do contexto, sistema | ninguém (sem política nem GRANT de DELETE; RN-05: cancelar) |
| `parcelas` | idem | a empresa do contexto, sistema | a empresa do contexto, sistema | ninguém (a parcela que sai da edição é cancelada, D51 b) |
| `titulo_rateios` | idem | a empresa do contexto, sistema | a empresa do contexto, sistema | a empresa do contexto e o sistema (política `apagar`), só enquanto o título aceita edição (gatilho abaixo). Fora da política, o DELETE não acha a linha (0 linhas) |

A leitura consolidada do grupo e a escrita na empresa contraparte (§5.2) entram na migration 11 (S9.1); a política de INSERT intragrupo de `titulos` precisa manter `criado_por = app_usuario() OR app_sistema()`.

**GRANTs para `zflow_app`:** SELECT e INSERT nas três; DELETE só em `titulo_rateios`. UPDATE só nas colunas que mudam: `id`, `organizacao_id` e `created_at` nunca; no título, também `tipo` (pagar não vira receber) e `criado_por`; na parcela e no rateio, também `titulo_id`.

**Função e gatilhos** (`SECURITY DEFINER`, `search_path = pg_catalog, public, pg_temp`; `BEFORE ROW`; valem para todos, inclusive sistema e dono do schema; `EXECUTE` revogado de `PUBLIC` e **não** concedido a `zflow_app`: só os gatilhos chamam). Recusa de regra: SQLSTATE **`42501`**.

| Objeto | Dispara em | Recusa (42501) |
| --- | --- | --- |
| `titulo_aceita_edicao(org, titulo)` | (função, `STABLE`) | Devolve verdadeiro se o título está em `aguardando_aprovacao`, `aberto` ou `rejeitado` **e** nenhuma parcela tem `valor_baixado > 0`. Lê sem o RLS; o resultado é só sim ou não |
| `titulos_proteger` | INSERT, UPDATE | Título que não nasce `aberto` ou `aguardando_aprovacao`, ou nasce com `aprovado_em`; qualquer UPDATE de título `cancelado` (RN-05: o cancelado é final, nem para reabrir) |
| `parcelas_proteger` | INSERT, UPDATE | Parcela que não nasce `aberta` com `valor_baixado = 0`; parcela nova em título que não aceita edição (cancelado, liquidado ou com baixa; em `rejeitado` é aceita); qualquer UPDATE de parcela `cancelada` |
| `titulo_rateios_proteger` | INSERT, UPDATE, DELETE | Qualquer escrita no rateio de título que não aceita edição (no UPDATE, o título de antes e o de depois) |

**Número da parcela.** `parcelas_numero_ativo_ex` `EXCLUDE USING btree (organizacao_id WITH =, titulo_id WITH =, numero WITH =) WHERE (status <> 'cancelada') DEFERRABLE INITIALLY DEFERRED`: o número é único só entre as parcelas não canceladas, conferido no COMMIT (a S4.5 cancela a que sai e renumera as ativas 1..n sem número provisório). Violação: SQLSTATE **`23P01`** (`exclusion_violation`) no COMMIT. Exclusion constraint porque o índice único parcial não pode ser adiável; por ser adiável, não serve de alvo de `ON CONFLICT`. A tradução do `23P01` (ou `SET CONSTRAINTS ... IMMEDIATE`, como na S3.5) fica para a S4.5.

**Constraints e SQLSTATE que a aplicação vai traduzir:**

| SQLSTATE | Origem | Uso |
| --- | --- | --- |
| `23505` | `titulos_linha_digitavel_uk` | 409 `linha_digitavel_duplicada` (RN-07a, S4.3), pelo nome do índice (`restricaoDaUnicidade`) |
| `23505` | `titulo_rateios_destino_uk` | Rede de segurança: o domínio recusa antes (422 `rateio_linha_repetida`, D50 b) |
| `23P01` | `parcelas_numero_ativo_ex` | No COMMIT; a S4.5 renumera antes de gravar |
| `23514` | CHECKs `titulos_*_ck`, `parcelas_*_ck` (inclusive `parcelas_situacao_ck` e `titulos_aprovado_em_ck`), `titulo_rateios_*_ck` | Rede de segurança: o domínio e o service conferem antes; o adapter-pg não repassa o nome do CHECK (§5.8), então escapa como 500 |
| `23503` | FKs compostas | Pessoa, título, categoria, centro ou conta prevista de outra empresa; o service confere antes (404 ou 422) |
| `42501` | gatilhos acima | Estado inicial, cancelado final, edição de rateio ou parcela fora da hora. O service recusa antes com o erro de regra (ex.: 422 `titulo_com_baixas`, S4.7) |

**Ordem das travas** (S4.5 e S6, D51 g): título `SELECT ... FOR NO KEY UPDATE` + conferência da `versao`, depois as parcelas `FOR UPDATE ORDER BY id`. O gatilho só lê; a corrida entre editar e baixar é resolvida pelo service.

**Transições** (§8): `titulos` (colunas extras `aprovado_em` e `cancelado_motivo`) e `parcelas` (`valor_baixado`) estão em `TABELAS_COM_ESTADO`; o `ExecutorDeTransicao` grava o status e a coluna extra num único UPDATE, e os CHECKs `parcelas_situacao_ck`, `titulos_aprovado_em_ck` e `titulos_cancelado_motivo_ck` recusam status sem a coluna coerente.

Testes: `src/infra/db/__tests__/titulos.int.test.ts` (CHECKs com valores exatos, proteções, edição 3 → 2 → 3 parcelas na mesma transação, rateio só enquanto o título aceita edição, RN-07a, FKs compostas, RLS e GRANTs; cenário em `cenario-de-titulos.ts`) e `src/infra/transicoes/__tests__/transicoes-de-titulos.int.test.ts` (executor contra as tabelas reais: `valor_baixado` com o status, trava otimista, RLS, `aprovado_em`, cancelado final, lista fechada de colunas).

---

## 6. Autenticação e autorização

**Autenticação:** igual ao painel do ZGo — cookie `sid` opaco (`HttpOnly`, `Secure`, `SameSite=Lax`), CSRF double submit, Argon2id, bloqueio após 5 falhas, rate limit, redefinição por link de uso único. **2FA (TOTP) obrigatório** para admin da plataforma e recomendado (configurável como obrigatório) para quem tem `titulos.aprovar`, `baixas.registrar` ou `organizacao.gerenciar`. O 2FA do admin da plataforma entrou na S2.4a (D36, abaixo); para os outros papéis, fica para depois (D36 i). As rotas `/plataforma` só são publicadas com a S2.4 inteira pronta e a chave do 2FA cadastrada no Render (`docs/03` S2.3).

**Como ficou a sessão web (S1.3).** Código em `src/modules/auth`, `src/middlewares/{autenticar,csrf,rate-limit,cors,sem-cache}.ts`, `src/infra/seguranca` e `src/domain/autenticacao`. Rotas no §17.

- **Cookies.** Sessão `sid` (token opaco; o banco guarda só o sha256) com `HttpOnly`; CSRF `csrf`, legível pelo painel. Os dois com `SameSite=Lax`, `Path=/` e validade de 7 dias. Em produção (`NODE_ENV=production`) levam `Secure` e o prefixo `__Host-` (`__Host-sid`, `__Host-csrf`): o navegador só aceita com `Secure`, `Path=/` e sem `Domain`, e um subdomínio não os sobrescreve. Fora de produção (desenvolvimento em `http://localhost` e testes) ficam `sid` e `csrf`, sem `Secure`.
- **CSRF (double submit assinado).** O token é o HMAC-SHA256 (base64url) de `'csrf:v1:' + sessaoId` com o `COOKIE_SEGREDO` (`AssinadorCsrf`). Vem no `csrfToken` do login e do `/auth/me` e no cookie `csrf`; toda mutação com sessão manda o header `X-CSRF-Token`. Ausente ou diferente → 403 `csrf_invalido`. A troca de empresa não muda o token. O **login não tem CSRF** (não há sessão antes): fica protegido por aceitar só corpo `application/json` (o navegador exige preflight) e pelo CORS de origem exata.
- **Sessão.** Cai depois de **12 h sem uso** e dura **no máximo 7 dias** desde o login (`PoliticaDeSessao`). O último uso só é gravado **a cada 5 min**, para não fazer um UPDATE por requisição. Revogação e `expira_em` são conferidos no banco (`auth_sessao_por_token`).
- **Login.** Revoga a sessão do cookie `sid` que o navegador já tinha (se ainda válida, de qualquer usuário). A empresa ativa da sessão nova é o **primeiro vínculo ativo** (ordem de criação) em empresa ativa; sem nenhum, `organizacaoAtiva: null`. `modulos` vem sempre `[]` até a S2.2 (catálogo de módulos).
- **Resposta uniforme.** E-mail inexistente, usuário inativo, conta bloqueada, senha inutilizável (`'!'`) e senha errada respondem o mesmo 401 `credenciais_invalidas`. Quando o hash real não é conferido, roda um **Argon2 fictício** (gerado uma vez na montagem), para o tempo não revelar quais e-mails existem.
- **Bloqueio.** Só senha errada de conta apta soma falha; a **5ª falha seguida bloqueia por 15 min** (`PoliticaDeBloqueio`) e zera a contagem. Conta bloqueada responde o mesmo 401, mesmo com a senha certa. A falha é gravada em transação própria, antes do erro. Sem corrida: somar falha, bloquear e registrar sucesso só alteram a linha se a conta **não estiver bloqueada naquele instante** (condição no próprio UPDATE); um bloqueio que chega entre a leitura e o sucesso vira 401 sem sessão. O login certo zera falhas e bloqueio. Risco de bloqueio provocado por terceiros (P-20): resolvido pela D28 (`docs/01` §2), com aviso por e-mail no bloqueio e destrave pela redefinição de senha (abaixo).
- **Rate limit do login.** **30 por IP** e **10 por e-mail** (o e-mail normalizado vira sha256 na chave) a cada **15 min**, além do bloqueio da conta. Estourado → 429 `limite_excedido`. Contagem no Valkey (`StoreDeLimiteRedis`, chaves `zflow:rl:<limitador>:`), compartilhada entre instâncias; sem `REDIS_URL`, na memória do processo (dev e testes). Com o Valkey configurado e fora, o login **fecha**: 503 `limite_indisponivel`.
- **Limite geral.** `LIMITE_REQUISICOES_POR_MINUTO` por cliente: o cookie de sessão (em hash) ou, sem ele, o IP. Um segundo balde, por IP, conta só as respostas 401 (cookie aleatório a cada requisição não abre balde novo). Vale para todas as rotas, inclusive `/saude`; estourado → 429 `limite_excedido`. Com o Valkey fora, **libera**. O IP real atrás de proxy depende de `PROXIES_CONFIAVEIS` (`trust proxy`): P-21.
- **CORS.** Só a origem exata de `WEB_ORIGEM` recebe os cabeçalhos, com credenciais (sem `*` e sem refletir a origem); `Vary: Origin` em toda resposta. Preflight aceita `content-type`, `x-csrf-token` e `idempotency-key`.
- **Cache.** `Cache-Control: no-store` em tudo o que passa por `/api/v1` (sucesso, erro e repetição idempotente).
- **`autenticar` (mínimo da S1.3).** Sem cookie → 401 `nao_autenticado`; sessão inexistente, revogada, vencida ou ociosa → 401 `sessao_invalida`. Se a empresa ativa da sessão não tem mais vínculo ativo (vínculo suspenso ou empresa fora de `ativa`), a **sessão inteira é revogada** e responde 401. Preenche `req.sessao` e `req.solicitante`. O `contextoOrg` (vínculo + `Ator`) e o `exigir(permissao)` entraram na S1.5 (abaixo).
- **Corrida com o RLS (só em `sessoes`).** Se o vínculo é suspenso entre a conferência e a escrita **na sessão**, o RLS de `sessoes` (que exige vínculo `ativo` na empresa ativa) recusa com SQLSTATE `42501`; `convertendoRecusa` troca por erro de domínio, nunca 500: 401 `sessao_invalida` ao tocar a sessão, 401 `credenciais_invalidas` no login e 404 na troca de empresa.
- **Auditoria.** Login, logout e troca de empresa são auditados (§9), sem `organizacao_id` e com `entidade_tipo = 'sessao'`. **Falhas de login não são auditadas** (ficam em `falhas_login`/`bloqueado_ate`).

**Como ficou senha e convite (S1.4).** Código em `src/modules/auth/{controllers/senha.controller,services/senha.service,services/emissor-de-token-senha,repositories/tokens-senha.repository}.ts`, `src/modules/auth/{eventos,jobs,emails}/`, `src/domain/autenticacao/{politica-de-senha,politica-de-token-senha,senhas-comuns}.ts` e `src/infra/email/`. Rotas no §17; caminhos de banco no §5.4; fila de e-mail no §10; decisões D28 e D29 (`docs/01` §2).

- **Senha nova (`PoliticaDeSenha`).** De **8 a 200 caracteres** e fora da lista de senhas comuns (`SENHAS_COMUNS`, comparada em minúsculas). Recusada → 422 `senha_fraca` com `detalhes.motivo` (`curta`, `longa` ou `comum`). Vale na redefinição e no aceite de convite de conta nova; o login só aplica o teto de 200.
- **Link de uso único (`PoliticaDeTokenSenha`).** Token opaco de 32 bytes (43 caracteres base64url); o banco guarda só o sha256. Vale **30 min** na redefinição e **48 h** no convite. Usado uma vez, não serve mais; um link novo anula os pendentes da mesma finalidade (no convite, da mesma empresa). Token fora do formato, inexistente, usado, vencido, de usuário inativo ou de outra finalidade → 422 `token_invalido`. Os links do e-mail apontam para o painel (`WEB_ORIGEM`): `/redefinir-senha?token=` e `/aceitar-convite?token=`.
- **Esqueci a senha.** Responde sempre `{ solicitado: true }`, exista o e-mail ou não. Para usuário ativo, grava o evento `auth.redefinicao_solicitada` no outbox; o link nasce e sai no worker (D29), com ritmo de **um link a cada 2 min e no máximo 5 por hora** por usuário (barrado, nada é enviado). O convidado ainda sem senha (`'!'`) também pode usar (D29 e).
- **Redefinir.** Troca a senha, **zera falhas e bloqueio** (D28), marca o e-mail como verificado, anula os outros links de redefinição e **revoga todas as sessões** do usuário. **Não faz login**: o painel leva a pessoa à tela de login.
- **Aceitar convite.** Conta nova (senha `'!'`): `aceitar-convite` define a senha e ativa o vínculo, sem login. Quem já tem senha recebe 422 `convite_exige_login` e aceita por `aceitar-convite-logado` (sessão + CSRF + `Idempotency-Key`), com o token do próprio usuário da sessão (outro usuário → 422 `token_invalido`); a senha não muda e a empresa ativa da sessão também não (use `trocar-organizacao`). O aceite só vale com vínculo `convidado` em empresa `ativa` (senão 422 `token_invalido`).
- **Aviso de bloqueio (D28).** A 5ª falha seguida, só quando a conta **passa** a bloqueada, grava o evento `auth.conta_bloqueada`; o worker manda ao dono um e-mail com o link de esqueci a senha. A resposta do login segue o mesmo 401.
- **Rate limit.** Esqueci a senha: **30 por IP e 10 por e-mail a cada 15 min** (baldes `esqueci-ip` e `esqueci-email`, separados dos do login). Redefinir e aceitar convite (público): só **por IP**, 30 a cada 15 min (balde `link-senha-ip`; o corpo não tem e-mail). Estourado → 429 `limite_excedido`; com o Valkey configurado e fora, as três **fecham**: 503 `limite_indisponivel`. O aceite logado só tem o limite geral.
- **Envio de e-mail.** `EnviadorDeEmail` (porta) com `SmtpEnviadorDeEmail` (com `SMTP_URL` e `EMAIL_REMETENTE`) e `LogEnviadorDeEmail` sem `SMTP_URL`: o e-mail inteiro, **com o link**, vai para o log, para quem testa abrir o link. Só fora de produção: em produção o `Env` exige `SMTP_URL`. Só o worker envia.

**Como ficou o acesso (S1.5).** Código em `src/middlewares/{contexto-org,exigir,permissao-da-rota}.ts`, `src/shared/http/contexto-de-acesso.ts` e `Ator.noBanco()` (`src/domain/permissoes/ator.ts`). Montagem em `src/composicao/middlewares.ts`.

- **Cadeia de uma rota de empresa:** `autenticar → csrf → contextoOrg | contextoGrupo → exigirModulo(modulo) → exigir(permissao) → idempotencia → handler`. O `exigirModulo` (S2.2) só aparece em rota de módulo que não é sempre ativo (abaixo). A leitura consolidada (S9) usa `contextoGrupo` no lugar do `contextoOrg`.
- **Três transações por requisição de empresa (desde a S2.2).** (1) O `autenticar` lê a sessão (`auth_sessao_por_token`, sem contexto) e, em `comUsuario`, o vínculo ativo na empresa ativa e o vínculo ativo com o grupo (ativo) dessa empresa, se houver; o vínculo vai em `req.vinculoDaSessao`, e o `contextoOrg` monta o `Ator` com ele, sem nova consulta de vínculo. (2) O `contextoOrg`/`contextoGrupo` lê os módulos ativos da empresa em `comTenant` (abaixo). (3) O service abre a dele. Medir esse custo está em `docs/03` S2.2.
- **`contextoOrg`.** O tenant vem sempre da sessão, nunca do corpo nem da URL. Sem empresa ativa → 403 `sem_organizacao_ativa`. Vínculo ausente ou de outra empresa ou usuário (só se o `autenticar` não rodou como devia) → 401 `sessao_invalida` (falha fechada). Põe o `Ator` em `req.ator` e, em `req.solicitante`, a empresa e a origem `'painel'`: a rota nunca escolhe a origem; o worker usa o ator de sistema.
- **`contextoGrupo`** (pronto, usado a partir da S9). Usa o grupo da empresa ativa. Sem vínculo ativo com esse grupo, ou grupo fora de `ativo` → 403 `sem_vinculo_grupo`; sem o módulo `grupos` na empresa ativa → 403 `modulo_inativo` (`detalhes.modulo = 'grupos'`, S2.2); sem `grupo.consolidado.ver` → 403 `sem_permissao` (`detalhes.permissao`). As três conferências são feitas nessa ordem (D34 e). Põe o grupo em `req.grupoId`. Só confere `grupo.consolidado.ver`; a operação intragrupo (`grupo.intragrupo.operar`, RN-16) fica para a S9.
- **`exigir(permissao)`.** Só permissão de empresa: sem ela no `Ator` → 403 `sem_permissao` com `detalhes.permissao` (ex.: `{ "erro": { "codigo": "sem_permissao", "mensagem": "...", "detalhes": { "permissao": "titulos.criar" }, "requestId": "..." } }`). Permissão de grupo (`grupo.*`) faz `exigir` lançar erro já na montagem da rota. Sem `Ator` na requisição (rota sem contexto antes) → 500, nunca passa.
- **Leitura no controller.** `atorDa(req)`, `origemDa(req)` e `grupoDa(req)` (`contexto-de-acesso.ts`); a ausência é erro de programação (500). O service abre a transação com `banco.comTenant(ator.noBanco(), ...)`; `noBanco()` lança para o ator de sistema (que usa `comSistema`) e para ator sem empresa.
- **A autorização vale por requisição.** O `Ator` é montado no início da requisição. O RLS das tabelas de empresa confere só `organizacao_id = app_org()`, não o vínculo; só `sessoes` recusa por vínculo não ativo. Reconferir o vínculo e o papel dentro da transação nas ações de dinheiro é pendência de antes da S5/S7 (`docs/03` S1.5).
- **Rotas de identidade sem contexto de empresa.** `GET /auth/me`, `POST /auth/trocar-organizacao`, `POST /auth/aceitar-convite-logado` e `POST /auth/logout` não usam `contextoOrg`: a sessão pode não ter empresa ativa.
- **Teste do catálogo** (`src/openapi/__tests__/permissoes-das-rotas.test.ts`). Percorre a cadeia de cada rota do Express e compara com o `permissao` do contrato: permissão de empresa exige `exigir` com a mesma permissão; `grupo.consolidado.ver` exige `contextoGrupo`; outra permissão de grupo é recusada até a S9; rota sem `permissao` não pode conferir permissão. Em toda rota, a ordem `contexto → modulo → exigir → idempotencia → handler` (`ORDEM_DOS_PAPEIS`, `registrarPapel`/`papelDoMiddleware`, `permissaoExigidaPor` e, desde a S2.2, `moduloExigidoPor`, `permissao-da-rota.ts`). Rota com `modulo` fora dos sempre ativos precisa ter o `exigirModulo` do mesmo módulo na cadeia.
- **Contrato.** Rota com `permissao` ganha 403 com `sem_organizacao_ativa` e `sem_permissao` em `x-codigos` (com `grupo.consolidado.ver`, também `sem_vinculo_grupo`). Rota com `contextoOrg` e sem `permissao` declara o 403 e `sem_organizacao_ativa` à mão (`src/openapi/README.md`). Desde a S2.2, rota com `modulo` fora dos sempre ativos ganha também `modulo_inativo` no 403 (com ou sem `permissao`); com `contextoGrupo`, `modulo_inativo` entra entre `sem_vinculo_grupo` e `sem_permissao`.

**Como ficaram os módulos (S2.2).** Código em `src/domain/permissoes/{modulos,modulos-ativos,ator}.ts`, `src/domain/assinaturas/{vigencia,resolvedor-de-assinatura}.ts`, `src/middlewares/{exigir-modulo,contexto-org,permissao-da-rota}.ts`, `src/shared/http/leitor-de-modulos.ts` e, no módulo `organizacoes`, `ModulosDaEmpresaService` e `AssinaturasDaEmpresaRepository`. Montagem em `src/composicao/organizacoes.ts` (`montarModulosDaEmpresa`). Decisão: D34 (`docs/01` §2).

- **Catálogo** (`MODULOS`, os 13 códigos da D33). Sempre ativos (`MODULOS_SEMPRE_ATIVOS`): `nucleo`, `contas_a_pagar`, `contas_a_receber`, `relatorios`, `auditoria`. Só da plataforma (`MODULOS_DA_PLATAFORMA`): `assinaturas`, que nunca fica ativo numa empresa, nem por plano nem por extra.
- **Mapa permissão → módulo** (`PERMISSOES_POR_MODULO`): é a coluna "Módulo" do §6.1. Uma permissão em mais de um módulo vale se **algum** deles estiver ativo: as de títulos, baixas e recorrências estão em `contas_a_pagar` e `contas_a_receber`; `dashboard.ver` está em `fluxo_de_caixa` e `dre` (`fluxo.ver` só em `fluxo_de_caixa`, `dre.ver` só em `dre`). `grupo.consolidado.ver` e `grupo.intragrupo.operar` são do módulo `grupos`. `assinaturas` não tem permissão de empresa.
- **Módulos ativos de uma empresa** (`ModulosAtivos`): os sempre ativos + os do plano da assinatura que a cobre + os `modulos_extra` dela. Código fora do catálogo é descartado (falha fechada). Sem assinatura vigente: só os sempre ativos. Um plano desativado continua valendo para quem já assina.
- **Qual assinatura cobre** (`ResolvedorDeAssinatura`, RN-23): a do grupo **ativo** da empresa, se houver uma vigente; senão, a própria. A vigência (`Vigencia`, as duas pontas incluídas, `ate` nulo = em aberto) é conferida no "hoje" do **fuso da empresa**. O `AssinaturasDaEmpresaRepository` lê numa consulta só o fuso, as assinaturas candidatas (da empresa e do grupo ativo, `app_grupo_da_org()`, a mesma regra do RLS) e os módulos do plano; o corte de data no SQL tem um dia de folga para cada lado, e quem decide é o domínio.
- **Leitura a cada requisição, sem cache** (`LeitorDeModulos`, implementado pelo `ModulosDaEmpresaService`): uma transação `comTenant` no `contextoOrg`/`contextoGrupo` e no `/auth/me`, login e troca de empresa. Desligar um módulo vale na requisição seguinte; religar devolve o acesso sem perda de dados.
- **Permissões efetivas** = (papel + extras − negadas, e as do grupo) ∩ permissões dos módulos ativos (`Ator.doVinculo(dados, modulos)`; os módulos são obrigatórios). `pode()` já devolve o resultado filtrado. `podePeloVinculo()` devolve a permissão **antes** do filtro e só serve ao teto de concessão (D32 k): o admin pode pré-configurar extras de módulo desligado. `Ator.sistema` (jobs) fica só com os sempre ativos e não consulta módulo.
- **`exigirModulo(modulo)`.** Depois do contexto e antes do `exigir`: módulo desligado → 403 `modulo_inativo` com `detalhes.modulo` (ex.: `{ "erro": { "codigo": "modulo_inativo", "mensagem": "...", "detalhes": { "modulo": "bancario" }, "requestId": "..." } }`). Sem `Ator` na requisição → 500. Montar com `assinaturas` (módulo só da plataforma) lança erro: as rotas `/plataforma` usam `exigirAdminPlataforma`.
- **Rota de módulo sempre ativo** declara o `modulo` no contrato (`x-modulo`), mas **não** monta o `exigirModulo` (nunca recusaria) e não ganha `modulo_inativo`: é o caso de `/organizacao` e `/equipe` (`nucleo`). Rotas de identidade (`/auth/*`) e a saúde não têm módulo (`src/openapi/README.md`).
- **Login com falha na leitura dos módulos.** A sessão é gravada na transação do login e os módulos são lidos depois; se a leitura falhar, a resposta é erro e a sessão gravada fica órfã (o cookie não chega). O job `limpeza` (§10, ainda não agendado) remove as sessões vencidas.

**Como ficou o admin da plataforma (S2.3).** Código em `src/middlewares/exigir-admin-plataforma.ts`, `src/shared/http/leitor-de-admin.ts` (porta `LeitorDeAdmin` e `AdminDaPlataforma`), `src/modules/auth/services/admin-da-plataforma.service.ts` (`AdminDaPlataformaService`) e `src/modules/plataforma/`. Montagem em `src/composicao/plataforma.ts`. Decisão: D35 (`docs/01` §2).

- **Cadeia de uma rota `/plataforma`:** `autenticar → csrf → exigirAdminPlataforma → exigirSegundoFator → idempotencia (escritas) → handler` (o `exigirSegundoFator` desde a S2.4a; abaixo). O `exigirAdminPlataforma` ocupa o lugar do contexto (`contextoOrg`): a rota não depende de empresa ativa, nem de permissão de empresa, nem de módulo do plano (não há `exigir` nem `exigirModulo`).
- **`exigirAdminPlataforma`.** Relê no banco, a cada requisição, `usuarios.admin_plataforma AND ativo` do usuário da sessão (uma transação `comUsuario`, sem cache e sem guardar na sessão): tirar o papel vale na requisição seguinte. Não é admin → 403 `somente_admin_plataforma`. É admin → `req.admin` (`adminDa(req)`), e o service abre a transação com `banco.comAdmin(admin, ...)`. Usuário inativo nem chega aqui: o `autenticar` já responde 401 `sessao_invalida` (`auth_sessao_por_token` só aceita usuário ativo).
- **Idempotência sem empresa.** As escritas usam `idempotenciaDeIdentidade`: a chave vale para o usuário, não para uma empresa.
- **2FA (P-19).** Entrou na S2.4a (D36), logo depois do `exigirAdminPlataforma` (abaixo).
- **Teste do catálogo.** Rota `acesso: 'admin_plataforma'` precisa ter o `exigirAdminPlataforma` na cadeia (`registrarAdminPlataforma`/`exigeAdminPlataforma`, `permissao-da-rota.ts`), sem `permissao` e sem `modulo`, e, desde a S2.4a, o `exigirSegundoFator` **logo depois** dele (`registrarSegundoFator`/`exigeSegundoFator`). No contrato ganha `x-somente-admin-plataforma: true`, e o gerador põe no 403 (`x-codigos`) `somente_admin_plataforma`, `segundo_fator_nao_cadastrado` e `segundo_fator_exigido`.

**Como ficou o 2FA do admin (S2.4a).** Código em `src/domain/autenticacao/{totp,base32,codigos-de-recuperacao,cifrador,erro-de-decifragem,gerador-de-aleatorios}.ts`, `src/infra/cripto/` (`CifradorAesGcm`, `GeradorDeAleatoriosNode`), `src/middlewares/exigir-segundo-fator.ts`, `src/shared/http/leitor-de-segundo-fator.ts` e, no módulo `auth`, `SegundoFatorService`, `ResetDeSegundoFatorService`, `SegundoFatorRepository`, `SegundoFatorController` e `SegundoFatorMapper`. Montagem em `src/composicao/segundo-fator.ts`; script em `src/resetar-segundo-fator.ts`. Banco: §5.6. Rotas: §17. Decisão: D36 (`docs/01` §2).

- **Fluxo do painel.** (1) O admin faz login normal (o login não muda). (2) Ao chamar uma rota `/plataforma`, recebe 403 `segundo_fator_nao_cadastrado` (sem 2FA ativo) ou `segundo_fator_exigido` (2FA ativo, sessão ainda não confirmada). (3) Sem cadastro: `POST /auth/segundo-fator/cadastro` devolve o segredo e a `otpauthUri` (QR code) uma única vez → o admin lê no app → `POST /auth/segundo-fator/cadastro/confirmar` com o primeiro código ativa o 2FA, **confirma a sessão atual** e devolve os 10 códigos de recuperação uma única vez. (4) Com cadastro: `POST /auth/segundo-fator/verificar` com o código do app ou um código de recuperação confirma a sessão. (5) `GET /auth/segundo-fator` diz a situação a qualquer momento.
- **A confirmação é da sessão** (`sessoes.segundo_fator_em`), não do usuário: vale até a sessão acabar. Trocar de empresa preserva; logout ou novo login pedem o código de novo. O `exigirSegundoFator` relê o cadastro e a marca da sessão no banco a cada requisição.
- **Quem pode cadastrar.** As rotas `/auth/segundo-fator/*` exigem só sessão (e CSRF nas escritas): qualquer usuário pode ativar o 2FA, mas hoje só as rotas `/plataforma` e, para o admin da plataforma, as `/notificacoes` (S2.8) o exigem.
- **TOTP** (`Totp`, RFC 6238): HMAC-SHA1, 6 dígitos, passo de 30 s, aceita o passo anterior e o seguinte. Segredo de 160 bits em Base32, emissor `ZFlow`, conta = e-mail do usuário. **Anti-replay:** o passo aceito vira o `ultimo_passo`, e só passa código de passo maior; o mesmo código não vale duas vezes, nem em duas requisições simultâneas (§5.6).
- **Segredo cifrado** (`CifradorAesGcm`): AES-256-GCM, IV aleatório de 12 bytes, AAD = `usuario_id` (o segredo copiado para outro usuário não decifra). Chave de `SEGUNDO_FATOR_CHAVE_CIFRA`; a `_ANTERIOR` só decifra. Fora de produção, sem a variável, a chave é efêmera por processo (log de aviso): os cadastros não decifram depois de reiniciar. Segredo que não decifra com nenhuma chave lança `ErroDeDecifragem` (sem detalhe) e a requisição responde 500.
- **Códigos de recuperação** (`CodigosDeRecuperacao`): 10 códigos `xxxxx-xxxxx` de um alfabeto sem caracteres confundíveis (~50 bits cada). Na entrada, maiúsculas, espaço e hífen são aceitos. O banco guarda o HMAC-SHA256 de cada um, com chave derivada por HKDF-SHA256 da chave do 2FA (`info = zflow:codigos-de-recuperacao`): quem lê só o banco não testa os códigos por força bruta. Cada código vale uma vez. Regenerar (com um TOTP válido) troca a lista inteira.
- **Falha de código.** 422 `codigo_invalido`. A falha é auditada (`auth.segundo_fator.falha`) numa transação que faz COMMIT antes do erro.
- **Rate limit** (`limitarSegundoFator`): 5 tentativas a cada 15 min **por usuário** (balde `segundo-fator-usuario`), somando confirmar o cadastro, verificar e regenerar os códigos; todas as tentativas contam. Estourado → 429 `limite_excedido`; com o Valkey configurado e fora, **fecha**: 503 `limite_indisponivel`. O cadastro e o GET só têm o limite geral.
- **Sem idempotência** (`x-sem-idempotencia`): cadastro, confirmação e regeneração devolvem segredo ou códigos em claro uma única vez (a resposta guardada os exporia); o `verificar` traz o código no corpo e já tem anti-replay.
- **Sem rota para desativar.** Quem perdeu o app e os códigos depende do operador: `npm run plataforma:resetar-2fa -- <email> --confirmar` (`ResetDeSegundoFatorService`, em `comSistema`). Sem `--confirmar` ou sem e-mail, recusa sem mudar nada. Antes de gravar, mostra o host e o nome do banco de destino (nunca usuário nem senha). Troca o segredo, volta o cadastro a pendente, zera os códigos, mantém o `ultimo_passo` e revoga todas as sessões do usuário; o usuário refaz o cadastro no próximo login. Auditoria `auth.segundo_fator.resetado` com o operador (usuário do sistema operacional e máquina). Resultados: `resetado`, `sem_cadastro` ou `usuario_inexistente`.

**Como ficou o auto-cadastro (S2.5).** Código em `src/modules/cadastro/` (`CadastroController`, `CadastroService`, `CadastroRepository`, validators `CriarCadastroValidator` e `ConfirmarCadastroValidator`, evento e job da notificação), `src/modules/notificacoes/` (`NotificacoesService`, `NotificacoesRepository`: só a gravação), no módulo `auth` `SenhaService.confirmarCadastro`, os jobs `EmailDeVerificacaoDeCadastro`, `EmailDeContaExistente`, `EnviarEmailPorEndereco` e `TetoDeAvisosDeCadastro`, e `src/domain/autenticacao/politica-de-aviso-de-cadastro.ts`. Montagem em `src/composicao/cadastro.ts` e `src/composicao/emails.ts`. Banco: §5.4; rotas: §17; decisão: D38 (`docs/01` §2).

- **Rotas públicas.** `POST /cadastro` e `POST /cadastro/confirmar` não têm sessão, CSRF (não há cookie a proteger) nem `Idempotency-Key` (`x-sem-idempotencia`): o pedido responde sempre igual e o token do link é de uso único. O rate limit vem **antes** da validação do corpo.
- **Resposta uniforme.** `POST /cadastro` responde sempre 202 `{ recebido: true }`: cadastro novo, e-mail que já tem conta, documento já usado e honeypot preenchido. O resultado só chega por e-mail (D38 a). O trabalho pesado (token, montagem e envio do e-mail) fica no worker; os ramos ainda têm tempo de resposta diferente (risco aceito, D38 i).
- **Honeypot.** O campo `site` não deve vir preenchido (o painel o deixa invisível). Preenchido (qualquer texto não vazio após aparar), o pedido é descartado sem gravar nada, com o mesmo 202.
- **Rate limit do cadastro** (`limitarCadastro`): **5 por IP** (balde `cadastro-ip`) e **3 por e-mail do admin** (balde `cadastro-email`; `admin.email` normalizado, em sha256 na chave) a cada **1 h**. Estourado → 429 `limite_excedido`; com o Valkey configurado e fora, **fecha**: 503 `limite_indisponivel`. A confirmação usa o balde por IP das rotas com token de link (`link-senha-ip`, 30 a cada 15 min, S1.4), com o mesmo 503.
- **Sem CAPTCHA** (D38 b): rever antes do lançamento público.
- **Link de verificação** (`PoliticaDeTokenSenha`, finalidade `verificar_email`): **48 h**, uso único, só o sha256 no banco; um link novo anula os pendentes. Aponta para a tela do painel `/confirmar-cadastro?token=`. Token fora do formato, inexistente, usado, vencido, de usuário inativo ou de outra finalidade → 422 `token_invalido`.
- **Confirmação.** Define a senha (`PoliticaDeSenha`, 422 `senha_fraca`) só se a conta ainda não tem uma; se já tem, a senha não muda e a confirmação vale do mesmo jeito. Marca o e-mail como verificado. **Não faz login**: o painel leva ao login. Depois de entrar, a empresa pendente não vira empresa ativa (o vínculo só vale em empresa `ativa`): `organizacaoAtiva` sai `null`, a empresa aparece em `cadastrosEmAnalise` do `/auth/me`, e as rotas de empresa respondem 403 `sem_organizacao_ativa` (D38 e).
- **Teto de avisos** (`PoliticaDeAvisoDeCadastro`, D38 h): no máximo **5** avisos de conta existente (por usuário) ou de documento existente (por endereço) a cada **24 h**, contando os eventos do outbox do mesmo tipo e destinatário, inclusive o atual. Acima disso, o worker descarta sem erro e registra no log só o tipo e, se houver, o id do usuário (nunca o e-mail).
- **Termos de uso.** `aceiteDosTermos: true` é obrigatório (sem ele, 400 `validacao`). A versão (`TERMOS_VERSAO`, provisória, P-25), o IP e o user agent do aceite vão para a auditoria `cadastro.criado`.

**Como ficou o acesso aos arquivos (S2.7, D40).** Código em `src/modules/arquivos/`, `src/domain/arquivos/politica-de-arquivos.ts` e `src/infra/armazenamento/`. Rotas no §17.

- **Permissão pela categoria.** As rotas `/arquivos` não têm `exigir()` nem `exigirModulo()` (núcleo): a `PoliticaDeArquivos` confere no service a permissão de envio ou de leitura da categoria (tabela na D40 b do `docs/01`). Sem ela → 403 `sem_permissao`.
- **Rate limit do pedido de envio** (`limitarEnvioDeArquivo`): **30 por minuto por usuário** da sessão (balde `envio-de-arquivo-usuario`, depois do `autenticar`). Estourado → 429 `limite_excedido`; com o Valkey configurado e fora, **fecha**: 503 `limite_indisponivel`. Confirmar e pedir a URL de leitura só têm o limite geral.

**Como ficou o acesso às notificações (S2.8, D41).** Código em `src/modules/notificacoes/` e `src/middlewares/exigir-segundo-fator.ts` (`exigirSegundoFatorSeAdmin`). Montagem em `src/composicao/notificacoes.ts` e `src/composicao/middlewares.ts`. Rotas no §17.

- **Cadeia.** Leitura: `autenticar → exigirSegundoFatorSeAdmin → handler`. Escrita: `autenticar → csrf → exigirSegundoFatorSeAdmin → idempotenciaDeIdentidade → handler`. **Sem `contextoOrg`, sem `exigirModulo` e sem `exigir`**: são rotas do próprio usuário, que o admin da plataforma sem empresa ativa também usa. Por isso não há 403 `sem_organizacao_ativa` nem `sem_permissao`. A chave de idempotência vale para o usuário (e a empresa ativa, se houver).
- **Recorte.** Vem sempre da sessão, nunca da requisição: as notificações do usuário sem empresa e as da empresa ativa; sem empresa ativa, só as sem empresa. O service abre `comTenant` (com empresa ativa) ou `comUsuario` (sem), e o repository repete o recorte em toda consulta, além do RLS (§5.5). Notificação de outro usuário ou de outra empresa (inclusive outra empresa do mesmo usuário) → 404.
- **2FA do admin (D36, D41 c).** O `exigirSegundoFatorSeAdmin` relê no banco, a cada requisição, se o usuário da sessão é admin da plataforma ativo. Se for, exige o 2FA como o `exigirSegundoFator` do `/plataforma` (403 `segundo_fator_nao_cadastrado` ou `segundo_fator_exigido`, §13); para os demais usuários, não faz nada.

**Autorização:** permissões efetivas = (permissões do papel + `permissoes_extra` − `permissoes_negadas`) **∩ permissões dos módulos ativos no plano** (S2.2, acima). A rota declara `exigir()` (e `exigirModulo()`, se o módulo não é sempre ativo); o service confere o escopo.

### 6.1 Catálogo de permissões

| Permissão | Módulo | Admin | Financeiro | Aprovador | Operador | Leitura |
| --- | --- | :-: | :-: | :-: | :-: | :-: |
| `organizacao.gerenciar` | núcleo | ✓ | | | | |
| `equipe.gerenciar` | núcleo | ✓ | | | | |
| `cadastros.gerenciar` (pessoas, categorias, centros, contas) | núcleo | ✓ | ✓ | | | |
| `cadastros.ver` | núcleo | ✓ | ✓ | ✓ | ✓ | ✓ |
| `titulos.ver` | pagar/receber | ✓ | ✓ | ✓ | ✓ | ✓ |
| `titulos.criar` / `titulos.editar` | pagar/receber | ✓ | ✓ | | ✓ | |
| `titulos.cancelar` | pagar/receber | ✓ | ✓ | | | |
| `titulos.confirmar_duplicidade` | pagar/receber | ✓ | ✓ | | | |
| `baixas.registrar` | pagar/receber | ✓ | ✓ | | | |
| `baixas.estornar` | pagar/receber | ✓ | ✓ | | | |
| `recorrencias.gerenciar` | pagar/receber | ✓ | ✓ | | | |
| `bancario.movimentar` (transferência, ajuste, tarifa) | bancário | ✓ | ✓ | | | |
| `extratos.importar` | bancário | ✓ | ✓ | | | |
| `conciliacao.operar` / `conciliacao.desfazer` | bancário | ✓ | ✓ | | | |
| `aprovacoes.configurar` | aprovações | ✓ | | | | |
| `titulos.aprovar` | aprovações | ✓ | | ✓ | | |
| `fluxo.ver` · `dre.ver` · `dashboard.ver` | fluxo / DRE | ✓ | ✓ | ✓ | | ✓ |
| `relatorios.ver` · `relatorios.exportar` | relatórios | ✓ | ✓ | ✓ | | ✓ |
| `auditoria.ver` | auditoria | ✓ | | | | ✓ |
| `fiscal.registrar` | fiscal | ✓ | ✓ | | | |
| `cobrancas.gerenciar` · `cobrancas.emitir` | cobrança | ✓ | ✓ | | | |
| `integracoes.gerenciar` | cobrança | ✓ | | | | |
| `grupo.consolidado.ver` | grupos (vínculo de grupo) | gestor do grupo |
| `grupo.intragrupo.operar` | grupos (vínculo de grupo) | gestor do grupo, **e** `bancario.movimentar` nas duas empresas |

Anexos de título entram em `titulos.criar`/`titulos.editar` (D26). No código (S1.2), o catálogo fica em `src/domain/permissoes/catalogo.ts` e o `Ator` em `ator.ts`: permissões = papel + extras − negadas (negada vence); extras e negadas de empresa e de grupo são escopos separados e texto fora do catálogo é descartado (falha fechada); o vínculo de grupo dá `grupoId`, mas o acesso é sempre por `pode()`.

O **admin da plataforma** segue o modelo do ZGo: `/plataforma/*` com `exigirAdminPlataforma`, `comAdmin()` e auditoria; leitura de dados de cliente só por `/plataforma/suporte/:id/*`, com motivo e `acesso_excepcional = true`.

**Suporte da plataforma (S2.9, D42).** Cadeia: `autenticar → csrf → exigirAdminPlataforma → exigirSegundoFator → comCorpo(ConsultaDeSuporteValidator) → handler`, **sem idempotência** (é leitura; cada repetição lê de novo e grava outra auditoria). O motivo (RN-17) vai no corpo, nunca na URL, e é conferido no service (`exigirJustificativa`) antes de abrir a transação `comSuporte` (§5.7). Não existe "sessão de suporte": cada página é um pedido com motivo. Arquivos saem só com metadados (sem URL assinada e sem a chave do storage). A consulta da trilha (`GET /plataforma/auditoria`) usa a cadeia de leitura da plataforma e `comAdmin`, e não é auditada.

### 6.2 DTO por papel
- Dados bancários e Pix de pessoas: só `cadastros.gerenciar`.
- Valores no consolidado: só quem tem `grupo.consolidado.ver`.
- Documento da empresa (`GET`/`PATCH /organizacao`, S1.6): CPF de empresa PF sai mascarado (`***.982.247-**`) para quem não tem `organizacao.gerenciar`; com a permissão, em claro. CNPJ sempre em claro. O formato da resposta é o mesmo para todos (D31; `OrganizacaoMapper`).
- Toda entidade com estado devolve `acoesPermitidas` (ex.: `aprovar`, `rejeitar`, `baixar`, `estornar`, `cancelar`, `desconciliar`), calculadas pela API com a permissão **e** o estado (o criador não recebe `aprovar`).

---

## 7. Livro de movimentações, saldos e concorrência

- **Uma baixa** = uma transação: `SELECT ... FOR UPDATE` na conta e nas parcelas → valida (aprovação, saldo da parcela, RN-13) → insere `movimentacoes` + `movimentacao_alocacoes` + `movimentacao_classificacoes` (juros/multa/desconto) → atualiza `parcelas.valor_baixado` e o status pelo `ExecutorDeTransicao` → atualiza `contas_financeiras.saldo_atual` → `Auditor` → outbox → COMMIT.
- **Ordem de lock fixa** (contas por `id`, depois parcelas por `id`) para evitar deadlock em operações com várias contas (transferências, intragrupo).
- **Estorno** = nova movimentação com `sentido` invertido, `tipo = estorno` e `estorno_de_id` (UNIQUE): devolve as alocações, reabre a parcela e ajusta o saldo. O original nunca muda.
- **Saldo inicial e data de corte** (S3.6, D48 b, d): saldo da conta = `saldo_inicial` + movimentações efetivas com `data_efetiva >= data_saldo_inicial`. O `saldo_atual` já existe desde a S3.6 (nasce igual ao saldo inicial; a troca do saldo inicial soma o delta). A S6 trava a conta (`FOR UPDATE`) antes de mexer no saldo e recusa movimentação antes da data de corte (pendências em `docs/03` S3.6).
- **Saldo materializado** (`saldo_atual`) para leitura rápida; o job `saldos.conferir` (diário) recalcula pelo livro e alerta qualquer divergência (Sentry). O saldo histórico por dia vem do livro (índice `(conta_id, data_efetiva)`).
- **Trava otimista** (`versao`) em toda edição de título, parcela, regra e recorrência: a requisição envia a versão lida; divergiu → `409 estado_alterado`.
- **Idempotência** em toda mutação (`Idempotency-Key`, como no ZGo) e chaves naturais únicas: `movimentacoes.chave_idempotencia`, `extrato_linhas (conta_id, fitid)`, `recorrencia_geracoes`, `cobrancas.provedor_cobranca_id`, `integracao_eventos.evento_id`.
- Operação longa (importação grande, exportação, recálculo) vai para job — a transação da API não passa de 5 s.

---

## 8. Máquinas de estado

Definidas em `src/domain/estados/*.maquina.ts`, executadas pelo `ExecutorDeTransicao` (`UPDATE ... WHERE status = :de`, `versao + 1`).

**Núcleo (S0.8).** `MaquinaDeEstados` (`src/domain/estados/maquina-de-estados.ts`) é declarativa e não acessa banco: decide se a ação vale e qual é o destino, e calcula `acoesPermitidas`. Checagens, nesta ordem:

| # | Checagem | Erro |
| --- | --- | --- |
| 1 | Ação existe na máquina | 400 `acao_desconhecida` |
| 2 | Estado lido do banco é conhecido | 400 `estado_desconhecido` |
| 3 | Estado atual está em `de` da transição | 409 `transicao_invalida` (`ErroTransicao`) |
| 4 | Origem (`painel`, `sistema`, `integracao`) aceita pela transição | 403 `origem_nao_permitida` |
| 5 | Permissão do ator (conferida **só** com origem `painel`) | 403 `sem_permissao` (`detalhes.permissao`) |
| 6 | Guards | 422 com o `codigo` do guard que recusou |

`ExecutorDeTransicao` (`src/infra/transicoes/executor-de-transicao.ts`) é o único caminho para mudar status, tudo na transação recebida: lê a linha (404 se não existe ou é de outra empresa) → confere a `versao` enviada pelo cliente (409 `estado_alterado`) → máquina → justificativa quando a transição `exigeJustificativa` (RN-17/D20, 422 `justificativa_obrigatoria`) → **um único UPDATE** com trava otimista (`WHERE status = :de AND versao = :lida`; grava `status`, `versao = versao + 1`, `updated_at = now()` e as colunas extras da lista fechada da tabela, ex.: `valor_baixado`; nenhuma linha alterada → 409 `estado_alterado`) → auditoria (§9) → outbox `<maquina>.status_alterado` com payload `{ acao, de, para }`. Devolve `{ de, para, versao }` (versão nova).

Toda tabela com estado precisa de `id`, `organizacao_id`, `status`, `versao` e `updated_at`, e entra em `TABELAS_COM_ESTADO` (`src/infra/transicoes/tabelas-com-estado.ts`; nasceu vazia; desde a S4.2: `titulos` com as colunas extras `aprovado_em` e `cancelado_motivo`, e `parcelas` com `valor_baixado`). Colunas reservadas (`id`, `organizacao_id`, `status`, `versao`, `updated_at`, `created_at`) nunca vão em colunas extras.

**Título** (`maquinaDoTitulo`, `src/domain/titulos/titulo.maquina.ts`, S4.1, D50 e). Só `cancelado` é final.
```mermaid
stateDiagram-v2
  [*] --> aguardando_aprovacao: criar (pagar, com regra)
  [*] --> aberto: criar (sem regra / receber)
  aguardando_aprovacao --> aberto: aprovar
  aguardando_aprovacao --> rejeitado: rejeitar (justificativa)
  rejeitado --> aguardando_aprovacao: reenviar
  aberto --> aguardando_aprovacao: voltar_para_aprovacao (P-07)
  aberto --> liquidado: liquidar
  liquidado --> aberto: reabrir
  aberto --> cancelado: cancelar
  aguardando_aprovacao --> cancelado: cancelar
  rejeitado --> cancelado: cancelar
  cancelado --> [*]
```

| Ação | De → para | Origem | Permissão · guard · justificativa | Quem dispara |
| --- | --- | --- | --- | --- |
| `aprovar` | `aguardando_aprovacao` → `aberto` | `sistema` | — | aprovado em todos os níveis (S5) |
| `rejeitar` | `aguardando_aprovacao` → `rejeitado` | `sistema` | justificativa | rejeição na central de aprovações (S5) |
| `reenviar` | `rejeitado` → `aguardando_aprovacao` | `painel` | `titulos.editar` | usuário corrige e reenvia |
| `voltar_para_aprovacao` | `aberto` → `aguardando_aprovacao` | `sistema` | — | edição de campo sensível (P-07, S5) |
| `liquidar` | `aberto` → `liquidado` | `sistema` | — | todas as parcelas liquidadas (S6) |
| `reabrir` | `liquidado` → `aberto` | `sistema` | — | estorno de baixa (S6) |
| `cancelar` | `aberto`, `aguardando_aprovacao`, `rejeitado` → `cancelado` | `painel` | `titulos.cancelar` · `semBaixasGuard` (422 `titulo_com_baixas`, RN-05) · justificativa | usuário |

O `semBaixasGuard` (`src/domain/titulos/sem-baixas.guard.ts`) recebe o contexto `{ temBaixas }` (alguma parcela com baixa não estornada) e, como todo guard, também tira `cancelar` das `acoesPermitidas` quando recusa. Cancelar título `liquidado` (ou já `cancelado`) → 409 `transicao_invalida`.

**Parcela** (`maquinaDaParcela`, `src/domain/titulos/parcela.maquina.ts`, S4.1, D50 e). Estados `aberta`, `parcial`, `liquidada`, `cancelada` (só `cancelada` é final). Toda ação tem origem `sistema` (baixa, estorno, cancelamento do título): o painel nunca muda a parcela direto e não há guard.

| Ação | De → para |
| --- | --- |
| `baixar_parcial` | `aberta`, `parcial` → `parcial` |
| `liquidar` | `aberta`, `parcial` → `liquidada` |
| `estornar_para_parcial` | `liquidada`, `parcial` → `parcial` |
| `estornar_para_aberta` | `parcial`, `liquidada` → `aberta` |
| `cancelar` | `aberta` → `cancelada` (com o título) |

A ação da baixa ou do estorno sai de `situacaoApos({ valorBaixado, valor })` (`src/domain/titulos/situacao-da-parcela.ts`, RN-13): principal baixado 0 → `aberta`, menor que o valor → `parcial`, igual → `liquidada`; negativo ou acima do valor é erro de programação (500). **"Vencida" não é estado**: é `vencimento < hoje AND status IN (aberta, parcial)`, calculado na consulta (sem job que muda status por data); no domínio, `estaVencida(parcela, hoje)`. `titulos` e `parcelas` entram em `TABELAS_COM_ESTADO` com a migration da S4.2.

**Solicitação de aprovação** — `pendente(nivel n) → pendente(nivel n+1) → aprovada`; `pendente → rejeitada`; `pendente → cancelada` (título cancelado ou editado de novo).

**Importação de extrato** — `processando → pre_visualizacao → confirmada | descartada`; `processando → falhou`.

**Conciliação** — `ativa → desfeita` (justificativa). A linha do extrato deriva `nao_conciliada | parcial | conciliada` das conciliações ativas.

**Recorrência** — `ativa ⇄ pausada`; `ativa|pausada → cancelada`; `ativa → encerrada` (fim ou máximo de ocorrências).

**Cobrança** — `criando → pendente → paga | vencida | cancelada`; `pendente → falhou` (provedor recusou); `paga → estornada` (chargeback/estorno do provedor, gera estorno da baixa).

**Vínculo da equipe (`organizacao_usuarios`, S1.7, D32)** — `convidado → ativo` (aceite, só o próprio convidado, §5.4); `ativo → suspenso` (suspender, revoga as sessões na empresa); `suspenso → ativo` (reativar). Ninguém volta um vínculo para `convidado`, e o convidado não é suspenso. **Fora do `ExecutorDeTransicao`** (a tabela não está em `TABELAS_COM_ESTADO`): o service faz `UPDATE ... WHERE status = :de AND versao = :lida` e audita `equipe.*` (§9). Fora de `de` → 409 `transicao_invalida` (`detalhes`: `maquina = 'organizacao_usuario'`, `acao`, `de`). `acoesPermitidas` do `MembroDto`: `convidado` → `alterar`; `ativo` → `alterar`, `suspender`; `suspenso` → `alterar`, `reativar`; vazia no próprio vínculo. Não considera a regra do último admin (a ação responde 422 `ultimo_admin`).

**Empresa (`organizacoes`, S2.4b, D37)** — máquina `maquinaDaOrganizacao` em `src/domain/organizacoes/maquina-da-organizacao.ts` (estados no CHECK `organizacoes_status_ck`). Só o admin da plataforma age, pela origem `painel`, e nenhuma transição declara permissão de empresa.

```mermaid
stateDiagram-v2
  [*] --> pendente: auto-cadastro (S2.5)
  [*] --> ativa: criar pela plataforma
  pendente --> ativa: aprovar
  pendente --> rejeitada: rejeitar (justificativa)
  ativa --> suspensa: suspender (justificativa; revoga as sessões na empresa)
  suspensa --> ativa: reativar
  rejeitada --> [*]
```

`rejeitada` é terminal e sem contestação; desde a S2.5 ela libera o documento para um cadastro novo (D38 f). `aprovar` um auto-cadastro sem o e-mail do admin de origem verificado → 422 `cadastro_nao_confirmado` (D38 d; conferido depois da máquina, sem mudar `acoesPermitidas`). **Fora do `ExecutorDeTransicao`** (`organizacoes` não está em `TABELAS_COM_ESTADO`): o `OrganizacoesDaPlataformaService` trava a linha (`FOR UPDATE`), confere a `versao` do corpo (409 `estado_alterado` com `detalhes.versao`), pede o destino à máquina (409 `transicao_invalida`, `detalhes`: `maquina = 'organizacao'`, `acao`, `de`), exige a justificativa em `rejeitar` e `suspender` (422 `justificativa_obrigatoria`) e grava com `UPDATE ... WHERE status = :de AND versao = :lida` (`versao + 1`; `aprovar` grava também `aprovado_por` e `aprovado_em`). Audita `plataforma.organizacao.*` (§9). `acoesPermitidas` do DTO: `pendente` → `aprovar`, `rejeitar`; `ativa` → `suspender`; `suspensa` → `reativar`; `rejeitada` → vazia. Incluir ou retirar a empresa de um grupo também soma 1 à `versao` dela.

**Grupo e gestor do grupo (S2.4b, D37)** — sem máquina declarativa. O grupo (`grupos_economicos`) nasce `ativo`; `inativo` (dissolvido) ainda não tem rota. O vínculo do gestor (`grupo_usuarios`): `ativo → suspenso` (destituir) e `suspenso → ativo` (nomear de novo, o mesmo vínculo), por `UPDATE ... WHERE status = :de` (`versao + 1`), nunca DELETE. Destituir quem já está `suspenso` → 409 `transicao_invalida` (`maquina = 'gestor_grupo'`, `acao = 'destituir'`).

**Vigência da assinatura (`assinaturas_plataforma`, S2.6, D39)** — sem máquina e sem `status`: o estado vem das datas (`vigente_de`, `vigente_ate` incluído; nulo = em aberto) e as versões do titular se ordenam por `vigente_de`. A exclusion constraint impede vigências sobrepostas do mesmo titular (corrida → 409 `vigencia_sobreposta`). Nada é apagado: a assinatura só ganha ou antecipa o fim.

| Ação | Quando | Efeito |
| --- | --- | --- |
| Criar (`POST .../assinaturas`) | sem versão anterior, ou a última já terminou antes de `vigenteDe` | nova versão (`versao` inicial) |
| Criar | a última começa antes de `vigenteDe` e ainda vale nela | a última fecha em `vigenteDe − 1`; nova versão |
| Criar | a última começa no mesmo dia | troca as condições dela (`versao + 1`) |
| Criar | a última começa depois de `vigenteDe` | 409 `vigencia_retroativa` |
| Encerrar (`POST .../assinaturas/encerrar`) | a que vale em `ate` (`ate` ≥ hoje e ≥ `vigente_de`) | `vigente_ate = ate`; com fim já definido, só antecipar (senão 409 `transicao_invalida`, `maquina = 'assinatura'`, `de = 'com_fim_definido'`) |
| Fim do mês pago (P-16, D39 d) | empresa entra num grupo com assinatura vigente ou agendada, ou o grupo dela ganha uma | a própria fecha em `max(fimDoMes, inicioDoGrupo − 1)`, no fuso da empresa |

"Vigente" é calculado: a versão cujo intervalo cobre hoje, no fuso da empresa (no grupo, o da titular). A cobertura da empresa (RN-23) segue o `ResolvedorDeAssinatura` (S2.2).

**Operação intragrupo** — `efetivada → estornada` (estorna as duas movimentações juntas). O empréstimo acompanha o saldo pelos títulos espelhados.

---

## 9. Auditoria

Reaproveita o `Auditor` do ZGo (mesma transação, só inserção). Catálogo de ações (verbo estável):

`titulo.criar` · `titulo.editar` · `titulo.cancelar` · `titulo.confirmar_duplicidade` · `aprovacao.aprovar` · `aprovacao.rejeitar` · `aprovacao.regra_alterar` · `baixa.pagar` · `baixa.receber` · `baixa.estornar` · `movimentacao.transferir` · `movimentacao.ajustar_saldo` · `extrato.importar` · `extrato.descartar` · `conciliacao.conciliar` · `conciliacao.desfazer` · `intragrupo.transferir` · `intragrupo.emprestar` · `intragrupo.estornar` · `recorrencia.criar|alterar_valor|pausar|retomar|cancelar` · `categoria.*` · `conta.*` · `pessoa.*` · `nota_fiscal.registrar` · `cobranca.emitir|cancelar` · `integracao.conectar` · `exportacao.gerar` · `equipe.*` · `organizacao.*` · `plataforma.*` (com `acesso_excepcional` no suporte) · `plataforma.plano.criado` · `plataforma.plano.alterado` · `plataforma.plano.modulo_retirado` (S2.3, D35 f: `entidade_tipo = 'plano'`, `entidade_id` = id do plano, sem `organizacao_id`. `criado`: só `depois` com `codigo`, `nome`, `mensalidade`, `ativo`, `modulos` e `versao`. `alterado`: `antes` e `depois` com o retrato inteiro (`nome`, `mensalidade`, `ativo`, `modulos`, `versao`); PATCH sem mudança não audita. `modulo_retirado`: só quando sai algum módulo, com `depois.retirados`, `depois.assinaturasVigentes` e `depois.versao`) · `plataforma.organizacao.criada` · `plataforma.organizacao.aprovada` · `plataforma.organizacao.rejeitada` · `plataforma.organizacao.suspensa` · `plataforma.organizacao.reativada` · `plataforma.organizacao.convite_reenviado` (S2.4b, D37 g: `entidade_tipo = 'organizacao'`, `entidade_id` = `organizacao_id` = a empresa. **O documento nunca entra.** `criada`: só `depois` com `razaoSocial`, `nomeFantasia`, `status`, `origemCadastro`, `fuso`, `versao` e `primeiroAdmin { vinculoId, usuarioId, conviteEnviado }`. Transições: `antes` = `{ status, versao }`, `depois` = `{ status, versao }`, mais `justificativa` em `rejeitada` e `suspensa`, e `sessoesRevogadas` em `suspensa`. `convite_reenviado`: `depois` com `vinculoId`, `usuarioId` e `conviteEnviado` (`false` com conta inativa: audita sem enviar)) · `plataforma.grupo.criado` · `plataforma.grupo.empresa_incluida` · `plataforma.grupo.empresa_retirada` · `plataforma.grupo.gestor_nomeado` · `plataforma.grupo.gestor_destituido` (S2.4b, D37 g: `entidade_tipo = 'grupo_economico'`, `entidade_id` = id do grupo, **sem `organizacao_id`**; só `depois`, sempre com `grupoId`. `criado`: `nome`, `titularOrganizacaoId`, `status`. `empresa_incluida` e `empresa_retirada`: `organizacaoId`. `gestor_nomeado` e `gestor_destituido`: `usuarioId` e `vinculoId`) · `plataforma.assinatura.criada` · `plataforma.assinatura.alterada` · `plataforma.assinatura.encerrada` (S2.6, D39 f: `entidade_tipo = 'assinatura'`, `entidade_id` = id da assinatura; `organizacao_id` = a empresa titular, ou nulo quando o titular é o grupo, com `depois.grupoId`. O retrato tem `planoId`, `mensalidade`, `diaVencimento`, `modulosExtra`, `vigenteDe`, `vigenteAte`, `temObservacoes` e `versao`; **o texto das observações nunca entra** (o log da empresa titular é lido pela empresa). `criada`: só `depois` com o retrato e, quando fechou a versão anterior, `anterior { id, vigenteAte }`. `alterada`: `antes` e `depois` com o retrato. `encerrada`: `antes.vigenteAte` (ou `null`) e `depois` com `vigenteAte` e `motivo`: `manual` (rota de encerrar) ou `entrada_no_grupo` (P-16, com `grupoId`; gravada na transação do `plataforma.grupos.incluirEmpresa` ou da criação da assinatura do grupo). Recusas (409, 422) não auditam) · `plataforma.modelo_plano_de_contas.trocado` (S3.2, D44 d: `entidade_tipo = 'modelo_plano_de_contas'`, `entidade_id` e `organizacao_id` nulos; `antes` e `depois` com o retrato completo: `versao`, o resumo do modelo, `linhas` (`codigo`, `nome`, `ordem`, `tipo`, `sinal`) e `categorias` (`codigo`, `nome`, `paiCodigo`, `natureza`, `analitica`, `linhaDreCodigo`, `funcao`). PUT com o mesmo conteúdo não grava nem audita; recusas (400, 409, 422) não auditam) · `plano_de_contas.copiado` (S3.3, D45 f: `entidade_tipo = 'plano_de_contas'`, `entidade_id` = `organizacao_id` = a empresa que recebeu a cópia, `usuario_id` = o admin da plataforma que criou ou aprovou (nulo no seed); só `depois` com `versaoDoModelo`, `totalLinhas` e `totalCategorias`. Gravada na transação de `plataforma.organizacoes.criar` ou `.aprovar`, junto da `plataforma.organizacao.*`. Empresa que já tinha plano não recebe cópia nem auditoria) · `pessoa.criar` · `pessoa.alterar` · `pessoa.desativar` · `pessoa.ativar` (S3.4, D46: `entidade_tipo = 'pessoa'`, `entidade_id` = id da pessoa, `organizacao_id` = a empresa ativa. `criar`: só `depois` com o retrato do cadastro (`tipoPessoa`, `documento`, `nome`, `nomeFantasia`, `ehCliente`, `ehFornecedor`, e-mail, telefone, endereço, `observacoes`), `ativo`, `temDadosBancarios` e `versao`. `alterar`: `antes` e `depois` só com os campos que mudaram + `versao`; se os dados bancários mudaram, `temDadosBancarios` nos dois lados e `depois.dadosBancariosAlterados = true`. `desativar` e `ativar`: `antes` e `depois` com `{ ativo, versao }`. O `documento` sai mascarado pelo Auditor (`mascararRegistro`, lista `CAMPOS_SENSIVEIS`). **Dado bancário nunca entra**: nem a conta, nem a chave Pix, nem o texto cifrado (`dadosBancariosCifrados` também está em `CAMPOS_SENSIVEIS`). PATCH sem mudança e recusas (400, 409) não auditam) · `categoria.criar` · `categoria.alterar` · `categoria.mover` · `categoria.desativar` · `categoria.ativar` · `categoria.atribuir_funcao` · `categoria.retirar_funcao` (S3.5, D47: `entidade_tipo = 'categoria'`, `entidade_id` = id da categoria, `organizacao_id` = a empresa ativa. `criar`: só `depois` com `codigo`, `nome`, `paiId`, `natureza`, `analitica`, `linhaDreId`, `funcao`, `ativo` e `versao`. `alterar`: `antes` e `depois` só com os campos que mudaram + `versao`; quando `natureza` ou `linhaDreId` muda, os dois entram sempre em par (D47 a). `mover`: `{ paiId, versao }`. `desativar` e `ativar`: `{ ativo, versao }`. `atribuir_funcao` (na categoria que recebe): `antes` `{ funcao, versao }`, `depois` `{ funcao, versao, retiradaDe }` (id da anterior, ou `null`). `retirar_funcao` (na categoria que tinha a função, na mesma transação): `antes` `{ funcao, versao }`, `depois` `{ funcao: null, versao, atribuidaA }`. Sem mudança real e recusas não auditam) · `linha_dre.criar` · `linha_dre.alterar` · `linha_dre.desativar` · `linha_dre.ativar` · `linha_dre.reordenar` (S3.5: `entidade_tipo = 'linha_dre'`, `entidade_id` = id da linha. `criar`: só `depois` com `codigo`, `nome`, `ordem`, `tipo`, `sinal`, `ativo` e `versao`. `alterar`: só os campos que mudaram (`codigo`, `nome`, `sinal`) + `versao`. `desativar` e `ativar`: `{ ativo, versao }`. `reordenar`: um registro por linha que mudou de lugar, com `{ ordem, versao }` antes e depois. Sem mudança real e recusas não auditam) · `conta.criar` · `conta.alterar` · `conta.desativar` · `conta.ativar` (S3.6, D48: `entidade_tipo = 'conta'`, `entidade_id` = id da conta financeira, `organizacao_id` = a empresa ativa. `criar`: só `depois` com o retrato inteiro (`nome`, `saldoInicial`, `dataSaldoInicial`, `saldoAtual`, `tipo`, `bancoCodigo`, `agencia`, `conta`, `versao`, `ativo`). `alterar`: `antes` e `depois` só com os **grupos** que mudaram + `versao`; os grupos são `nome`; o trio de saldo `saldoInicial` + `dataSaldoInicial` + `saldoAtual` (mudou o saldo inicial **ou** a data → os três entram); e `tipo` + `bancoCodigo` + `agencia` + `conta` (mudou o tipo ou algum do trio → os quatro entram). `desativar`: `{ ativo, versao, saldoAtual }`; `ativar`: `{ ativo, versao }`. `agencia` e `conta` saem `[redigido]` pelo Auditor (`CAMPOS_SENSIVEIS`); `bancoCodigo` fica legível (por isso não se chama `banco`, que está na lista). PATCH sem mudança e recusas não auditam) · `centro_custo.criar` · `centro_custo.alterar` · `centro_custo.mover` · `centro_custo.desativar` · `centro_custo.ativar` (S3.7, D49: `entidade_tipo = 'centro_custo'`, `entidade_id` = id do centro, `organizacao_id` = a empresa ativa. `criar`: só `depois` com `codigo`, `nome`, `paiId`, `ativo` e `versao`. `alterar`: `antes` e `depois` só com os campos que mudaram (`codigo`, `nome`) + `versao`. `mover`: `{ paiId, versao }`. `desativar` e `ativar`: `{ ativo, versao }`. Sem mudança real e recusas não auditam) · `auth.login` · `auth.logout` · `auth.trocar_organizacao` (S1.3: `entidade_tipo = 'sessao'`, `entidade_id` = id da sessão, sem `organizacao_id`; login e troca guardam `organizacaoAtivaId` em `depois`, a troca também em `antes`; falhas de login não são auditadas, §6) · `auth.redefinir_senha` (S1.4: `entidade_tipo = 'usuario'`, `entidade_id` = id do usuário, sem `organizacao_id`; `depois.sessoesRevogadas` = quantas sessões caíram) · `auth.aceitar_convite` (S1.4, nas duas rotas de aceite: `entidade_tipo = 'organizacao_usuario'`, `entidade_id` = id do vínculo, `organizacao_id` = empresa do convite; `antes.status = 'convidado'`, `depois.status = 'ativo'`) · `organizacao.atualizar` (S1.6, `PATCH /organizacao`: `entidade_tipo = 'organizacao'`, `entidade_id` = `organizacao_id` = a empresa ativa; `antes`/`depois` só com os campos que mudaram + `versao`; PATCH sem mudança não audita) · `equipe.convidar` · `equipe.reenviar_convite` · `equipe.alterar` · `equipe.suspender` · `equipe.reativar` (S1.7, D32: `entidade_tipo = 'organizacao_usuario'`, `entidade_id` = id do vínculo, `organizacao_id` = empresa ativa. `equipe.convidar`: só `depois` com `usuarioId`, `status`, `papel`, `permissoesExtra`, `permissoesNegadas` e `versao`. `equipe.reenviar_convite` e `equipe.alterar`: `antes`/`depois` só com os campos do acesso que mudaram + `versao`; PATCH sem mudança não audita. `equipe.suspender` e `equipe.reativar`: `antes`/`depois` com `status` e `versao`; a suspensão guarda também `depois.sessoesRevogadas` = quantas sessões caíram. Convites e reenvios desta auditoria são a base da contagem do ritmo do convite, D32 (l)). · `auth.segundo_fator.cadastrado` · `auth.segundo_fator.verificado` · `auth.segundo_fator.recuperacao_usada` · `auth.segundo_fator.codigos_regenerados` · `auth.segundo_fator.falha` · `auth.segundo_fator.resetado` (S2.4a, D36: `entidade_tipo = 'usuario_segundo_fator'`, `entidade_id` = id do usuário, sem `organizacao_id`; **nunca** o segredo nem os códigos. `cadastrado`: sem `depois`. `verificado`: `depois.metodo` (`totp` ou `recuperacao`). `recuperacao_usada`: gravada junto do `verificado` quando a sessão é confirmada com código de recuperação, com `depois.codigosRestantes`. `codigos_regenerados`: `depois.codigosRestantes` = 10. `falha`: `depois.operacao` (`confirmar_cadastro`, `verificar` ou `regenerar_codigos`) e `depois.metodo`; gravada mesmo com a resposta 422. `resetado`: ator sistema (`usuario_id` nulo, sem origem), `depois.sessoesRevogadas` e `depois.operador` = `{ usuario, host }` de quem rodou o script). · `cadastro.criado` (S2.5, D38 g: `entidade_tipo = 'organizacao'`, `entidade_id` = `organizacao_id` = a empresa nova, `usuario_id` = o usuário novo; só `depois` com `termosVersao`, `aceite { ip, userAgent }`, `razaoSocial`, `status = 'pendente'`, `origemCadastro = 'auto'`, `usuarioId` e `vinculoId`. **O documento nunca entra.** Só no ramo que cria; os ramos sem criação e o honeypot não auditam) · `cadastro.confirmado` (S2.5: `entidade_tipo = 'usuario'`, `entidade_id` = id do usuário, sem `organizacao_id`; `depois` com `emailVerificado: true`, `senhaDefinida` (`false` quando a conta já tinha senha) e `organizacaoId` do cadastro pendente, ou `null`). · `plataforma.suporte.equipe` · `plataforma.suporte.arquivos` (S2.9, D42: `entidade_tipo = 'organizacao'`, `entidade_id` = `organizacao_id` = a empresa consultada, `usuario_id` = o admin, `acesso_excepcional = true`; só `depois` com `motivo` e `filtros { limite, cursor }`. Uma por página lida, gravada antes da leitura na mesma transação). O pedido de esqueci a senha não é auditado (vira evento do outbox, §10).

Cada registro guarda: organização, usuário (ou sistema), ação, entidade, **antes/depois** (só os campos que mudaram), justificativa (dentro de `depois.justificativa`), IP, user agent e `requestId`. Na tela de detalhe, a aba **Histórico** lê a auditoria da entidade.

**Auditoria das transições (S0.8).** O nome da máquina é o prefixo e a ação é o verbo do catálogo (`titulo` + `cancelar` = `titulo.cancelar`). O registro gravado pelo `ExecutorDeTransicao` **é** o registro do catálogo: o service não audita de novo a mesma entidade. `antes` = `{ status, versao }`; `depois` = `{ status, versao, origem, justificativa?, ...colunas extras }` (datas em ISO). Operação que mexe em várias entidades gera um registro por entidade. Pendente na P11: `titulo.editar` com campo sensível (P-07) — decidir entre gravar os campos como colunas extras ou enriquecer a auditoria.

**Consulta da trilha (S2.9, D42 d).** `GET /plataforma/auditoria` (só o admin da plataforma, `comAdmin`) lê `auditoria_logs` de toda a plataforma, do mais recente para o mais antigo (`id desc`), com filtros exatos e cursor = id em texto. O DTO resolve os nomes de quem fez e da empresa (uma consulta por tabela por página) e não traz o `user_agent`. A leitura não é auditada. O mascaramento acontece na gravação: desde a S2.9, o `CAMPOS_SENSIVEIS` (`src/infra/logger.ts`) inclui também `segredoTotp`, `codigos`, `tokenHash` e `senhaHash` (`codigo` fica de fora: é o código do plano e o código de erro). A empresa verá os acessos excepcionais na S11.5 (`GET /auditoria`), com o autor "Suporte Zanart". Pendência: P-30 (índices dos filtros e `userAgent`/`operador` dentro de `depois`).

---

## 10. Jobs (pg-boss) e worker

| Job | Quando | O que faz |
| --- | --- | --- |
| `outbox.publicar` / `outbox.monitorar` | Contínuo / 5 min | Igual ao ZGo |
| `extratos.processar` | Por importação | Lê OFX/CSV, normaliza, calcula impressões digitais, marca duplicadas, grava a pré-visualização |
| `extratos.confirmar` | Por confirmação | Grava `extrato_linhas` em lote e roda as sugestões de conciliação |
| `conciliacao.sugerir` | Após importação e após novas baixas | Calcula sugestões com pontuação (valor, data, texto) |
| `recorrencias.gerar` | Diário, 05h | Gera os títulos cujo `proxima_data − antecedencia ≤ hoje`; idempotente por `recorrencia_geracoes` |
| `aprovacoes.lembrar` | Diário, 08h | Resumo de pendências para os aprovadores (painel + e-mail) |
| `vencimentos.avisar` | Diário, 07h | Pagar hoje / vencidos ontem |
| `saldos.conferir` | Diário, 03h | Saldo materializado × livro; divergência = alerta |
| `exportacoes.gerar` · `exportacoes.limpar` | Sob demanda / diário | Gera xlsx/csv/pdf no storage; apaga as vencidas |
| `cobrancas.triagem` · `cobrancas.conferir` | 1 s / diário 06h | Processa a inbox do provedor; confere cobranças pendentes para pegar webhook perdido |
| `plataforma.faturar-mes` · `plataforma.faturas-vencidas` | Diário | Do ZGo, adaptados a planos |
| `limpeza` | Diário, 04h | Do ZGo |

**Como ficou (S0.9).** O worker (`npm run worker`, `src/worker.ts`) sobe sem jobs agendados; o pg-boss usa por enquanto a conexão de migração (papel próprio pendente: `docs/03` S0.9). `outbox.monitorar` e `limpeza` ainda não estão agendados (mesma nota).

- **Outbox.** Não é job do pg-boss: é uma varredura de 1 s (`VarreduraPeriodica`) que esvazia o outbox enquanto houver entrega. Lote de 20 com `FOR UPDATE SKIP LOCKED`, transação de no máximo 15 s, em contexto de sistema. Falha soma uma tentativa e grava em `ultimo_erro` só `Nome` ou `Nome:codigo` (até 300 caracteres, nunca a mensagem). Na 10ª tentativa o evento sai da fila e o rastreador alerta (`evento do outbox desistido`). Um evento pode sair duas vezes (COMMIT falhou depois da entrega): o destino tolera repetição. O destino é escolhido pelo tipo do evento (`DestinoPorTipo`, S1.4): os eventos de identidade vão ao `EnfileirarEmail` (abaixo); os demais, ao log (`DestinoNoLog`), até existir consumidor real.
- **E-mails de identidade (S1.4, D29).** Os eventos `auth.redefinicao_solicitada` (esqueci a senha) e `auth.conta_bloqueada` (aviso de bloqueio, D28), sem empresa e com payload só `{ usuarioId }`, vão ao destino `EnfileirarEmail`, que só enfileira o job na fila `auth.enviar-email` (rápido, dentro do lote do outbox). O id do job é `uuidDaChave` (UUID v8 a partir do sha256) da fila + `outbox:<id do evento>`: se o lote desfizer e o evento sair de novo, o pg-boss não cria um segundo job. As filas sobem antes da varredura do outbox (`worker.ts`).
- **Convite para a equipe (S1.7, D32).** O evento `equipe.convite_enviado` é **da empresa** (`organizacao_id` preenchido; agregado `organizacao_usuario` = o vínculo convidado) e leva só `{ usuarioId, organizacaoId }`, nunca token nem e-mail. Sai a cada convite e reenvio, só se a conta está ativa. O destino `EnfileirarConvite` enfileira o job `auth.enviar-email` do tipo `convite` com o mesmo id determinístico (`outbox:<id do evento>`): o mesmo evento nunca vira dois jobs; um reenvio é outro evento, e o job dele anula o link anterior.
- **Fila `auth.enviar-email`** (`EnviarEmailDeAuth`, uma `TarefaDaFila` registrada no `AgendadorDeJobs`). Os dados do job (`{ tipo, usuarioId, organizacaoId? }`, `tipo` = `redefinicao`, `aviso_bloqueio` ou `convite`; `organizacaoId` só, e sempre, no `convite`) não levam token nem e-mail: o job relê o usuário em `comUsuario` e monta o e-mail por tipo (`EmailDeRedefinicao`, `EmailDeAvisoDeBloqueio`, `EmailDeConvite`). O convite (S1.7) emite o link de 48 h ali (§5.4): o link é sempre `/aceitar-convite?token=` do painel, e só o texto muda: quem ainda não tem senha recebe a carta para criar a senha e aceitar (`auth.aceitarConvite`); quem já tem, a carta para entrar com a conta e aceitar (`auth.aceitarConviteLogado`). Nome da empresa na carta conforme a D32 (m). Teto de 10 convites em 24 h por destinatário, somando as empresas; acima dele, conta inativa, vínculo que não está mais `convidado` ou empresa fora de `ativa`, o job conclui sem enviar. A redefinição emite o link ali (§5.4), respeitando o ritmo de 2 min e 5 por hora; barrado ou com a conta inativa, o job conclui sem enviar. Falha no envio lança erro e o pg-boss refaz: **3 novas tentativas a partir de 150 s, com backoff** (o primeiro intervalo é maior que os 2 min do ritmo, senão a reemissão seria barrada). Entrega **pelo menos uma vez**: cada nova tentativa da redefinição emite outro link, que anula o anterior.
- **Auto-cadastro (S2.5, D38).** Quatro eventos novos, cada um com o seu destino (id do job = `outbox:<id do evento>`, como acima):
  - `cadastro.verificacao_solicitada` (da empresa nova, agregado `usuario`, payload `{ usuarioId }`) → `EnfileirarEmail` → `auth.enviar-email` tipo `verificacao_cadastro` (`EmailDeVerificacaoDeCadastro`: emite o link de 48 h, §5.4; carta com o link `/confirmar-cadastro?token=` e o nome da empresa limpo, como no convite).
  - `cadastro.conta_existente` (sem empresa, agregado `usuario`, payload `{ usuarioId }`) → `EnfileirarEmail` → `auth.enviar-email` tipo `cadastro_conta_existente` (`ContaExistenteComTeto` + `EmailDeContaExistente`): reenvia a verificação se a conta ainda não tem senha e tem cadastro pendente; senão, a carta "você já tem conta" com os links `/login` e `/esqueci-senha` do painel.
  - `cadastro.documento_existente` (sem empresa, agregado `cadastro` com id novo, payload `{ email }`: o **único** evento de identidade com e-mail, porque não há usuário a reler) → `EnfileirarEmailPorEndereco` → fila nova **`auth.enviar-email-por-endereco`** (`EnviarEmailPorEndereco`; dados `{ tipo: 'cadastro_documento_existente', email }`; `DocumentoExistenteComTeto`): carta neutra, sem dizer que o documento já é cliente nem repetir dados do pedido. Mesma retentativa do `auth.enviar-email`.
  - `cadastro.confirmado` (sem empresa, agregado `usuario`, payload `{ usuarioId, organizacaoId }`) → `EnfileirarNotificacaoDeCadastro` (nada se `organizacaoId` é nulo) → fila nova **`notificar-plataforma-cadastro`** (`NotificarPlataformaCadastro`; dados `{ organizacaoId, usuarioId }`; 3 novas tentativas a partir de 30 s): grava em `comSistema` uma notificação tipo `cadastro_confirmado`, sem empresa, para cada admin da plataforma ativo, com título "Novo cadastro aguardando aprovação", corpo com o nome fantasia (até 80 caracteres) e `dados { organizacaoId, usuarioId }`. Empresa que não está mais pendente: nada. Entrega pelo menos uma vez: com trava de transação pela empresa, não grava de novo se já existe notificação dela.
  - **Teto** dos dois avisos (conta e documento existentes): 5 por destinatário em 24 h, contado nos eventos do outbox (§6). A contagem do documento lê `payload->>'email'` sem índice (pendência em `docs/03` S2.5).
  - **E-mail em claro** fica no payload do outbox e nos dados do job por endereço até a limpeza (risco aceito, D38 i; retenção em `docs/03` S2.5).
- **Notificações (S2.8, D41 d).** O evento `notificacao.criar` (`EVENTO_NOTIFICAR`; da empresa, agregado `notificacao` com o id de quem originou o aviso; payload `PayloadDeNotificacao` em `src/modules/notificacoes/eventos/eventos-de-notificacoes.ts`: `usuarioIds`, `tipo`, `titulo`, `corpo?`, `dados?`, `chaveDeDeduplicacao?` e `organizacaoId?`, com os limites da D41 e) vai ao destino **`GravarNotificacao`** (`src/modules/notificacoes/eventos/gravar-notificacao.destino.ts`), que grava direto, em `comSistema`, uma notificação por usuário com vínculo `ativo` na empresa do evento (sem fila do pg-boss). Primeiros publicadores na S5.
  - **Descartes** (log `warn`, sem erro e sem nova tentativa): evento sem empresa (`organizacao_id` nulo; aviso sem empresa só pelo `NotificacoesService.avisarSemEmpresa`, dentro do worker, como o da S2.5); usuários sem vínculo ativo na empresa (o log leva o id do evento, a empresa, a contagem e os ids; os outros do lote são gravados; nenhum e-mail sai). Todos descartados: nada é gravado e o evento sai como entregue.
  - **Recusas** (erro: o evento volta ao outbox até a 10ª tentativa): payload fora do schema (inclusive `usuarioIds` vazio ou o campo reservado `dados.deduplicacao`) e `organizacaoId` do payload diferente da empresa do evento (`EmpresaDaNotificacaoDivergente`). O despachante ainda não distingue erro permanente (P-29).
  - **Deduplicação.** A chave (`chaveDeDeduplicacao` do payload ou, sem ela, `outbox:<id do evento>`) é gravada em `dados.deduplicacao`. Com trava de transação (`pg_advisory_xact_lock`) por empresa + tipo + chave, o mesmo aviso não é gravado duas vezes, nem quando o evento é entregue de novo. A busca não tem índice (P-29).
- **Operação: banco recriado.** Se o banco for recriado e a sequência do outbox reiniciar, **limpe o schema `pgboss` junto**: os ids de evento se repetem, o id determinístico do job colide com um job antigo e o pg-boss descarta o novo em silêncio (o e-mail não sai).
- **Idempotência.** A chave vale por usuário + empresa ativa + método + URL com a query; o corpo entra por hash SHA-256 do JSON com as chaves ordenadas. Validade de 48 h. Resposta 5xx libera a chave (o cliente pode repetir). Por isso a chave do header não basta para dinheiro: toda escrita financeira tem também uma chave natural única no banco (§7). Códigos em §13.
- **Limpeza** (`LimpezaDeRegistrosService`, esqueleto): apaga em lotes de 5.000, em contexto de sistema, eventos do outbox processados há mais de 30 dias (o desistido fica) e chaves de idempotência vencidas. Nunca toca dado financeiro nem auditoria.
- **Observabilidade.** `RastreadorDeErros`: `SentryRastreador` só quando `SENTRY_DSN` existe; sem ele, `LogRastreador` (log com `alerta: true`). Erro 500 da API e falha de job vão ao rastreador com ids e o molde da rota (`/api/v1/titulos/:id`), nunca o caminho real. O `beforeSend` troca a mensagem de erro do Prisma/Postgres por `nome código` e só deixa passar os extras `requestId`, `metodo`, `caminho`, `job`, `varredura`, `eventoId`, `tipo` e `codigo`.
- **Auditoria** (§9): o `Auditor` troca por `[redigido]` o valor de todo campo sensível de `antes`/`depois`, em qualquer nível (mesma lista da redação do logger), e corta o `user_agent` em 512 caracteres.

---

## 11. Integrações

Portas no domínio, adaptadores em `infra/integracoes/<provedor>`. O resto do sistema só conhece a interface.

```ts
// Gera e acompanha cobranças (receber). Não paga nada.
export interface ProvedorDeCobranca {
  readonly codigo: 'asaas' | 'sicoob';
  criar(entrada: NovaCobranca): Promise<CobrancaCriada>;
  consultar(id: string): Promise<SituacaoDaCobranca>;
  cancelar(id: string): Promise<void>;
  interpretarEvento(corpo: unknown, cabecalhos: CabecalhosHttp): EventoDeCobranca; // valida assinatura/token
}

// Executa e acompanha pagamentos (pagar). Sem implementação no MVP (P-02).
export interface ProvedorDePagamento {
  readonly codigo: string;
  agendar(entrada: NovoPagamento): Promise<PagamentoAgendado>;
  consultar(id: string): Promise<SituacaoDoPagamento>;
  cancelar(id: string): Promise<void>;
  interpretarEvento(corpo: unknown, cabecalhos: CabecalhosHttp): EventoDePagamento;
}

// Fiscal: só a interface no MVP (D9).
export interface ProvedorFiscal { emitir(...): ...; consultar(...): ...; cancelar(...): ...; }

// Extratos: um leitor por formato.
export interface LeitorDeExtrato { ler(arquivo: Buffer, mapeamento?: MapeamentoCsv): LinhaLida[]; }
```

**Fluxo de evento do provedor (molde do iFood no ZGo):**
1. `POST /webhooks/asaas`: valida o token → `INSERT integracao_eventos (status recebido)` com `evento_id` único → responde 200 (sem regra de negócio na requisição).
2. `cobrancas.triagem` (worker, `comSistema`): lê o evento → acha a cobrança → em uma transação, faz a baixa (RN-21), grava auditoria e outbox → marca `processado`.
3. Evento repetido bate no UNIQUE e é ignorado; evento que falhar tenta de novo e, no limite, vira `falhou` com alerta.
4. `cobrancas.conferir` consulta as pendentes no provedor uma vez por dia.

A conta do gateway (saldo no Asaas) é uma `contas_financeiras` do tipo `gateway`. O saque para o banco é uma **transferência entre contas** da mesma empresa.

---

## 12. Fluxos principais

**12.1 Contas a pagar**
```mermaid
flowchart LR
  A[Criar título] --> B{Linha digitável repetida?}
  B -- sim --> X[409/422 bloqueado RN-07a]
  B -- não --> C{Fornecedor+valor+vencimento?}
  C -- sim --> D[possivel_duplicidade: confirmar + justificativa] --> E
  C -- não --> E{Regra de aprovação?}
  E -- sim --> F[aguardando_aprovacao] --> G[Aprovadores por nível] --> H[aberto]
  E -- não --> H
  H --> I[Agendar data programada] --> J[Baixa total ou parcial]
  J --> K[Movimentação no livro + saldo] --> L[Conciliação com o extrato]
```

**12.2 Contas a receber** — criar → (cobrança no provedor, se ativo) → recebimento manual **ou** confirmação do provedor → movimentação (bruto) + taxa do provedor (gateway) na categoria de natureza `financeira` com a função `taxa_provedor` (D44 c; resultado financeiro na DRE) → parcela liquidada → conciliação.

**12.3 Conciliação**
```mermaid
flowchart LR
  A[Upload OFX/CSV] --> B[Job lê e marca: nova / já importada / possível duplicada]
  B --> C[Pré-visualização] --> D{Confirmar?}
  D -- não --> Z[descartada]
  D -- sim --> E[extrato_linhas] --> F[Sugestões: valor, data ±3d, texto]
  F --> G{Usuário}
  G -- aceita --> H[Conciliação ativa]
  G -- cria movimentação a partir da linha --> H
  G -- liga manualmente N:N com soma igual --> H
  H -- desconciliar + justificativa --> I[desfeita, linha volta a não conciliada]
```

**12.4 Transferência intragrupo** — usuário com `grupo.intragrupo.operar` e `bancario.movimentar` nas duas empresas → `comIntragrupo` → lock das duas contas (ordem por id) → saída na origem + entrada no destino com o mesmo `par_id`, `intragrupo = true`, contraparte preenchida → `operacoes_intragrupo` → auditoria nas **duas** empresas → COMMIT. Empréstimo: idem + título a receber (credora) e a pagar (devedora), espelhados, nas categorias patrimoniais com as funções `emprestimo_intragrupo_concedido` (credora) e `emprestimo_intragrupo_tomado` (devedora); juros, quando houver, nas categorias financeiras com as funções `juros_intragrupo_recebidos` e `juros_intragrupo_pagos` (D44 c). A eliminação no consolidado (§12.5) vem da marca da movimentação e do título (`intragrupo = true`, contraparte do grupo), não da categoria: as categorias de juros intragrupo servem só à apresentação (D44 e).

**12.5 Consolidação** — `comGrupo` → busca DRE/fluxo de cada empresa do grupo → soma → **elimina** movimentações e rateios com `intragrupo = true` / contraparte do grupo → devolve total do grupo + colunas por empresa (comparativo). Nada é gravado: o consolidado é sempre calculado.

---

## 13. Erros (códigos novos)

Formato igual ao ZGo (`{ erro: { codigo, mensagem, detalhes, requestId } }`).

| HTTP | Códigos |
| --- | --- |
| 400 | `validacao` (`ErroValidacao.deZod`, com `detalhes.campos`; inclui justificativa acima de 500 caracteres), `cursor_invalido` (cursor de listagem adulterado ou ilegível), `dinheiro_invalido`, `percentual_invalido`, `documento_invalido`, `competencia_invalida`, `data_invalida`, `periodo_invalido`, `fuso_invalido` (lançados como `ErroValidacao` pelos value objects de `domain/valores`; nos schemas da API a entrada é conferida antes e o erro sai como `validacao` com o caminho do campo), `acao_desconhecida` (ação que a máquina não tem), `estado_desconhecido` (status gravado fora da máquina) (§8), `idempotency_key_obrigatoria` (mutação sem o header `Idempotency-Key` ou fora do formato `^[\w-]{8,100}$`) |
| 401 | `nao_autenticado` (`ErroNaoAutenticado`; sem cookie de sessão), `sessao_invalida` (sessão inexistente, revogada, vencida, ociosa ou sem vínculo ativo na empresa ativa; também a repetição do logout), `credenciais_invalidas` (login: e-mail, senha, conta inativa ou bloqueada, sempre a mesma resposta; §6) |
| 403 | `sem_permissao` (`ErroPermissao`, `detalhes.permissao`; `exigir` ou `contextoGrupo`, S1.5), `csrf_invalido` (mutação com sessão sem o header `X-CSRF-Token` ou com token diferente), `sem_organizacao_ativa` (rota de empresa sem empresa ativa na sessão; `contextoOrg`/`contextoGrupo`, S1.5), `origem_nao_permitida` (transição não aceita a origem; §8), `modulo_inativo` (`detalhes.modulo`; módulo desligado na empresa ativa: `exigirModulo` ou, com `grupos`, `contextoGrupo`; S2.2, D34), `aprovador_e_criador`, `sem_vinculo_grupo` (leitura consolidada sem vínculo ativo com o grupo ativo da empresa ativa; `contextoGrupo`, S1.5), `sem_permissao_contraparte`, `somente_admin_plataforma` (rota `/plataforma` chamada por quem não é admin da plataforma ativo; `exigirAdminPlataforma`, S2.3, D35), `segundo_fator_nao_cadastrado` (rota `/plataforma` de admin sem 2FA ativo; `exigirSegundoFator`, S2.4a, D36), `segundo_fator_exigido` (rota `/plataforma` de admin com 2FA ativo e sessão ainda não confirmada; `exigirSegundoFator`, S2.4a, D36). Desde a S2.8, os dois `segundo_fator_*` também nas rotas `/notificacoes` quando o usuário da sessão é admin da plataforma ativo (`exigirSegundoFatorSeAdmin`, D41 c) |
| 409 | `estado_alterado` (`ErroConflito`; o cliente relê e tenta de novo. No plano de contas, S3.5: `detalhes.versao` = a atual quando a `versao` enviada difere; no `reordenar`, `detalhes { id, versao }` da primeira linha desatualizada; sem `detalhes` quando a corrida acontece na gravação), `idempotencia_conflito` (mesma `Idempotency-Key` com outro corpo, URL ou empresa), `requisicao_em_andamento` (a primeira requisição com a chave ainda não terminou; tente de novo em instantes), `transicao_invalida` (`ErroTransicao`; `detalhes`: `maquina`, `acao`, `de`. Desde a S2.4b também nas ações da plataforma sobre a empresa, `maquina = 'organizacao'`, e ao destituir gestor já destituído, `maquina = 'gestor_grupo'`. Na S2.6, ao encerrar assinatura que já tem fim sem antecipar, `maquina = 'assinatura'`, `de = 'com_fim_definido'`. Na S3.4, ao ativar pessoa já ativa ou desativar pessoa já inativa, `maquina = 'pessoa'`, `acao` = `ativar` ou `desativar`, `de` = `ativa` ou `inativa`. Na S3.5, o mesmo para categoria, `maquina = 'categoria'`, e linha da DRE, `maquina = 'linha_dre'`. Na S3.7, para centro de custo, `maquina = 'centro_custo'`, `de` = `ativo` ou `inativo`), `categoria_codigo_existente` (criar ou alterar categoria com código de outra categoria da empresa, ativa ou inativa; S3.5), `linha_dre_codigo_existente` (o mesmo para a linha da DRE; S3.5), `centro_custo_codigo_existente` (criar ou alterar centro de custo com código de outro centro da empresa, ativo ou inativo, com comparação exata; sem `detalhes`; S3.7, D49 c), `linha_dre_ordem_existente` (criar linha com a ordem de outra, ou reordenar deixando duas linhas na mesma ordem, inclusive com uma linha fora da lista; S3.5), `pessoa_documento_existente` (criar ou alterar pessoa com CPF ou CNPJ que já é de outra pessoa da empresa, ativa ou inativa; sem `detalhes`; S3.4, D46), `conta_nome_existente` (criar ou renomear conta financeira com o nome de outra conta da empresa, ativa ou inativa, sem diferenciar maiúsculas; sem `detalhes`; S3.6, D48 g), `conta_bancaria_existente` (criar ou alterar conta com o mesmo `bancoCodigo` + `agencia` + `conta` de outra conta **do mesmo tipo** na empresa, ativa ou inativa; sem `detalhes`; S3.6, D48 g), `membro_existente` (convite para quem já tem vínculo `ativo` ou `suspenso` na empresa; S1.7), `plano_codigo_existente` (`detalhes.codigo`; criar plano com código que já existe; S2.3), `plano_com_assinaturas` (`detalhes.assinaturasVigentes`; PATCH que retira módulo de plano com assinatura vigente sem `confirmarImpacto: true`; S2.3, D35 e), `segundo_fator_ja_ativo` (iniciar o cadastro do 2FA com o 2FA já ativo; S2.4a), `segundo_fator_sem_cadastro_pendente` (confirmar o cadastro sem cadastro pendente: nunca iniciado ou já ativo; S2.4a), `segundo_fator_nao_cadastrado` (verificar ou regenerar códigos sem 2FA ativo; S2.4a; o mesmo código sai como 403 nas rotas `/plataforma`), `organizacao_documento_existente` (criar empresa com CPF ou CNPJ que já existe na plataforma; sem `detalhes`, D37 g; S2.4b), `organizacao_nao_ativa` (`detalhes.status`; reenviar o convite de empresa fora de `ativa`, ou pôr num grupo, como titular ou incluída, empresa fora de `ativa`; S2.4b), `sem_convite_pendente` (reenviar o convite sem primeiro admin `convidado`; S2.4b), `empresa_em_outro_grupo` (titular ou empresa incluída que já está num grupo, inclusive no mesmo; D17, S2.4b), `titular_do_grupo` (retirar a titular do grupo; S2.4b), `grupo_inativo` (incluir empresa ou nomear gestor em grupo dissolvido; S2.4b), `gestor_existente` (nomear quem já é gestor ativo do grupo; S2.4b), `vigencia_retroativa` (`detalhes.ultimaVigenteDe`; nova assinatura com `vigenteDe` antes do início da última versão do titular; S2.6, D39 a), `vigencia_sobreposta` (corrida barrada pela exclusion constraint de vigência, SQLSTATE `23P01`; o cliente relê e tenta de novo; S2.6), `empresa_coberta_pelo_grupo` (`detalhes.assinaturaDoGrupoId`; assinatura própria de empresa cujo grupo ativo tem assinatura que alcança `vigenteDe`; RN-23, D39 c), `assinatura_propria_agendada` (`detalhes.assinaturaId`, `detalhes.vigenteDe`; incluir empresa num grupo com assinatura, ou criar a assinatura do grupo, quando um membro tem assinatura própria que só começa depois do fim do mês pago; P-16, D39 d), `sem_assinatura_vigente` (encerrar sem nenhuma assinatura valendo de hoje em diante; D39 b). `organizacao_nao_ativa` e `grupo_inativo` também saem ao criar assinatura (S2.6), `linha_digitavel_duplicada`, `extrato_ja_importado`, `estorno_existente` |
| 422 | `token_invalido` (link de senha, convite ou verificação do auto-cadastro, S2.5, fora do formato, inexistente, usado, vencido, de usuário inativo ou de outra finalidade; convite de outro usuário no aceite logado; vínculo que não está mais `convidado` ou empresa fora de `ativa`; §6), `senha_fraca` (`PoliticaDeSenha`; `detalhes.motivo`: `curta`, `longa` ou `comum`; também na confirmação do auto-cadastro, S2.5), `cadastro_nao_confirmado` (aprovar auto-cadastro cujo admin de origem ainda não verificou o e-mail pelo link; sem `detalhes`; S2.5, D38 d), `convite_exige_login` (aceite público de convite por quem já tem senha: use `aceitar-convite-logado`), `proprio_vinculo` (ação da equipe sobre o vínculo de quem chama; S1.7), `ultimo_admin` (suspender, rebaixar ou negar `equipe.gerenciar` do último admin efetivo da empresa; D32 (b)), `concessao_acima_do_proprio` (papel `admin_empresa` ou extra acima do que quem concede tem; `detalhes.papel` ou `detalhes.permissoes`; D32 (k)), `possivel_duplicidade` (com `detalhes.existentes`), `aprovacao_pendente`, `rateio_nao_fecha`, `baixa_acima_do_saldo`, `baixa_acima_do_aprovado`, `conciliacao_soma_diferente`, `titulo_com_baixas`, `categoria_sem_linha_dre`, `contas_de_grupos_diferentes`, `justificativa_obrigatoria` (RN-17/D20: ausente ou com menos de 10 caracteres após aparar; desde a S2.9, o texto é normalizado em NFC e os caracteres invisíveis `\p{Cf}` não contam; `detalhes.minimo`; também o `motivo` do suporte, D42), `codigo_invalido` (código do 2FA errado, fora da janela, já usado ou código de recuperação inexistente ou consumido; S2.4a), `usuario_inexistente` (nomear gestor com e-mail sem conta; S2.4b), `usuario_inativo` (nomear gestor com conta inativa; S2.4b), `vigencia_no_passado` (`detalhes.hoje`; `vigenteDe` antes de hoje no fuso do titular; S2.6, D39 a), `plano_inativo` (assinatura com plano inativo quando o `planoId` muda em relação à última versão; D35 g, D39 a), `modulo_ja_no_plano` (`detalhes.modulos`; extra que o plano já tem; D39 a), `encerramento_invalido` (`detalhes.hoje` com `ate` no passado, ou `detalhes.vigenteDe` com `ate` antes do início de uma assinatura agendada; D39 b), `arquivo_origem_nao_permitida` (pedido de envio de categoria que só a API gera, hoje `exportacao`; D40 b), `arquivo_tipo_nao_aceito` (mime que a categoria não aceita; D40 b), `arquivo_grande_demais` (tamanho acima do máximo da categoria; D40 b), `arquivo_nao_enviado` (confirmar sem o objeto no storage; D40 c), `arquivo_diferente_do_pedido` (o objeto chegou com mime ou tamanho diferente do pedido e foi removido; peça outro envio; D40 c), `arquivo_nao_confirmado` (URL de leitura de arquivo ainda pendente; D40 c), `modelo_invalido` (`PUT /plataforma/modelo-plano-de-contas` com regra entre itens violada; `detalhes.problemas` = lista de `{ regra, codigo }`, até 100, na ordem das regras; S3.2, D44 d. Regras: `codigo_repetido`, `ordem_repetida`, `pai_inexistente`, `pai_analitico`, `natureza_diferente_do_pai`, `ciclo`, `profundidade_excedida`, `linha_inexistente`, `linha_nao_soma`, `linha_dre_obrigatoria`, `linha_dre_proibida`, `linha_soma_ausente`, `funcao_repetida`, `funcao_em_sintetica`, `funcao_natureza_incompativel`, `funcao_ausente`. `codigo` é o código da linha ou categoria que viola; em `funcao_ausente`, o nome da função que falta; em `linha_soma_ausente`, `null`), `modelo_plano_de_contas_vazio` (`POST /plataforma/organizacoes` ou `aprovar` com o modelo do plano de contas sem linhas da DRE ou sem categorias: nada é gravado, a empresa não nasce ou continua `pendente`; sem `detalhes`; S3.3, D45 e). **Plano de contas da empresa (S3.5, D43, D47 c)**, sem `detalhes` salvo onde indicado; as 16 da categoria saem na ordem em que a `ConferenciaDaCategoria` confere, e só a primeira volta: `categoria_pai_inexistente` (pai que não existe na empresa, inclusive id de outra empresa), `categoria_pai_analitica`, `categoria_natureza_diferente_do_pai`, `categoria_ciclo` (o novo pai está dentro da própria subárvore), `categoria_profundidade_excedida` (a categoria ou a descendente mais funda ficaria a 99 níveis ou mais), `categoria_com_filhas` (categoria com filhas, ativas ou inativas, virando analítica ou mudando de natureza), `categoria_pai_inativo` (categoria ativa sob pai inativo: criar, mover ou ativar), `categoria_com_filha_ativa` (desativar com filha ativa), `linha_dre_inexistente` (linha que não existe na empresa; no `reordenar`, com `detalhes.id`), `categoria_sem_linha_dre` (analítica não patrimonial sem linha), `categoria_linha_dre_proibida` (sintética ou patrimonial com linha; virar sintética ou patrimonial exige `linhaDreId: null`), `linha_dre_nao_soma` (linha `subtotal`), `linha_dre_inativa` (categoria ativa em linha inativa), `categoria_funcao_em_sintetica`, `categoria_funcao_natureza_incompativel` (a natureza não é a que a função exige), `categoria_funcao_exige_ativa` (desativar categoria com função, ou função para categoria inativa); fora das 16: `categoria_com_outra_funcao` (atribuir função a categoria que já tem outra), `linha_dre_sinal_incompativel` (PATCH da linha com sinal incoerente com o `tipo` gravado: `soma` exige sinal, `subtotal` não tem), `linha_dre_com_categoria_ativa` (desativar linha com categoria ativa apontando; `detalhes.categoriasAtivas` = quantas); contas financeiras (S3.6, D48): `data_saldo_inicial_futura` (`dataSaldoInicial` depois de hoje no fuso da empresa, no POST ou no PATCH que muda a data; `detalhes.hoje` = o hoje usado, `AAAA-MM-DD`), `conta_em_uso` (PATCH que muda `tipo`, `saldoInicial` ou `dataSaldoInicial` de conta com uso: movimentação a partir da S6, linha de extrato a partir da S7; `detalhes.campos` = os campos recusados; RN-01), `conta_com_saldo` (desativar conta com `saldoAtual` diferente de zero; `detalhes.saldoAtual` = o saldo, string decimal com sinal); **centros de custo (S3.7, D49 b)**, na ordem em que a `ConferenciaDoCentroDeCusto` confere (só a primeira volta), sem `detalhes` salvo onde indicado: `centro_custo_pai_inexistente` (pai que não existe na empresa, inclusive id de outra empresa), `centro_custo_ciclo` (o novo pai é o próprio centro ou um descendente), `centro_custo_profundidade_excedida` (o centro ou o descendente mais fundo ficaria a 99 níveis ou mais abaixo da raiz), `centro_custo_pai_inativo` (centro ativo sob pai inativo: criar, mover ou ativar), `centro_custo_com_filho_ativo` (desativar com filho ativo; `detalhes.filhosAtivos` = quantos); **títulos, domínio (S4.1, D50; lançados pelas classes de `src/domain/titulos/`, as rotas que os devolvem entram a partir da S4.3)**: `parcelamento_invalido` (`detalhes.motivo`: `quantidade_fora_da_faixa` (fora de 1 a 360), `intervalo_fora_da_faixa` (dias fora de 1 a 365 ou meses fora de 1 a 12), `total_fora_da_faixa` (total ≤ 0 ou acima de `numeric(15,2)`), `parcela_sem_valor` (total em centavos menor que a quantidade, ou parcela informada ≤ 0); D50 a), `rateio_nao_fecha` (percentuais que não somam exatamente 100,0000%, ou valores que não somam o total; sem `detalhes`; D50 b), `rateio_linha_sem_valor` (linha com percentual 0 ou valor ≤ 0, inclusive depois do arredondamento; sem `detalhes`), `rateio_linha_repetida` (o mesmo par categoria + centro de custo em duas linhas; sem `detalhes`), `encargos_invalidos` (`detalhes.motivo`: `percentual_fora_da_faixa` (multa ou juros acima de 100%), `desconto_negativo`, `desconto_sem_data`, `data_sem_desconto`, `desconto_maior_que_parcela` (desconto ≥ valor da parcela), `desconto_depois_do_vencimento` (`descontoAte` depois do vencimento); D50 c), `linha_digitavel_invalida` (`detalhes.motivo`, sem repetir a linha: `caracteres` (sobra algo além de dígitos, espaços, pontos e hífens), `tamanho` (nem 47 nem 48 dígitos; o código de barras de 44 fica de fora, P-33), `moeda` (bancário sem moeda 9), `dv_do_campo` (DV de um dos campos 1 a 3 do bancário), `dv_geral`, `fator_de_vencimento` (fator de 0001 a 0999), `produto` (arrecadação sem o 8 no início), `identificador_de_valor` (3º dígito da arrecadação fora de 6 a 9), `dv_do_bloco` (DV de um dos 4 blocos da arrecadação); D50 d), `titulo_com_baixas` (cancelar título com baixa não estornada; guard `semBaixasGuard`; sem `detalhes`; RN-05, D50 e) |
| 429 | `limite_excedido` (`ErroLimiteExcedido`; rate limit do login, do esqueci a senha, do link de senha, do 2FA (5 a cada 15 min por usuário, S2.4a), do auto-cadastro (5 por IP e 3 por e-mail por hora, S2.5), do pedido de envio de arquivo (30 por minuto por usuário, S2.7) ou limite geral por minuto; vale para todas as rotas; §6. No convite da equipe, S1.7, D32 (l), com `detalhes.motivo`: `convites_da_empresa` ou `reenvio_do_convite`) |
| 503 | `limite_indisponivel` (`ErroIndisponivel`; login, esqueci a senha, redefinir senha, aceite público de convite, as rotas do 2FA que conferem código (S2.4a) as duas rotas do auto-cadastro (S2.5) e o pedido de envio de arquivo (S2.7) com o Valkey configurado e fora: o rate limit fecha; §6), `armazenamento_nao_configurado` (`ErroIndisponivel`; as três rotas `/arquivos` sem `BLOB_READ_WRITE_TOKEN`: a API sobe e só elas respondem 503; S2.7, D40 f) |

**Códigos por rota no contrato (S1.3).** Cada resposta de erro do `contrato/openapi.json` pode trazer a extensão `x-codigos` com os `erro.codigo` que **aquela rota** devolve naquele status (ex.: `auth.login` → 401 `["credenciais_invalidas"]`); a mesma lista entra na `description`. Vem do campo `codigos` da `RotaDocumentada`, e o gerador recusa código num status que a rota não declara em `erros`.

**Repetição idempotente (S0.9).** A mesma `Idempotency-Key` com o mesmo corpo devolve o status e o corpo da primeira resposta, com o header `idempotent-replayed: true`. Regras da chave em §10.

---

## 14. Painel web (UI/UX igual ao ZGo)

> Referência para quando o painel começar. Na criação do `zflow-web`, esta seção vira `zflow-web/docs/frontend/01` e `02`, copiados do ZGo e adaptados. A API não depende de nada daqui.

- **Tokens:** cópia exata de `globals.css` e de `docs/frontend/01-identidade-visual.md` do ZGo (dark padrão, Signal Orange como único acento, Inter + JetBrains Mono, raio 12/16 px, profundidade por luminância). Componentes de `components/ui`, `data`, `form`, `layout`, `theme`.
- **Padrões de tela** do ZGo: Lista (título + 1 ação primária → filtros → tabela → cursor), Detalhe (código mono, badge, `acoesPermitidas`, abas incluindo **Histórico**), Formulário (`Sheet` para criação rápida, página para título com parcelas e rateio), `DataView` (tabela vira cards < 768 px).
- **Status financeiros pela regra de marca** (sem verde de sucesso, laranja = precisa de ação):

| Situação | Badge | Ícone |
| --- | --- | --- |
| Aberto / a vencer | neutro | `clock` |
| **Vencido · aguardando aprovação · possível duplicidade · não conciliado** | **attention (laranja)** | `alert-triangle`, `stamp`, `copy`, `git-compare-arrows` |
| Parcial | neutro com borda | `circle-dashed` |
| Liquidado / conciliado / aprovado | neutro | `check-circle-2` |
| Cancelado / rejeitado / estornado | muted | `x-circle`, `undo-2` |
| Erro | destructive | `alert-octagon` |

- **Valores:** `tabular-nums`, alinhados à direita, `Intl.NumberFormat('pt-BR')`. **Negativo com sinal "−" ou entre parênteses, nunca em vermelho** (vermelho é só para erro e ação irreversível). O front nunca soma nem calcula saldo.
- **Gráficos:** série principal laranja, demais em cinza (`--chart-*`); grid `#222`.
- **Seletor no topo da sidebar:** empresa **ou** "Grupo: <nome>" (visão consolidada), quando o usuário tem vínculo de grupo.
- **Menu** (montado por permissão e módulo, como o `nav-config.ts` do ZGo):

| Grupo | Itens |
| --- | --- |
| Visão geral | Início (dashboard) |
| Movimento | Contas a pagar · Contas a receber · Aprovações (contador) · Recorrências |
| Bancário | Contas e saldos · Extratos · Conciliação (contador de não conciliadas) · Transferências |
| Análise | Fluxo de caixa · DRE · Relatórios |
| Grupo (no modo grupo) | Consolidado · Comparativo · Operações intragrupo |
| Cobrança e fiscal | Cobranças · Notas fiscais |
| Cadastros | Clientes e fornecedores · Plano de contas · Centros de custo |
| Gestão | Equipe · Regras de aprovação · Integrações · Auditoria · Configurações · Minha assinatura |

- "**Novo lançamento**" é o botão primário do header (abre pagar/receber), como "Nova entrega" no ZGo.
- **Atalhos ⌘K:** ir para título por número/documento, nova conta a pagar, importar extrato.

---

## 15. Segurança (checklist do ZGo + financeiro)

- [ ] RLS em todas as tabelas de tenant, falha fechada; testes com o papel `zflow_app`
- [ ] Políticas de grupo e de intragrupo testadas (sem vínculo = 0 linhas; somente leitura no `comGrupo`)
- [ ] `movimentacoes`, `aprovacao_decisoes`, `auditoria_logs` sem UPDATE/DELETE (trigger + GRANT)
- [ ] Índice único da linha digitável (RN-07a)
- [ ] Segregação criador ≠ aprovador no service **e** em `CHECK`/trigger da `aprovacao_decisoes`
- [ ] Segredos de provedor cifrados com rotação de chave (como o ZGo)
- [ ] Webhook com token/assinatura, inbox e idempotência
- [ ] Upload de extrato: tamanho máximo, tipo, leitura em job (nunca na requisição), arquivo em bucket privado
- [ ] Arquivos (S2.7, D40): store **privado** do Vercel Blob; token só na variável `BLOB_READ_WRITE_TOKEN` (nunca no cliente, no log ou na resposta); envio e leitura só por URL pré-assinada curta (PUT 10 min, GET 5 min), que o painel não guarda nem registra em log; chave sem o nome enviado; `text/xml` recusado (XSS inline). O conteúdo não é inspecionado: quem ler OFX, CSV ou XML da NF trata como não confiável (limite de tamanho, XML sem entidades externas)
- [ ] Exportações com URL assinada curta e expiração
- [ ] Injeção de fórmula no CSV/XLSX (S10): célula que começa com `=`, `+`, `-`, `@`, tab ou CR recebe o prefixo `'` na exportação. Não se barra na entrada (razão social, endereço e outros textos podem começar assim)
- [ ] Logs com redação de documento, dados bancários e tokens
- [ ] 2FA para plataforma e papéis críticos (admin da plataforma: S2.4a, D36; papéis críticos de empresa: depois, D36 i)
- [ ] Backup com PITR e teste de restauração

### 15.1 Chave do 2FA (S2.4a)

**Variáveis** (comentadas no `.env.example`; validadas no `src/config/env.ts`; no `render.yaml`, nos serviços `zflow-api` e `zflow-worker`, com `sync: false`):

| Variável | Regra |
| --- | --- |
| `SEGUNDO_FATOR_CHAVE_CIFRA` | 32 bytes em base64 (gerar com `openssl rand -base64 32`). Cifra o segredo TOTP (AES-256-GCM) e, por HKDF, dá a chave do HMAC dos códigos de recuperação. **Obrigatória em produção**, o mesmo valor na API e no worker; sem ela, nenhum dos dois sobe. Fora de produção, sem ela, a chave é efêmera por processo |
| `SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR` | Só durante a rotação: **só decifra**. Exige a atual e não pode ser igual a ela (o `env.ts` recusa a subida) |

O valor da chave nunca vai para documento, commit, log ou conversa: fica só no painel do Render (e no `.env` local, se quiser fixar uma).

**Runbook de rotação**

1. Gere a chave nova com `openssl rand -base64 32`.
2. No Render, na API **e** no worker: copie o valor atual de `SEGUNDO_FATOR_CHAVE_CIFRA` para `SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR` e grave a nova em `SEGUNDO_FATOR_CHAVE_CIFRA`. Reinicie os dois.
3. Efeito imediato: os segredos já cadastrados continuam decifrando pela anterior; cadastros novos e resets passam a usar a nova. **Os códigos de recuperação de todos deixam de valer** (o HMAC usa só a chave atual): avise cada admin para regenerar os códigos (`POST /auth/segundo-fator/codigos-de-recuperacao`, com um código do app).
4. **Não remova a `_ANTERIOR` enquanto houver segredo cifrado com ela.** Ainda não há script de recifragem (`docs/03` S2.4a, "Ficou para depois"): hoje o segredo só é recifrado com a chave nova quando o usuário refaz o cadastro (depois do reset). Removida antes, todo 2FA antigo deixa de decifrar, e as rotas do 2FA e de `/plataforma` respondem 500 para esses usuários (só o reset resolve). O comentário "remover 24 h depois da troca" do `render.yaml` **não vale** para esta chave.
5. Chave vazada: faça a rotação (passos 1 e 2) e o reset de todos os admins (`npm run plataforma:resetar-2fa -- <email> --confirmar`, um por vez; o script mostra o banco de destino antes). Depois que todos refizerem o cadastro, remova a `_ANTERIOR`.

### 15.2 Chave dos dados bancários das pessoas (S3.4)

**Variáveis** (comentadas no `.env.example`; validadas no `src/config/env.ts`; no `render.yaml`, nos serviços `zflow-api` e `zflow-worker`, com `sync: false`). A cifra é montada por `montarCifradorAesGcm` (`src/composicao/cifradores.ts`, o mesmo do 2FA) e usada pelo `CofreDeDadosBancarios` (`src/modules/pessoas/services/cofre-de-dados-bancarios.ts`), com AAD `pessoas.dados_bancarios:<organizacao_id>:<pessoa_id>` (D43 e, D46 e).

| Variável | Regra |
| --- | --- |
| `CADASTROS_CHAVE_CIFRA` | 32 bytes em base64 (gerar com `openssl rand -base64 32`). Cifra a conta e a chave Pix das pessoas (AES-256-GCM). **Obrigatória em produção**, o mesmo valor na API e no worker; sem ela, nenhum dos dois sobe. **Guarde uma cópia fora do Render** (cofre de senhas da empresa): perdida a chave, os dados bancários gravados não voltam. Fora de produção, sem ela, a chave é efêmera por processo (aviso no log) e o que for cifrado não decifra depois de reiniciar |
| `CADASTROS_CHAVE_CIFRA_ANTERIOR` | Só durante a rotação: **só decifra**. Exige a atual e não pode ser igual a ela (o `env.ts` recusa a subida) |

Chave própria, separada da do 2FA e da de integrações: o vazamento de uma não abre as outras. O valor nunca vai para documento, commit, log ou conversa.

**Runbook de rotação**

1. Gere a chave nova com `openssl rand -base64 32` e guarde a cópia fora do Render.
2. No Render, na API **e** no worker: copie o valor atual de `CADASTROS_CHAVE_CIFRA` para `CADASTROS_CHAVE_CIFRA_ANTERIOR` e grave a nova em `CADASTROS_CHAVE_CIFRA`. Reinicie os dois.
3. Efeito imediato: os dados já gravados continuam decifrando pela anterior; gravações novas (criar, ou PATCH que muda os dados bancários) usam a nova.
4. **Não remova a `_ANTERIOR` enquanto houver dado cifrado com ela.** Ainda não há script de recifragem (`docs/03` S3.4, "Ficou para depois"): hoje um dado só passa para a chave nova quando alguém o altera. Removida antes, o `GET /pessoas/:id` responde 500 para quem tem `cadastros.gerenciar` nessas pessoas (a listagem e as escritas seguem; um PATCH com `dadosBancarios` novo regrava com a chave atual).
5. **Produção de verdade:** todo serviço publicado (inclusive staging) precisa rodar com `NODE_ENV=production`; sem isso o `env.ts` não exige a variável e, sem ela, a chave é efêmera.

---

## 16. Testes

- **Unidade (domínio):** `Dinheiro`, parcelamento, rateio, juros/multa/desconto, pontuação de conciliação, regras de aprovação (incluindo sobreposição), máquinas de estado, montagem da DRE e do fluxo, eliminação intragrupo.
- **Integração (banco real, como o `test:int` do ZGo):** RLS (empresa, grupo, intragrupo), duplicidade, baixa concorrente na mesma parcela, estorno, importação repetida, recorrência rodando duas vezes, webhook repetido.
- **Contrato:** `openapi:verificar` no CI.
- **Suíte de acesso (S1.9)** (`src/__tests__/acesso/`). É dirigida pelo contrato gerado (`rotasDoContrato()` em `matriz-de-acesso.ts`, o mesmo texto de `contrato/openapi.json`): toda rota nova entra sozinha. Cobre, em toda rota autenticada: 401 `nao_autenticado` sem cookie; 401 `sessao_invalida` com cookie fora do formato, com token desconhecido e com a sessão encerrada no logout; rota pública nunca dá 401 de sessão. Em toda rota com `x-permissao`: um caso por papel, e o catálogo (`PERMISSOES_POR_PAPEL`) decide quem passa; os negados recebem 403 `sem_permissao` (`detalhes.permissao`) só com o erro, e toda rota precisa de ao menos um papel que passe. Em toda rota com `{param}`: o admin da empresa A usa o id de um recurso da empresa B e recebe 404 `nao_encontrado`, igual ao de um id inexistente, com B intacta (linha e auditoria). Sessão derrubada (`sessao-derrubada.int.test.ts`): membro suspenso (pela API ou direto no banco) e empresa fora de `ativa` (`suspensa`, `pendente`, `rejeitada`) dão 401 na requisição seguinte em toda rota autenticada; a sessão do mesmo usuário em outra empresa segue; a sessão derrubada não volta com a reativação, só um login novo entra. `x-permissao` de grupo faz a suíte falhar até existir a matriz de grupo (S9).
  - **Rota nova com `:id` (`{param}` no contrato):** cadastre um fornecedor em `FORNECEDORES` (`src/__tests__/acesso/fornecedores-de-recurso.ts`), com o padrão `MÉTODO /caminho`, um corpo válido (o 404 tem de vir da busca pelo tenant, não da validação) e a função que cria o recurso na outra empresa e devolve o retrato. Sem fornecedor, a suíte falha de propósito dizendo o que cadastrar.
- Cada critério de aceite de `01-especificacao-produto.md` §9 tem pelo menos um teste nomeado com o código da regra (ex.: `RN-07a: recusa linha digitável repetida`).

---

## 17. Catálogo de rotas

> Fonte para o painel. Prefixo `/api/v1`. Cada rota entra aqui **quando é implementada** (tarefa do [`03-plano-de-desenvolvimento.md`](03-plano-de-desenvolvimento.md)), com permissão, módulo, corpo, resposta e erros. O contrato completo e tipado é o `contrato/openapi.json`; este catálogo explica o comportamento que o contrato não mostra.

**Formato de cada entrada (modelo):**

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `POST /titulos` | `titulos.criar` · pagar/receber | tipo, pessoaId, competencia, parcelas[], rateio[], encargos?, linhaDigitavel?, confirmarDuplicidade?, justificativa? | `TituloDto` com `acoesPermitidas` | 409 `linha_digitavel_duplicada` · 422 `possivel_duplicidade` (com `detalhes.existentes`), `rateio_nao_fecha` | S4.3 |

**Erros comuns a todas as rotas** (formato `{ erro: { codigo, mensagem, detalhes, requestId } }`; o `x-request-id` volta no cabeçalho): 400 `json_invalido` · 404 `rota_inexistente` · 413 `corpo_grande` (limite 100 kB) · 500 `erro_interno` (sem detalhe). Desde a S1.3, também 429 `limite_excedido` (limite geral por minuto, §6); toda resposta de `/api/v1` sai com `Cache-Control: no-store`. Desde a S1.5, toda rota de empresa (com `contextoOrg`) pode responder 403 `sem_organizacao_ativa`, e a que declara permissão, 403 `sem_permissao` (`detalhes.permissao`); a leitura consolidada (`contextoGrupo`, S9), também 403 `sem_vinculo_grupo` (§6 e §13). Desde a S2.2, a rota de um módulo que não é sempre ativo pode responder 403 `modulo_inativo` (`detalhes.modulo`). O gerador acrescenta esses códigos ao `x-codigos` do 403 das rotas com `permissao` ou com `modulo` fora dos sempre ativos. Desde a S2.3, toda rota `/plataforma` pode responder 403 `somente_admin_plataforma`, também acrescentado pelo gerador (`x-somente-admin-plataforma`); desde a S2.4a, também 403 `segundo_fator_nao_cadastrado` e `segundo_fator_exigido` (2FA do admin, D36).

**Saúde**

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /saude` (`saude.verificar`, tag `Saúde`) | pública · — | — | 200 `{ dados: { status: 'ok' \| 'degradado', banco: boolean, redis: boolean \| null, versao } }`. Só o banco fora derruba o status (500 com o mesmo envelope e `status: 'degradado'`); Valkey fora mantém 200 com `redis: false`; `null` sem `REDIS_URL` | 429 `limite_excedido` (limite geral, S1.3) · 500: `{ dados }` com `degradado` ou, em exceção, `Erro` (`oneOf` no contrato) | S0.3 · contrato S0.10 |

Usada pelo health check da hospedagem: `versao` é `VERSAO_API` (`src/config/versao.ts`), a mesma do `info.version` do contrato. Sem sessão, sem auditoria.

**Autenticação** (tag `Autenticação`; regras de cookie, CSRF, sessão, bloqueio e rate limit no §6)

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `POST /auth/login` (`auth.login`) | pública · — (rate limit 30/IP e 10/e-mail por 15 min) | `{ email, senha }` (e-mail até 254; senha de 1 a 200; campo a mais é recusado) | 200 `MeComCsrf`: `usuario { id, nome, email, adminPlataforma }`, `organizacaoAtiva { organizacaoId, nome, papel, grupoId, permissoes[], modulos[] } \| null` (`modulos`: enum dos 13 códigos; S2.2), `vinculos[]`, `grupos[]`, `cadastrosEmAnalise[]` (S2.5), `csrfToken`. Grava os cookies `sid` e `csrf` | 400 `validacao` · 401 `credenciais_invalidas` · 429 `limite_excedido` · 503 `limite_indisponivel` | S1.3 |
| `GET /auth/me` (`auth.me`) | autenticada (cookie `sid`) · — | — | 200 `MeComCsrf` (o mesmo do login); regrava o cookie `csrf` | 401 `nao_autenticado`, `sessao_invalida` · 429 `limite_excedido` | S1.3 |
| `POST /auth/logout` (`auth.logout`) | autenticada + `X-CSRF-Token` · — | — (header `Idempotency-Key` obrigatório) | 200 `{ saiu: true }`. Revoga a sessão e apaga os cookies `sid` e `csrf` | 400 `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido` · 409 `requisicao_em_andamento`, `idempotencia_conflito` · 429 `limite_excedido` | S1.3 |
| `POST /auth/trocar-organizacao` (`auth.trocarOrganizacao`) | autenticada + `X-CSRF-Token` · — | `{ organizacaoId }` (uuid) | 200 `Me` (sem `csrfToken`: o token não muda) com a nova `organizacaoAtiva` | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido` · 404 `nao_encontrado` · 429 `limite_excedido` | S1.3 |
| `POST /auth/esqueci-senha` (`auth.esqueciSenha`) | pública · — (rate limit 30/IP e 10/e-mail por 15 min; `x-sem-idempotencia`) | `{ email }` (até 254; campo a mais é recusado) | 200 `{ solicitado: true }`, sempre, exista o e-mail ou não. Conta ativa recebe o link por e-mail (30 min, uso único) | 400 `validacao` · 429 `limite_excedido` · 503 `limite_indisponivel` | S1.4 |
| `POST /auth/redefinir-senha` (`auth.redefinirSenha`) | pública · — (rate limit 30/IP por 15 min; `x-sem-idempotencia`) | `{ token, senha }` (token do parâmetro `token` da URL do e-mail, até 200; senha de 1 a 1024 no corpo, 8 a 200 pela política) | 200 `{ senhaAlterada: true }`. Não faz login nem mexe em cookie | 400 `validacao` · 422 `senha_fraca`, `token_invalido` · 429 `limite_excedido` · 503 `limite_indisponivel` | S1.4 |
| `POST /auth/aceitar-convite` (`auth.aceitarConvite`) | pública · — (rate limit 30/IP por 15 min; `x-sem-idempotencia`). Só para conta nova (senha `'!'`) | `{ token, senha }` (como na redefinição) | 200 `{ conviteAceito: true, organizacaoId }`. Não faz login | 400 `validacao` · 422 `senha_fraca`, `token_invalido`, `convite_exige_login` · 429 `limite_excedido` · 503 `limite_indisponivel` | S1.4 |
| `POST /auth/aceitar-convite-logado` (`auth.aceitarConviteLogado`) | autenticada + `X-CSRF-Token` · — | `{ token }` (header `Idempotency-Key` obrigatório) | 200 `{ conviteAceito: true, organizacaoId }`. A empresa ativa da sessão não muda | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido` · 409 `requisicao_em_andamento`, `idempotencia_conflito` · 422 `token_invalido` · 429 `limite_excedido` | S1.4 |
| `GET /auth/segundo-fator` (`auth.segundoFator.obter`) | autenticada · — | — | 200 `{ cadastrado, ativadoEm, codigosRestantes, sessaoConfirmada }`: `cadastrado` só com o 2FA ativo (pendente conta como `false`); `ativadoEm` date-time ou `null`; `codigosRestantes` = códigos de recuperação não usados (0 sem 2FA ativo); `sessaoConfirmada` = a sessão atual já confirmou. Nunca o segredo | 401 `nao_autenticado`, `sessao_invalida` · 429 `limite_excedido` | S2.4a |
| `POST /auth/segundo-fator/cadastro` (`auth.segundoFator.iniciarCadastro`) | autenticada + `X-CSRF-Token` · — (`x-sem-idempotencia`) | — | 200 `{ segredo, otpauthUri }`, **uma única vez**: segredo TOTP em Base32 e `otpauth://totp/ZFlow:<e-mail>?...` para o QR code. O cadastro fica pendente; um pendente anterior é substituído | 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido` · 409 `segundo_fator_ja_ativo` · 429 `limite_excedido` | S2.4a |
| `POST /auth/segundo-fator/cadastro/confirmar` (`auth.segundoFator.confirmarCadastro`) | autenticada + `X-CSRF-Token` · — (rate limit 5 por usuário a cada 15 min; `x-sem-idempotencia`) | `{ codigo }` (6 dígitos; campo a mais é recusado) | 200 `{ sessaoConfirmada: true, codigosRecuperacao[] }`: ativa o 2FA, confirma a sessão atual e devolve os 10 códigos de recuperação (`xxxxx-xxxxx`) **uma única vez** | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido` · 409 `segundo_fator_sem_cadastro_pendente` · 422 `codigo_invalido` · 429 `limite_excedido` · 503 `limite_indisponivel` | S2.4a |
| `POST /auth/segundo-fator/verificar` (`auth.segundoFator.verificar`) | autenticada + `X-CSRF-Token` · — (rate limit 5 por usuário a cada 15 min; `x-sem-idempotencia`) | `{ codigo }` (6 dígitos) **ou** `{ codigoRecuperacao }` (1 a 20 caracteres; maiúsculas, espaço e hífen aceitos), exatamente um dos dois; campo a mais é recusado | 200 `{ sessaoConfirmada: true, codigosRestantes }`: confirma a sessão atual | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido` · 409 `segundo_fator_nao_cadastrado` · 422 `codigo_invalido` · 429 `limite_excedido` · 503 `limite_indisponivel` | S2.4a |
| `POST /auth/segundo-fator/codigos-de-recuperacao` (`auth.segundoFator.regenerarCodigos`) | autenticada + `X-CSRF-Token` · — (rate limit 5 por usuário a cada 15 min; `x-sem-idempotencia`) | `{ codigo }` (6 dígitos do app; código de recuperação não serve) | 200 `{ codigosRecuperacao[] }`: 10 códigos novos, **uma única vez**; a lista anterior deixa de valer | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido` · 409 `segundo_fator_nao_cadastrado` · 422 `codigo_invalido` · 429 `limite_excedido` · 503 `limite_indisponivel` | S2.4a |

- **Sem `Idempotency-Key` no login e na troca** (`x-idempotente: false` com o motivo em `x-sem-idempotencia`). Login: não há sessão antes dele, e a resposta traz o `csrfToken`, um segredo que não pode ficar guardado para repetição. Troca: é naturalmente idempotente, e a própria troca muda a empresa que compõe a chave. Decisão: D27 (`docs/01` §2).
- **Login.** E-mail inexistente, senha errada, usuário inativo, senha inutilizável (convite não aceito) e conta bloqueada: sempre 401 `credenciais_invalidas`, com tempo parecido. A 5ª falha seguida bloqueia por 15 min. Revoga a sessão anterior do navegador. A empresa ativa é o primeiro vínculo ativo; sem vínculo, `organizacaoAtiva: null`. Auditoria `auth.login` (só o sucesso). Exemplo de erro: `{ "erro": { "codigo": "credenciais_invalidas", "mensagem": "...", "requestId": "..." } }`.
- **`vinculos`** lista só vínculos ativos em empresas ativas (sem convites); **`grupos`**, só vínculos ativos com grupos ativos. **`permissoes`** são as efetivas (papel + extras − negadas, e as do grupo se a empresa for do grupo do usuário) **∩ permissões dos módulos ativos** (S2.2, D34): a de um módulo desligado não aparece, mesmo dada como extra.
- **`cadastrosEmAnalise`** (S2.5, login, `/auth/me` e troca): os auto-cadastros (`POST /cadastro`) do usuário ainda não liberados, mais recentes primeiro: `{ organizacaoId, nomeFantasia, status }`, com `status` `pendente` (aguarda a aprovação da Zanart) ou `rejeitada` (recusado, terminal). Lista vazia para quem não fez auto-cadastro ou já teve a empresa aprovada (aí ela aparece em `vinculos`). Enquanto só há cadastro em análise, `organizacaoAtiva` é `null` e as rotas de empresa respondem 403 `sem_organizacao_ativa`. Exemplo: `"cadastrosEmAnalise": [{ "organizacaoId": "...", "nomeFantasia": "Loja Exemplo", "status": "pendente" }]`.
- **`modulos`** (S2.2, login, `/auth/me` e troca): os módulos ativos da empresa ativa, na ordem do catálogo (`nucleo`, `contas_a_pagar`, `contas_a_receber`, `bancario`, `fluxo_de_caixa`, `dre`, `grupos`, `aprovacoes`, `relatorios`, `auditoria`, `fiscal`, `cobranca`; `assinaturas` nunca aparece). São os sempre ativos (`nucleo`, `contas_a_pagar`, `contas_a_receber`, `relatorios`, `auditoria`) + os do plano da assinatura que cobre a empresa (a do grupo, se houver vigente; senão a própria; RN-23) + os extras dela. Sem assinatura vigente, só os sempre ativos. Lidos do banco a cada chamada: depois de a plataforma ligar ou desligar um módulo, o painel relê o `/auth/me`. O painel usa a lista para esconder menus; a API recusa a rota com 403 `modulo_inativo` de qualquer forma (§6). Exemplo de empresa sem assinatura: `"modulos": ["nucleo", "contas_a_pagar", "contas_a_receber", "relatorios", "auditoria"]`.
- **Logout repetido.** Repetir com a mesma `Idempotency-Key` depois do logout responde **401 `sessao_invalida`**, não a resposta guardada: a autenticação vem antes da idempotência e a sessão já acabou. O painel trata esse 401 como "já saiu". Auditoria `auth.logout`.
- **Troca de organização.** Só para empresa `ativa` com vínculo `ativo` do usuário; qualquer outra (sem vínculo, convite, vínculo suspenso, empresa suspensa ou de outro cliente) → 404, sem revelar se a empresa existe. Logout concorrente → 401 `sessao_invalida`. Auditoria `auth.trocar_organizacao` (empresa antes e depois).
- **Sessão inválida em qualquer rota autenticada:** se a empresa ativa da sessão deixou de ter vínculo ativo, a sessão é revogada e a resposta é 401 `sessao_invalida`; o painel volta ao login.
- **Senha e convite (S1.4)** (regras completas no §6; decisões D28 e D29). As três rotas públicas não usam `Idempotency-Key` (`x-sem-idempotencia`): não há sessão para compor a chave e o token do link é de uso único. Os links do e-mail abrem as telas do painel `/redefinir-senha?token=` e `/aceitar-convite?token=`; o painel manda o `token` da URL no corpo.
- **Esqueci a senha.** A resposta não revela se o e-mail existe. O link sai pelo worker (fila `auth.enviar-email`, §10), no máximo um a cada 2 min e 5 por hora por usuário; o pedido novo anula o link anterior. Sem auditoria (vira evento do outbox).
- **Redefinir senha.** Desbloqueia a conta (zera falhas e bloqueio, D28), marca o e-mail como verificado, anula os outros links e **revoga todas as sessões** do usuário: o painel leva ao login. Auditoria `auth.redefinir_senha`. Exemplo de erro: `{ "erro": { "codigo": "senha_fraca", "mensagem": "...", "detalhes": { "motivo": "comum" }, "requestId": "..." } }` (`motivo`: `curta`, `longa` ou `comum`).
- **Aceitar convite (público).** Só para quem ainda não tem senha: define a senha e ativa o vínculo. Quem já tem senha (inclusive o convidado que usou o esqueci a senha antes) recebe 422 `convite_exige_login`: o painel pede login e chama `aceitar-convite-logado`. Auditoria `auth.aceitar_convite`.
- **Aceitar convite logado.** O token precisa ser do usuário da sessão; de outro usuário → 422 `token_invalido`. A senha não muda; para entrar na empresa nova, use `trocar-organizacao`. Auditoria `auth.aceitar_convite`.
- **`token_invalido` no aceite** também quando o vínculo já não está `convidado` (aceito antes ou suspenso) ou a empresa não está `ativa`; nesse caso o token **não** é consumido (a transação desfaz).
- **2FA (S2.4a, D36;** regras completas e fluxo no §6, banco no §5.6**).** Rotas do próprio usuário, sem empresa ativa e sem módulo; hoje só as rotas `/plataforma` e, para o admin da plataforma, as `/notificacoes` (S2.8) exigem o 2FA (403 `segundo_fator_nao_cadastrado` ou `segundo_fator_exigido`). Envelope `{ dados }`.
- **Segredo e códigos aparecem uma única vez.** `segredo`/`otpauthUri` no cadastro e `codigosRecuperacao` na confirmação e na regeneração. Nenhuma rota os devolve de novo; por isso nenhuma das escritas usa `Idempotency-Key` (a resposta guardada os exporia; no `verificar`, o corpo traz o código e já há anti-replay). O painel mostra e pede para o usuário guardar antes de sair da tela.
- **Cadastro.** Com o 2FA já ativo → 409 `segundo_fator_ja_ativo` (não há rota para desativar; o reset é pelo operador, §6). Chamar de novo com o cadastro pendente gera outro segredo e o anterior deixa de valer: o painel deve usar o QR code da última resposta. Confirmar sem cadastro pendente (nunca iniciado ou já ativo) → 409 `segundo_fator_sem_cadastro_pendente`. Auditoria `auth.segundo_fator.cadastrado` na confirmação.
- **Código do app.** Vale o do passo atual, o anterior ou o seguinte (30 s cada), e **cada código vale uma vez**: repetir o mesmo, ou um mais antigo que o último aceito, dá 422 `codigo_invalido`. Exemplo: `{ "erro": { "codigo": "codigo_invalido", "mensagem": "...", "requestId": "..." } }`. Toda falha é auditada (`auth.segundo_fator.falha`).
- **Verificar.** Sem 2FA ativo → 409 `segundo_fator_nao_cadastrado`. O código de recuperação é consumido; `codigosRestantes` diz quantos sobram (auditoria `auth.segundo_fator.recuperacao_usada`). Com a sessão já confirmada, o código ainda é conferido (e consumido) e a resposta é o mesmo 200. Auditoria `auth.segundo_fator.verificado` (`metodo`).
- **Rate limit.** Confirmar, verificar e regenerar somam um só balde de **5 tentativas a cada 15 min por usuário** (acertos também contam). Estourado → 429 `limite_excedido`; Valkey configurado e fora → 503 `limite_indisponivel`.
- **Confirmação por sessão.** Trocar de empresa (`auth.trocarOrganizacao`) mantém a sessão confirmada; logout e novo login pedem o código de novo. O reset pelo operador revoga todas as sessões do usuário (401 `sessao_invalida` na requisição seguinte).

**Cadastro** (tag `Cadastro`; rotas públicas, sem módulo, sem sessão, sem CSRF e sem `Idempotency-Key`; regras no §6, banco no §5.4, filas no §10; decisão D38)

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `POST /cadastro` (`cadastro.criar`) | pública · — (rate limit 5/IP e 3/e-mail do admin por hora; `x-sem-idempotencia`) | `{ empresa: { razaoSocial, nomeFantasia?, documento, telefone?, uf? }, admin: { nome, email }, aceiteDosTermos: true, site? }`: campos da empresa com as regras do `PATCH /organizacao` (`nomeFantasia` ausente = a razão social); `documento` CPF ou CNPJ (inclusive alfanumérico), com dígito verificador; `admin.nome` de 1 a 150; `admin.email` como no login (vira o login e recebe o link); `aceiteDosTermos` precisa ser `true`; `site` é o honeypot (até 200; deve ficar vazio). Sem senha. Campo a mais é recusado, em todos os níveis | **202** `{ recebido: true }`, **sempre** (cadastro novo, e-mail com conta, documento já usado, honeypot) | 400 `validacao` · 429 `limite_excedido` · 503 `limite_indisponivel` | S2.5 |
| `POST /cadastro/confirmar` (`cadastro.confirmar`) | pública · — (rate limit 30/IP por 15 min, o balde dos links de senha; `x-sem-idempotencia`) | `{ token, senha }` (token do parâmetro `token` da URL do e-mail; senha como na redefinição, 8 a 200 pela política) | 200 `{ cadastroConfirmado: true }`. Não faz login nem mexe em cookie | 400 `validacao` · 422 `senha_fraca`, `token_invalido` · 429 `limite_excedido` · 503 `limite_indisponivel` | S2.5 |

- **Fluxo do painel.** (1) Tela pública de cadastro → `cadastro.criar` → mostrar sempre "verifique o seu e-mail" (o 202 não diz o que aconteceu). (2) O link do e-mail abre `/confirmar-cadastro?token=`: a tela pede a senha e manda o `token` da URL no corpo de `cadastro.confirmar`. (3) Depois do 200, levar ao login. (4) Logado, `organizacaoAtiva` vem `null` e a empresa aparece em `cadastrosEmAnalise` (`pendente`: "em análise pela Zanart"; `rejeitada`: recusado). Enquanto não há empresa ativa, as rotas de empresa respondem 403 `sem_organizacao_ativa`; o painel mostra só a tela de espera. (5) Aprovada a empresa, o `/auth/me` seguinte a lista em `vinculos`; o login seguinte a escolhe como empresa ativa (ou `auth.trocarOrganizacao`).
- **O que cada caso recebe por e-mail (D38 a).** Cadastro novo: o link de confirmação (48 h). E-mail que já tem conta: nada é criado; a pessoa recebe "você já tem conta" (entrar ou esqueci a senha) ou, se a conta ainda não tem senha e o cadastro dela segue pendente, um link de confirmação novo (o anterior deixa de valer). Documento já usado por empresa não rejeitada: nada é criado; o e-mail informado recebe um texto neutro ("não foi possível concluir o cadastro"). Com e-mail com conta **e** documento usado, vale o aviso de conta existente. Cada destinatário recebe no máximo 5 avisos de conta ou documento existente em 24 h.
- **Empresa criada:** `pendente`, `origemCadastro = 'auto'`, fuso padrão, sem grupo; o primeiro admin é o próprio usuário (`admin_empresa`, vínculo `ativo`). Auditoria `cadastro.criado` com a versão dos termos aceitos (provisória, P-25) e o IP e user agent do aceite; o documento não entra.
- **Confirmar:** token vencido, usado, de outra finalidade ou de conta inativa → 422 `token_invalido` (exemplo: `{ "erro": { "codigo": "token_invalido", "mensagem": "...", "requestId": "..." } }`). Senha fraca → 422 `senha_fraca` com `detalhes.motivo`. Se a conta já tinha senha, a senha enviada é ignorada e a confirmação vale. Auditoria `cadastro.confirmado`; o aviso aos admins da plataforma sai depois, pelo worker (notificação `cadastro_confirmado`; o painel da plataforma mostra o nome fantasia que vem na notificação **só como texto**, porque veio de um formulário público).
- **Rejeitada:** terminal e sem contestação, mas o documento fica livre para um cadastro novo (D38 f). Um cadastro nunca confirmado segura o documento até existir a expiração (P-24).

**Organização** (tag `Organização`; módulo `organizacoes`; sempre a empresa ativa da sessão, sem id na rota)

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /organizacao` (`organizacao.obter`) | autenticada, qualquer vínculo ativo (sem permissão própria) · `nucleo` | — | 200 `Organizacao`: `id`, `razaoSocial`, `nomeFantasia`, `documento`, `email?`, `telefone?`, `cep?`, `logradouro?`, `numero?`, `complemento?`, `bairro?`, `cidade?`, `uf?`, `fuso`, `status` (`pendente`, `ativa`, `suspensa`, `rejeitada`), `grupoId?`, `versao`. `documento` por papel (D31, §6.2) | 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa` · 404 `nao_encontrado` · 429 `limite_excedido` | S1.6 |
| `PATCH /organizacao` (`organizacao.atualizar`) | `organizacao.gerenciar` + `X-CSRF-Token` · `nucleo`; `x-regras` RN-18 | Ao menos um de: `razaoSocial`, `nomeFantasia` (1 a 150), `fuso` (IANA, até 64), `email` (até 254), `telefone`, `cep`, `logradouro` (1 a 150), `numero` (1 a 20), `complemento`, `bairro`, `cidade` (1 a 100), `uf`. `null` limpa os opcionais (todos menos `razaoSocial`, `nomeFantasia` e `fuso`). Campo a mais é recusado. Header `Idempotency-Key` obrigatório | 200 `Organizacao` (a mesma do GET, já alterada) | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `requisicao_em_andamento`, `idempotencia_conflito` · 429 `limite_excedido` | S1.6 |

- **Cadeia:** `autenticar → csrf → contextoOrg` no GET; no PATCH, mais `exigir('organizacao.gerenciar') → idempotencia`. `x-modulo: nucleo` nas duas (S2.2); o núcleo é sempre ativo, então a cadeia não tem `exigirModulo` e o 403 não tem `modulo_inativo`. A empresa vem sempre do `Ator` (sessão), nunca do corpo nem da URL: outra empresa é inalcançável.
- **O que o PATCH não muda:** `documento`, `status`, `grupoId`, origem do cadastro e aprovação são só da plataforma; enviar qualquer um deles é campo desconhecido (400 `validacao`), e o trigger `organizacoes_proteger_colunas` recusa no banco.
- **Formatos de entrada** (`src/shared/validators/schemas-comuns.ts`): textos (`razaoSocial`, `nomeFantasia`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`) chegam aparados, não podem ficar vazios e recusam caractere de controle, de formatação invisível (zero-width, bidi, BOM; inclusive U+200D, então emoji composto com ZWJ é recusado) e separador de linha ou parágrafo. `fuso`: nome da base tz com cada parte começando em maiúscula (`America/Sao_Paulo`, `UTC`, `Etc/GMT+3`) **e** reconhecido pelo `Intl` do runtime (recusa `america/sao_paulo`, `+03:00`, `Marte/Base`); gravado como veio. `uf`: uma das 27 siglas; minúscula vira maiúscula. `cep`: 8 dígitos com ou sem hífen; grava só os 8 dígitos. `telefone`: de 8 a 20 caracteres, ao menos 8 dígitos, só dígitos, espaço, `(`, `)`, `.`, `-` e `+` no início; gravado como veio (aparado). `email`: até 254, normalizado como no login.
- **Gravação:** `SELECT ... FOR UPDATE` na linha da empresa; grava só os campos que vieram com valor diferente do gravado e sobe a `versao`. O e-mail é comparado sem diferença de caixa (`citext`). PATCH sem mudança real devolve os dados atuais **sem gravar nem auditar** (a `versao` não sobe). Não há trava otimista: o corpo não leva `versao`.
- **Auditoria** `organizacao.atualizar` (§9) na mesma transação, com `antes`/`depois` só dos campos alterados + `versao`.
- **Fuso (D30):** trocar o fuso vale para as datas derivadas daqui em diante; datas de negócio já gravadas são `date` e não mudam.
- **Exemplo de erro** (UF inválida): `{ "erro": { "codigo": "validacao", "mensagem": "Os dados enviados são inválidos.", "detalhes": { "campos": [{ "caminho": "uf", "mensagem": "UF inválida" }] }, "requestId": "..." } }`. Corpo vazio (`{}`) também é 400 `validacao` ("Envie ao menos um campo para alterar").

**Equipe** (tag `Equipe`; `x-modulo: nucleo` em todas desde a S2.2, sem `exigirModulo` nem `modulo_inativo`, porque o núcleo é sempre ativo; sempre a empresa ativa da sessão; `:id` = id do vínculo, `organizacao_usuarios.id`; decisão D32)

Todas as rotas exigem `equipe.gerenciar` (admin). Resposta de um membro: **`Membro`** = `id` (do vínculo), `usuarioId` (`null` enquanto `convidado`), `nome` (`null` enquanto `convidado`), `email` (no convidado, o e-mail convidado em minúsculas; `null` só se a conta não for legível), `papel`, `status` (`convidado`, `ativo`, `suspenso`), `permissoesExtra[]`, `permissoesNegadas[]` (permissões de empresa, na ordem do catálogo), `versao`, `criadoEm`, `acoesPermitidas[]` (`alterar`, `suspender`, `reativar`; §8).

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /equipe` (`equipe.listar`) | `equipe.gerenciar` · `nucleo` | `?cursor=&limite=` (limite de 1 a 200, padrão 50; cursor até 512, o `meta.proximoCursor` da página anterior; campo a mais é recusado) | 200 lista de `Membro` (todos os status), mais recentes primeiro, com `meta.proximoCursor` (`null` na última página) | 400 `validacao`, `cursor_invalido` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 429 `limite_excedido` | S1.7 |
| `POST /equipe/convites` (`equipe.convidar`) | `equipe.gerenciar` + `X-CSRF-Token` · `nucleo`; `x-regras` RN-18 | `{ email, nome, papel, permissoesExtra?, permissoesNegadas? }`: `email` como no login; `nome` de 1 a 150 (mesmas regras de texto do `PATCH /organizacao`), usado só se a conta ainda não existe; `papel` do catálogo; listas ausentes = `[]`. Campo a mais é recusado. Header `Idempotency-Key` obrigatório | **201** `Membro` com `status = 'convidado'`, `usuarioId` e `nome` `null` e o `email` enviado, sempre (conta nova, conta existente, conta inativa ou reenvio) | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 409 `membro_existente`, `estado_alterado`, `requisicao_em_andamento`, `idempotencia_conflito` · 422 `concessao_acima_do_proprio` · 429 `limite_excedido` | S1.7 |
| `PATCH /equipe/:id` (`equipe.alterar`) | `equipe.gerenciar` + `X-CSRF-Token` · `nucleo`; `x-regras` RN-18 | `{ versao, papel?, permissoesExtra?, permissoesNegadas? }`, ao menos um dos três opcionais; a lista enviada substitui a gravada. Header `Idempotency-Key` obrigatório | 200 `Membro` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `requisicao_em_andamento`, `idempotencia_conflito` · 422 `proprio_vinculo`, `ultimo_admin`, `concessao_acima_do_proprio` · 429 `limite_excedido` | S1.7 |
| `POST /equipe/:id/suspender` (`equipe.suspender`) | `equipe.gerenciar` + `X-CSRF-Token` · `nucleo`; `x-regras` RN-18 | `{ versao }`. Header `Idempotency-Key` obrigatório | 200 `Membro` com `status = 'suspenso'` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida`, `requisicao_em_andamento`, `idempotencia_conflito` · 422 `proprio_vinculo`, `ultimo_admin` · 429 `limite_excedido` | S1.7 |
| `POST /equipe/:id/reativar` (`equipe.reativar`) | `equipe.gerenciar` + `X-CSRF-Token` · `nucleo`; `x-regras` RN-18 | `{ versao }`. Header `Idempotency-Key` obrigatório | 200 `Membro` com `status = 'ativo'` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida`, `requisicao_em_andamento`, `idempotencia_conflito` · 422 `proprio_vinculo` · 429 `limite_excedido` | S1.7 |

- **Cadeia:** `autenticar → csrf → contextoOrg → exigir('equipe.gerenciar')` e, nas escritas, `→ idempotencia`. A empresa vem do `Ator`; vínculo de outra empresa → 404 `nao_encontrado`, sem revelar que existe. `:id` fora do formato uuid → 400 `validacao`.
- **Listas de permissão (D32 (f)):** só permissões de empresa do catálogo (`grupo.*` ou texto desconhecido → 400 `validacao`), sem repetição na lista e a mesma permissão nunca nas duas listas (400 `validacao` no campo `permissoesNegadas`; no PATCH com só uma das listas, a outra é a gravada). Gravadas sem repetição e na ordem do catálogo: a mesma lista em outra ordem não conta como mudança. Extra que o papel já dá é aceita.
- **Convite (D32 (a), (k), (l)).** E-mail sem conta: a conta nasce sem senha (marcador `'!'`) com o `nome` enviado (ver P-22 e P-23 no `docs/01` §8). Sem vínculo: cria o vínculo `convidado`. Vínculo já `convidado`: **reenvio**, com papel e listas do corpo; o link anterior deixa de valer quando o novo é emitido. Vínculo `ativo` ou `suspenso`: 409 `membro_existente`. Conta inativa: mesma resposta 201, sem e-mail. A resposta não diz se a conta existia. O e-mail sai pelo worker (fila `auth.enviar-email`, §10), com link de 48 h para a tela `/aceitar-convite?token=`; o aceite é pelas rotas `auth.aceitarConvite` (sem senha) ou `auth.aceitarConviteLogado` (com senha). Não há como cancelar um convite pendente (P-22). Auditoria `equipe.convidar` ou `equipe.reenviar_convite`; evento `equipe.convite_enviado`.
- **Teto de concessão (D32 (k)), no convite e no PATCH:** atribuir o papel `admin_empresa` e dar como extra `equipe.gerenciar` ou `organizacao.gerenciar` só o admin efetivo (papel `admin_empresa` sem `equipe.gerenciar` negada); toda extra **acrescentada** precisa estar nas permissões efetivas de quem concede (quem tem uma permissão negada não a concede). Exemplo: `{ "erro": { "codigo": "concessao_acima_do_proprio", "mensagem": "...", "detalhes": { "permissoes": ["organizacao.gerenciar"] }, "requestId": "..." } }` (ou `detalhes: { "papel": "admin_empresa" }`).
- **Ritmo do convite (D32 (l)),** contado no banco (auditoria), com janelas deslizantes: por empresa, 30 convites e reenvios por hora e 200 por dia; por vínculo, 10 min entre envios e até 5 reenvios em 24 h. Exemplo: `{ "erro": { "codigo": "limite_excedido", "mensagem": "...", "detalhes": { "motivo": "reenvio_do_convite" }, "requestId": "..." } }` (`motivo`: `convites_da_empresa` ou `reenvio_do_convite`). No worker, quem já recebeu 10 convites em 24 h (todas as empresas) não recebe outro, sem erro para a API.
- **Trava otimista (D32 (h)):** PATCH, suspender e reativar exigem a `versao` lida. Diferente da gravada → 409 `estado_alterado` com `detalhes.versao` = a versão atual (o painel relê o membro). PATCH sem mudança real devolve o membro atual sem gravar nem auditar (a `versao` não sobe).
- **Próprio vínculo (D32 (c)):** qualquer ação sobre o próprio vínculo → 422 `proprio_vinculo`; por isso `acoesPermitidas` vem vazia nele.
- **Último admin (D32 (b)):** suspender, rebaixar o papel ou negar `equipe.gerenciar` do último admin efetivo (vínculo `ativo`, `admin_empresa`, sem `equipe.gerenciar` negada e conta ativa) → 422 `ultimo_admin`. `acoesPermitidas` não considera esta regra.
- **Suspender (D32 (d)):** só de `ativo`; convidado ou já suspenso → 409 `transicao_invalida` (`detalhes`: `maquina`, `acao`, `de`). Revoga na hora as sessões do membro cuja empresa ativa é esta; as de outras empresas seguem. A próxima requisição dele nesta empresa responde 401 `sessao_invalida`. Auditoria `equipe.suspender` com `depois.sessoesRevogadas`.
- **Reativar (D32 (e)):** só de `suspenso`; senão 409 `transicao_invalida`. Não recria sessão: o membro entra de novo pelo login ou pela troca de empresa. Auditoria `equipe.reativar`.

**Plataforma: planos e assinaturas** (tag `Plataforma: planos e assinaturas`; módulo `plataforma`; só o admin da plataforma, `x-somente-admin-plataforma: true`, sem `x-permissao` nem `x-modulo`; decisão D35)

Resposta de um plano: **`Plano`** = `id`, `codigo` (imutável), `nome`, `mensalidade` (string decimal com 2 casas, `"199.90"`), `ativo`, `modulos[]` (só os contratáveis, na ordem do catálogo: `bancario`, `fluxo_de_caixa`, `dre`, `grupos`, `aprovacoes`, `fiscal`, `cobranca`; os sempre ativos não aparecem), `versao`, `criadoEm`, `atualizadoEm`. Envelope `{ dados }`.

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /plataforma/planos` (`plataforma.planos.listar`) | admin da plataforma · — | `?ativo=true\|false` (sem o filtro, todos; campo a mais é recusado). Sem paginação | 200 lista de `Plano`, por `codigo` | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 429 `limite_excedido` | S2.3 |
| `GET /plataforma/planos/:id` (`plataforma.planos.obter`) | admin da plataforma · — | — | 200 `Plano` | 400 `validacao` (`:id` fora do uuid) · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 404 `nao_encontrado` · 429 `limite_excedido` | S2.3 |
| `POST /plataforma/planos` (`plataforma.planos.criar`) | admin da plataforma + `X-CSRF-Token` · — | `{ codigo, nome, mensalidade, modulos? }`: `codigo` no formato `^[a-z][a-z0-9_]{1,39}$`; `nome` de 1 a 100 (mesmas regras de texto do `PATCH /organizacao`); `mensalidade` string decimal ≥ 0 com até 2 casas; `modulos` só contratáveis (ausente = `[]`; repetição e ordem não importam). Campo a mais é recusado. Header `Idempotency-Key` obrigatório | **201** `Plano` com `ativo = true` e `versao` inicial | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido`, `csrf_invalido` · 409 `plano_codigo_existente` (`detalhes.codigo`), `requisicao_em_andamento`, `idempotencia_conflito` · 429 `limite_excedido` | S2.3 |
| `PATCH /plataforma/planos/:id` (`plataforma.planos.editar`) | admin da plataforma + `X-CSRF-Token` · — | `{ versao, nome?, mensalidade?, ativo?, modulos?, confirmarImpacto? }`, ao menos um de `nome`, `mensalidade`, `ativo` e `modulos` (só `versao`/`confirmarImpacto` → 400). `modulos` substitui o conjunto inteiro. `codigo` não muda (campo a mais → 400). Header `Idempotency-Key` obrigatório | 200 `Plano` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado` (`detalhes.versao`), `plano_com_assinaturas` (`detalhes.assinaturasVigentes`), `requisicao_em_andamento`, `idempotencia_conflito` · 429 `limite_excedido` | S2.3 |

- **Cadeia:** `autenticar → csrf → exigirAdminPlataforma → exigirSegundoFator` nas leituras; nas escritas, mais `→ idempotencia` (de identidade: a chave vale para o usuário, não há empresa). O admin e o 2FA são relidos no banco a cada requisição (§6); usuário inativo já cai com 401 no `autenticar`. A S2.4 está pronta: `/plataforma` só é publicado depois de cadastrar a chave do 2FA no Render (D35 b, `docs/03` S2.3).
- **2FA (S2.4a, D36):** o 403 vem na ordem da cadeia: `somente_admin_plataforma` (não é admin) → `segundo_fator_nao_cadastrado` (admin sem 2FA ativo: o painel leva ao cadastro, `auth.segundoFator.iniciarCadastro`) → `segundo_fator_exigido` (2FA ativo, sessão não confirmada: o painel pede o código, `auth.segundoFator.verificar`). Exemplo: `{ "erro": { "codigo": "segundo_fator_exigido", "mensagem": "...", "requestId": "..." } }`. Depois de confirmar, o painel repete a chamada original.
- **Módulos (D35 d):** só os contratáveis (catálogo − sempre ativos − `assinaturas`). Sempre ativo ou `assinaturas` na lista → 400 `validacao`. Os sempre ativos valem para toda empresa e não são gravados.
- **Trava otimista (D35 c):** a `versao` do corpo diferente da gravada → 409 `estado_alterado` com `detalhes.versao` = a versão atual (o painel relê o plano). PATCH sem mudança real (mesmos valores, ou a mesma lista de módulos em outra ordem) devolve o plano atual sem gravar nem auditar (a `versao` não sobe). Qualquer mudança real soma 1 à `versao`.
- **Retirar módulo (D35 e):** se o PATCH tira algum módulo e o plano tem assinatura vigente, sem `confirmarImpacto: true` a resposta é 409 e nada é gravado. Exemplo: `{ "erro": { "codigo": "plano_com_assinaturas", "mensagem": "...", "detalhes": { "assinaturasVigentes": 3 }, "requestId": "..." } }`. O painel mostra o número e pede a confirmação. **Para repetir com `confirmarImpacto: true`, gere uma `Idempotency-Key` nova**: o corpo mudou, e a mesma chave daria 409 `idempotencia_conflito`. A contagem é conservadora (vigência com um dia de folga para cada lado, em UTC) e é feita depois de travar a linha do plano. A retirada vale para as empresas que assinam o plano na requisição seguinte (os módulos são lidos a cada requisição, D34 f). Incluir módulo não pede confirmação.
- **`ativo = false` (D35 g):** só impede assinaturas novas (S2.6); as vigentes seguem com o plano (D34 g).
- **Auditoria (D35 f, §9):** `plataforma.plano.criado`, `plataforma.plano.alterado` (antes e depois) e, quando sai módulo, `plataforma.plano.modulo_retirado` (`retirados`, `assinaturasVigentes`, `versao`). Sem `organizacao_id`, na mesma transação `comAdmin`.
- **Seed local (D35 h):** `essencial`, `gestao` e `grupo`, com nome "(provisório, P-01)" e mensalidade `0.00` (marcador; os preços da P-01 estão em aberto). O seed não altera um plano que já existe com o mesmo código.

**Assinaturas** (mesma tag `Plataforma: planos e assinaturas`; S2.6, D39). As rotas `/plataforma/.../assinaturas` usam a mesma cadeia e o mesmo acesso dos planos (só o admin da plataforma, sem `x-permissao` nem `x-modulo`); `/organizacao/assinatura` é rota de empresa.

- **`AssinaturaDaPlataforma`** = `id`, `titular` (`empresa` ou `grupo`), `organizacaoId` (nulo no grupo), `grupoId` (nulo na empresa), `plano { id, codigo, nome }`, `mensalidade` (string decimal, `"199.90"`), `diaVencimento` (1 a 28), `modulosExtra[]` (contratáveis, na ordem do catálogo), `vigenteDe`, `vigenteAte` (`date`, último dia incluído; `null` = em aberto), `observacoes` (anotação interna, só o admin da plataforma lê), `criadaPor`, `versao`, `criadoEm`, `atualizadoEm`.
- **`AssinaturasDoTitular`** = `vigente` (`AssinaturaDaPlataforma` que cobre hoje no fuso do titular, ou `null`) + `historico[]` (todas, por `vigenteDe` decrescente; sem paginação).
- **`AssinaturaDaOrganizacao`** = `{ assinatura }`, com `assinatura` nula ou `{ titular, plano { id, codigo, nome }, modulos[], vigenteDe, vigenteAte, mensalidade?, diaVencimento? }`. `modulos` = os ativos na empresa (sempre ativos + plano + extras, na ordem do catálogo).

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /plataforma/organizacoes/:id/assinaturas` (`plataforma.assinaturas.listarDaOrganizacao`) | admin da plataforma · —; `x-regras` RN-23 | — | 200 `AssinaturasDoTitular` | 400 `validacao` (`:id` fora do uuid) · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 404 `nao_encontrado` · 429 `limite_excedido` | S2.6 |
| `POST /plataforma/organizacoes/:id/assinaturas` (`plataforma.assinaturas.criarDaOrganizacao`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18, RN-23 | `{ planoId, vigenteDe?, mensalidade?, diaVencimento?, modulosExtra?, observacoes? }`: `vigenteDe` `AAAA-MM-DD` (padrão hoje no fuso da empresa); `mensalidade` string decimal ≥ 0 (padrão a do plano); `diaVencimento` inteiro de 1 a 28 (padrão 10); `modulosExtra` só contratáveis (padrão `[]`; repetição descartada); `observacoes` até 1000 (padrão `null`). Campo a mais é recusado. Header `Idempotency-Key` obrigatório | 200 `AssinaturaDaPlataforma` (a criada ou a alterada) | 400 `validacao`, `idempotency_key_obrigatoria`, `data_invalida` · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido`, `csrf_invalido` · 404 `nao_encontrado` (empresa ou plano) · 409 `vigencia_retroativa`, `vigencia_sobreposta`, `organizacao_nao_ativa`, `empresa_coberta_pelo_grupo`, `estado_alterado`, `requisicao_em_andamento`, `idempotencia_conflito` · 422 `vigencia_no_passado`, `plano_inativo`, `modulo_ja_no_plano` · 429 `limite_excedido` | S2.6 |
| `POST /plataforma/organizacoes/:id/assinaturas/encerrar` (`plataforma.assinaturas.encerrarDaOrganizacao`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18, RN-23 | `{ ate? }`: `AAAA-MM-DD`, padrão hoje no fuso da empresa. Campo a mais é recusado. Header `Idempotency-Key` obrigatório | 200 `AssinaturaDaPlataforma` (a encerrada) | 400 `validacao`, `idempotency_key_obrigatoria`, `data_invalida` · 401 · 403 (como no POST) · 404 `nao_encontrado` · 409 `sem_assinatura_vigente`, `transicao_invalida`, `requisicao_em_andamento`, `idempotencia_conflito` · 422 `encerramento_invalido` · 429 `limite_excedido` | S2.6 |
| `GET /plataforma/grupos/:id/assinaturas` (`plataforma.assinaturas.listarDoGrupo`) | admin da plataforma · —; `x-regras` RN-23 | — | 200 `AssinaturasDoTitular` (hoje no fuso da titular do grupo) | como em `listarDaOrganizacao` | S2.6 |
| `POST /plataforma/grupos/:id/assinaturas` (`plataforma.assinaturas.criarDoGrupo`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18, RN-23 | como em `criarDaOrganizacao` (`vigenteDe` padrão: hoje no fuso da titular) | 200 `AssinaturaDaPlataforma` | 400 · 401 · 403 (como em `criarDaOrganizacao`) · 404 `nao_encontrado` (grupo ou plano) · 409 `vigencia_retroativa`, `vigencia_sobreposta`, `grupo_inativo`, `assinatura_propria_agendada`, `requisicao_em_andamento`, `idempotencia_conflito` · 422 `vigencia_no_passado`, `plano_inativo`, `modulo_ja_no_plano` · 429 `limite_excedido` | S2.6 |
| `POST /plataforma/grupos/:id/assinaturas/encerrar` (`plataforma.assinaturas.encerrarDoGrupo`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18, RN-23 | `{ ate? }` (padrão hoje no fuso da titular) | 200 `AssinaturaDaPlataforma` | como em `encerrarDaOrganizacao` | S2.6 |
| `GET /organizacao/assinatura` (`organizacao.assinatura`) | `organizacao.gerenciar` · `nucleo`; `x-regras` RN-23 | — | 200 `AssinaturaDaOrganizacao` | 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 429 `limite_excedido` | S2.6 |

- **Nova vigência (D39 a, §8):** a decisão olha a última versão do titular. Começa depois de `vigenteDe` → 409 `vigencia_retroativa`; no mesmo dia → troca as condições dela (`versao + 1`, `plataforma.assinatura.alterada`); antes e ainda valendo → fecha em `vigenteDe − 1` e cria a nova (`plataforma.assinatura.criada`, com `depois.anterior`). Para mudar as condições de uma agendada, repita o POST com o mesmo `vigenteDe` (cancelar agendada: P-26). Exemplo: `{ "erro": { "codigo": "vigencia_retroativa", "mensagem": "...", "detalhes": { "ultimaVigenteDe": "2027-01-01" }, "requestId": "..." } }`.
- **Plano (D39 a, D35 g):** plano inexistente → 404; inativo → 422 `plano_inativo` só quando o plano muda (manter o mesmo plano inativo é aceito). O plano é lido com `FOR SHARE`: um PATCH que retira módulo espera a assinatura terminar (e vice-versa). Extra que o plano já tem → 422 `modulo_ja_no_plano` (`detalhes.modulos`); sempre ativo ou `assinaturas` como extra → 400 `validacao`.
- **Empresa coberta pelo grupo (D39 c, RN-23):** empresa num grupo **ativo** cuja assinatura (vigente ou agendada) alcança `vigenteDe` → 409 `empresa_coberta_pelo_grupo` (`detalhes.assinaturaDoGrupoId`). Empresa de grupo inativo pode ter a própria. Se o grupo da empresa muda no meio da requisição → 409 `estado_alterado` (relê e tenta de novo).
- **Assinatura do grupo e P-16 (D39 d):** na mesma transação, cada empresa membro com assinatura própria que passa do "fim do mês pago" (`max(último dia do mês de hoje no fuso dela, início da do grupo − 1)`) tem a própria encerrada nesse dia (`plataforma.assinatura.encerrada`, `motivo = 'entrada_no_grupo'`). Membro com própria que só começa depois dessa data → 409 `assinatura_propria_agendada` (`detalhes.assinaturaId`, `detalhes.vigenteDe`) e nada é gravado. Repetir o POST no mesmo dia não fecha de novo. O mesmo vale em `plataforma.grupos.incluirEmpresa` (tabela "Plataforma: empresas"). Até o fim do mês as duas convivem e a do grupo cobre a empresa (RN-23); a cobrança desse mês é a P-27.
- **Encerrar (D39 b):** fecha em `ate` a assinatura que vale nesse dia (a de início mais recente). `ate` antes de hoje → 422 `encerramento_invalido` (`detalhes.hoje`); `ate` antes do início de uma agendada → 422 `encerramento_invalido` (`detalhes.vigenteDe`); nenhuma valendo de hoje em diante → 409 `sem_assinatura_vigente`; com fim já definido, só antecipar → senão 409 `transicao_invalida`. Encerrar a assinatura do grupo não reabre as próprias dos membros.
- **Vista da empresa (D39 e):** `GET /organizacao/assinatura` usa a mesma leitura dos módulos (`ModulosDaEmpresaService`, hoje no fuso da empresa): a do grupo ativo, se houver vigente, senão a própria; `null` sem nenhuma. `observacoes` nunca sai; `mensalidade` e `diaVencimento` só quando `titular = 'empresa'` (a do grupo é do grupo). Cadeia `autenticar → csrf → contextoOrg → exigir('organizacao.gerenciar')`, sem `exigirModulo` (`nucleo`).
- **Auditoria (D39 f, §9):** `plataforma.assinatura.criada`, `.alterada` e `.encerrada` na mesma transação `comAdmin`; `organizacao_id` = a empresa titular (a empresa lê no próprio log), nulo no grupo (com `depois.grupoId`); `temObservacoes` no lugar do texto. Recusas não auditam.

**Plataforma: empresas** (tag `Plataforma: empresas`; módulo `plataforma`; só o admin da plataforma, `x-somente-admin-plataforma: true`, sem `x-permissao` nem `x-modulo`; mesma cadeia e mesma ordem do 403 da área de planos, acima; decisão D37)

Respostas (envelope `{ dados }`; listas com `meta.proximoCursor`):

- **`OrganizacaoDaPlataforma`** = `id`, `razaoSocial`, `nomeFantasia`, `documento` (CPF ou CNPJ normalizado, **sempre em claro**: só o admin da plataforma lê, D37 h), `email`, `telefone`, `cep`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf` (opcionais podem vir `null`), `fuso`, `status` (`pendente`, `ativa`, `suspensa`, `rejeitada`), `grupoId` (ou `null`), `origemCadastro` (`plataforma` ou `auto`), `aprovadoPor` (admin que aprovou ou criou; ou `null`), `aprovadoEm` (date-time ou `null`), `cadastroConfirmado` (S2.5: no auto-cadastro, o e-mail do admin de origem já foi verificado pelo link; origem `plataforma`, sempre `true`), `versao`, `criadoEm`, `atualizadoEm`, `acoesPermitidas[]` (enum `aprovar`, `rejeitar`, `suspender`, `reativar`; §8).
- **`Grupo`** = `id`, `nome`, `titularOrganizacaoId` (`null` só em grupo inativo), `status` (`ativo`, `inativo`), `versao`, `criadoEm`, `atualizadoEm`.
- **`GrupoDetalhado`** = `Grupo` + `empresas[]` (`id`, `razaoSocial`, `nomeFantasia`, `status`, `titular` booleano; por razão social) + `gestores[]` (`usuarioId`, `nome`, `email`, `status` `ativo` ou `suspenso` = destituído, `desde`; por nome). Toda escrita em grupo devolve o `GrupoDetalhado`.

Erros comuns às 15 rotas: 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` (escritas: também `csrf_invalido`) · 429 `limite_excedido`. Toda escrita tem `x-idempotente` (header `Idempotency-Key` obrigatório: 400 `idempotency_key_obrigatoria`; 409 `requisicao_em_andamento`, `idempotencia_conflito`). Na coluna de erros abaixo, só o que é próprio da rota.

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /plataforma/organizacoes` (`plataforma.organizacoes.listar`) | admin da plataforma · — | `?status=&busca=&cursor=&limite=`: `status` um dos quatro estados; `busca` de 1 a 100 (parte da razão social ou do nome fantasia, sem diferenciar maiúsculas; ou parte do documento, com ou sem máscara; `%` e `_` valem como texto); limite de 1 a 200, padrão 50. Campo a mais é recusado | 200 lista de `OrganizacaoDaPlataforma`, mais recentes primeiro | 400 `validacao`, `cursor_invalido` | S2.4b |
| `GET /plataforma/organizacoes/:id` (`plataforma.organizacoes.obter`) | admin da plataforma · — | — | 200 `OrganizacaoDaPlataforma` | 400 `validacao` (`:id` fora do uuid) · 404 `nao_encontrado` | S2.4b |
| `POST /plataforma/organizacoes` (`plataforma.organizacoes.criar`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18 | `{ razaoSocial, nomeFantasia, documento, fuso?, email?, telefone?, cep?, logradouro?, numero?, complemento?, bairro?, cidade?, uf?, adminEmail, adminNome }`: campos de cadastro com as mesmas regras do `PATCH /organizacao` (ausente = `null`; `fuso` ausente = `America/Sao_Paulo`); `documento` CPF ou CNPJ (inclusive alfanumérico), com ou sem máscara, único na plataforma; `adminEmail` como no login; `adminNome` de 1 a 150, usado só se o e-mail ainda não tem conta. Campo a mais é recusado | **201** `OrganizacaoDaPlataforma` com `status = 'ativa'`, `origemCadastro = 'plataforma'`, `aprovadoPor` = o admin. Efeito: copia o plano de contas e a estrutura da DRE do modelo Zanart para a empresa (S3.3) | 400 `validacao` · 409 `organizacao_documento_existente` (sem `detalhes`) · 422 `modelo_plano_de_contas_vazio` (S3.3) | S2.4b · S3.3 |
| `POST /plataforma/organizacoes/:id/aprovar` (`plataforma.organizacoes.aprovar`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18 | `{ versao }` | 200 `OrganizacaoDaPlataforma` com `status = 'ativa'` e `aprovadoPor`/`aprovadoEm` preenchidos. Efeito: copia o plano de contas e a estrutura da DRE do modelo Zanart para a empresa, se ela ainda não tem (S3.3) | 400 `validacao` · 404 `nao_encontrado` · 409 `estado_alterado` (`detalhes.versao`), `transicao_invalida` · 422 `cadastro_nao_confirmado` (S2.5), `modelo_plano_de_contas_vazio` (S3.3) | S2.4b · S2.5 · S3.3 |
| `POST /plataforma/organizacoes/:id/rejeitar` (`plataforma.organizacoes.rejeitar`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-17, RN-18 | `{ versao, justificativa }`: justificativa de 10 a 500 caracteres (acima de 500 → 400; ausente ou com menos de 10 após aparar → 422) | 200 `OrganizacaoDaPlataforma` com `status = 'rejeitada'` e `acoesPermitidas` vazia | 400 `validacao` (inclui justificativa acima de 500) · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida` · 422 `justificativa_obrigatoria` | S2.4b |
| `POST /plataforma/organizacoes/:id/suspender` (`plataforma.organizacoes.suspender`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-17, RN-18 | `{ versao, justificativa }`: justificativa de 10 a 500 caracteres (acima de 500 → 400; ausente ou com menos de 10 após aparar → 422) | 200 `OrganizacaoDaPlataforma` com `status = 'suspensa'` | 400 `validacao` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida` · 422 `justificativa_obrigatoria` | S2.4b |
| `POST /plataforma/organizacoes/:id/reativar` (`plataforma.organizacoes.reativar`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18 | `{ versao }` | 200 `OrganizacaoDaPlataforma` com `status = 'ativa'` | 400 `validacao` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida` | S2.4b |
| `POST /plataforma/organizacoes/:id/convite` (`plataforma.organizacoes.reenviarConvite`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-18 | sem corpo | 200 `OrganizacaoDaPlataforma` (sem mudança) | 400 `validacao` · 404 `nao_encontrado` · 409 `organizacao_nao_ativa` (`detalhes.status`), `sem_convite_pendente` | S2.4b |
| `GET /plataforma/grupos` (`plataforma.grupos.listar`) | admin da plataforma · — | `?cursor=&limite=` (como em `/plataforma/organizacoes`) | 200 lista de `Grupo`, mais recentes primeiro | 400 `validacao`, `cursor_invalido` | S2.4b |
| `GET /plataforma/grupos/:id` (`plataforma.grupos.obter`) | admin da plataforma · — | — | 200 `GrupoDetalhado` | 400 `validacao` · 404 `nao_encontrado` | S2.4b |
| `POST /plataforma/grupos` (`plataforma.grupos.criar`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-16, RN-18 | `{ nome, titularOrganizacaoId }`: `nome` de 1 a 150 (regras de texto do `PATCH /organizacao`); titular `ativa` e sem grupo. Campo a mais é recusado | **201** `GrupoDetalhado` com `status = 'ativo'` e a titular em `empresas` (`titular = true`) | 400 `validacao` · 404 `nao_encontrado` (titular inexistente) · 409 `organizacao_nao_ativa`, `empresa_em_outro_grupo` | S2.4b |
| `POST /plataforma/grupos/:id/empresas` (`plataforma.grupos.incluirEmpresa`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-16, RN-18 | `{ organizacaoId }` | 200 `GrupoDetalhado` | 400 `validacao` · 404 `nao_encontrado` (grupo ou empresa) · 409 `grupo_inativo`, `organizacao_nao_ativa`, `empresa_em_outro_grupo`, `assinatura_propria_agendada` (S2.6, P-16) | S2.4b, S2.6 |
| `DELETE /plataforma/grupos/:id/empresas/:organizacaoId` (`plataforma.grupos.retirarEmpresa`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-16, RN-18 | sem corpo | 200 `GrupoDetalhado` | 400 `validacao` · 404 `nao_encontrado` (grupo inexistente ou empresa fora deste grupo) · 409 `titular_do_grupo` | S2.4b |
| `POST /plataforma/grupos/:id/gestores` (`plataforma.grupos.nomearGestor`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-16, RN-18 | `{ email }` (conta existente e ativa) | 200 `GrupoDetalhado` com o gestor `ativo` | 400 `validacao` · 404 `nao_encontrado` · 409 `grupo_inativo`, `gestor_existente`, `estado_alterado` · 422 `usuario_inexistente`, `usuario_inativo` | S2.4b |
| `DELETE /plataforma/grupos/:id/gestores/:usuarioId` (`plataforma.grupos.destituirGestor`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-16, RN-18 | sem corpo | 200 `GrupoDetalhado` com o gestor `suspenso` | 400 `validacao` · 404 `nao_encontrado` (grupo inexistente ou usuário que nunca foi gestor dele) · 409 `transicao_invalida`, `estado_alterado` | S2.4b |

- **Botões da empresa:** o painel mostra só o que vem em `acoesPermitidas` (§8). `aprovar`, `rejeitar`, `suspender` e `reativar` mandam a `versao` lida; 409 `estado_alterado` traz `detalhes.versao` = a atual (o painel relê a empresa). Incluir ou retirar a empresa de um grupo também sobe a `versao` dela: releia antes de agir sobre a empresa. `rejeitar` e `suspender` pedem justificativa (RN-17): ausente ou com menos de 10 caracteres após aparar → 422 `justificativa_obrigatoria` (`detalhes.minimo`); `rejeitada` é terminal e sem contestação; desde a S2.5 libera o documento (D38 f).
- **Aprovar auto-cadastro (S2.5, D38 d):** com `cadastroConfirmado = false` (o admin de origem ainda não confirmou o e-mail), `aprovar` → 422 `cadastro_nao_confirmado`, sem `detalhes` (exemplo: `{ "erro": { "codigo": "cadastro_nao_confirmado", "mensagem": "...", "requestId": "..." } }`). `acoesPermitidas` continua trazendo `aprovar` na `pendente`: o painel desabilita o botão quando `cadastroConfirmado` é `false`. `rejeitar` não depende da confirmação. Os admins da plataforma recebem uma notificação (`cadastro_confirmado`) quando o cadastro é confirmado (a listagem das notificações é da S2.8).
- **Criar empresa (D37 b):** a empresa nasce `ativa`, aprovada pelo admin que criou. O primeiro admin recebe um convite com papel `admin_empresa` pelo fluxo da equipe (D32 a): e-mail sem conta → conta nova sem senha (com `adminNome`); vínculo `convidado`; e-mail do convite pelo outbox (o link nasce no worker, 48 h). Conta inativa: a empresa é criada, mas o e-mail não sai (`conviteEnviado = false` na auditoria). Teto de concessão e ritmo da equipe não valem aqui; o worker mantém o teto de 10 convites por destinatário em 24 h. Exemplo de documento repetido: `{ "erro": { "codigo": "organizacao_documento_existente", "mensagem": "...", "requestId": "..." } }` (sem `detalhes`, D37 g).
- **Plano de contas da empresa (S3.3, D45):** `criar` e `aprovar` copiam o modelo do plano de contas e da DRE (`GET /plataforma/modelo-plano-de-contas`) para a empresa, na mesma transação, depois de mudar o status. A empresa aprovada ou criada já entra com o plano pronto; a `pendente` do auto-cadastro ainda não tem plano; `reativar` não copia de novo (a empresa já tem). A cópia é idempotente: empresa com qualquer linha da DRE ou categoria fica como está. Modelo sem linhas ou sem categorias → 422 `modelo_plano_de_contas_vazio`, sem `detalhes`, e nada muda (exemplo: `{ "erro": { "codigo": "modelo_plano_de_contas_vazio", "mensagem": "...", "requestId": "..." } }`); o painel orienta a corrigir o modelo antes. Auditoria `plano_de_contas.copiado` (§9). A troca do modelo em andamento faz a criação esperar; a empresa recebe o modelo antigo inteiro ou o novo inteiro.
- **Reenviar convite:** publica de novo o e-mail do primeiro admin ainda `convidado` (o mais antigo); o link anterior deixa de valer. Só em empresa `ativa` (senão 409 `organizacao_nao_ativa` com `detalhes.status`); sem admin convidado (já aceitou) → 409 `sem_convite_pendente`. Conta inativa: audita sem enviar.
- **Suspender (D37 c):** na mesma transação, revoga todas as sessões abertas cuja empresa ativa é a suspensa, de qualquer usuário; a próxima requisição delas responde 401 `sessao_invalida`. Sessões do mesmo usuário em outras empresas continuam. Quem tentar trocar para a empresa suspensa não acha vínculo válido (o vínculo só vale em empresa `ativa`). Reativar não recria sessão: cada usuário entra de novo.
- **Grupos (D37 d):** empresa já num grupo, inclusive neste, → 409 `empresa_em_outro_grupo` (D17). A titular não sai do grupo (409 `titular_do_grupo`). Desde a S2.6, ao entrar num grupo com assinatura vigente ou agendada, a assinatura própria da empresa fecha no fim do mês pago (P-16, D39 d; ver "Assinaturas" acima); sair do grupo não reabre nada. O consolidado do grupo só vai contar empresas `ativa` (S9, D37 f).
- **Gestores (D37 e):** a conta é achada pelo e-mail e não precisa ter vínculo com as empresas do grupo. Gestor destituído volta a `ativo` ao ser nomeado de novo (o mesmo vínculo). Destituir não apaga: o vínculo fica `suspenso`, e o acesso consolidado acaba na requisição seguinte.
- **Auditoria (D37 g, §9):** `plataforma.organizacao.*` com `organizacao_id` = a empresa; `plataforma.grupo.*` sem `organizacao_id`. Na mesma transação `comAdmin`.

**Plataforma: auditoria** (tag `Plataforma: auditoria`; código em `src/modules/auditoria`; só o admin da plataforma, `x-somente-admin-plataforma: true`, sem `x-permissao` nem `x-modulo`; cadeia de leitura da plataforma; decisão D42)

Resposta: **`RegistroDeAuditoria`** = `id` (inteiro em texto), `organizacao` (`{ id, nome }` com o nome fantasia, ou `null` = ação sem empresa), `usuario` (`{ id, nome, email }`, ou `null` = ação do sistema), `acao`, `entidadeTipo`, `entidadeId` (uuid ou `null`), `antes` e `depois` (JSON como foi gravado, com os campos sensíveis já mascarados, ou `null`), `acessoExcepcional`, `ip`, `requestId` (ou `null`), `criadoEm`. Sem `userAgent`.

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /plataforma/auditoria` (`plataforma.auditoria.listar`) | admin da plataforma · — | `?organizacaoId=&usuarioId=&acao=&entidadeTipo=&entidadeId=&acessoExcepcional=&de=&ate=&cursor=&limite=`: todos opcionais e **exatos** (sem busca parcial); ids em uuid; `acao` e `entidadeTipo` de 1 a 100; `acessoExcepcional` `true` (só acessos de suporte) ou `false` (só os comuns); `de` e `ate` date-time com fuso, inclusive (`de` depois de `ate` → 400); `cursor` = `meta.proximoCursor` da página anterior (opaco); limite de 1 a 200, padrão 50. Campo a mais é recusado | 200 lista de `RegistroDeAuditoria`, do mais recente para o mais antigo, com `meta.proximoCursor` | 400 `validacao` (inclui cursor fora do formato) · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 429 `limite_excedido` | S2.9 |

- **Leitura não auditada.** Consultar a trilha não grava registro. Os nomes são lidos na hora: usuário ou empresa não encontrados viram `null`.
- **Acessos do suporte:** `?acessoExcepcional=true` (ou `?acao=plataforma.suporte.equipe`) mostra quem leu o quê, com o `depois.motivo`.
- **Pendência P-30:** os filtros por usuário, ação, acesso excepcional e período ainda não têm índice; e registros antigos podem trazer `userAgent`/`operador` dentro de `depois` (`cadastro.criado`, reset de 2FA).

**Plataforma: suporte** (tag `Plataforma: suporte`; módulo `plataforma`; só o admin da plataforma, `x-somente-admin-plataforma: true`, sem `x-permissao` nem `x-modulo`; `x-regras` RN-17, RN-18; `x-sem-idempotencia`; decisão D42)

Respostas (envelope `{ dados }`, com `meta.proximoCursor`):

- **`MembroDeSuporte`** = `id` (do vínculo), `nome`, `email`, `papel` (`admin_empresa`, `financeiro`, `aprovador`, `operador`, `leitura`), `status` (`convidado`, `ativo`, `suspenso`), `criadoEm`.
- **`ArquivoDeSuporte`** = `id`, `categoria`, `mime`, `tamanhoBytes`, `enviadoPor` (uuid do usuário ou `null` = sistema), `confirmado`, `confirmadoEm` (date-time ou `null`), `criadoEm`. Sem URL assinada e sem a chave do storage.

Corpo das duas rotas: `{ motivo, limite?, cursor? }`. `motivo` de 10 a 500 caracteres (acima de 500 → 400 `validacao`; ausente ou com menos de 10 depois de aparar e tirar os invisíveis → 422 `justificativa_obrigatoria`); `limite` de 1 a 200, padrão 50; `cursor` = `meta.proximoCursor` da página anterior. Campo a mais é recusado. **Sem** `Idempotency-Key`.

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `POST /plataforma/suporte/:organizacaoId/equipe` (`plataforma.suporte.equipe`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-17, RN-18 | `{ motivo, limite?, cursor? }` | 200 lista de `MembroDeSuporte` (vínculos em qualquer status), mais recentes primeiro | 400 `validacao`, `cursor_invalido` · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido`, `csrf_invalido` · 404 `nao_encontrado` · 422 `justificativa_obrigatoria` · 429 `limite_excedido` | S2.9 |
| `POST /plataforma/suporte/:organizacaoId/arquivos` (`plataforma.suporte.arquivos`) | admin da plataforma + `X-CSRF-Token` · —; `x-regras` RN-17, RN-18 | `{ motivo, limite?, cursor? }` | 200 lista de `ArquivoDeSuporte` (pendentes e confirmados), mais recentes primeiro | como em `equipe` | S2.9 |

- **POST para ler (D42 a).** O motivo vai no corpo, nunca na URL (não aparece em log de acesso nem no histórico do navegador), e o POST traz o CSRF. Não há idempotência: repetir a consulta lê de novo e grava outra auditoria, o que é o esperado. Não existe "sessão de suporte": cada página pede o motivo (o painel pode reaproveitar o motivo digitado ao paginar).
- **Efeitos (D42 b).** Na mesma transação somente leitura (§5.7), antes da leitura: auditoria `plataforma.suporte.equipe` ou `plataforma.suporte.arquivos`, com `acesso_excepcional = true`, `organizacao_id` = a empresa e `depois = { motivo, filtros: { limite, cursor } }` (§9). Uma auditoria por página. Sem notificação à empresa; ela verá os acessos na S11.5, com o autor "Suporte Zanart" (D42 e).
- **Empresa.** Aceita em qualquer status (`pendente`, `ativa`, `suspensa`, `rejeitada`). `:organizacaoId` inexistente → 404 `nao_encontrado`, sem auditoria; fora do formato uuid → 400 `validacao`.
- **Escopo (D42 c).** Na S2, só equipe e arquivos. Cada sprint acrescenta a sua leitura de suporte (`/plataforma/suporte/:organizacaoId/<recurso>`).
- **Exemplo de erro:** `{ "erro": { "codigo": "justificativa_obrigatoria", "mensagem": "...", "detalhes": { "minimo": 10 }, "requestId": "..." } }`.

**Plataforma: modelo do plano de contas** (tag `Plataforma: modelo do plano de contas`; código em `src/modules/plano-de-contas`; só o admin da plataforma, `x-somente-admin-plataforma: true`, sem `x-permissao` nem `x-modulo`; cadeia `autenticar → csrf → exigirAdminPlataforma → exigirSegundoFator → idempotencia (PUT)`; decisão D44)

Resposta (envelope `{ dados }`): **`Modelo`** = `versao` (SHA-256 em hex, 64 caracteres, do conteúdo canônico), `linhas` (por `ordem`) e `categorias` (por `codigo`). **Linha** = `codigo`, `nome`, `ordem`, `tipo` (`soma`, `subtotal`), `sinal` (`positivo`, `negativo`, `misto`; `null` na `subtotal`). **Categoria** = `codigo`, `nome`, `paiCodigo` (ou `null` na raiz), `natureza` (`receita`, `deducao`, `custo`, `despesa`, `financeira`, `imposto_lucro`, `patrimonial`), `analitica`, `linhaDreCodigo` (ou `null`), `funcao` (uma das 11 de D44 c, ou `null`). Pai e linha são referenciados pelo código, nunca por id (os ids mudam a cada troca).

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /plataforma/modelo-plano-de-contas` (`plataforma.modeloPlanoDeContas.obter`) | admin da plataforma · — | — | 200 `Modelo` (o que toda empresa nova recebe ao ser criada ou aprovada, S3.3) | 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 429 `limite_excedido` | S3.2 |
| `PUT /plataforma/modelo-plano-de-contas` (`plataforma.modeloPlanoDeContas.trocar`) | admin da plataforma + `X-CSRF-Token` + `Idempotency-Key` · — | `{ versao, linhas[], categorias[] }`: `versao` = a do GET (64 hex); `linhas` de 1 a 30, cada uma `{ codigo, nome, ordem, tipo, sinal }` (`ordem` de 1 a 999; `sinal` obrigatório na `soma` e `null` na `subtotal`); `categorias` de 1 a 200, cada uma `{ codigo, nome, paiCodigo, natureza, analitica, linhaDreCodigo, funcao }`. Código com até 40 caracteres (`^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`), nome de 1 a 100. Campo a mais é recusado. A ordem dos itens no corpo não importa | 200 `Modelo` gravado (ou o atual, sem gravar, se o conteúdo for o mesmo) | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `somente_admin_plataforma`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido`, `csrf_invalido` · 409 `estado_alterado` (`detalhes.versao` = a atual), `requisicao_em_andamento`, `idempotencia_conflito` · 422 `modelo_invalido` (`detalhes.problemas`) · 429 `limite_excedido` | S3.2 |

- **Troca inteira (D44 d).** O PUT substitui o modelo todo: apaga e regrava, numa transação `comAdmin`, sob a trava exclusiva do modelo (§5.8). Formato errado → 400 `validacao` (`detalhes.campos`). Regras entre itens (árvore, linhas, funções) → 422 `modelo_invalido`, com todos os problemas de uma vez (até 100), cada um `{ regra, codigo }` (lista de regras no §13). O modelo precisa ter as 11 funções, cada uma numa analítica da natureza certa, e pelo menos uma linha `soma`; a profundidade vai até 98 níveis abaixo da raiz.
- **Concorrência.** A `versao` muda com qualquer alteração de conteúdo. Se outra troca gravou antes, 409 `estado_alterado` com `detalhes.versao` = a versão atual; nada é gravado. Mesmo conteúdo da versão atual → 200 sem gravar nem auditar.
- **Efeitos.** Auditoria `plataforma.modelo_plano_de_contas.trocado` com antes e depois completos (§9). **Não mexe nas empresas existentes:** só as empresas criadas ou aprovadas depois recebem o modelo novo (cópia da S3.3, D45). Sem notificação.
- **Fluxo do painel.** GET → mostrar e editar a lista (linhas e categorias) → PUT com o conteúdo inteiro e a `versao` lida. Com 409 `estado_alterado`, recarregar pelo GET e refazer a edição. Com 422, marcar cada item pelo `codigo` de `detalhes.problemas` (em `funcao_ausente`, o `codigo` é a função que falta; em `linha_soma_ausente`, `null`: erro do modelo inteiro).
- **Exemplo de erro:** `{ "erro": { "codigo": "modelo_invalido", "mensagem": "...", "detalhes": { "problemas": [ { "regra": "pai_inexistente", "codigo": "4.09.01" }, { "regra": "funcao_ausente", "codigo": "taxa_provedor" } ] }, "requestId": "..." } }`.

**Arquivos** (tag `Arquivos`; `x-modulo: nucleo`, sem `exigirModulo`; sem `x-permissao`: a permissão é a da categoria, conferida no service; sempre a empresa ativa da sessão; decisão D40)

Resposta de um arquivo: **`Arquivo`** = `id`, `categoria` (`anexo_titulo`, `anexo_baixa`, `extrato`, `exportacao`, `nota_fiscal`, `outro`), `mime`, `tamanhoBytes` (o declarado no pedido), `confirmado` (`false` enquanto pendente), `confirmadoEm` (date-time ou `null`), `criadoEm`. Nunca traz a chave do storage, a empresa nem quem enviou.

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `POST /arquivos/envios` (`arquivos.pedirEnvio`) | permissão de **envio** da categoria + `X-CSRF-Token` · `nucleo` (rate limit 30 por usuário por minuto; `x-sem-idempotencia`) | `{ categoria, mime, tamanhoBytes, nome? }`: `mime` exato, em minúsculas e sem parâmetros, entre `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `application/xml`, `application/x-ofx`, `text/csv`, `text/plain`; `tamanhoBytes` inteiro de 1 a 10485760 (10 MB); `nome` de 1 a 255, só para o cliente exibir (não é guardado). Campo a mais é recusado | **201** `{ arquivo: Arquivo, envio: { url, metodo: 'PUT', cabecalhos, expiraEm } }`, com `arquivo.confirmado = false` | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido`, `sem_organizacao_ativa`, `sem_permissao` · 422 `arquivo_origem_nao_permitida`, `arquivo_tipo_nao_aceito`, `arquivo_grande_demais` · 429 `limite_excedido` · 503 `armazenamento_nao_configurado`, `limite_indisponivel` | S2.7 |
| `POST /arquivos/:id/confirmar` (`arquivos.confirmar`) | permissão de **envio** da categoria + `X-CSRF-Token` · `nucleo` | sem corpo. Header `Idempotency-Key` obrigatório | 200 `Arquivo` com `confirmado = true` (o mesmo, se já estava confirmado) | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido`, `sem_organizacao_ativa`, `sem_permissao` · 404 `nao_encontrado` · 409 `requisicao_em_andamento`, `idempotencia_conflito` · 422 `arquivo_nao_enviado`, `arquivo_diferente_do_pedido` · 429 `limite_excedido` · 503 `armazenamento_nao_configurado` | S2.7 |
| `GET /arquivos/:id/url` (`arquivos.url`) | permissão de **leitura** da categoria · `nucleo` | — | 200 `{ url, expiraEm }` (URL `GET` de 5 min) | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 404 `nao_encontrado` · 422 `arquivo_nao_confirmado` · 429 `limite_excedido` · 503 `armazenamento_nao_configurado` | S2.7 |

- **Fluxo do painel (D40 c).** (1) `POST /arquivos/envios` com categoria, mime e tamanho do arquivo escolhido. (2) O painel faz o `PUT` direto na `envio.url`, com **exatamente** os `envio.cabecalhos` recebidos e o arquivo no corpo, antes de `envio.expiraEm` (10 min). O storage recusa tipo diferente e tamanho acima do declarado. (3) `POST /arquivos/:id/confirmar`. (4) Para mostrar ou baixar, `GET /arquivos/:id/url` a cada uso: a URL vale 5 min. Nenhuma das URLs deve ser guardada nem registrada em log. O `id` confirmado é o que os outros módulos recebem (anexo de título na S4, baixa na S6, extrato na S7).
- **Política por categoria (D40 b).** Tipos, tamanho máximo e permissões de envio e leitura de cada categoria estão na D40 do `docs/01`. A ordem das recusas no pedido é: `exportacao` (422 `arquivo_origem_nao_permitida`, só o worker gera, S10), permissão de envio (403), tipo (422 `arquivo_tipo_nao_aceito`), tamanho (422 `arquivo_grande_demais`). Mime fora da lista geral ou com parâmetros (ex.: `text/csv; charset=utf-8`) → 400 `validacao`. `text/xml` não é aceito; use `application/xml`.
- **Chave no storage.** `org/<org>/<categoria>/<aaaa>/<mm>/<uuidv7>.<ext>` (o `uuidv7` é o `id` do arquivo; a extensão vem do mime). O `nome` enviado nunca entra.
- **Pedido sem idempotência.** A resposta traz uma URL pré-assinada, que a `Idempotency-Key` guardaria por 48 h. Repetir o pedido só cria outro registro pendente; por isso o limite próprio de 30 por minuto (§6). Sem storage configurado, nada é gravado (503 antes do registro). Pendentes que nunca são confirmados: P-28.
- **Confirmar (D40 c).** A API consulta o objeto no storage (fora da transação). Ausente → 422 `arquivo_nao_enviado` (o painel pode repetir o `PUT` enquanto a URL vale). Mime (sem parâmetros, em minúsculas) ou tamanho diferente do pedido → o objeto é **removido** e 422 `arquivo_diferente_do_pedido`: peça outro envio. Dois pedidos simultâneos dão o mesmo resultado (`WHERE confirmado_em IS NULL`). Qualquer pessoa com a permissão de envio da categoria pode confirmar, não só quem pediu (D40 d).
- **Acesso.** Arquivo de outra empresa, ou `:id` inexistente → 404 `nao_encontrado`, sem revelar que existe; `:id` fora do formato uuid → 400 `validacao`. A permissão é conferida depois de achar o arquivo: sem a de envio (confirmar) ou a de leitura (URL) da categoria → 403 `sem_permissao`. `exportacao` não tem leitura por esta rota.
- **Sem auditoria (D40 e).** Pedir, confirmar e ler não auditam; quem audita é a ação que liga o arquivo a um título, baixa ou extrato.
- **Exemplo de erro:** `{ "erro": { "codigo": "arquivo_diferente_do_pedido", "mensagem": "...", "requestId": "..." } }`.

**Notificações** (tag `Notificações`; `x-modulo: nucleo`, sem `exigirModulo`; sem `x-permissao`: rotas do próprio usuário, basta a sessão, sem `contextoOrg`; regras no §6; decisão D41)

Resposta de uma notificação: **`Notificacao`** = `id`, `tipo` (`snake_case`, ex.: `cadastro_confirmado`; o painel escolhe o ícone e o link por ele), `titulo`, `corpo` (texto ou `null`; mostre só como texto, nunca como HTML), `dados` (objeto de textos: ids e textos curtos, ex.: `organizacaoId`; nunca traz `deduplicacao`), `organizacaoId` (uuid ou `null` = sem empresa), `criadaEm`, `lidaEm` (date-time ou `null` = não lida).

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /notificacoes` (`notificacoes.listar`) | sessão · `nucleo` | `?somenteNaoLidas=true\|false&cursor=&limite=` (`somenteNaoLidas` padrão `false`; limite de 1 a 200, padrão 50; cursor até 512, o `meta.proximoCursor` da página anterior; campo a mais é recusado) | 200 lista de `Notificacao`, mais recentes primeiro, com `meta.proximoCursor` | 400 `validacao`, `cursor_invalido` · 401 `nao_autenticado`, `sessao_invalida` · 403 `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 429 `limite_excedido` | S2.8 |
| `GET /notificacoes/contagem` (`notificacoes.contar`) | sessão · `nucleo` | — | 200 `{ naoLidas }` (o selo do sino; mesmo recorte da lista) | 401 `nao_autenticado`, `sessao_invalida` · 403 `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 429 `limite_excedido` | S2.8 |
| `POST /notificacoes/:id/lida` (`notificacoes.marcarLida`) | sessão + `X-CSRF-Token` · `nucleo` | sem corpo. Header `Idempotency-Key` obrigatório | 200 `Notificacao` com `lidaEm` preenchido (já lida: a mesma, com o `lidaEm` de antes) | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 404 `nao_encontrado` · 409 `requisicao_em_andamento`, `idempotencia_conflito` · 429 `limite_excedido` | S2.8 |
| `POST /notificacoes/lidas` (`notificacoes.marcarTodas`) | sessão + `X-CSRF-Token` · `nucleo` | `{ ate? }` (date-time, com fuso; só as criadas até esse instante, inclusive; campo a mais é recusado). **Corpo obrigatório:** sem `ate`, mande `{}`. Header `Idempotency-Key` obrigatório | 200 `{ marcadas }` (quantas passaram a lidas agora; 0 se já estavam) | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `csrf_invalido`, `segundo_fator_nao_cadastrado`, `segundo_fator_exigido` · 409 `requisicao_em_andamento`, `idempotencia_conflito` · 429 `limite_excedido` | S2.8 |

- **Recorte (D41 a).** As do usuário da sessão: as sem empresa e as da empresa ativa; sem empresa ativa, só as sem empresa. As de outra empresa do mesmo usuário ficam de fora até ele trocar de empresa (`POST /auth/trocar-organizacao`). Notificação de outro usuário ou de outra empresa, ou `:id` inexistente → 404 `nao_encontrado`, sem revelar que existe; `:id` fora do formato uuid → 400 `validacao`.
- **Marcar como lida (D41 b).** O `lidaEm` é o relógio do banco e nunca muda depois de gravado: marcar de novo (com ou sem a mesma `Idempotency-Key`) devolve a notificação como está; no `marcarTodas`, as já lidas não contam em `marcadas`. Para não marcar o que chegou depois do que a tela mostrou, mande em `ate` o `criadaEm` da notificação mais recente exibida.
- **Admin da plataforma (D41 c).** Precisa do 2FA confirmado na sessão também aqui: o painel trata o 403 `segundo_fator_*` como no `/plataforma` (§6). Para os demais usuários, esses 403 não acontecem.
- **Gravação.** Não há rota de criação: as notificações nascem no worker, pelo evento `notificacao.criar` do outbox (§10) ou pelos avisos internos sem empresa (S2.5). Sem auditoria na leitura nem na marcação.
- **Exemplo de erro:** `{ "erro": { "codigo": "segundo_fator_exigido", "mensagem": "...", "requestId": "..." } }`.

**Cadastros: pessoas** (tag `Cadastros: pessoas`; código em `src/modules/pessoas`; `x-modulo: nucleo`, sem `exigirModulo` nem `modulo_inativo`; sempre a empresa ativa da sessão; cadeia `autenticar → csrf → contextoOrg → exigir(permissão)` e, nas escritas, `→ idempotencia`; `x-regras` RN-18 nas escritas; decisão D46)

Respostas (envelope `{ dados }`):

- **`Pessoa`** (`PessoaSchema`; listagem e respostas de escrita) = `id`, `tipoPessoa` (`pf`, `pj`), `documento` (CPF ou CNPJ normalizado, sem máscara, letras do CNPJ alfanumérico em maiúsculas; ou `null`), `nome`, `nomeFantasia`, `ehCliente`, `ehFornecedor`, `email`, `telefone`, `cep` (8 dígitos), `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf`, `observacoes`, `ativo`, `temDadosBancarios` (há conta ou chave Pix gravada), `versao`, `criadoEm`, `acoesPermitidas`. **Nunca traz os dados bancários.**
- **`PessoaDetalhada`** (`PessoaDetalhadaSchema`; só `GET /pessoas/:id`) = `Pessoa` + `dadosBancarios`: `{ banco, agencia, conta, tipoConta, tipoChavePix, chavePix }` (cada um pode ser `null`: só a conta, só o Pix ou os dois) ou `null` quando não há dados **ou** quando quem pede não tem `cadastros.gerenciar`.
- **`acoesPermitidas`**: ativa → `alterar`, `desativar`; inativa → `alterar`, `ativar`; vazia sem `cadastros.gerenciar`.

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /pessoas` (`pessoas.listar`) | `cadastros.ver` · `nucleo` | `?busca=&papel=&ativo=&cursor=&limite=`: `busca` de 1 a 100 (aparada), por parte do nome ou do nome fantasia (sem diferenciar maiúsculas) ou do documento (com ou sem máscara; `%` e `_` são literais); `papel` = `cliente` ou `fornecedor` (quem é os dois aparece nos dois); `ativo` = `true` ou `false` (sem o filtro, ativas e inativas); limite de 1 a 200, padrão 50; cursor até 512. Campo a mais é recusado | 200 lista de `Pessoa`, mais recentes primeiro (criação, depois id), com `meta.proximoCursor` (`null` na última página) | 400 `validacao`, `cursor_invalido` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 429 `limite_excedido` | S3.4 |
| `GET /pessoas/:id` (`pessoas.obter`) | `cadastros.ver` · `nucleo` (os dados bancários só com `cadastros.gerenciar`) | — | 200 `PessoaDetalhada` | 400 `validacao` (`:id` fora do uuid) · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 404 `nao_encontrado` · 429 `limite_excedido` · 500 `erro_interno` (dados bancários que não decifram, só com `cadastros.gerenciar`) | S3.4 |
| `POST /pessoas` (`pessoas.criar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ tipoPessoa, documento?, nome, nomeFantasia?, ehCliente, ehFornecedor, email?, telefone?, cep?, logradouro?, numero?, complemento?, bairro?, cidade?, uf?, observacoes?, dadosBancarios? }` (ausente = `null`). `nome` e `nomeFantasia` até 150; `logradouro` até 150, `numero` até 20, `complemento`, `bairro` e `cidade` até 100 (mesmas regras de texto do `PATCH /organizacao`); `observacoes` até 2.000, com quebra de linha; `email`, `telefone`, `cep` e `uf` como no `PATCH /organizacao`. Campo a mais é recusado. Header `Idempotency-Key` obrigatório | 201 `Pessoa` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 409 `pessoa_documento_existente`, `idempotencia_conflito`, `requisicao_em_andamento` · 429 `limite_excedido` | S3.4 |
| `PATCH /pessoas/:id` (`pessoas.alterar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, ...campos do POST }`, ao menos um campo além da `versao`; ausente mantém, `null` limpa o opcional. `tipoPessoa` e `documento` vêm juntos (`documento: null` vale); `ehCliente` e `ehFornecedor` também. `ativo` não entra (use as ações). Header `Idempotency-Key` obrigatório | 200 `Pessoa` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `pessoa_documento_existente`, `idempotencia_conflito`, `requisicao_em_andamento` · 429 `limite_excedido` | S3.4 |
| `POST /pessoas/:id/desativar` (`pessoas.desativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }`. Header `Idempotency-Key` obrigatório | 200 `Pessoa` com `ativo = false` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida`, `idempotencia_conflito`, `requisicao_em_andamento` · 429 `limite_excedido` | S3.4 |
| `POST /pessoas/:id/ativar` (`pessoas.ativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }`. Header `Idempotency-Key` obrigatório | 200 `Pessoa` com `ativo = true` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida`, `idempotencia_conflito`, `requisicao_em_andamento` · 429 `limite_excedido` | S3.4 |

- **Acesso.** Leitura com `cadastros.ver` (todos os papéis); escrita com `cadastros.gerenciar` (admin e financeiro, §6.1). Pessoa de outra empresa, ou `:id` inexistente → 404 `nao_encontrado`, sem revelar que existe.
- **Documento (D46 b).** Chega com ou sem máscara e é gravado normalizado; DV errado → 400 `validacao`. PF só com CPF e PJ só com CNPJ (400 no campo `documento`). Único na empresa entre ativas e inativas: repetido → 409 `pessoa_documento_existente`, sem `detalhes` (o painel diz que já existe uma pessoa com esse documento; ela pode estar inativa: buscar com `?busca=<documento>`). Dois cadastros simultâneos com o mesmo documento: um 201 e um 409. Exemplo: `{ "erro": { "codigo": "pessoa_documento_existente", "mensagem": "...", "requestId": "..." } }`.
- **Papel (D46 c).** `ehCliente` e `ehFornecedor` com pelo menos um `true` (400 no campo `ehCliente`).
- **Dados bancários e Pix (D46 d, e).** Objeto `{ banco, agencia, conta, tipoConta, tipoChavePix, chavePix }`, campo a mais recusado. `banco`: código COMPE de 3 dígitos; `agencia`: até 5 dígitos e o dígito opcional (`1234-5`); `conta`: até 20 dígitos e o dígito opcional (`12345-6`), `x` vira `X`; `tipoConta`: `corrente`, `poupanca` ou `pagamento`. Os quatro vêm juntos (ou nenhum); `tipoChavePix` (`cpf`, `cnpj`, `email`, `telefone`, `aleatoria`) e `chavePix` (até 77) também; pelo menos um dos dois grupos. A chave precisa valer para o tipo e volta normalizada (telefone como `+55DDDNUMERO`; e-mail e aleatória em minúsculas; CPF e CNPJ sem máscara). Sem dados: `dadosBancarios: null`. No PATCH, o objeto enviado **substitui o gravado inteiro** (mandar só o Pix apaga a conta): o painel envia sempre o objeto completo que está na tela. Gravados só cifrados; a resposta da escrita traz só `temDadosBancarios`. Para mostrar a conta e o Pix, o painel chama `GET /pessoas/:id` (com `cadastros.gerenciar`).
- **Trava otimista e PATCH sem mudança (D46 f, g).** PATCH, desativar e ativar exigem a `versao` lida; diferente → 409 `estado_alterado` com `detalhes.versao` = a atual (o painel relê a pessoa). PATCH com os mesmos valores (inclusive o documento em outra máscara e os mesmos dados bancários) devolve a pessoa sem gravar nem auditar (a `versao` não sobe). Pessoa inativa pode ser editada.
- **Ativar e desativar (D46 f).** Nada é apagado. Desativar quem já está inativa, ou ativar quem já está ativa → 409 `transicao_invalida`. Exemplo: `{ "erro": { "codigo": "transicao_invalida", "mensagem": "...", "detalhes": { "maquina": "pessoa", "acao": "ativar", "de": "ativa" }, "requestId": "..." } }`.
- **Observações (D46 h).** Texto de várias linhas; `\r\n` vira `\n`; outro caractere de controle (inclusive `\r` solto) → 400.
- **Efeitos.** Auditoria `pessoa.criar`, `pessoa.alterar`, `pessoa.desativar` e `pessoa.ativar` (§9), sem dado bancário. Sem notificação nem outbox.
- **Para o painel.** Lista: `Pessoa` (use `temDadosBancarios` para o ícone de "tem conta/Pix"). Detalhe e edição: `PessoaDetalhada`; com `dadosBancarios: null` e `temDadosBancarios: true`, o usuário não tem permissão para ver a conta (não mostre o formulário bancário como vazio). Botões pelo `acoesPermitidas`.

**Cadastros: plano de contas** (tag `Cadastros: plano de contas`; código em `src/modules/plano-de-contas`; `x-modulo: nucleo`, sem `exigirModulo` nem `modulo_inativo`; sempre a empresa ativa da sessão; cadeia `autenticar → csrf → contextoOrg → exigir(permissão)` e, nas escritas, `→ idempotencia`; `x-regras` RN-18 nas escritas; decisões D43 e D47)

Respostas (envelope `{ dados }`):

- **`Categoria`** (`CategoriaSchema`) = `id`, `codigo`, `nome`, `paiId` (`null` na raiz), `nivel` (raiz = 1), `natureza` (`receita`, `deducao`, `custo`, `despesa`, `financeira`, `imposto_lucro`, `patrimonial`), `analitica` (recebe lançamento; sintética só agrupa), `linhaDreId` (`null` na sintética e na patrimonial), `funcao` (uma das 11 funções fixas ou `null`), `ativo`, `versao`, `acoesPermitidas`.
- **`LinhaDre`** (`LinhaDreSchema`) = `id`, `codigo`, `nome`, `ordem` (1 a 999, única na empresa), `tipo` (`soma` recebe categorias; `subtotal` é calculada), `sinal` (`positivo`, `negativo`, `misto`; `null` no `subtotal`), `ativo`, `versao`, `acoesPermitidas`.
- **`acoesPermitidas`** (só pela situação; vazia sem `cadastros.gerenciar`). Categoria ativa com função → `alterar`, `mover`; ativa analítica sem função → `alterar`, `mover`, `desativar`, `atribuir_funcao`; ativa sintética → `alterar`, `mover`, `desativar`; inativa → `alterar`, `mover`, `ativar`. Linha ativa → `alterar`, `desativar`; inativa → `alterar`, `ativar`. Reordenar é da estrutura inteira (não aparece por linha).

Erros comuns: GET → 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 429 `limite_excedido`. Escritas → os do GET + 400 `idempotency_key_obrigatoria` · 403 `csrf_invalido` · 409 `idempotencia_conflito`, `requisicao_em_andamento`; com `:id`, 400 `validacao` para `:id` fora do uuid e 404 `nao_encontrado` (inexistente ou de outra empresa). Abaixo, só os erros próprios de cada rota. Todas as escritas pedem o header `Idempotency-Key` e recusam campo a mais (400).

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros próprios | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /categorias` (`categorias.listar`) | `cadastros.ver` · `nucleo` | `?ativo=true\|false` (sem o filtro, ativas e inativas) | 200 lista de `Categoria`, sem paginação, em pré-ordem (raízes por `codigo`, cada uma seguida das descendentes, irmãs por `codigo`) | — | S3.5 |
| `POST /categorias` (`categorias.criar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ codigo, nome, paiId, natureza, analitica, linhaDreId }`, todos obrigatórios (`paiId: null` = raiz; `linhaDreId: null` na sintética e na patrimonial). `codigo` até 40 (letras, dígitos, `.`, `_`, `-`, começando por letra ou dígito); `nome` de 1 a 100. Nasce ativa e sem função | 201 `Categoria` | 409 `categoria_codigo_existente` · 422 `categoria_pai_inexistente`, `categoria_pai_analitica`, `categoria_natureza_diferente_do_pai`, `categoria_ciclo`, `categoria_profundidade_excedida`, `categoria_com_filhas`, `categoria_pai_inativo`, `linha_dre_inexistente`, `categoria_sem_linha_dre`, `categoria_linha_dre_proibida`, `linha_dre_nao_soma`, `linha_dre_inativa` | S3.5 |
| `PATCH /categorias/:id` (`categorias.alterar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, codigo?, nome?, natureza?, analitica?, linhaDreId? }`, ao menos um além da `versao`; ausente mantém; `linhaDreId: null` tira a linha. O pai muda por `mover`, a situação por `ativar`/`desativar`, a função por `atribuir-funcao` | 200 `Categoria` | 409 `estado_alterado`, `categoria_codigo_existente` · 422 as 12 do POST + `categoria_funcao_em_sintetica`, `categoria_funcao_natureza_incompativel`, `categoria_funcao_exige_ativa` | S3.5 |
| `POST /categorias/:id/mover` (`categorias.mover`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, paiId }` (`null` leva para a raiz). As descendentes vão junto | 200 `Categoria` | 409 `estado_alterado` · 422 `categoria_pai_inexistente`, `categoria_pai_analitica`, `categoria_natureza_diferente_do_pai`, `categoria_ciclo`, `categoria_profundidade_excedida`, `categoria_com_filhas`, `categoria_pai_inativo` | S3.5 |
| `POST /categorias/:id/desativar` (`categorias.desativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }` | 200 `Categoria` com `ativo = false` | 409 `estado_alterado`, `transicao_invalida` · 422 `categoria_com_filha_ativa`, `categoria_funcao_exige_ativa` | S3.5 |
| `POST /categorias/:id/ativar` (`categorias.ativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }` | 200 `Categoria` com `ativo = true` | 409 `estado_alterado`, `transicao_invalida` · 422 `categoria_pai_inativo`, `linha_dre_inativa` | S3.5 |
| `POST /categorias/:id/atribuir-funcao` (`categorias.atribuirFuncao`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, funcao }` (uma das 11; `null` não é aceito) | 200 `Categoria` (a que recebeu) | 409 `estado_alterado` · 422 `categoria_funcao_em_sintetica`, `categoria_funcao_natureza_incompativel`, `categoria_funcao_exige_ativa`, `categoria_com_outra_funcao` | S3.5 |
| `GET /dre/estrutura` (`dre.estrutura.listar`) | `cadastros.ver` · `nucleo` | `?ativo=true\|false` (sem o filtro, ativas e inativas) | 200 lista de `LinhaDre` por `ordem`, sem paginação | — | S3.5 |
| `POST /dre/estrutura` (`dre.estrutura.criar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ codigo, nome, ordem, tipo, sinal }` (regras de `codigo` e `nome` como na categoria; `ordem` de 1 a 999; `sinal` obrigatório na `soma` e `null` no `subtotal`, senão 400). Nasce ativa; o `tipo` não muda depois | 201 `LinhaDre` | 409 `linha_dre_codigo_existente`, `linha_dre_ordem_existente` | S3.5 |
| `POST /dre/estrutura/reordenar` (`dre.estrutura.reordenar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ linhas: [{ id, versao, ordem }] }`, de 1 a 100, sem `id` nem `ordem` repetidos (400). Só as que mudam; as fora da lista ficam onde estão | 200 lista de **todas** as `LinhaDre` por `ordem` | 409 `estado_alterado` (`detalhes { id, versao }`), `linha_dre_ordem_existente` · 422 `linha_dre_inexistente` (`detalhes.id`) | S3.5 |
| `PATCH /dre/estrutura/:id` (`dre.estrutura.alterar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, codigo?, nome?, sinal? }`, ao menos um além da `versao`. `tipo` e `ordem` não entram (400; a ordem muda por `reordenar`) | 200 `LinhaDre` | 409 `estado_alterado`, `linha_dre_codigo_existente` · 422 `linha_dre_sinal_incompativel` | S3.5 |
| `POST /dre/estrutura/:id/desativar` (`dre.estrutura.desativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }` | 200 `LinhaDre` com `ativo = false` | 409 `estado_alterado`, `transicao_invalida` · 422 `linha_dre_com_categoria_ativa` (`detalhes.categoriasAtivas`) | S3.5 |
| `POST /dre/estrutura/:id/ativar` (`dre.estrutura.ativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }` | 200 `LinhaDre` com `ativo = true` | 409 `estado_alterado`, `transicao_invalida` | S3.5 |

- **Acesso.** Leitura com `cadastros.ver` (todos os papéis); escrita com `cadastros.gerenciar` (admin e financeiro, §6.1). Categoria ou linha de outra empresa no `:id` → 404; id de outra empresa **no corpo** (`paiId`, `linhaDreId`, `linhas[].id`) → 422 de inexistente (`categoria_pai_inexistente`, `linha_dre_inexistente`).
- **Listagem das categorias (D47 d).** Lista plana, não aninhada: o painel monta a árvore com `paiId` e indenta por `nivel`. O nível e a ordem são calculados sobre a árvore inteira e o filtro `?ativo` vem depois: **com `?ativo=false`, uma filha inativa pode aparecer sem o pai** (que está ativo). Sem paginação nem `GET /categorias/:id` (o painel relê a lista).
- **Ordem das conferências.** Categoria: alvo (404) → `versao` (409 `estado_alterado` com `detalhes.versao` = a atual) → situação (409 `transicao_invalida`, `maquina = 'categoria'`) → sem mudança real (200 com a atual, sem gravar nem auditar; a `versao` não sobe) → regras (422, só a primeira que recusa; lista e ordem no §13) → código livre (409). Linha da DRE: alvo → `versao` → situação (`maquina = 'linha_dre'`) → sem mudança → 422 → 409 de código ou ordem.
- **Regras da categoria (D43 b, c; D47).** Pai sintético, ativo e da mesma natureza. Analítica não patrimonial exige linha `soma` ativa; sintética e patrimonial nunca têm linha (virar sintética ou patrimonial exige mandar `linhaDreId: null`: a API não limpa sozinha). `natureza` e `analitica` só mudam em categoria sem filhas (ativas ou inativas). A natureza **não** precisa combinar com a natureza da linha da DRE (D47 a: livre e auditada; a auditoria guarda o par). "Até 3 níveis" (`docs/01` §5.5) não é imposto; o teto é 99. Exemplo: `{ "erro": { "codigo": "categoria_sem_linha_dre", "mensagem": "...", "requestId": "..." } }`.
- **Função (D47 b).** Cada uma das 11 funções está sempre em exatamente uma categoria da empresa. `atribuir-funcao` leva a função da categoria que a tinha para a do `:id` na mesma transação; a alvo precisa ser analítica, ativa, sem outra função e da natureza que a função exige. A alvo já com a mesma função → 200 sem gravar nem auditar. Categoria com função não é desativada (422 `categoria_funcao_exige_ativa`): primeiro leve a função para outra.
- **Linhas da DRE.** Código e ordem únicos na empresa, entre ativas e inativas. Desativar com categoria ativa apontando → 422, ex.: `{ "erro": { "codigo": "linha_dre_com_categoria_ativa", "mensagem": "...", "detalhes": { "categoriasAtivas": 3 }, "requestId": "..." } }`; categoria ativa não vai para linha inativa (`linha_dre_inativa`). **Reordenar:** para trocar duas linhas de lugar, mande as duas no mesmo pedido; a ordem final (com as linhas fora da lista) não pode repetir (409 `linha_dre_ordem_existente`). Nenhuma posição mudou → 200 sem gravar.
- **Concorrência (D47 c).** Toda escrita do plano (categorias e linhas) espera a trava da árvore da empresa (§5.8): duas escritas simultâneas na mesma empresa rodam uma depois da outra, e a segunda confere contra o resultado da primeira (ex.: dois `mover` cruzados → um 200 e um 422 `categoria_ciclo`; dois PATCH com a mesma `versao` → 200 e 409).
- **Montagem.** O roteador fica em `/dre/estrutura`, não em `/dre`: o relatório da DRE (S10) vai usar `/dre` e não pode capturar `/dre/estrutura`.
- **Efeitos.** Auditoria `categoria.*` e `linha_dre.*` (§9). Sem notificação nem outbox. Editar o plano da empresa não toca o modelo da plataforma nem as outras empresas (D45 g).
- **Para o painel.** Árvore pelo `paiId`/`nivel`; botões pelo `acoesPermitidas`; com 409 `estado_alterado`, reler a lista e refazer a ação com a `versao` nova. Na tela da DRE, arrastar e soltar vira um `reordenar` com as linhas que mudaram e as `versao` lidas.

**Contas** (tag `Contas`; código em `src/modules/contas-financeiras`; `x-modulo: nucleo`, sem `exigirModulo` nem `modulo_inativo`; sempre a empresa ativa da sessão; cadeia `autenticar → csrf → contextoOrg → exigir(permissão)` e, nas escritas, `→ idempotencia` (`cadeiasDeCadastro`, `src/shared/http/cadeias-de-cadastro.ts`); `x-regras` RN-06 em criar e alterar, RN-01 em alterar; decisão D48)

Respostas (envelope `{ dados }`):

- **`ContaFinanceira`** (`ContaFinanceiraSchema`) = `id`, `tipo` (`banco`, `caixa`, `gateway`, `aplicacao`), `nome`, `bancoCodigo` (COMPE, 3 dígitos), `agencia`, `conta` (os três `null` sem dados bancários), `saldoInicial` e `saldoAtual` (string decimal **com sinal** e 2 casas, ex.: `"-1500.00"`; nunca `"-0.00"`), `dataSaldoInicial` (`AAAA-MM-DD`), `emUso` (com uso, `tipo`, `saldoInicial` e `dataSaldoInicial` não mudam; até a S6 é sempre `false`), `ativo`, `versao`, `criadoEm`, `acoesPermitidas`. Agência e conta da própria empresa aparecem para quem tem `cadastros.ver` (D48 k).
- **`acoesPermitidas`**: sem `cadastros.gerenciar` → `[]`; ativa com `saldoAtual` zero → `alterar`, `desativar`; ativa com saldo diferente de zero → `alterar`; inativa → `alterar`, `ativar`.

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /contas` (`contas.listar`) | `cadastros.ver` · `nucleo` | `?ativo=true\|false&tipo=banco\|caixa\|gateway\|aplicacao` (sem filtro, todas). Campo a mais é recusado | 200 lista de `ContaFinanceira` por `nome`, depois `id`, sem paginação | 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 429 `limite_excedido` | S3.6 |
| `GET /contas/:id` (`contas.obter`) | `cadastros.ver` · `nucleo` | — | 200 `ContaFinanceira` | 400 `validacao` (`:id` fora do uuid) · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 404 `nao_encontrado` · 429 `limite_excedido` | S3.6 |
| `POST /contas` (`contas.criar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ tipo, nome, bancoCodigo?, agencia?, conta?, saldoInicial, dataSaldoInicial }` (trio ausente = `null`). `nome` de 1 a 100 (aparado, sem caractere de controle); `saldoInicial` string decimal com sinal opcional e até 2 casas; `dataSaldoInicial` `AAAA-MM-DD`. Trio: os três juntos ou nenhum; obrigatório em `banco`, proibido em `caixa` (400). Campo a mais (inclusive `saldoAtual` e `ativo`) é recusado. Header `Idempotency-Key` obrigatório | 201 `ContaFinanceira` (`saldoAtual` = `saldoInicial`, `ativo = true`) | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 409 `conta_nome_existente`, `conta_bancaria_existente`, `idempotencia_conflito`, `requisicao_em_andamento` · 422 `data_saldo_inicial_futura` · 429 `limite_excedido` | S3.6 |
| `PATCH /contas/:id` (`contas.alterar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, nome?, tipo?, bancoCodigo?, agencia?, conta?, saldoInicial?, dataSaldoInicial? }`, ao menos um além da `versao`; ausente mantém. `tipo`, `bancoCodigo`, `agencia` e `conta` vêm os quatro juntos ou nenhum (trio `null` tira os dados bancários), com a mesma coerência do POST (400). `ativo` e `saldoAtual` não entram (400). Header `Idempotency-Key` obrigatório | 200 `ContaFinanceira` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `conta_nome_existente`, `conta_bancaria_existente`, `idempotencia_conflito`, `requisicao_em_andamento` · 422 `conta_em_uso`, `data_saldo_inicial_futura` · 429 `limite_excedido` | S3.6 |
| `POST /contas/:id/desativar` (`contas.desativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }`. Header `Idempotency-Key` obrigatório | 200 `ContaFinanceira` com `ativo = false` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida`, `idempotencia_conflito`, `requisicao_em_andamento` · 422 `conta_com_saldo` (`detalhes.saldoAtual`) · 429 `limite_excedido` | S3.6 |
| `POST /contas/:id/ativar` (`contas.ativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }`. Header `Idempotency-Key` obrigatório | 200 `ContaFinanceira` com `ativo = true` | 400 `validacao`, `idempotency_key_obrigatoria` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao`, `csrf_invalido` · 404 `nao_encontrado` · 409 `estado_alterado`, `transicao_invalida`, `idempotencia_conflito`, `requisicao_em_andamento` · 429 `limite_excedido` | S3.6 |

- **Acesso.** Leitura com `cadastros.ver` (todos os papéis); escrita com `cadastros.gerenciar` (admin e financeiro, §6.1). Conta de outra empresa, ou `:id` inexistente → 404 `nao_encontrado`.
- **Saldo (D48 b, d; D22).** O saldo inicial é o saldo **na abertura** do dia de corte e aceita sinal nos 4 tipos (cheque especial, cartão pré-pago negativo). `-0.00` é gravado como `0.00`. O `saldoAtual` **nunca vem do cliente**: nasce igual ao saldo inicial e, ao trocar o saldo inicial no PATCH, muda pela diferença (`saldoAtual + (novo − antigo)`); a partir da S6 muda pelo livro. Criar conta não gera movimentação, título nem DRE; no fluxo de caixa (S8/S10) o saldo inicial vai entrar como linha de abertura, nunca como entrada (D48 i).
- **Data de corte (D48 b).** Hoje ou passado **no fuso da empresa** (`organizacoes.fuso`, padrão `America/Sao_Paulo`): às 22h de São Paulo, o "amanhã" em UTC ainda é futuro. Futura → 422, ex.: `{ "erro": { "codigo": "data_saldo_inicial_futura", "mensagem": "...", "detalhes": { "hoje": "2026-12-16" }, "requestId": "..." } }`. No PATCH, só é conferida quando a data muda.
- **Uso (D48 c, l; RN-01).** Com uso (movimentação a partir da S6; linha de extrato a partir da S7), `tipo`, `saldoInicial` e `dataSaldoInicial` não mudam; `nome` e o trio (com o mesmo tipo) continuam editáveis. Ex.: `{ "erro": { "codigo": "conta_em_uso", "mensagem": "...", "detalhes": { "campos": ["saldoInicial", "dataSaldoInicial"] }, "requestId": "..." } }`. Até a S6, `SemUsoAteOLivro` responde "sem uso" e o 422 não acontece. O painel usa `emUso` para travar esses campos no formulário.
- **Dados bancários (D48 f, g, k).** Mesmos formatos das pessoas (`schemas-bancarios.ts`): `bancoCodigo` 3 dígitos; `agencia` até 5 dígitos e o dígito opcional (`1234-5`); `conta` até 20 dígitos e o dígito opcional (`12345-6`); `x` vira `X`. Gravados em claro (são da própria empresa). Nome repetido na empresa (ativa ou inativa, sem diferenciar maiúsculas) → 409 `conta_nome_existente`; trio repetido no mesmo tipo → 409 `conta_bancaria_existente` (a mesma agência e conta em `aplicacao` e `banco` é aceita; conta sem trio não conflita). Dois cadastros simultâneos com o mesmo nome: um 201 e um 409.
- **Ordem das conferências.** PATCH: trava a conta (`FOR UPDATE`) → 404 → `versao` (409 `estado_alterado` com `detalhes.versao` = a atual) → sem mudança real (200 com a atual, sem gravar nem auditar; a `versao` não sobe) → uso (422 `conta_em_uso`) → data de corte, se mudou (422) → grava (409 de nome ou trio) → audita. Desativar e ativar: trava → 404 → `versao` → situação (409 `transicao_invalida`, `detalhes { maquina: "conta", acao, de: "ativa" \| "inativa" }`) → saldo (422 `conta_com_saldo`, só no desativar).
- **Desativar e ativar (D48 e, h).** Desativar só com `saldoAtual` zero; ex.: `{ "erro": { "codigo": "conta_com_saldo", "mensagem": "...", "detalhes": { "saldoAtual": "-0.01" }, "requestId": "..." } }`. Ativar é livre. Nada é apagado; conta inativa pode ser editada.
- **Efeitos.** Auditoria `conta.criar`, `conta.alterar`, `conta.desativar` e `conta.ativar` (§9), com `agencia` e `conta` `[redigido]`. Sem notificação nem outbox.
- **Montagem.** O roteador fica em `/contas` (`rotasDeCadastros()` no `src/app.ts`). A S6.9 vai acrescentar `GET /contas/saldos`, que precisa ser montada **antes** de `/:id` (senão `saldos` cai no `GET /contas/:id` e vira 400 de uuid); a S6 também acrescenta `/contas/:id/extrato`.
- **Para o painel.** Lista e detalhe pela mesma `ContaFinanceira`; botões pelo `acoesPermitidas` (sem "desativar" enquanto houver saldo: mostre o `saldoAtual`). No formulário, o trio aparece só para `banco` (obrigatório), `gateway` e `aplicacao` (opcional); ao trocar o tipo, mande o tipo e o trio juntos. Com 409 `estado_alterado`, relia a conta e refaça a ação com a `versao` nova.

**Cadastros: centros de custo** (tag `Cadastros: centros de custo`; código em `src/modules/centros-de-custo`; `x-modulo: nucleo`, sem `exigirModulo` nem `modulo_inativo`; sempre a empresa ativa da sessão; cadeia `autenticar → csrf → contextoOrg → exigir(permissão)` e, nas escritas, `→ idempotencia` (`cadeiasDeCadastro`); `x-regras` RN-18 nas escritas; decisões D43 c e D49)

Respostas (envelope `{ dados }`):

- **`CentroCusto`** (`CentroCustoSchema`) = `id`, `codigo`, `nome`, `paiId` (`null` na raiz), `nivel` (raiz = 1), `ativo`, `versao`, `acoesPermitidas`.
- **`acoesPermitidas`** (só pela situação; vazia sem `cadastros.gerenciar`): ativo → `alterar`, `mover`, `desativar`; inativo → `alterar`, `mover`, `ativar`.

Erros comuns: GET → 400 `validacao` · 401 `nao_autenticado`, `sessao_invalida` · 403 `sem_organizacao_ativa`, `sem_permissao` · 429 `limite_excedido`. Escritas → os do GET + 400 `idempotency_key_obrigatoria` · 403 `csrf_invalido` · 409 `idempotencia_conflito`, `requisicao_em_andamento`; com `:id`, 400 `validacao` para `:id` fora do uuid e 404 `nao_encontrado` (inexistente ou de outra empresa). Abaixo, só os erros próprios de cada rota. Todas as escritas pedem o header `Idempotency-Key` e recusam campo a mais (400).

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros próprios | Sprint |
| --- | --- | --- | --- | --- | --- |
| `GET /centros-custo` (`centrosCusto.listar`) | `cadastros.ver` · `nucleo` | `?ativo=true\|false` (sem o filtro, ativos e inativos) | 200 lista de `CentroCusto`, sem paginação, em pré-ordem (raízes por `codigo`, cada uma seguida dos descendentes, irmãos por `codigo`) | — | S3.7 |
| `POST /centros-custo` (`centrosCusto.criar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ codigo, nome, paiId }`, todos obrigatórios (`paiId: null` = raiz). `codigo` até 40 (letras, dígitos, `.`, `_`, `-`, começando por letra ou dígito); `nome` de 1 a 100. Nasce ativo | 201 `CentroCusto` | 409 `centro_custo_codigo_existente` · 422 `centro_custo_pai_inexistente`, `centro_custo_profundidade_excedida`, `centro_custo_pai_inativo` | S3.7 |
| `PATCH /centros-custo/:id` (`centrosCusto.alterar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, codigo?, nome? }`, ao menos um além da `versao`; ausente mantém. `paiId` e `ativo` não entram (400): o pai muda por `mover`, a situação por `ativar`/`desativar` | 200 `CentroCusto` | 409 `estado_alterado`, `centro_custo_codigo_existente` | S3.7 |
| `POST /centros-custo/:id/mover` (`centrosCusto.mover`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao, paiId }` (`null` leva para a raiz). Os descendentes vão junto | 200 `CentroCusto` | 409 `estado_alterado` · 422 `centro_custo_pai_inexistente`, `centro_custo_ciclo`, `centro_custo_profundidade_excedida`, `centro_custo_pai_inativo` | S3.7 |
| `POST /centros-custo/:id/desativar` (`centrosCusto.desativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }` | 200 `CentroCusto` com `ativo = false` | 409 `estado_alterado`, `transicao_invalida` · 422 `centro_custo_com_filho_ativo` (`detalhes.filhosAtivos`) | S3.7 |
| `POST /centros-custo/:id/ativar` (`centrosCusto.ativar`) | `cadastros.gerenciar` + `X-CSRF-Token` · `nucleo` | `{ versao }` | 200 `CentroCusto` com `ativo = true` | 409 `estado_alterado`, `transicao_invalida` · 422 `centro_custo_pai_inativo` | S3.7 |

- **Acesso.** Leitura com `cadastros.ver` (todos os papéis); escrita com `cadastros.gerenciar` (admin e financeiro, §6.1). Centro de outra empresa no `:id` → 404; no corpo (`paiId`) → 422 `centro_custo_pai_inexistente`.
- **Listagem (D49 f).** Lista plana, não aninhada: o painel monta a árvore com `paiId` e indenta por `nivel`. O nível e a ordem são calculados sobre a árvore inteira e o filtro `?ativo` vem depois: **com `?ativo=false`, um filho inativo pode aparecer sem o pai** (que está ativo). Sem paginação nem `GET /centros-custo/:id` (o painel relê a lista).
- **Regras (D43 c, D49 b, c).** Qualquer centro pode ser pai (não há sintético nem natureza). Sem ciclo: o novo pai não pode ser o próprio centro nem um descendente. Centro ativo exige pai ativo (criar, mover, ativar). Não se desativa com filho ativo; ex.: `{ "erro": { "codigo": "centro_custo_com_filho_ativo", "mensagem": "...", "detalhes": { "filhosAtivos": 2 }, "requestId": "..." } }`. Profundidade recusada a 99 níveis ou mais abaixo da raiz (como nas categorias); "poucos níveis" não é imposto. Código único na empresa entre ativos e inativos, com comparação exata (`CC-1` e `cc-1` são códigos diferentes); nome sem unicidade.
- **Ordem das conferências.** Trava da árvore → alvo (404) → `versao` (409 `estado_alterado` com `detalhes.versao` = a atual) → situação (409 `transicao_invalida`, `detalhes { maquina: "centro_custo", acao, de: "ativo" \| "inativo" }`) → sem mudança real (200 com o atual, sem gravar nem auditar; a `versao` não sobe) → regras (422, só a primeira que recusa, na ordem: `centro_custo_pai_inexistente`, `centro_custo_ciclo`, `centro_custo_profundidade_excedida`, `centro_custo_pai_inativo`, `centro_custo_com_filho_ativo`) → código livre (409 `centro_custo_codigo_existente`) → grava → audita.
- **Concorrência (D49 e).** Toda escrita espera a trava da árvore de centros da empresa (a mesma do gatilho `centros_custo_conferir`, §5.8): duas escritas simultâneas na mesma empresa rodam uma depois da outra, e a segunda confere contra o resultado da primeira (ex.: dois `mover` cruzados → um 200 e um 422 `centro_custo_ciclo`; dois PATCH com a mesma `versao` → 200 e 409).
- **Fora desta tarefa (D49 d).** O uso do centro em rateio ou regra de aprovação (S4/S5) ainda não bloqueia desativar; centro inativo em rateio novo é decidido na S4.
- **Efeitos.** Auditoria `centro_custo.*` (§9). Sem notificação nem outbox.
- **Montagem.** O roteador fica em `/centros-custo` (`rotasDeCadastros()` no `src/app.ts`).
- **Para o painel.** Árvore pelo `paiId`/`nivel`; botões pelo `acoesPermitidas`; com 409 `estado_alterado`, reler a lista e refazer a ação com a `versao` nova. Para desativar um ramo, desative primeiro os filhos (das folhas para a raiz).

**Situação por área** (atualizada a cada portão de sprint):

| Área | Prefixos | Sprint | Situação |
| --- | --- | --- | --- |
| Saúde | `/saude` | S0 | Pronta |
| Autenticação e conta | `/auth/*` | S1 | Em construção |
| Organização e equipe | `/organizacao`, `/equipe` | S1 | Pronta (`/organizacao` na S1.6, `/equipe` na S1.7) |
| Plataforma | `/plataforma/*`, `/cadastro`, `/organizacao/assinatura` | S2 | Pronta (portão S2 em 16/12/2026); `/plataforma/modelo-plano-de-contas` entrou na S3.2 |
| Arquivos e notificações | `/arquivos`, `/notificacoes` | S2 | Pronta (portão S2 em 16/12/2026) |
| Cadastros | `/pessoas`, `/categorias`, `/dre/estrutura`, `/centros-custo`, `/contas` | S3 | Pronta (portão S3 em 16/12/2026) |
| Títulos | `/titulos`, `/parcelas` | S4 | Planejada |
| Aprovações | `/aprovacoes/*` | S5 | Planejada |
| Livro e baixas | `/titulos/:id/baixas`, `/baixas`, `/movimentacoes`, `/transferencias`, `/contas/:id/extrato`, `/contas/saldos` | S6 | Planejada |
| Extratos e conciliação | `/importacoes`, `/mapeamentos-csv`, `/extratos`, `/conciliacao` | S7 | Planejada |
| Recorrências | `/recorrencias` | S8 | Planejada |
| Grupos | `/auth/trocar-para-grupo`, `/intragrupo` | S9 | Planejada |
| Fluxo, DRE e dashboard | `/fluxo-de-caixa`, `/dre`, `/dashboard`, `/grupos/atual/*` | S10 | Planejada |
| Relatórios e auditoria | `/relatorios/*`, `/exportacoes`, `/auditoria` | S11 | Planejada |
| Cobrança | `/integracoes/asaas`, `/cobrancas`, `/webhooks/asaas` | S12 | Planejada |
