# 04 — Plano de construção da API em partes (do começo ao fim)

Dez 11, 2026 · @ZANART

> **O que este documento é:** o roteiro de construção do `zflow-api`, parte por parte, do repositório vazio até a produção. Para cada parte: o que construir, **quais classes** (OO, no padrão do ZGo), quais arquivos, qual migration, o que entra no **contrato JSON** (`contrato/openapi.json`) e como saber que terminou.
> **Como se relaciona com os outros:** [`01-especificacao-produto.md`](01-especificacao-produto.md) diz *o que* o produto faz e as regras (`RN-xx`). [`02-documentacao-tecnica.md`](02-documentacao-tecnica.md) diz *como* a arquitetura é. [`03-plano-de-desenvolvimento.md`](03-plano-de-desenvolvimento.md) organiza *quando* (sprints, tarefas e portões de aprovação). **Este 04 diz *com quais peças*.** Cada parte aponta para as tarefas do 03 que ela cobre; o protocolo de execução (uma tarefa por vez, verificação, commit, parar e reportar) é o do 03.
> **Base:** `C:\ProjetoMoto\moto-delivery-api` (ZGo), lido em 11/12/2026 — `docs/02` §2.2 a §2.5, `src/shared/http/documentacao.ts`, `src/openapi/gerador-openapi.ts`, `contrato/openapi.json`, `render.yaml`.

---

## Sumário das partes

| Parte | Nome | Sprint (03) | Entrega |
| --- | --- | --- | --- |
| P01 | Repositório, stack e infra local | S0.1–S0.2, S0.11–S0.12 | Projeto roda vazio, CI verde |
| P02 | Núcleo OO compartilhado | S0.6–S0.8 | Erros, HTTP, validadores, value objects, máquina de estados |
| P03 | Banco, contexto e RLS | S0.4–S0.5 | Classe `Banco`, migration de fundação, falha fechada |
| P04 | Infra transversal | S0.3, S0.9 | Env, logger, auditoria, outbox, idempotência, jobs |
| P05 | Contrato JSON (OpenAPI) | S0.10 | `contrato/openapi.json` gerado e verificado no CI |
| P06 | Identidade e acesso | S1.1–S1.5, S1.9 | Login, sessão, `Ator`, permissões |
| P07 | Organização e equipe | S1.6–S1.8 | Dados da empresa, convites, seed |
| P08 | Plataforma, planos, módulos e assinaturas | S2.1–S2.6, S2.9 | Admin Zanart, auto-cadastro, módulos por plano |
| P09 | Arquivos e notificações | S2.7–S2.8 | Upload assinado, notificações |
| P10 | Cadastros do núcleo | S3 | Pessoas, plano de contas + DRE, centros de custo, contas |
| P11 | Títulos | S4 | Pagar/receber, parcelas, rateio, duplicidade, NF |
| P12 | Aprovações | S5 | Regras, alçadas, central |
| P13 | Livro de movimentações e baixas | S6 | Baixas, estornos, transferências, saldos |
| P14 | Extratos e conciliação | S7 | OFX/CSV, pré-visualização, conciliação |
| P15 | Recorrências | S8 | Geração automática |
| P16 | Grupos econômicos | S9 | Consolidado, intragrupo |
| P17 | Leituras: fluxo, DRE, dashboard | S10 | Individual e consolidado, drill-down |
| P18 | Relatórios, exportação e auditoria | S11 | 12 relatórios, xlsx/csv/pdf |
| P19 | Cobrança (Asaas) | S12 | `ProvedorDeCobranca`, webhook, baixa automática |
| P20 | Produção | S13 | Assinatura faturada, segurança, deploy, migração Gbox |

```mermaid
flowchart LR
  P01 --> P02 --> P03 --> P04 --> P05 --> P06 --> P07 --> P08 --> P09 --> P10 --> P11 --> P12 --> P13
  P13 --> P14
  P13 --> P15
  P13 --> P16 --> P17 --> P18
  P13 --> P19
  P18 --> P20
  P19 --> P20
```

---

## Parte A — Fundamentos (valem para todas as partes)

### A.1 Stack (copiada do ZGo)

| Camada | Tecnologia (versão de referência do ZGo em 11/12/2026) | Papel |
| --- | --- | --- |
| Runtime | Node `>=22` (CI, imagem e Render em 22), ESM (`"type": "module"`) | — |
| Linguagem | TypeScript `~5.9`, `strict` + `noUncheckedIndexedAccess` | Tipos sem brecha |
| HTTP | Express `^5.1`, Helmet `^8`, cookie-parser, express-rate-limit `^8` + rate-limit-redis | Servidor e segurança HTTP |
| Validação | Zod `^4` | Entrada, respostas e contrato (o mesmo schema serve aos três) |
| Banco | PostgreSQL 16 + Prisma `^7.10` (`@prisma/adapter-pg`, `pg`) | Persistência, migrations, RLS |
| Fila e jobs | pg-boss `^10` (no Postgres) + outbox | Jobs agendados e efeitos depois do COMMIT |
| Cache efêmero | Valkey/Redis via ioredis `^6` | Rate limit e adaptador do Socket.IO |
| Tempo real | Socket.IO `^4.8` + `@socket.io/redis-adapter` | Só avisa "mudou" (o painel relê) |
| Segurança | `@node-rs/argon2`, `jose` | Senha e tokens |
| E-mail | nodemailer | Convites, redefinição, avisos |
| Arquivos | Porta `ArmazenamentoDeArquivos` (adaptador Vercel Blob privado, como no ZGo) | Anexos, extratos, exportações |
| Observabilidade | pino `^10` (com redação), `@sentry/node` | Logs e erros |
| Testes | Vitest `^4` (projetos `unit` e `integracao`), supertest | Unidade, integração com Postgres real |
| Qualidade | ESLint `^10` + typescript-eslint + `eslint-plugin-boundaries` + `import-x`, Prettier | Regras de código limpo e camadas |
| Execução local | tsx (dev e scripts), Docker Compose | — |
| **Novas no ZFlow** (justificar no PR, como manda o `CLAUDE.md`) | Leitor de OFX (ou parser próprio), uma biblioteca de **xlsx** e uma de **pdf** | P14 e P18 |

### A.2 Infra

| Ambiente | Peças |
| --- | --- |
| Local | `docker-compose.yml`: Postgres 16 (5432; banco de dev, de teste e shadow) e Valkey (6379). `docker/init/01-usuario-da-api.sql` cria `zflow_owner` (dono, só migrations), o papel `zflow_app` (NOLOGIN, RLS aplicado) e o usuário `zflow_api` membro dele |
| CI | GitHub Actions com serviços Postgres e Valkey, na ordem: `db:verificar` · `audit` · `lint` · `typecheck` · `openapi:verificar` · `prettier --check` · `test` · `test:int` · `build` · build da imagem Docker |
| Produção | Blueprint do Render (`render.yaml`, modelo do ZGo): `zflow-db` (Postgres 16 pago, PITR), `zflow-kv` (Key Value), `zflow-api` (web service), `zflow-worker` (background worker), grupo de variáveis `zflow-comum`. Deploy só com sua confirmação (P20) |

### A.3 Arquitetura orientada a objetos (regras do ZGo, sem exceção)

- **Uma responsabilidade por classe.** Controller traduz HTTP, service orquestra o caso de uso, repository persiste, regra verifica, mapper formata, job agenda.
- **Dependências pelo construtor.** O único lugar com `new` de service, repository, controller e job é `src/composicao/<modulo>.ts`, ligado no `src/container.ts` (composition root). Teste troca qualquer peça sem mock mágico.
- **Value Objects imutáveis** que validam na criação (`Dinheiro`, `Documento`, `Competencia`, `LinhaDigitavel`...). Um valor inválido não chega a existir.
- **Polimorfismo no lugar de `switch`:** cada critério de conciliação, frequência de recorrência, indicador do dashboard, relatório, exportador, leitor de extrato e provedor é uma classe que implementa uma interface e é registrada num `Registro*`. Tipo novo = classe nova, sem mexer em código existente.
- **Composição acima de herança:** herança só de uma base abstrata para uma concreta (`ValidadorEntrada` → `CriarTituloValidator`), nunca dois níveis.
- **Erros como classes** (`throw new ErroRegra('possivel_duplicidade', { existentes })`), nunca texto nem `null`.
- **Lint obrigatório:** função ≤ 30 linhas, complexidade ≤ 8, ≤ 3 parâmetros (use objeto tipado), profundidade ≤ 2, sem `any`/`as`/`!`/`@ts-ignore`, sem número mágico, sem `else` depois de `return`, uma classe por arquivo, sem `export default`, sem `console`. `eslint-disable` não tem efeito (`noInlineConfig`).
- **Camadas (boundaries):** `domain` não importa `infra` nem Prisma; `infra` não importa `modules`; controller não fala com repository; um módulo só fala com outro **pelo service dele**.

### A.4 Árvore do `zflow-api` (repositório `financeiro-api`, D19)

```text
financeiro-api/
├── CLAUDE.md · .claude/
├── package.json · tsconfig*.json · eslint.config.js · .prettierrc · vitest.config.ts · prisma.config.ts
├── docker-compose.yml · docker/init/01-usuario-da-api.sql · Dockerfile · render.yaml · .env.example
├── .github/workflows/ci.yml · .github/dependabot.yml
├── prisma/schema.prisma · prisma/migrations/<carimbo>_<nome>/migration.sql
├── contrato/openapi.json · contrato/README.md          # GERADO (P05); nunca editar à mão
├── docs/01 · 02 · 03 · 04
├── test/preparar-banco-de-teste.ts
└── src/
    ├── server.ts · worker.ts · app.ts · container.ts
    ├── composicao/          base.ts · middlewares.ts · <modulo>.ts (um por módulo)
    ├── config/env.ts
    ├── domain/              REGRA PURA (sem banco, sem HTTP)
    │   ├── valores/         dinheiro · percentual · documento · competencia · periodo · data-de-negocio · linha-digitavel
    │   ├── estados/         maquina-de-estados · tipos · titulo · parcela · solicitacao-aprovacao · importacao
    │   │                    conciliacao · recorrencia · cobranca · operacao-intragrupo (.maquina.ts) · guards/
    │   ├── permissoes/      catalogo · modulos · ator
    │   ├── autenticacao/    politica-de-senha · senhas-comuns
    │   ├── assinaturas/     resolvedor-de-assinatura · vigencia
    │   ├── plano-de-contas/ natureza · arvore-de-categorias
    │   ├── titulos/         parcelamento · rateio · regra-de-encargos
    │   ├── aprovacoes/      motor-de-aprovacao · selecao-de-regra · nivel
    │   ├── movimentacoes/   baixa · estorno · transferencia · tolerancia-de-baixa
    │   ├── extratos/        leitor-de-extrato (interface) · leitor-ofx · leitor-csv · mapeamento-csv
    │   │                    impressao-digital · normalizador-de-descricao
    │   ├── conciliacao/     pontuador-de-conciliacao · criterios/
    │   ├── recorrencias/    gerador-de-datas · frequencias/ · valor-vigente · acoes · decisao-da-proxima-data
    │   ├── consolidacao/    eliminacao-intragrupo · consolidador
    │   ├── fluxo/           montador-de-fluxo · granularidades/ · projecao
    │   ├── dre/             montador-de-dre · linha-calculada
    │   ├── dashboard/       indicador (interface) · indicadores/
    │   ├── relatorios/      relatorio (interface) · registro-de-relatorios
    │   └── integracoes/     provedor-de-cobranca · provedor-de-pagamento · provedor-fiscal (interfaces)
    ├── shared/
    │   ├── errors/          app-error · erro-validacao · erro-regra · erro-transicao · erro-conflito
    │   │                    erro-permissao · erro-nao-encontrado · erro-nao-autenticado · index
    │   ├── http/            resposta · requisicao · status-http · documentacao (RotaDocumentada) · cursor
    │   │                    cookies · origem · solicitante
    │   └── validators/      validador-entrada · regra · conjunto-de-regras · schemas-comuns · justificativa
    │                        com-corpo (comCorpo)
    ├── infra/
    │   ├── db/              banco · contexto-banco · sql · generated/ (fora do git) · seed/
    │   ├── transicoes/      executor-de-transicao · estado.repository · pedido-transicao · tabelas-com-estado
    │   ├── auditoria/       auditor
    │   ├── outbox/          outbox-publisher · outbox.repository
    │   ├── idempotencia/    idempotencia.repository
    │   ├── jobs/            agendador-de-jobs · job (interface) · varredura-periodica
    │   ├── seguranca/       hasher-de-senha · token-opaco · assinador-csrf · cifra-de-segredos · codigo-numerico
    │   ├── armazenamento/   armazenamento-de-arquivos (porta) · vercel-blob.armazenamento
    │   ├── email/           enviador-de-email · smtp.enviador · log.enviador
    │   ├── exportacao/      exportador (porta) · xlsx.exportador · csv.exportador · pdf.exportador
    │   ├── integracoes/     asaas/ (cliente, provedor, interpretador de eventos) · registro-de-provedores
    │   ├── observabilidade/ rastreador-de-erros · sentry.rastreador
    │   ├── redis/ · limpeza/ · logger.ts
    ├── middlewares/         request-id · autenticar · csrf · contexto-org · contexto-grupo · exigir
    │                        exigir-modulo · validar (comConsulta) · idempotencia · rate-limit · erros
    ├── openapi/             contrato.ts · gerador-openapi.ts · gerar.ts
    ├── jobs/                uma classe por job (<nome>.job.ts)
    ├── realtime/            socket-gateway · publicador-de-eventos
    └── modules/             um por área (tabela em 02 §3.1)
```

### A.5 Anatomia de um módulo (exemplo: `modules/titulos/`)

```text
modules/titulos/
├── titulos.routes.ts                 function rotasTitulos(c, m): Router — único arquivo na raiz
├── controllers/titulos.controller.ts · parcelas.controller.ts
├── services/titulos.service.ts · duplicidade-de-titulo.service.ts · parcelas.service.ts
├── repositories/titulos.repository.ts · parcelas.repository.ts · rateios.repository.ts · anexos.repository.ts
├── mappers/titulo.mapper.ts · parcela.mapper.ts
├── validators/criar-titulo.validator.ts · editar-titulo.validator.ts · listar-titulos.validator.ts · ...
├── regras/linha-digitavel-unica.regra.ts · possivel-duplicidade.regra.ts · pessoa-ativa.regra.ts · ...
├── openapi/titulos.openapi.ts · titulos.respostas.ts
└── __tests__/*.test.ts · *.int.test.ts
```

| Classe | Faz | Recebe no construtor | Não pode |
| --- | --- | --- | --- |
| `rotasTitulos()` | Liga caminho → `autenticar` → `csrf` → `contextoOrg` → `exigirModulo` → `exigir` → `idempotencia` → `comCorpo(Validator, metodo)` | Controller e middlewares | Ter lógica |
| `CriarTituloValidator` | Formato e coerência (Zod `.strict()`); exporta o schema para o contrato (`paraOpenApi()`) | Nada | Consultar o banco |
| `TitulosController` | Pega `req.ator` e `req.corpo`, chama o service, responde com `Resposta` | Service | Ter `if` de regra |
| `TitulosService` | Caso de uso numa transação `comTenant`: regras, executor, auditoria, outbox | Banco, repositories, regras, executor, auditor, outros services | Escrever SQL |
| `PossivelDuplicidadeRegra` | Uma regra que precisa do banco | Repositories que consulta | Alterar dados |
| `TitulosRepository` | Prisma com `tx`, `select` explícito, cursor | Nada | Decidir permissão ou estado |
| `TituloMapper` | Linha → DTO por papel + `acoesPermitidas` | Nada | Buscar dados |

### A.6 Pipeline de uma requisição

`request-id → autenticar → csrf → contextoOrg (ou contextoGrupo) → rate limit → exigirModulo → exigir(permissao) → validar (Zod) → idempotencia → controller → service [BEGIN + set_config → regras → ExecutorDeTransicao → repositories → Auditor → outbox → COMMIT] → mapper → Resposta`. Depois do COMMIT, o worker publica o outbox (Socket.IO, notificações, e-mail, jobs derivados).

### A.7 Ordem de construção dentro de cada parte

Igual ao "Fluxo de trabalho" do ZGo, de dentro para fora:
1. **Domínio** (value objects, máquinas, classes de regra pura) + testes de unidade.
2. **Migration** (script do Prisma + SQL manual de RLS, GRANT, CHECK, trigger, índice) + `db:verificar`.
3. **Repository** (recebe `tx`).
4. **Validators** e **regras** (`*.regra.ts`).
5. **Service** (uma transação por ação).
6. **Mapper**, **controller**, **routes**, **composição** (`composicao/<modulo>.ts` + `container.ts` + `app.ts`).
7. **Contrato**: `openapi/<modulo>.openapi.ts` + `*.respostas.ts`, registrar em `src/openapi/contrato.ts`, `npm run openapi`.
8. **Testes de integração**: caminho feliz, 403 por papel, 403 por módulo, 404 de outra empresa, corrida quando houver.
9. **Documentação**: catálogo de rotas (02 §17) e tabelas (02 §4).

---

## Parte B — A documentação em JSON (contrato OpenAPI)

O ZGo publica a API num arquivo **`contrato/openapi.json` (OpenAPI 3.1.0)**, **gerado a partir dos mesmos schemas Zod** que validam a entrada e descrevem as respostas. O ZFlow faz igual. É desse JSON que o painel gera os tipos (`openapi-typescript` → `src/api/schema.d.ts`) e chama a API (`openapi-fetch`). Por isso a API vem primeiro e o painel depois: **o painel é construído lendo este JSON**.

### B.1 Como uma rota entra no JSON

Cada módulo declara suas rotas num `openapi/<modulo>.openapi.ts` como uma lista de `RotaDocumentada` (interface do ZGo em `shared/http/documentacao.ts`):

```ts
export interface RotaDocumentada {
  readonly metodo: 'get' | 'post' | 'patch' | 'put' | 'delete';
  readonly caminho: string;          // relativo a /api/v1, formato Express (/titulos/:id)
  readonly operacao: string;         // operationId estável: titulos.criar
  readonly tag: string;              // agrupamento no contrato: 'Títulos'
  readonly resumo: string;
  readonly acesso: 'publica' | 'sessao' | 'admin_plataforma';
  readonly permissao?: Permissao;    // vira x-permissao
  readonly modulo?: Modulo;          // NOVO no ZFlow: vira x-modulo
  readonly regras?: readonly string[]; // NOVO no ZFlow: códigos RN-xx, vira x-regras
  readonly corpo?: ZodType;          // validador.paraOpenApi()
  readonly parametros?: ZodType;
  readonly consulta?: ZodType;
  readonly paginada?: boolean;       // meta.proximoCursor
  readonly idempotente?: boolean;    // exige Idempotency-Key
  readonly resposta: ZodType;        // schema do campo `dados`
  readonly erros: readonly number[];
}
```

O `src/openapi/contrato.ts` junta as listas de todos os módulos; `gerador-openapi.ts` monta o JSON; `npm run openapi` grava; `npm run openapi:verificar` falha no CI se o JSON commitado estiver desatualizado. **Nunca editar o JSON à mão.**

**Adaptação do gerador no ZFlow (P05):** além de `x-permissao` e `x-somente-admin-plataforma` (que o ZGo já emite), emitir `x-modulo` (o painel esconde a tela quando o módulo está fora do plano), `x-idempotente` e `x-regras` (rastreia a rota até `01` §6). O esquema de segurança `bearerApp` do ZGo sai (o ZFlow não tem app); ficam `cookieSessao` e `csrf`.

### B.2 Convenções do JSON

| Item | Convenção |
| --- | --- |
| `info.title` / `version` | `zflow-api` / `VERSAO_API` (`src/config/versao.ts`, a mesma do health check). Descrição: envelope `{ dados, meta }`, erro `{ erro: { codigo, mensagem, detalhes, requestId } }`, cookie `sid` + `X-CSRF-Token` nas mutações, "gerado por `npm run openapi`; não edite à mão" |
| `servers` | `/api/v1` |
| `tags` | Por área, em pt-BR: `Saúde`, `Autenticação`, `Organização`, `Equipe`, `Plataforma: empresas`, `Plataforma: planos e assinaturas`, `Arquivos`, `Notificações`, `Cadastros: pessoas`, `Cadastros: plano de contas`, `Cadastros: centros de custo`, `Contas`, `Títulos`, `Aprovações`, `Baixas`, `Movimentações`, `Extratos`, `Conciliação`, `Recorrências`, `Grupo econômico`, `Fluxo de caixa`, `DRE`, `Dashboard`, `Relatórios`, `Exportações`, `Auditoria`, `Cobranças` |
| `operationId` | `<area>.<acao>` em camelCase, estável: `titulos.criar`, `titulos.listar`, `baixas.registrar`, `conciliacao.desfazer`, `plataforma.organizacoes.aprovar` |
| Dinheiro | `string` com padrão decimal (`"1234.56"`), nunca `number` |
| Datas | `format: date` (datas de negócio) e `format: date-time` (instantes, UTC) |
| Competência | `string` `^\d{4}-(0[1-9]\|1[0-2])$` (igual ao ZGo) |
| IDs | `format: uuid` |
| Estados | `enum` gerado das máquinas (`ESTADOS_TITULO`), e `acoesPermitidas` como `enum` das ações |
| Listas | `dados: [...]` + `meta.proximoCursor` quando `paginada` |
| Erros | Cada rota lista os status possíveis; o corpo de erro é o schema comum com `codigo` estável |

### B.3 Exemplo: como `POST /titulos` aparece no JSON

Declaração (`modules/titulos/openapi/titulos.openapi.ts`):

```ts
const BASE = { tag: 'Títulos', acesso: 'sessao', modulo: 'contas_a_pagar' } as const;

export const ROTAS_TITULOS: readonly RotaDocumentada[] = [
  {
    ...BASE,
    metodo: 'post',
    caminho: '/titulos',
    operacao: 'titulos.criar',
    permissao: 'titulos.criar',
    regras: ['RN-07a', 'RN-07b', 'RN-09'],
    resumo: 'Cria título a pagar ou a receber com parcelas e rateio. Duplicidade: 409 ou 422 possivel_duplicidade',
    idempotente: true,
    corpo: new CriarTituloValidator().paraOpenApi(),
    resposta: TituloDetalheSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, REGRA_VIOLADA],
  },
];
```

Trecho do JSON gerado (resumido):

```json
{
  "openapi": "3.1.0",
  "info": { "title": "zflow-api", "version": "0.1.0" },
  "paths": {
    "/titulos": {
      "post": {
        "operationId": "titulos.criar",
        "tags": ["Títulos"],
        "summary": "Cria título a pagar ou a receber com parcelas e rateio. Duplicidade: 409 ou 422 possivel_duplicidade",
        "security": [{ "cookieSessao": [], "csrf": [] }],
        "x-permissao": "titulos.criar",
        "x-modulo": "contas_a_pagar",
        "x-idempotente": true,
        "x-regras": ["RN-07a", "RN-07b", "RN-09"],
        "parameters": [
          { "name": "Idempotency-Key", "in": "header", "required": true, "schema": { "type": "string" } }
        ],
        "requestBody": {
          "required": true,
          "content": { "application/json": { "schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["tipo", "pessoaId", "competencia", "parcelas", "rateio"],
            "properties": {
              "tipo": { "type": "string", "enum": ["pagar", "receber"] },
              "pessoaId": { "type": "string", "format": "uuid" },
              "descricao": { "type": "string", "maxLength": 200 },
              "competencia": { "type": "string", "pattern": "^\\d{4}-(0[1-9]|1[0-2])$" },
              "linhaDigitavel": { "type": "string" },
              "parcelas": { "type": "array", "minItems": 1, "items": {
                "type": "object", "additionalProperties": false,
                "required": ["valor", "vencimento"],
                "properties": {
                  "valor": { "type": "string", "pattern": "^\\d+\\.\\d{2}$" },
                  "vencimento": { "type": "string", "format": "date" },
                  "dataProgramada": { "type": "string", "format": "date" }
                } } },
              "rateio": { "type": "array", "minItems": 1, "items": {
                "type": "object", "additionalProperties": false,
                "required": ["categoriaId", "valor"],
                "properties": {
                  "categoriaId": { "type": "string", "format": "uuid" },
                  "centroCustoId": { "type": "string", "format": "uuid" },
                  "valor": { "type": "string", "pattern": "^\\d+\\.\\d{2}$" }
                } } },
              "confirmarDuplicidade": { "type": "boolean" },
              "justificativa": { "type": "string", "minLength": 10 }
            } } } }
        },
        "responses": {
          "201": { "description": "Criado", "content": { "application/json": { "schema": {
            "type": "object", "required": ["dados"],
            "properties": { "dados": { "$comment": "TituloDetalhe: id, numero, tipo, status, valorTotal, parcelas[], rateio[], acoesPermitidas[]" } } } } } },
          "409": { "$ref": "#/components/responses/Conflito" },
          "422": { "$ref": "#/components/responses/RegraViolada" }
        }
      }
    }
  }
}
```

E o erro que o painel trata pelo `codigo`:

```json
{
  "erro": {
    "codigo": "possivel_duplicidade",
    "mensagem": "Já existe parcela deste fornecedor com o mesmo valor e vencimento.",
    "detalhes": { "existentes": [{ "tituloId": "0193...", "numero": "P-000142", "vencimento": "2027-01-10", "valor": "1500.00" }] },
    "requestId": "01JF..."
  }
}
```

### B.4 O que o painel recebe ao fim de cada parte

Ao fechar uma parte com rotas: `contrato/openapi.json` regenerado e commitado + catálogo de rotas (02 §17) com o comportamento que o JSON não mostra (regras, estados, exemplos). O painel roda `npm run gerar:api` e já tem os tipos.

---

## Parte C — As partes, do começo ao fim

> Formato de cada parte: **Objetivo** · **Classes** (por camada) · **Banco** · **Contrato JSON** · **Testes** · **Pronto quando**. As tarefas finas e os portões estão no 03.

### P01 — Repositório, stack e infra local

**Objetivo:** projeto vazio que instala, compila, testa e roda o CI.
- Na raiz do repositório `financeiro-api` (D19), copiar do ZGo: `package.json` (scripts iguais, nome `zflow-api`), `tsconfig*`, `eslint.config.js` (mesmas regras e fronteiras), `.prettierrc`, `vitest.config.ts` (projetos `unit` e `integracao`), `.npmrc`, `.gitignore`, `dependabot.yml`.
- `docker-compose.yml` + `docker/init/01-usuario-da-api.sql` (papéis `zflow_owner`, `zflow_app`, usuário `zflow_api`, bancos de teste e shadow).
- `.github/workflows/ci.yml`, `Dockerfile`, `render.yaml` (sem deploy), `.env.example` com placeholders.
- `CLAUDE.md` e `.claude/` adaptados (protocolo de execução do 03).

**Pronto quando:** `npm install`, `npm run lint`, `npm run typecheck` passam; CI verde com zero testes de domínio.

**Como ficou (S0.11).** CI com dois jobs (`verificar`, com Postgres 16 e Valkey 8 e o `docker/init` local; `imagem`, só `docker build --target runtime`), `Dockerfile` em dois alvos (`ferramentas`, `runtime`) em Node 22 e `render.yaml` sem deploy, com a URL da aplicação derivada de `DATABASE_URL_MIGRACAO` + `APP_DB_USUARIO`/`APP_DB_SENHA` no `env.ts`. Detalhes: `docs/02` §1.1; bloqueantes do deploy: `docs/03` S0.11.

### P02 — Núcleo OO compartilhado

**Objetivo:** as peças que todos os módulos usam.

| Camada | Classes / arquivos |
| --- | --- |
| Erros (`shared/errors`) | `AppError` (base abstrata: `status`, `codigo`, `detalhes`) → `ErroValidacao` 400 (`deZod()`), `ErroNaoAutenticado` 401, `ErroPermissao` 403, `ErroNaoEncontrado` 404, `ErroConflito` 409, `ErroRegra` 422, `ErroTransicao` 409 |
| HTTP (`shared/http`) | `Resposta` (`ok`, `criado`, `lista`), `Requisicao<Corpo, Params>`, `StatusHttp`, `RotaDocumentada` (+ `modulo`, `regras`), `Cursor` (codificar/decodificar), `Origem`, `Solicitante` |
| Validação (`shared/validators`) | `ValidadorEntrada<T>` (abstrata: `validar`, `paraOpenApi`), `Regra<C>` (interface), `ConjuntoDeRegras<C>`, `comCorpo` (`validators/com-corpo.ts`), `schemas-comuns` (`UuidSchema`, `DataSchema`, `CamposPeriodo` + `exigirInicioAteFim` para compor filtros, `PeriodoSchema`, `PaginacaoSchema`, `JustificativaSchema`, `VersaoSchema`, `EmailSchema`), `exigirJustificativa` (`validators/justificativa.ts`, 10 a 500 caracteres, D20), schemas de valor que conferem o formato e entregam o value object: `DinheiroSchema` (sem sinal, D22), `DinheiroComSinalSchema` (saldo inicial), `PercentualSchema` (D23), `DocumentoSchema` (D24), `CompetenciaSchema`. `Solicitante` (em `shared/http`) entra na S1, pois depende de `Ator` |
| Value objects (`domain/valores`) | `Dinheiro` (centavos `bigint`; `somar`, `subtrair`, `multiplicar(Percentual)` com arredondamento half-even, `distribuir(n)` com base truncada e resto na última (D21), teto técnico `MAXIMO_PARTES = 1000`, `deTexto`/`deTextoComSinal`/`deNumeric`, `paraDecimal()`), `Percentual` (1% = `10000n`, até 4 casas), `Documento` (CPF/CNPJ alfanumérico com DV, normalizado, mascarado em `toString`/`toJSON`), `Competencia` (`AAAA-MM`, ano ≥ 2000: proposta, rever com P-14), `Periodo` (inclusivo nas duas pontas), `DataDeNegocio` (fuso padrão `America/Sao_Paulo`) |
| Estados (`domain/estados`) | `MaquinaDeEstados<E, A, C>` (objeto `{ nome, estados, finais, transicoes }`; `acoesPermitidas`, `estado(valor)`), `Guard<C>` (interface) |
| Transições (`infra/transicoes`) | `ExecutorDeTransicao` (guard + `UPDATE ... WHERE status` + `versao + 1` + auditoria + outbox), `EstadoRepository`, `PedidoTransicao`, `TABELAS_COM_ESTADO` (lista fechada, cresce a cada parte) |

**Diferença do ZGo:** no ZGo o executor grava em tabelas `*_historicos`; no ZFlow o histórico é a **auditoria** (`Auditor`), então o executor recebe o `Auditor` no construtor.

**Como ficou (S0.8).** `TABELAS_COM_ESTADO` é um mapa tabela → colunas extras permitidas no UPDATE do status (nasce `{}`); o `EstadoRepository` recebe o mapa no construtor. As portas `RepositorioDeEstado`, `RegistradorDeAuditoria` e `PublicadorDeEventos` ficam em `infra/transicoes/portas.ts`, com os tipos `RegistroDeAuditoria`, `DadoAuditado` e `EventoDeDominio`; o `Auditor` e o `OutboxPublisher` da S0.9 implementam essas portas reaproveitando esses tipos (sem duplicar) e gravam sem RETURNING (o RLS aplica a política de SELECT ao RETURNING). Ordem das checagens e erros: `docs/02` §8; auditoria: `docs/02` §9.

**Nota para a S1:** a origem (`painel` | `sistema` | `integracao`) hoje é parâmetro livre do pedido; o `Solicitante` vai fixar `painel` nas rotas, e o worker terá ator de sistema próprio.

**Nota para a P11:** teste de integração da trava otimista (409 `estado_alterado` em corrida) e do RLS do `EstadoRepository` quando `titulos` e `parcelas` entrarem em `TABELAS_COM_ESTADO`. Feito na S4.2 (`src/infra/transicoes/__tests__/transicoes-de-titulos.int.test.ts`).

**Testes:** `Dinheiro.distribuir` (R$ 100 em 3 = 33,33 + 33,33 + 33,34 — RN-06), recusa de ponto flutuante, CNPJ inválido, máquina de exemplo (transição válida, inválida, guard que recusa).

**Nota para a S4:** o limite de parcelas da regra precisa ser ≤ 1000 (`MAXIMO_PARTES`); o estorno espelha as linhas originais, não redistribui o valor.

### P03 — Banco, contexto e RLS

**Objetivo:** acesso ao Postgres que falha fechado.

| Classe | Faz |
| --- | --- |
| `Banco` (`infra/db/banco.ts`) | PrismaClient com adapter pg; `comTenant(ator, op)`, `comUsuario(id, op)`, `comAdmin(admin, op)`, `comSistema(op)`, `comContexto(ctx, op)` (transação interativa + `set_config(..., true)`). `comGrupo` e `comIntragrupo` entram na P16 |
| `ContextoBanco` | Tipo do contexto (`organizacaoId`, `usuarioId`, `grupoId`, `contraparteId`, `sistema`, `admin`, `somenteLeitura`) |
| `identificador()` (`infra/db/sql.ts`) | Nome de tabela/coluna de lista fechada para SQL cru |

**Banco — migration 01 `fundacao`:** extensões `pgcrypto` e `citext`; funções `app_org()`, `app_usuario()`, `app_admin()`, `app_sistema()`, `app_grupo()`, `app_org_contraparte()`, `app_somente_leitura()`; tabelas `idempotencia`, `eventos_outbox`, `auditoria_logs` (trigger `recusar_alteracao()` recusa UPDATE/DELETE/TRUNCATE); RLS das três (`idempotencia` por usuário; outbox só o sistema lê); `REVOKE CREATE ON SCHEMA public`; `GRANT` base para `zflow_app`.

**Testes (integração):** sem contexto, tabela com RLS devolve 0 linhas; `auditoria_logs` recusa UPDATE, DELETE e TRUNCATE; `set_config` não vaza entre transações; escrita só na própria empresa e usuário; outbox e idempotência por contexto (`fundacao.int.test.ts`).

### P04 — Infra transversal

| Classe | Faz |
| --- | --- |
| `Env` (`config/env.ts`) | Valida as variáveis com Zod na subida (falha cedo) |
| `logger` | pino com redação de senha, token, cookie, CSRF, documento, dados bancários |
| `App` (`app.ts`) | Helmet, limite de 100 kB, request-id, rotas `/api/v1`, 404, erros padronizados, JSON inválido |
| `Auditor` | Grava `auditoria_logs` na mesma transação (`RegistroDeAuditoria` com `antes`/`depois`/`origem`) |
| `OutboxPublisher` + `OutboxRepository` | Grava evento na transação; o worker publica com `FOR UPDATE SKIP LOCKED`, tentativas e desistência |
| `IdempotenciaRepository` + middleware `idempotencia` | `Idempotency-Key` com corpo igual → mesma resposta; corpo diferente → `409 idempotencia_conflito`; 48 h |
| `AgendadorDeJobs` (pg-boss, fuso `America/Sao_Paulo`), `Job` (interface: `nome`, `agenda`, `executar`), `VarreduraPeriodica` | Base dos jobs; `worker.ts` registra cada `*.job.ts` |
| `RastreadorDeErros` (interface) → `SentryRastreador`, `LogRastreador` | Alertas |
| Módulo `saude` | `SaudeController`, `VerificadorDeConexao` (interface), `GET /saude` — **módulo-modelo** que os outros copiam |

**Contrato:** tag `Saúde`, `saude.verificar`.
**Testes:** 4 testes HTTP do ZGo (saúde, 404, JSON inválido, erro padronizado); idempotência (repetição, conflito).

**Como ficou (S0.9).** Entregues: `Auditor` (+ `mascararRegistro`), `OutboxPublisher`, `OutboxRepository`, `DespachanteDoOutbox`, `DestinoNoLog`; `IdempotenciaRepository` (porta `ArmazemDeIdempotencia`) e o middleware `idempotencia`; `AgendadorDeJobs`, `Job`, `VarreduraPeriodica`, `src/worker.ts` e `composicao/worker.ts` (sem jobs, só a varredura do outbox); `RastreadorDeErros` com `SentryRastreador`, `LogRastreador` e `filtrarEventoDoSentry`; `LimpezaDeRegistrosService` + `RegistrosVencidosRepository` (esqueleto); `Banco.comSistema` aceita `timeoutMs`. Comportamento: `docs/02` §10 e §13; pendências: `docs/03` S0.9.

- `Solicitante` mínimo (`usuarioId`, `organizacaoId`) nasceu aqui, em `src/shared/http/requisicao.ts` (`req.solicitante`, lido por `solicitanteDa` em `src/shared/http/solicitante.ts`, que responde 401 sem ele); a S1 completa (Ator, origem `painel`).
- Ficaram do ZGo para depois: `MonitorDoOutbox` e `AlertasEspacados` (com as integrações); `recorteAuditavel` (no primeiro módulo que edita registro, adaptado a `bigint`); `FilaDeTrabalho`/`enfileirar` (S7, `extratos.processar`).
- `DestinoNoLog` é provisório, até o primeiro consumidor real do outbox (tempo real, notificações).
- A máscara da auditoria usa a lista `CAMPOS_SENSIVEIS` do logger, que inclui `banco` e `conta`. Se a S3 precisar auditar esses valores, separar as duas listas.

### P05 — Contrato JSON

| Classe/arquivo | Faz |
| --- | --- |
| `src/openapi/contrato.ts` | Junta as `ROTAS_*` de todos os módulos |
| `GeradorOpenApi` (`gerador-openapi.ts`) | Monta o OpenAPI 3.1 a partir das `RotaDocumentada` (Zod → JSON Schema); emite `x-permissao`, `x-modulo`, `x-idempotente`, `x-regras`, `x-somente-admin-plataforma`; `components.securitySchemes` `cookieSessao` e `csrf`; respostas de erro comuns |
| `gerar.ts` | `npm run openapi` grava; `--verificar` compara e falha |
| Teste do catálogo | Toda rota registrada no Express está no contrato e vice-versa; toda mutação tem `idempotente: true` (teste do ZGo) |

**Pronto quando:** `contrato/openapi.json` com `saude` e o CI recusando contrato desatualizado.

**Como ficou (S0.10).** A `RotaDocumentada` (`src/shared/http/documentacao.ts`) ganhou `sucesso` (200 padrão, 201 na criação) e `respostasComDados` (status fora de 2xx que devolvem `{ dados }`, descritos como `oneOf` do envelope e do `Erro`; hoje só o 500 da saúde); `regras` é tipada como `RN-${string}`. O `GeradorOpenApi` recusa `operationId` e método + caminho repetidos e não suporta caminhos opcionais nem curingas do Express 5. `gerar.ts` normaliza CRLF ao comparar (`--verificar`). O teste do catálogo (`src/openapi/__tests__/contrato.test.ts`) percorre a pilha do Express 5 com registro de prefixo na montagem (`rotas-do-express.ts`): sub-router montado fora do registro faz o teste falhar. Saíram do ZGo: `bearerApp`, `X-App-Version` e o 426 (o ZFlow não tem app). `info.version` vem de `VERSAO_API`. Uso do JSON pelo painel: `contrato/README.md`; convenções do gerador: `src/openapi/README.md`.

### P06 — Identidade e acesso

| Camada | Classes |
| --- | --- |
| Domínio | `PERMISSOES`, `PAPEIS`, `PERMISSOES_POR_PAPEL` (`domain/permissoes/catalogo.ts`, catálogo de 02 §6.1); `Ator` (usuário + organização + papel + permissões efetivas; `pode(permissao)`; `ehSistema()`); `PoliticaDeSenha`, `SENHAS_COMUNS` |
| Infra | `HasherDeSenha` (Argon2id), `TokenOpaco`, `AssinadorCsrf`, `CifraDeSegredos` (copiados) |
| Middlewares | `autenticar` (cookie `sid` → sessão válida), `csrf`, `contextoOrg` (empresa da sessão validada contra `organizacao_usuarios`; monta o `Ator`), `exigir(permissao)`, `rateLimit` (login, senha) |
| Módulo `auth` | `WebAuthController`, `SenhaController`; `WebAuthService` (login, logout, me, trocar organização), `SessoesService`, `SenhaService` (esqueci, redefinir, aceitar convite); `UsuariosRepository`, `SessoesRepository`, `TokensSenhaRepository`, `VinculosRepository`; `MeMapper`; `LoginValidator`, `TrocarOrganizacaoValidator`, `EsqueciSenhaValidator`, `RedefinirSenhaValidator`; `emails/` |
| Infra e-mail | `EnviadorDeEmail` (porta) → `SmtpEnviador`, `LogEnviador` (dev) |

**Banco — migration 02 `identidade`:** `usuarios`, `sessoes`, `tokens_senha`, `grupos_economicos`, `organizacoes` (`grupo_id` único por empresa — D17), `organizacao_usuarios`, `grupo_usuarios`; RLS; `app_usuario_no_grupo()` e `app_mesmo_grupo()` (`SECURITY DEFINER`).

**Contrato:** tag `Autenticação` — `auth.login`, `auth.logout`, `auth.me`, `auth.trocarOrganizacao`, `auth.esqueciSenha`, `auth.redefinirSenha`, `auth.aceitarConvite`.

**Testes:** login certo/errado, bloqueio após 5 falhas, CSRF ausente (403), sessão expirada (401), usuário suspenso perde a sessão, 404 entre empresas.

**Como ficou (S1.1).** O banco saiu em duas migrations: `20261212180426_identidade` (tabelas, CHECKs, índices, FKs, RLS, GRANTs, `app_usuario_no_grupo`, `app_mesmo_grupo` e as funções `auth_*`) e `20261212181643_identidade_protecoes` (triggers de proteção de vínculo, sessão, token e `ativo`; políticas endurecidas; titular opcional só no grupo inativo, D25) e `20261213133514_identidade_convite` (só o convidado aceita o convite; senha inutilizável `'!'` no usuário criado pela empresa contra o pré-sequestro de conta; autocadastro restrito; e-mail verificado só consumindo token na mesma transação). Sem código de aplicação ainda: o S1.3 lê a identidade sem contexto só pelas funções `auth_*`. Detalhes: `docs/02` §4.2 e §5.4; testes em `src/infra/db/__tests__/identidade.int.test.ts`; pendências: `docs/03` S1.1.

**Como ficou (S1.2).** `catalogo.ts` (`PERMISSOES_DA_EMPRESA`, `PERMISSOES_DO_GRUPO`, `PAPEIS`, `PAPEIS_DO_GRUPO`, mapas por papel, todos congelados; filtros `permissoesDaEmpresa`/`permissoesDoGrupo` para os arrays do banco) e `Ator` (`doVinculo`, `sistema`, `pode`, `ehSistema`, `listarPermissoes`). A interseção com módulos entra na S2.2; `PoliticaDeSenha` na S1.3/S1.4.

**Como ficou (S1.3).** Da lista acima: `HasherDeSenha` (Argon2id), `TokenOpaco`, `AssinadorCsrf` (`src/infra/seguranca`); `autenticar`, `exigirCsrf` (`csrf.ts`) e `limitarLogin` (`rate-limit.ts`) em `src/middlewares`; no módulo `auth`, `WebAuthController`, `WebAuthService`, `SessoesService`, `UsuariosRepository`, `SessoesRepository`, `VinculosRepository`, `MeMapper`, `LoginValidator` e `TrocarOrganizacaoValidator` (contrato em `auth.openapi.ts` e `auth.respostas.ts`). Fora da lista: `AutenticadorDeCredenciais` (confere e-mail e senha, Argon2 fictício e bloqueio, separado do `WebAuthService`); `PoliticaDeSessao` e `PoliticaDeBloqueio` (`src/domain/autenticacao`, durações de 02 §6); `ConexaoRedis` e `StoreDeLimiteRedis` (`src/infra/redis`, contagem do rate limit no Valkey); `novoUuidV7` (`src/infra/ids`, id da sessão gerado na aplicação); `limitarGeral` (limite por minuto de todas as rotas); `permitirSoOPainel` (`cors.ts`) e `semCache` (`sem-cache.ts`); `convertendoRecusa` (`src/infra/sqlstate`, SQLSTATE `42501` → 401/404); `cookieDa`/`nomesDeCookies` (`src/shared/http/cookies.ts`); a composição ganhou `src/composicao/auth.ts` e `middlewares.ts`. O gerador do contrato passou a emitir `x-codigos` por resposta de erro e `x-sem-idempotencia` (02 §13 e §17). Adiados: `CifraDeSegredos` (sem consumidor até a S12, credenciais do Asaas); `contextoOrg` e `exigir` na S1.5; `PoliticaDeSenha` e o rate limit de senha na S1.4, com `SenhaController`/`SenhaService`. O Valkey é só da API: o worker monta só a `Base` e não abre conexão com ele. Comportamento: 02 §6; rotas: 02 §17; decisões: D27; pendências: P-20, P-21 (`docs/01` §8).

**Como ficou (S1.4).** Da lista acima: `PoliticaDeSenha` e `SENHAS_COMUNS` (`src/domain/autenticacao`); `SenhaController`, `SenhaService` (esqueci, redefinir, aceitar convite e aceitar convite logado), `TokensSenhaRepository`, `EsqueciSenhaValidator` e `RedefinirSenhaValidator` no módulo `auth`; `EnviadorDeEmail` com `SmtpEnviadorDeEmail` e `LogEnviadorDeEmail` (`src/infra/email`); `limitarEsqueciSenha` e `limitarLinkDeSenha` (`rate-limit.ts`). Fora da lista: `PoliticaDeTokenSenha` (validade do link e ritmo da redefinição); `EmissorDeTokenSenha` (gera o token e anula os pendentes); `AceitarConviteValidator`, `AceitarConviteLogadoValidator` e `token-de-senha.ts` (schemas do token e da senha nova); `eventos/` (`EVENTOS_DE_AUTH`, `EnfileirarEmail`, destino do outbox); `jobs/` (`EnviarEmailDeAuth`, a tarefa da fila `auth.enviar-email`; `PreparadorDeEmail` com `EmailDeRedefinicao` e `EmailDeAvisoDeBloqueio`); `emails/cartas-de-email.ts` (`CartasDeEmail`: redefinição, convite para a S1.7 e aviso de bloqueio); `TarefaDaFila`, `EnfileiradorDeJobs` e `PoliticaDeRetentativa` (`src/infra/jobs/tarefa-da-fila.ts`), com o `AgendadorDeJobs` passando a registrar filas e a enfileirar; `uuidDaChave` (`src/infra/ids/uuid-de-chave.ts`, id determinístico do job); `DestinoPorTipo` (`src/infra/outbox`); a composição ganhou `src/composicao/senha.ts` (rotas da API) e `emails.ts` (destinos e fila, montados pelo `worker.ts`). Removida na rodada: `DespachanteDeEmail` (substituída pelo destino `EnfileirarEmail` + a fila com retentativa). Rota extra além do contrato previsto: `auth.aceitarConviteLogado` (D29 d). Comportamento: 02 §5.4, §6 e §10; rotas: 02 §17; decisões: D28, D29; pendências: `docs/03` S1.4.

**Como ficou (S1.5).** Da lista acima: `contextoOrg` e `exigir(permissao)` (`src/middlewares/contexto-org.ts` e `exigir.ts`), montados em `src/composicao/middlewares.ts`. Fora da lista: `contextoGrupo` (no mesmo arquivo do `contextoOrg`, pronto para a S9); `Ator.noBanco()` (usuário e empresa para `banco.comTenant`; lança para o ator de sistema); `atorDa`, `origemDa` e `grupoDa` (`src/shared/http/contexto-de-acesso.ts`); `registrarPapel`, `papelDoMiddleware`, `registrarPermissao` e `permissaoExigidaPor` (`src/middlewares/permissao-da-rota.ts`), usados pelo teste do catálogo (`src/openapi/__tests__/permissoes-das-rotas.test.ts`), que confere permissão × cadeia e a ordem `contexto → exigir → idempotencia → handler`. O `ValidadorDeSessao` passou a devolver `SessaoValidada` (sessão + vínculo ativo, com o do grupo): o `autenticar` guarda o vínculo em `req.vinculoDaSessao` e o `contextoOrg` monta o `Ator` sem uma terceira transação. O `Solicitante` ganhou `origem` (`'painel'`, fixada pelo contexto; observação da S0.8). O gerador do contrato acrescenta o 403 e os códigos de acesso às rotas com `permissao` (02 §13). Rotas de identidade seguem sem `contextoOrg`. Nenhuma rota nova. Comportamento: 02 §6; pendências: `docs/03` S1.5.

### P07 — Organização e equipe

| Módulo | Classes |
| --- | --- |
| `organizacoes` | `OrganizacaoController`, `OrganizacaoService` (`obter`, `atualizar`), `OrganizacoesRepository`, `OrganizacaoMapper`, `AtualizarOrganizacaoValidator` |
| `equipe` | `EquipeController`, `EquipeService` (convidar, alterar papel/extras/negadas, suspender → revoga sessões, reativar), `EquipeRepository`, `MembroMapper`, `ConvidarValidator`, `AlterarMembroValidator`, `regras/nao-remover-ultimo-admin.regra.ts` |
| Seed (`infra/db/seed`) | `ExecutorDeSeed`: admin da plataforma, 1 grupo, 2 empresas do grupo, 1 avulsa, um usuário por papel (idempotente, só local) |

**Contrato:** tags `Organização` (`organizacao.obter`, `organizacao.atualizar`) e `Equipe` (`equipe.listar`, `equipe.convidar`, `equipe.alterar`, `equipe.suspender`, `equipe.reativar`).
**Testes:** suíte de acesso (401, 403 por papel, 404 entre empresas); não remove o último admin.

**Como ficou (S1.6).** Módulo `organizacoes` com as classes da lista: `OrganizacaoController`, `OrganizacaoService` (`obter`, `atualizar`), `OrganizacoesRepository` (`obter`, `travar` com `SELECT ... FOR UPDATE`, `atualizar` subindo a `versao`), `OrganizacaoMapper` (DTO por papel, D31) e `AtualizarOrganizacaoValidator` (`.strict()`, ao menos um campo, `CAMPOS_EDITAVEIS`); contrato em `organizacoes.openapi.ts` e `organizacoes.respostas.ts` (`OrganizacaoSchema`). Rotas em `organizacoes.routes.ts`, montadas em `/organizacao` (`src/app.ts`); composição em `src/composicao/organizacoes.ts`. Fora da lista: `DataDeNegocio.ehFusoValido` (grafia IANA + `Intl`); em `schemas-comuns.ts`, `FusoSchema`, `UfSchema` (com `UFS`), `CepSchema`, `TelefoneSchema` e `textoDeCadastro(max)` (com o padrão equivalente no contrato, para validadores JSON Schema sem `\p{...}`); o middleware `idempotencia` de empresa passou a ser montado em `src/composicao/middlewares.ts` (a chave vale para o usuário na empresa ativa), ao lado do `idempotenciaDeIdentidade`. Sem migration: a tabela `organizacoes` é da S1.1. Rotas e comportamento: 02 §17; DTO por papel: 02 §6.2; auditoria: 02 §9; decisões: D30, D31; pendências: `docs/03` S1.6. A tag `Equipe` fica para a S1.7.

**Como ficou (S1.7).** Módulo `equipe` com as classes da lista: `EquipeController`, `EquipeService` (`listar`, `convidar`, `alterar`, `suspender`, `reativar`), `EquipeRepository`, `MembroMapper` (`acoesPermitidas` por status, vazia no próprio vínculo), `ConvidarValidator`, `AlterarMembroValidator` e `regras/nao-remover-ultimo-admin.regra.ts` (`NaoRemoverUltimoAdminRegra`); contrato em `equipe.openapi.ts` e `equipe.respostas.ts` (`MembroSchema`, tag `Equipe`). Rotas em `equipe.routes.ts`, montadas em `/equipe` (`src/app.ts`); composição em `src/composicao/equipe.ts` (recebe o `SessoesService` do auth, que ganhou `revogarDoUsuarioNaEmpresa`). Fora da lista: `NaoConcederAlemDoProprioRegra` e `RitmoDoConviteRegra` (`regras/`); `PoliticaDeRitmoDoConvite` (`src/domain/equipe`); `IdDoMembroValidator`, `ListarEquipeValidator`, `VersaoDoMembroValidator` e `permissoes-do-membro.ts` (listas de permissão). Sem `ExecutorDeTransicao`: o status do vínculo muda por `UPDATE ... WHERE status AND versao` (02 §8). No módulo `auth`: evento `equipe.convite_enviado` e destino `EnfileirarConvite` (`eventos/`); preparador `EmailDeConvite` (`jobs/`), tipo `convite` no `PedidoDeEmailDeAuth` (com `organizacaoId`); `CartasDeEmail.convite` e `conviteComConta`, com o nome da empresa limpo (D32 (m)); `VinculosRepository.obterConvitePendente`; `TokensSenhaRepository.contarConvitesDesde` e `PoliticaDeTokenSenha.podeEmitirConvite` (teto por destinatário). Migration `20261214145543_equipe_convidados` (função `equipe_emails_convidados`, 02 §5.4). Rotas e comportamento: 02 §17; auditoria: 02 §9; jobs: 02 §10; decisão: D32; pendências: P-22, P-23 e `docs/03` S1.7. O seed segue para a S1.8.

**Como ficou (S1.8).** O entrypoint está em `src/seed.ts` e a composição em `src/composicao/seed.ts` (`montarSeed`), e não em `infra/db/seed/executar-seed.ts`, como previa o `package.json`: o lint de camadas não deixa `infra` importar `composicao`. O `db:seed` passou a ser `tsx --env-file-if-exists=.env src/seed.ts`. Em `src/infra/db/seed/`: `ConfiguracaoDoSeed` (guarda de ambiente antes de conectar: sem `NODE_ENV=production`, host local, lista fechada de parâmetros na query string, `SEED_SENHA` obrigatória e fora do `JSON.stringify`), `ExecutorDeSeed` (política de senha, CNPJ conferido por `Documento.ehValido`, hash fora da transação, gravação em `banco.comSistema`), `RepositorioDoSeed` (`travar` com `pg_advisory_xact_lock` e consultas por chave natural), `PLANO_DO_SEED` (`plano-do-seed.ts`), `ResumoDoSeed` e `formatarResumo` (`resumo-do-seed.ts`) e `ErroDoSeed`. O comentário de `Banco.comSistema` passou a citar os scripts locais. Sem migration e sem rota. Dados, guarda e idempotência: 02 §1.1; pendências: `docs/03` S1.8.

**Como ficou (S1.9).** Só testes, em `src/__tests__/acesso/`: `matriz-de-acesso.ts` (lê as rotas do contrato gerado e monta a matriz por papel), `fornecedores-de-recurso.ts` (`FORNECEDORES`, um por rota com `{param}`), `matriz-de-acesso.test.ts` (unidade), `acesso-por-rota.int.test.ts` (401, 403 por papel, 404 entre empresas) e `sessao-derrubada.int.test.ts` (membro suspenso e empresa fora de `ativa`). Sem migration e sem rota. O que cobre e a regra para rota nova com `:id`: 02 §16; pendências: `docs/03` S1.9.

### P08 — Plataforma, planos, módulos e assinaturas

| Camada | Classes |
| --- | --- |
| Domínio | `MODULOS` e `PERMISSOES_POR_MODULO` (`domain/permissoes/modulos.ts`); `ResolvedorDeAssinatura` (RN-23: assinatura do grupo, se houver vigente, senão a própria); `Vigencia` |
| Middleware | `exigirModulo(modulo)` → `403 modulo_inativo`; `Ator` passa a ter permissões efetivas ∩ módulos |
| Módulo `plataforma` | Controllers: `PlataformaOrganizacoesController`, `PlataformaGruposController`, `PlataformaPlanosController`, `PlataformaAssinaturasController`, `PlataformaSuporteController`, `PlataformaAuditoriaController`. Services: `OrganizacoesDaPlataformaService` (criar com convite, aprovar → dispara cópia do plano de contas na P10, rejeitar, suspender, reativar), `GruposDaPlataformaService` (criar, incluir/retirar empresa, nomear gestor), `PlanosService`, `AssinaturasService` (vigência por empresa **ou** grupo; encerra a própria ao entrar em grupo com assinatura — P-16), `SuporteService` (`acesso_excepcional`). Middleware `exigirAdminPlataforma`; todos com `banco.comAdmin()` |
| Módulo `cadastro` | `CadastroController`, `AutoCadastroService` (empresa `pendente` + admin + e-mail de verificação), `AutoCadastroValidator`, rate limit próprio |

**Banco — migration 03 `plataforma_planos`:** `planos`, `plano_modulos`, `assinaturas_plataforma` (titular `organizacao_id` **ou** `grupo_id`, `CHECK` de exatamente um, exclusion constraint de vigência), `faturas_plataforma`, `notificacoes`, `arquivos`.

**Contrato:** tags `Plataforma: empresas` (`plataforma.organizacoes.*`, `plataforma.grupos.*`), `Plataforma: planos e assinaturas` (`plataforma.planos.*`, `plataforma.assinaturas.*`, `organizacao.assinatura`), `cadastro.criar`; rotas com `x-somente-admin-plataforma`.
**Testes:** módulo fora do plano some do `/auth/me` e dá 403; religar devolve acesso sem perda; empresa de grupo usa o plano do grupo; vigências sobrepostas recusadas; empresa `pendente` só vê `/auth/me`.

**Como ficou (S2.1).** O banco saiu em duas migrations: `20261215002124_plataforma_planos` (as seis tabelas, a sequência `faturas_plataforma_numero_seq`, a extensão `btree_gist`, as funções `modulos_do_catalogo()` e `app_grupo_da_org()`, CHECKs, exclusion constraints de vigência por titular com borda `'[]'`, RLS e GRANTs) e `20261215003918_plataforma_planos_protecoes` (correções da revisão de segurança: fatura `paga`/`cancelada` terminal e congelada, regra da NF por estado, arquivo da NF da empresa titular por FK composta e trigger, `sha256`/`confirmado_em` e `lida_em` só de NULL para valor, `enviado_por` = usuário do contexto, leitura da assinatura com `(SELECT app_grupo_da_org())`). Modelos no `prisma/schema.prisma`: `Plano`, `PlanoModulo`, `AssinaturaPlataforma`, `FaturaPlataforma`, `Notificacao`, `Arquivo`. Sem código de aplicação e sem rota: os códigos de módulo (D33) ainda não têm o `MODULOS` do domínio (S2.2). Tabelas: `docs/02` §4.2; RLS, funções e proteções: `docs/02` §5.5; testes em `src/infra/db/__tests__/plataforma-planos.int.test.ts`; decisão: D33; pendências: `docs/03` S2.1.

**Como ficou (S2.2).** Sem migration e sem rota nova. O catálogo não ficou em `domain/modulos`, mas junto das permissões: `domain/permissoes/modulos.ts` (`MODULOS`, `MODULOS_SEMPRE_ATIVOS`, `MODULOS_DA_PLATAFORMA`, `PERMISSOES_POR_MODULO`, `modulosDaPermissao`) e `domain/permissoes/modulos-ativos.ts` (`ModulosAtivos`: `daAssinatura`, `semAssinatura`, `tem`, `permite`, `listar`). `domain/assinaturas/`: `Vigencia` (pontas incluídas, `ate` nulo = em aberto) e `ResolvedorDeAssinatura` (RN-23). O `Ator` recebe os módulos em `Ator.doVinculo(dados, modulos)` e ganhou `podePeloVinculo` (teto de concessão, D32 k), `temModulo` e `listarModulos`; `Ator.sistema` fica com os sempre ativos. A leitura é a porta `LeitorDeModulos` (`shared/http/leitor-de-modulos.ts`), implementada no módulo `organizacoes` por `ModulosDaEmpresaService` + `AssinaturasDaEmpresaRepository` (uma consulta em `comTenant`) e montada por `montarModulosDaEmpresa` (`composicao/organizacoes.ts`). `contextoOrg(leitor)` e `contextoGrupo(leitor)` leem os módulos a cada requisição; `exigirModulo(modulo)` (`middlewares/exigir-modulo.ts`) tem o papel `modulo` na ordem `contexto → modulo → exigir → idempotencia` (`ORDEM_DOS_PAPEIS`). O `WebAuthService` lê os módulos depois da transação de identidade, e o `MeMapper` devolve `modulos` (enum `MODULOS` no `MeSchema`) e as permissões já filtradas. Contrato: `RotaDocumentada.modulo` passou ao tipo `Modulo`; o gerador põe `modulo_inativo` no 403 das rotas de módulo que não é sempre ativo; `/organizacao` e `/equipe` declaram `x-modulo: nucleo` sem `exigirModulo` (`src/openapi/README.md`). Testes: `modulos`, `modulos-ativos`, `ator-com-modulos` (o catálogo é comparado com as tabelas do `docs/01` §4 e do `docs/02` §6.1 por `tabelas-de-modulos.ts`), `vigencia`, `resolvedor-de-assinatura`, `exigir-modulo`, `modulo-no-contrato`, `permissoes-das-rotas` e, na integração, `modulos-da-empresa.int.test.ts`, `contexto-de-acesso.int.test.ts` e `me-e-troca.int.test.ts`. Regras e acesso: `docs/02` §6; erro: §13; rotas: §17; decisão: D34; pendências: `docs/03` S2.2.

**Como ficou (S2.3).** Sem migration. Só os planos: os outros controllers e services do módulo `plataforma` (organizações, grupos, assinaturas, suporte, auditoria) ficam para a S2.4–S2.9. Módulo `src/modules/plataforma/`: `plataforma.routes.ts` (`rotasPlataforma`), `PlataformaPlanosController`, `PlanosService` (uma transação `comAdmin` por ação; trava otimista por `versao`; retirada de módulo com `confirmarImpacto`; auditoria `plataforma.plano.*` sem empresa), `PlanosRepository` (SQL cru validado por Zod; `contarAssinaturasVigentes` com um dia de folga em UTC), `PlanoMapper` (`PlanoDto`), validators `CriarPlanoValidator`, `EditarPlanoValidator`, `ListarPlanosValidator`, `IdDoPlanoValidator` e `campos-do-plano.ts`; contrato em `openapi/plataforma-planos.openapi.ts` e `plataforma-planos.respostas.ts` (`PlanoSchema`). Domínio: `MODULOS_CONTRATAVEIS`, `ehContratavel` e `naOrdemDoCatalogo` em `domain/permissoes/modulos.ts`; `ModulosDoPlano` (`domain/planos/modulos-do-plano.ts`: conjunto na ordem do catálogo e `diferencaPara`, com `retirados` e `incluidos`). Acesso: `exigirAdminPlataforma(leitor)` (`middlewares/exigir-admin-plataforma.ts`), porta `LeitorDeAdmin` (`shared/http/leitor-de-admin.ts`) implementada por `AdminDaPlataformaService` no módulo `auth` (`UsuariosRepository.ehAdminAtivo`, em `comUsuario`); `registrarAdminPlataforma`/`exigeAdminPlataforma` em `permissao-da-rota.ts`; `adminDa(req)` em `contexto-de-acesso.ts`. Montagem em `composicao/plataforma.ts` (`montarPlataforma`, `montarLeitorDeAdmin`); no `app.ts`, `/plataforma` usa `idempotenciaDeIdentidade`. Contrato: 4 rotas `plataforma.planos.*` na tag `Plataforma: planos e assinaturas`, com `x-somente-admin-plataforma`; o gerador põe `somente_admin_plataforma` no 403. Seed: planos provisórios da P-01 (`essencial`, `gestao`, `grupo`, mensalidade `0.00`), idempotente por código (`garantirPlanos`). Testes: `modulos-do-plano`, `validadores-dos-planos`, `exigir-admin-plataforma`, `permissoes-das-rotas`, `gerador-openapi`, `matriz-de-acesso` e, na integração, `planos.int.test.ts` e `acesso-por-rota.int.test.ts`. Acesso: `docs/02` §6; auditoria: §9; erros: §13; rotas: §17; decisão: D35; pendências: `docs/03` S2.3.

**Como ficou (S2.4a).** 2FA (TOTP) do admin da plataforma (P-19, D36), primeira metade da S2.4; empresas e grupos ficam para a S2.4b. Migration `20261215114114_segundo_fator` (tabela `usuarios_segundo_fator`, coluna `sessoes.segundo_fator_em`, triggers `usuarios_segundo_fator_proteger` e nova `sessoes_proteger`, RLS e GRANTs sem DELETE); modelo `UsuarioSegundoFator` no `prisma/schema.prisma`. Domínio (`domain/autenticacao/`): `Totp` (RFC 6238, anti-replay por `ultimoPasso`, `otpauthUri`), `Base32`, `CodigosDeRecuperacao` (10 códigos, HMAC-SHA256), portas `Cifrador` e `GeradorDeAleatorios`, `ErroDeDecifragem`. Infra (`infra/cripto/`): `CifradorAesGcm` (AES-256-GCM, chave atual e anterior) e `GeradorDeAleatoriosNode`. Módulo `auth`: `SegundoFatorService` (situação, cadastro, confirmação, verificação, regeneração; também implementa a porta `LeitorDeSegundoFator`, `shared/http/leitor-de-segundo-fator.ts`), `ResetDeSegundoFatorService` (em `comSistema`), `SegundoFatorRepository`, `SegundoFatorController`, `SegundoFatorMapper`, validators `CodigoDoSegundoFatorValidator` e `VerificarSegundoFatorValidator`; `SessoesRepository.marcarSegundoFator`/`segundoFatorConfirmado` e `UsuariosRepository.obterIdPorEmail`; rotas em `rotasDoSegundoFator` (`auth.routes.ts`). Middlewares: `exigirSegundoFator(leitor)` (`middlewares/exigir-segundo-fator.ts`, papel `contexto`, marcado por `registrarSegundoFator`/`exigeSegundoFator` em `permissao-da-rota.ts`) e `limitarSegundoFator` (`rate-limit.ts`, 5 por usuário a cada 15 min). Montagem em `composicao/segundo-fator.ts` (`montarSegundoFator`, `montarCifradorDoSegundoFator` com chave efêmera fora de produção, HKDF da chave dos códigos, `montarScriptDeReset`); `rotasPlataforma` passou a ter `exigirSegundoFator` logo depois do `exigirAdminPlataforma`. Script `src/resetar-segundo-fator.ts` (`npm run plataforma:resetar-2fa -- <email> --confirmar`). Configuração: `SEGUNDO_FATOR_CHAVE_CIFRA` (obrigatória em produção) e `_ANTERIOR` no `env.ts`, `.env.example` e `render.yaml`. Contrato: 5 rotas `auth.segundoFator.*` na tag `Autenticação`, todas sem idempotência (`x-sem-idempotencia`); o gerador põe `segundo_fator_nao_cadastrado` e `segundo_fator_exigido` no 403 das rotas `admin_plataforma`. Testes: `totp`, `base32`, `codigos-de-recuperacao`, `cifrador-aes-gcm`, `gerador-de-aleatorios-node`, `exigir-segundo-fator`, `validadores-do-segundo-fator`, `env`, `permissoes-das-rotas`, `gerador-openapi`, `contrato` e, na integração, `segundo-fator.int.test.ts` (banco e rotas), `segundo-fator-bordas.int.test.ts`, `planos.int.test.ts` e `acesso-por-rota.int.test.ts`. Banco: `docs/02` §5.6; fluxo: §6; auditoria: §9; erros: §13; chave e rotação: §15.1; rotas: §17; decisão: D36; pendências: `docs/03` S2.4a.

**Como ficou (S2.4b).** Empresas e grupos da plataforma (D37), segunda metade da S2.4. Sem migration: usa `organizacoes`, `grupos_economicos`, `grupo_usuarios` e `sessoes` como já estavam. Domínio: `maquinaDaOrganizacao` em `domain/organizacoes/maquina-da-organizacao.ts` (`STATUS_DA_ORGANIZACAO`, `ACOES_DA_ORGANIZACAO`, `adminComoAtor`; fora de `domain/estados` e do `ExecutorDeTransicao`, porque `organizacoes` não está em `TABELAS_COM_ESTADO`). Módulo `plataforma`: `PlataformaOrganizacoesController` e `PlataformaGruposController`; `OrganizacoesDaPlataformaService` (listar com filtro de status e busca, obter, criar com convite do primeiro admin, aprovar, rejeitar, suspender, reativar, reenviar o convite; a tabela `EFEITOS` diz o verbo da auditoria e se a ação aprova ou revoga sessões) e `GruposDaPlataformaService` (listar, obter, criar, incluir e retirar empresa, nomear e destituir gestor; trava grupo antes de empresa); `OrganizacoesDaPlataformaRepository` e `GruposRepository` (SQL cru validado por Zod, `FOR UPDATE`, `UPDATE ... WHERE status AND versao`, criação com `ON CONFLICT DO NOTHING`); `OrganizacaoDaPlataformaMapper` (documento em claro, `acoesPermitidas` pela máquina) e `GrupoMapper` (`paraDto`, `paraDetalhado`); validators `CriarOrganizacaoValidator`, `ListarOrganizacoesValidator`, `VersaoDaOrganizacaoValidator`, `JustificativaDaOrganizacaoValidator`, `CriarGrupoValidator`, `ListarGruposValidator`, `IncluirEmpresaValidator`, `NomearGestorValidator`, `IdNaUrlValidator`, `EmpresaDoGrupoValidator` e `GestorDoGrupoValidator`; rotas em `rotasDasOrganizacoes` e `rotasDosGrupos` (`plataforma.routes.ts`). O cadastro da empresa reaproveita `CamposDeCadastroDaOrganizacao` (exportado de `organizacoes/validators/atualizar-organizacao.validator.ts`, que passou a usá-lo). Convite: a lógica saiu do `EquipeService` para `ConvidadorDeMembro` (`equipe/services/convidador-de-membro.ts`, montado por `montarConvidador` em `composicao/equipe.ts`), com a porta `ConferenciaDoConvite`: a equipe confere teto de concessão e ritmo, a plataforma não confere nada. Sessões: `SessoesRepository.revogarDaEmpresa` e `SessoesService.revogarDaEmpresa`, usados pela suspensão pela porta `RevogadorDeSessoesDaEmpresa`; `montarPlataforma(base, sessoes)` recebe o `SessoesService` do auth (`container.ts`). A cópia do plano de contas na aprovação continua para a P10. Contrato: 15 rotas na tag `Plataforma: empresas` (`plataforma.organizacoes.*` e `plataforma.grupos.*`), com `x-somente-admin-plataforma`; respostas em `openapi/plataforma-empresas.respostas.ts` (`OrganizacaoDaPlataformaSchema`, `GrupoSchema`, `GrupoDetalhadoSchema`). Testes: `maquina-da-organizacao.test.ts` e, na integração, `organizacoes.int.test.ts` e `grupos.int.test.ts`. Estados: `docs/02` §8; auditoria: §9; erros: §13; rotas: §17; decisão: D37; pendências: `docs/03` S2.4b.

**Como ficou (S2.5).** Auto-cadastro público (D38). Migration `20261215205634_organizacoes_documento_parcial`: o único de `organizacoes.documento` vira parcial (`WHERE status <> 'rejeitada'`, mesmo nome `organizacoes_documento_uk`); os dois `INSERT ... ON CONFLICT (documento)` (cadastro e plataforma) repetem o predicado; `@@unique(..., where: raw(...))` no `prisma/schema.prisma`. O `AutoCadastroService` e o `AutoCadastroValidator` planejados viraram, no módulo `src/modules/cadastro/`: `CadastroController` (202 `{ recebido: true }` e 200 `{ cadastroConfirmado: true }`), `CadastroService` (honeypot, transação `comTenant` com os ids novos, ramos de conta e documento existentes, 23505 de corrida, auditoria `cadastro.criado` com `TERMOS_VERSAO` provisória), `CadastroRepository` (empresa, usuário com a senha inutilizável, vínculo próprio; leituras do worker em `comSistema`), `CriarCadastroValidator` e `ConfirmarCadastroValidator`, `cadastro.routes.ts` (`rotasCadastro`), contrato em `openapi/cadastro.openapi.ts` e `cadastro.respostas.ts`, e a notificação à plataforma (`eventos-de-cadastro.ts`, `EnfileirarNotificacaoDeCadastro`, job `NotificarPlataformaCadastro`). A confirmação fica no `auth`, dono do token e da senha: `SenhaService.confirmarCadastro` (porta `ConfirmadorDeCadastro`). Módulo novo `src/modules/notificacoes/` só com a gravação (`NotificacoesService.avisarSemEmpresa`, `NotificacoesRepository` com trava de transação contra repetição); listagem e leitura na S2.8 (P09). No `auth`: eventos `cadastro.*` e a fila `auth.enviar-email-por-endereco` (`eventos-de-auth.ts`, `EnfileirarEmailPorEndereco`, `EnviarEmailPorEndereco`); preparadores `EmailDeVerificacaoDeCadastro` e `EmailDeContaExistente`; teto `TetoDeAvisosDeCadastro` + `AvisosDeCadastroRepository` + `PoliticaDeAvisoDeCadastro` (`domain/autenticacao/`), aplicado pelos decoradores `ContaExistenteComTeto` e `DocumentoExistenteComTeto`; cartas `verificacaoDeCadastro`, `cadastroContaExistente` e `cadastroDocumentoExistente`; `verificar_email` passou a ser emitida (`PoliticaDeTokenSenha`, 48 h); `VinculosRepository.listarCadastrosEmAnalise`/`obterCadastroPendente` e `cadastrosEmAnalise` no `MeMapper`/`MeSchema`. Plataforma: `cadastroConfirmado` no repository, mapper e `OrganizacaoDaPlataformaSchema`, e `aprovar` com 422 `cadastro_nao_confirmado` (`EFEITOS.exigeCadastroConfirmado`). Infra: `limitarCadastro` (`middlewares/rate-limit.ts`), `ehViolacaoDeUnicidade` (`infra/sqlstate/violacao-de-unicidade.ts`), `StatusHttp.ACEITO` (202) aceito como sucesso no contrato. Montagem em `composicao/cadastro.ts` (`montarCadastro`, `montarNotificacaoDeCadastro`) e `composicao/emails.ts`. Contrato: `cadastro.criar` e `cadastro.confirmar` na tag `Cadastro`. Testes: `cadastro.test.ts`, `politica-de-aviso-de-cadastro.test.ts`, `me.mapper.test.ts`, `cartas-de-email.test.ts` e, na integração, `cadastro.int.test.ts`, `cadastro-confirmacao-e-plataforma.int.test.ts`, `cadastro-corridas-e-limites.int.test.ts`, `teto-de-avisos-de-cadastro.int.test.ts` e `organizacoes-documento.int.test.ts`. Banco: `docs/02` §4.2 e §5.4; regras: §6; estados: §8; auditoria: §9; filas: §10; erros: §13; rotas: §17; decisão: D38; pendências: `docs/03` S2.5.

**Como ficou (S2.6).** Assinaturas da plataforma (D39, P-16 resolvida). Sem migration: usa `assinaturas_plataforma` e a exclusion constraint de vigência da S2.1. O `AssinaturasService` e o `PlataformaAssinaturasController` previstos no módulo `plataforma` foram para um módulo próprio, `src/modules/assinaturas/`: `PlataformaAssinaturasController` (ações por titular, `AcoesDoTitular`, para empresa e grupo), `AssinaturaDaOrganizacaoController`, `AssinaturasDaPlataformaService` (uma transação `comAdmin` por ação; travas na ordem titular (grupo antes de empresa; membros por id) → assinaturas do titular → `planos FOR SHARE` → próprias dos membros; auditoria `plataforma.assinatura.*`; `encerrarPorEntradaNoGrupo`, a P-16 na transação de quem chama), `AssinaturaDaOrganizacaoService` (lê pela porta `LeitorDeCobertura`), `AssinaturasDaPlataformaRepository` (SQL cru validado por Zod), `AssinaturaDaPlataformaMapper` e `AssinaturaDaOrganizacaoMapper` (sem `observacoes`; condições só da própria), validators `NovaAssinaturaValidator` e `EncerrarAssinaturaValidator`, rotas em `assinaturas.routes.ts` (`rotasAssinaturasDaPlataforma`, `rotasAssinaturaDaOrganizacao`), contrato em `openapi/assinaturas.openapi.ts` e `assinaturas.respostas.ts`. Domínio (`domain/assinaturas/`): `NovaVigencia` (decide criar, alterar ou recusar; `DecisaoDeVigencia` aplicada por polimorfismo via `AplicadorDeVigencia`), `Encerramento`, `EncerramentoPorGrupo` (P-16) e `assinatura-datada.ts` (`AssinaturaDatada`, `Fechamento`, `fecharEm`, `alcanca`); `DataDeNegocio` ganhou `fimDoMes` e `somarDias`. Infra: `convertendoExclusao` (`infra/sqlstate/violacao-de-exclusao.ts`, SQLSTATE `23P01` → 409 `vigencia_sobreposta`). No módulo `organizacoes`, `AssinaturasDaEmpresaRepository` passou a ler plano e condições, e `ModulosDaEmpresaService` ganhou `vigenteDa` (`CoberturaVigente`). No módulo `plataforma`, `GruposDaPlataformaService.incluirEmpresa` chama a porta `EncerradorDeAssinaturasPorGrupo` (409 `assinatura_propria_agendada` no contrato de `plataforma.grupos.incluirEmpresa`). Montagem em `composicao/assinaturas.ts` (`montarAssinaturas`, `montarAssinaturasDaPlataforma`), usada por `composicao/plataforma.ts` e `container.ts`; no `app.ts`, `/organizacao/assinatura` é montado antes de `/organizacao`. Contrato: 6 rotas `plataforma.assinaturas.*` e `organizacao.assinatura`, na tag `Plataforma: planos e assinaturas`. Testes: `nova-vigencia`, `encerramento`, `encerramento-por-grupo`, `data-de-negocio-aritmetica`, `violacao-de-exclusao` e, na integração, `assinaturas.int.test.ts`, `assinaturas-bordas.int.test.ts` e `assinaturas-corridas-e-p16.int.test.ts`. Vigência: `docs/02` §8; auditoria: §9; erros: §13; rotas: §17; decisão: D39; pendências: P-26, P-27 e `docs/03` S2.6.

**Como ficou (S2.9).** Suporte e auditoria da plataforma (D42). Sem migration. Infra: `Banco.comSuporte(admin, auditar, ler)` em `src/infra/db/banco.ts` (uma transação: contexto admin com `somenteLeitura`, auditoria, `SET TRANSACTION READ ONLY` pelo `travarEscrita` protegido, leitura; `docs/02` §5.7). Suporte no módulo `plataforma`: `PlataformaSuporteController`, `SuporteService` (`equipe` e `arquivos` sobre um `consultar` comum: motivo por `exigirJustificativa`, auditoria `plataforma.suporte.*` com `acessoExcepcional`, paginação por cursor), `SuporteRepository` (`existe`, `equipe`, `arquivos`, SQL com `organizacao_id` explícito), `SuporteMapper`, `ConsultaDeSuporteValidator` (corpo) e `EmpresaDoSuporteValidator` (`:organizacaoId`); rotas em `rotasDoSuporte` (`plataforma.routes.ts`), montadas em `montarSuporte` (`src/composicao/plataforma.ts`). O `PlataformaAuditoriaController` previsto foi para um módulo próprio, `src/modules/auditoria/`: `rotasAuditoriaDaPlataforma` (montada em `/plataforma/auditoria` no `src/app.ts`), `PlataformaAuditoriaController`, `AuditoriaDaPlataformaService` (`comAdmin`, cursor = id em texto), `AuditoriaRepository` (`listar`, `envolvidos` em lote), `RegistroDeAuditoriaMapper` e `ListarAuditoriaValidator`; composição em `src/composicao/auditoria.ts` (`montarAuditoria`). Também: `exigirJustificativa` normaliza em NFC e tira os invisíveis `\p{Cf}` (`src/shared/validators/justificativa.ts`), e `CAMPOS_SENSIVEIS` (`src/infra/logger.ts`) ganhou `segredoTotp`, `codigos`, `tokenHash` e `senhaHash`. Contrato: tags `Plataforma: suporte` (`plataforma.suporte.equipe`, `plataforma.suporte.arquivos`, com `x-sem-idempotencia`) e `Plataforma: auditoria` (`plataforma.auditoria.listar`). Testes: `src/infra/db/__tests__/banco-suporte.int.test.ts`, `src/modules/plataforma/__tests__/suporte.int.test.ts`, `src/modules/auditoria/__tests__/auditoria.test.ts` e `auditoria.int.test.ts`. Pendência: P-30.

### P09 — Arquivos e notificações

| Módulo | Classes |
| --- | --- |
| `arquivos` | `ArquivosController`, `ArquivosService` (pedir envio → URL assinada com tipo e tamanho; confirmar; URL de leitura de 5 min depois de checar acesso), `ArquivosRepository`, `ArquivoMapper`; porta `ArmazenamentoDeArquivos` → `VercelBlobArmazenamento` |
| `notificacoes` | `NotificacoesController`, `NotificacoesService` (listar, marcar lida, `notificar(tx, destino, aviso)` usado por outros services via outbox), `NotificacoesRepository` |

**Contrato:** tags `Arquivos` (`arquivos.pedirEnvio`, `arquivos.confirmar`, `arquivos.url`) e `Notificações`.

**Como ficou (S2.7).** Arquivos (D40); as notificações ficam para a S2.8. Sem migration: usa a tabela `arquivos` da S2.1 (`confirmado_em` nulo = pendente). Domínio: `PoliticaDeArquivos` em `src/domain/arquivos/politica-de-arquivos.ts` (`CATEGORIAS_ARQUIVO`, `MIMES_ACEITOS`, `TAMANHO_MAXIMO_BYTES`; regra por categoria com mimes, tamanho máximo e permissões de envio e leitura; `recusaDoEnvio`, `podeEnviar`, `podeLer`, `chave`). Infra em `src/infra/armazenamento/`: a porta `ArmazenamentoDeArquivos` (`urlDeEnvio`, `consultar`, `urlDeLeitura`, `remover`), o adaptador `ArmazenamentoVercelBlob` (o nome previsto era `VercelBlobArmazenamento`; store privado, URLs pré-assinadas) e `ArmazenamentoIndisponivel` (sem `BLOB_READ_WRITE_TOKEN`, 503 `armazenamento_nao_configurado`); nos testes, `ArmazenamentoEmMemoria`. Montagem em `src/composicao/arquivos.ts` (`montarArmazenamento`, `montarArquivos`). Módulo `src/modules/arquivos/`: `rotasArquivos`, `ArquivosController`, `ArquivosService` (permissão da categoria conferida aqui, sem `exigir` na rota), `ArquivosRepository` (confirmação com `WHERE confirmado_em IS NULL`), `ArquivoMapper`, validators `PedirEnvioValidator` e `IdDoArquivoValidator`. Rate limit `limitarEnvioDeArquivo` em `src/middlewares/rate-limit.ts` (30 por minuto por usuário). Sem auditoria. Contrato: `arquivos.pedirEnvio` (`x-sem-idempotencia`), `arquivos.confirmar` e `arquivos.url`, tag `Arquivos`, `x-modulo: nucleo`, sem `x-permissao`. Testes: `src/domain/arquivos/__tests__/politica-de-arquivos.test.ts`, `src/modules/arquivos/__tests__/arquivos.int.test.ts` e `arquivos-bordas.int.test.ts`. Regras: `docs/02` §6; erros: §13; segurança: §15; rotas: §17; pendências: P-28 e `docs/03` S2.7.

**Como ficou (S2.8).** Notificações (D41). Sem migration: usa a tabela `notificacoes` da S2.1. Módulo `src/modules/notificacoes/`: `rotasNotificacoes` (sem `contextoOrg`, `exigirModulo` nem `exigir`), `NotificacoesController`, `NotificacoesService` (`listar`, `contar`, `marcarLida`, `marcarTodas`, que abrem `comTenant` ou `comUsuario` conforme a empresa ativa; `notificar(tx, destino, aviso)` com trava e deduplicação, `membrosAtivos` e `avisarSemEmpresa`, usados no worker), `NotificacoesRepository` (recorte do usuário repetido em toda consulta; `lida_em = now()` no SQL, só quando nulo; cursor no corte de milissegundos de `created_at`; `travar` com `pg_advisory_xact_lock`), `NotificacaoMapper` (tira `dados.deduplicacao` do DTO), validators `ListarNotificacoesValidator`, `IdDaNotificacaoValidator` e `MarcarTodasValidator`. Evento e destino do outbox em `eventos/`: `EVENTO_NOTIFICAR` (`notificacao.criar`), `PayloadDeNotificacao`, `CAMPO_DE_DEDUPLICACAO`, `EmpresaDaNotificacaoDivergente` e `GravarNotificacao`. Middleware novo `exigirSegundoFatorSeAdmin` em `src/middlewares/exigir-segundo-fator.ts` (com a porta `LeitorDeAdmin`). Montagem em `src/composicao/notificacoes.ts` (`montarServicoDeNotificacoes`, `montarNotificacoes`, `montarDestinoDeNotificacoes`, registrado no `montarWorker`); o job da S2.5 passou a usar `montarServicoDeNotificacoes`. Sem auditoria. Contrato: `notificacoes.listar`, `notificacoes.contar`, `notificacoes.marcarLida` e `notificacoes.marcarTodas`, tag `Notificações`, `x-modulo: nucleo`, sem `x-permissao`. Testes: `src/modules/notificacoes/__tests__/` (`notificacoes.test.ts`, `notificacoes.int.test.ts`, `notificacoes-bordas.int.test.ts`, `gravar-notificacao.int.test.ts`) e `src/middlewares/__tests__/exigir-segundo-fator-se-admin.test.ts`. Acesso: `docs/02` §6; evento: §10; erros: §13; rotas: §17; pendências: `docs/03` S2.8 (a P-29 foi resolvida na S5.6a).

**Como ficou (S5.6a).** Base dos avisos da aprovação (P-29, D60 h); sem rota nem variável nova, com a migration 07e `20261222192706_notificacoes_deduplicacao` (coluna gerada `deduplicacao` e índice). Em `src/infra/outbox/`: `ErroPermanenteDoEvento` (`erro-permanente-do-evento.ts`), `lerPayload` (`ler-payload.ts`) e `OutboxRepository.desistir`; o `DespachanteDoOutbox` tira o evento da fila na 1ª falha permanente. Destino novo lê o payload com `lerPayload`, nunca com `.parse`; já usam `EnfileirarEmail`, `EnfileirarConvite`, `EnfileirarEmailPorEndereco`, `EnfileirarNotificacaoDeCadastro` e `GravarNotificacao`. Em `src/modules/notificacoes/`: `EmpresaDaNotificacaoDivergente` estende `ErroPermanenteDoEvento`; `Aviso.chave` é obrigatória e é o valor (o `NotificacoesService` o grava em `dados.deduplicacao`); `ChaveDeNotificacao` perdeu `campo`; `NotificacoesRepository.existe` virou SQL próprio sobre a coluna, que fica fora do Prisma Client (`@ignore`). `NotificarPlataformaCadastro` passa o id da empresa cadastrada como chave. Regras: `docs/02` §4 e §10. O `notificar` é usado também pelo destino `AvisarRegraMudou`, do módulo `aprovacoes` (S5.6b, P12), que recebe `montarServicoDeNotificacoes`.

### P10 — Cadastros do núcleo

| Camada | Classes |
| --- | --- |
| Domínio | `Natureza` (receita, dedução, custo, despesa, financeira, imposto sobre lucro, patrimonial; `exigeLinhaDre()`), `ArvoreDeCategorias` (sem ciclo, níveis, pré-ordem), `ConferenciaDaCategoria` + as 16 `RegraDaCategoria` em `categoria/regras/` |
| `plano-de-contas` | `CategoriasController`, `EstruturaDreController`, `CategoriasService` (listar, criar, alterar, mover, desativar, ativar, atribuir função), `EstruturaDreService` (listar, criar, alterar, desativar, ativar, reordenar), `CopiaDoModeloService` (copia `modelo_*` para a empresa — chamado pela aprovação na P08), `ModeloDaPlataformaService`; `CategoriasRepository`, `LinhasDreRepository`, `ModeloRepository`; `CategoriaMapper`, `LinhaDreMapper`. As regras da categoria ficam no domínio (`ConferenciaDaCategoria`) |
| `pessoas` | `PessoasController`, `PessoasService` (decifra os dados bancários/Pix pelo `CofreDeDadosBancarios`, só com `cadastros.gerenciar`), `PessoasRepository`, `PessoaMapper` (puro: não decifra). O documento único vem do banco (`pessoas_documento_uk`), sem classe de regra |
| `centros-de-custo` | `CentrosDeCustoController`, `CentrosDeCustoService`, `CentrosDeCustoRepository` |
| `contas-financeiras` | `ContasController`, `ContasService` (saldo inicial, data de corte e tipo editáveis só sem uso; desativar só com saldo zero), porta `VerificadorDeUsoDaConta` (`UsoDasContasRepository`, do módulo `movimentacoes`, desde a S6.3), `ContasRepository`, `ContaMapper`; domínio `PoliticaDaConta` e `TIPOS_DE_CONTA_FINANCEIRA` em `domain/contas-financeiras/` |
| Seed | Modelo Zanart do plano de contas e da DRE (provisório até a planilha Gbox — P-14) |

**Banco — migrations 04 `cadastros` e 05 `contas_financeiras`.**

**Como ficou (S3.1).** Migration `20261216131318_cadastros` (D43): seis tabelas, gatilhos `categorias_conferir`, `centros_custo_conferir` e `modelo_categorias_conferir` (com `arvore_tem_ciclo`), RLS e GRANTs sem DELETE nas tabelas da empresa (`docs/02` §4.2 e §5.8). Sem rotas. O backend das S3.4, S3.5 e S3.7 traduz as constraints pelo nome: `categorias_linha_dre_ck` e `categorias_linha_dre_soma` → `categoria_sem_linha_dre`; os demais `23514` dos gatilhos (`categorias_sem_ciclo`, `categorias_pai_sintetico`, `categorias_mesma_natureza`, `categorias_pai_ativo`, `categorias_sem_filha_ativa`, `centros_custo_*`) e os `23505` dos únicos (`*_codigo_uk`, `pessoas_documento_uk`, `linhas_dre_ordem_uk`) ganham código próprio na tarefa da rota.

**Como ficou (S3.2).** Domínio em `src/domain/plano-de-contas/`: `ModeloDoPlanoDeContas` (imutável; `validar` roda as regras e devolve até 100 problemas; `doGravado`; `versao()` = SHA-256 da forma canônica; `categoriasEmOrdemTopologica()` para gravar), `IndiceDoModelo`, `Natureza`, `FUNCOES_DE_CATEGORIA` com `naturezaExigidaPela`, e as 16 regras entre itens em `regras/` (interface `RegraDoModelo`, lista em `regras-do-modelo.ts`, códigos em `REGRAS_DE_PROBLEMA`). Módulo `src/modules/plano-de-contas/`, por enquanto só a parte da plataforma: `ModeloDaPlataformaController`, `ModeloDaPlataformaService` (`comAdmin`; trava, confere a `versao`, apaga e regrava, audita), `ModeloRepository` (lê num comando só; trava `TRAVA_DO_MODELO`, exclusiva aqui e compartilhada na cópia da S3.3), `ModeloMapper` e `TrocarModeloValidator`; composição em `src/composicao/plano-de-contas.ts`. O seed virou migration de dados (`20261216141235_modelo_plano_de_contas_inicial`, com a coluna `funcao`), para chegar a todos os ambientes (D44 b). `CopiaDoModeloService`, `CategoriasController` e `EstruturaDreController` ficam para a S3.3 e a S3.5. Rotas: `docs/02` §17; decisão: D44.

**Como ficou (S3.3).** `CopiaDoModeloService.copiarPara(tx, { organizacaoId, usuarioId, origem })` em `src/modules/plano-de-contas/services/copia-do-modelo.service.ts`: roda dentro da transação de quem chama (`comAdmin` na plataforma, `comSistema` no seed); trava a árvore da empresa, sai sem gravar se ela já tem linha da DRE ou categoria, pega a trava compartilhada do modelo, lê o modelo num SQL só, recusa modelo vazio (422 `modelo_plano_de_contas_vazio`), grava linhas e categorias (em ordem topológica, ids novos) e audita `plano_de_contas.copiado`. Repositories novos: `LinhasDreRepository` e `CategoriasRepository` (`existeAlguma`, `criarCopia`; `travarArvore` na de categorias), com `categoriaParaGravar` compartilhado com o `ModeloRepository` (que ganhou `travarParaCopiar`). Composição: `montarCopiaDoModelo()` em `src/composicao/plano-de-contas.ts`, ligada em `composicao/plataforma.ts` (porta `CopiadorDoPlanoDeContas` do `OrganizacoesDaPlataformaService`: `criar` e a transição com `copiaPlanoDeContas` na tabela `EFEITOS`, só `aprovar`) e em `composicao/seed.ts` (porta `CopiadorDoPlanoDoSeed` do `ExecutorDeSeed`, com `planosDeContasCopiados` no resumo). Sem migration. Contrato: 422 novo em `plataforma.organizacoes.criar` e `.aprovar`. Testes: `copia-do-modelo.int.test.ts`, `copia-do-modelo-fluxos.int.test.ts` e o seed. Decisão: D45; rotas: `docs/02` §17.

**Como ficou (S3.4).** Sem migration (a tabela `pessoas` da S3.1 já bastava). Domínio em `src/domain/pessoas/`: `ChavePix` (validação e normalização por tipo, numa tabela de normalizadores, sem `switch`) e `DadosBancarios` com `paraJsonCanonico`. Módulo `src/modules/pessoas/`: `PessoasController`, `PessoasService` (uma transação `comTenant` por ação; trava com `FOR UPDATE`, confere a `versao`, compara antes de gravar e audita `pessoa.*`; abre os dados bancários só no `obter` e só com `cadastros.gerenciar`), `CofreDeDadosBancarios` (`services/cofre-de-dados-bancarios.ts`: cifra e abre com o `Cifrador` recebido pelo construtor, AAD por empresa e pessoa), `PessoasRepository` (SQL cru validado por Zod; `ON CONFLICT (organizacao_id, documento) DO NOTHING` na criação; o 23505 do UPDATE vira 409 no service), `PessoaMapper` (puro: `paraDto` e `paraDetalhado`), validators `CriarPessoaValidator`, `AlterarPessoaValidator`, `ListarPessoasValidator`, `IdDaPessoaValidator`, `VersaoDaPessoaValidator` e os campos comuns em `campos-da-pessoa.ts`; contrato em `openapi/pessoas.openapi.ts` (`ROTAS_PESSOAS`) e `openapi/pessoas.respostas.ts` (`PessoaSchema`, `PessoaDetalhadaSchema`). Composição: `src/composicao/pessoas.ts` (`montarPessoas`) e `src/composicao/cifradores.ts` (`montarCifradorAesGcm`, agora usado também pelo 2FA). Chave `CADASTROS_CHAVE_CIFRA` (`docs/02` §15.2). Decisão: D46; rotas: `docs/02` §17; pendências: `docs/03` S3.4.

**Como ficou (S3.5).** Sem migration. Domínio em `src/domain/plano-de-contas/`: `ArvoreDeCategorias` (`arvore-de-categorias.ts`; imutável, de `NoDaCategoria[]`: `no`, `filhasDe`, `temFilhas`, `temFilhaAtiva`, `codigoEmUso`, `comFuncao`, `comProposta`, `temCiclo`, `nivelDe`, `profundidadeMaximaDaSubarvore`, `emPreOrdem`) e, em `categoria/`, a interface `RegraDaCategoria` (`regra-da-categoria.ts`, com `ContextoDaCategoria` = árvore já com a proposta + linhas da DRE), as 16 regras em `categoria/regras/*.regra.ts` (uma classe por código de erro) e `ConferenciaDaCategoria` (`conferencia-da-categoria.ts`: lista ordenada `REGRAS_DA_CATEGORIA` e `primeiraRecusa`, sem `switch` por ação; o estado final decide). Módulo `src/modules/plano-de-contas/`: `CategoriasService` e `EstruturaDreService` (uma transação `comTenant` por ação; toda escrita pega primeiro `CategoriasRepository.travarArvore`, lê a árvore e as linhas e confere antes de gravar; UPDATE com `WHERE versao`, sem `FOR UPDATE`; auditoria `categoria.*` e `linha_dre.*`), `retratos-do-plano.ts` (antes e depois da auditoria, com o par natureza × linha da D47 a), `conflitos-do-plano.ts` (`traduzindoConflitos`: o índice único violado → 409, por tabela de consulta), `CategoriasController`, `EstruturaDreController`, `CategoriaMapper` (recebe o `nivel` calculado pela árvore) e `LinhaDreMapper`; repositories com `listarDaEmpresa`, `criar`, `atualizar`, `mudarFuncao` e `contarAtivasNaLinha` (categorias) e `listar`, `criar`, `atualizar`, `mudarAtivo`, `reordenar` (um `UPDATE ... FROM unnest`) e `conferirOrdemUnica` (`SET CONSTRAINTS linhas_dre_ordem_uk IMMEDIATE`) (linhas). Validators `.strict()`: `CriarCategoriaValidator`, `AlterarCategoriaValidator`, `MoverCategoriaValidator`, `AtribuirFuncaoValidator`, `ListarCategoriasValidator`, `CriarLinhaDreValidator`, `AlterarLinhaDreValidator`, `ReordenarLinhasDreValidator`, `ListarLinhasDreValidator`, `IdNoPlanoValidator` e `VersaoNoPlanoValidator`; os campos comuns (`CodigoSchema`, `NomeDoPlanoSchema`, `OrdemSchema`, `sinalCoerente`) saíram do `TrocarModeloValidator` para `campos-do-plano.ts`. Contrato em `openapi/categorias.openapi.ts` (`ROTAS_CATEGORIAS`), `openapi/estrutura-dre.openapi.ts` (`ROTAS_ESTRUTURA_DRE`), `openapi/erros-do-plano.ts` e `openapi/plano-de-contas.respostas.ts` (`CategoriaSchema`, `LinhaDreSchema`). Fora da lista: `restricaoDaUnicidade(erro)` em `src/infra/sqlstate/violacao-de-unicidade.ts` (o nome do índice único que o adapter-pg repassa no `23505`, também o do `SET CONSTRAINTS`; o `23514` não traz o nome e não é traduzido). Saíram da lista: `PlanoDeContasService` (virou os dois services) e as regras `categoria-sem-filha-ativa`/`linha-dre-obrigatoria` no módulo (viraram `com-filha-ativa.regra.ts` e `sem-linha-dre.regra.ts` no domínio). Composição: `montarCategorias` e `montarEstruturaDre` em `src/composicao/plano-de-contas.ts`, ligados no `src/container.ts`; rotas `rotasCategorias` e `rotasEstruturaDre` em `plano-de-contas.routes.ts`, montadas por `rotasDeCadastros()` no `src/app.ts` (junto de `/pessoas`) em `/categorias` e `/dre/estrutura` (não em `/dre`, que é do relatório da S10). Decisão: D47; rotas: `docs/02` §17; pendências: `docs/03` S3.5.

**Como ficou (S4.F1).** Correção da P-36 (D56), sem rota nova: `CategoriasService` confere o uso em título (`conferirUso`) só quando `natureza` ou `analitica` mudam de fato, logo depois de "sem mudança real" e antes da `ConferenciaDaCategoria`; trava a linha (`CategoriasRepository.travarCategoria`, `FOR NO KEY UPDATE`, depois da trava da árvore) e consulta `emUsoEmTitulo` (rateio de título não cancelado) → 422 `categoria_em_uso`. Migration 06f `20261218212741_categorias_em_uso` (função e gatilho `categorias_em_uso`, rede de segurança); `traduzindoConflitos` passa a traduzir esse 23514 pela mensagem exata (`regraDoPlano`, `RECUSA_CATEGORIA_EM_USO`, com `mensagemDaChecagem` em `src/infra/sqlstate/violacao-de-checagem.ts`). Contrato: `categorias.alterar` com `categoria_em_uso` nos 422 e `x-regras` RN-18, RN-02 (o `escrita()` de `categorias.openapi.ts` aceita `regras` extras). Rota: `docs/02` §17 (Cadastros: plano de contas); gatilho: §5.8; extensão às movimentações na S6: `docs/03` S4.F1.

**Como ficou (S3.6).** Migration `20261216211932_contas_financeiras` (05, D48): tabela `contas_financeiras` (CHECKs do tipo, do nome, dos formatos bancários e do trio; únicos `contas_financeiras_organizacao_id_uk`, `_nome_uk` e `_bancaria_uk`; RLS em que o admin só lê; GRANT sem DELETE), escrita de `pessoas` e `centros_custo` sem `app_admin()` e `pessoas_dados_bancarios_ck` em base64url (`docs/02` §4.2 e §5.8); model `ContaFinanceira` no `schema.prisma`. Domínio em `src/domain/contas-financeiras/`: `tipo-de-conta-financeira.ts` (`TIPOS_DE_CONTA_FINANCEIRA`, tabela `EXIGENCIA_DOS_DADOS_BANCARIOS` e `dadosBancariosAceitos(tipo, temTrio)`, sem `switch`) e `PoliticaDaConta` (`politica-da-conta.ts`, pura: `recusaDataDeCorte`, `recusaAlteracao` com `CAMPOS_PROTEGIDOS_PELO_USO`, `recusaDesativar`). Módulo `src/modules/contas-financeiras/`: `ContasController`; `ContasService` (deps `{ banco, contas, verificadorDeUso, politica, mapper, auditor, agora }`; uma transação `comTenant` por ação; trava a conta com `FOR UPDATE`, confere a `versao`, sai sem gravar quando nada muda, confere o uso e a data de corte com `DataDeNegocio.hoje(agora, fuso)`; desativar e ativar por uma tabela de `TransicaoDaConta`, sem `ExecutorDeTransicao`, porque a tabela não está em `TABELAS_COM_ESTADO`); a porta `VerificadorDeUsoDaConta` (`services/verificador-de-uso-da-conta.ts`, em lote: `contasEmUso(tx, organizacaoId, ids)`) com a implementação `SemUsoAteOLivro` (`services/sem-uso-ate-o-livro.ts`, devolve vazio até a S6.3); `retratos-da-conta.ts` (grupos de campos da auditoria: nome; saldo inicial + data + saldo atual; tipo + trio); `conflitos-da-conta.ts` (`traduzindoConflitosDaConta`: o índice único → 409 por tabela de consulta, via `restricaoDaUnicidade`); `ContasRepository` (SQL cru validado por Zod; dinheiro e data lidos como texto; `listar`, `obter`, `travar`, `criar`, `atualizar` com `WHERE versao` e o `saldo_atual` pelo delta, `mudarAtivo`, `fusoDaEmpresa`); `ContaMapper` (`acoesPermitidas` pela situação e pelo saldo); validators `.strict()` `CriarContaValidator`, `AlterarContaValidator`, `ListarContasValidator`, `IdDaContaValidator`, `VersaoDaContaValidator` e os campos em `campos-da-conta.ts` (`trioCoerente`); contrato em `openapi/contas.openapi.ts` (`ROTAS_CONTAS`) e `openapi/contas.respostas.ts` (`ContaFinanceiraSchema`). Dois arquivos novos em `src/shared`: `http/cadeias-de-cadastro.ts` (`MiddlewaresDeCadastro` e `cadeiasDeCadastro`, as cadeias de leitura e escrita; agora usados por pessoas, plano de contas e contas, no lugar de `MiddlewaresPessoas` e `MiddlewaresDoPlano`) e `validators/schemas-bancarios.ts` (`BancoCompeSchema`, `AgenciaSchema`, `NumeroDaContaSchema`, saídos de `pessoas/validators/campos-da-pessoa.ts`, sem mudar o comportamento). Composição: `montarContasFinanceiras` em `src/composicao/contas-financeiras.ts` (com `new SemUsoAteOLivro()`), ligado no `src/container.ts`; `rotasContas` (`contas.routes.ts`) montado em `/contas` por `rotasDeCadastros()` no `src/app.ts`. Diferenças da tabela acima: entraram a porta de uso, a política no domínio e os arquivos de apoio; nada saiu. Decisão: D48; rotas: `docs/02` §17; pendências: `docs/03` S3.6.

**Como ficou (S3.7).** Sem migration (tabela `centros_custo`, gatilho `centros_custo_conferir` e RLS da S3.1, escrita sem admin desde a S3.6). Domínio: a árvore virou genérica em `src/domain/arvore/arvore.ts` (`NoDeArvore { id, paiId, codigo, ativo }`, `NoComNivel` e `Arvore<N>`, imutável: `de`, `no`, `filhasDe`, `temFilhas`, `temFilhaAtiva`, `codigoEmUso`, `encontrar`, `comProposta`, `temCiclo`, `nivelDe`, `profundidadeMaximaDaSubarvore`, `emPreOrdem`) e `src/domain/arvore/profundidade-maxima.ts` (`PROFUNDIDADE_MAXIMA_RECUSADA = 99`, reexportada em `plano-de-contas/regras/profundidade-excedida.regra.ts` para quem já a importava de lá). A `ArvoreDeCategorias` passou a **compor** uma `Arvore` (delegação, sem herança) e guarda só o que é dela (`comFuncao`, pelo `encontrar`); os testes da S3.5 não mudaram. Em `src/domain/centros-de-custo/`: `NoDoCentroDeCusto` (= `NoDeArvore`), a interface `RegraDoCentroDeCusto` (`regra-do-centro-de-custo.ts`, com `Recusa` e `paiDoCentro`), as 5 regras em `regras/*.regra.ts` (`pai-inexistente`, `ciclo`, `profundidade-excedida`, `pai-inativo`, `com-filho-ativo`) e `ConferenciaDoCentroDeCusto` (`conferencia-do-centro-de-custo.ts`: lista ordenada `REGRAS_DO_CENTRO_DE_CUSTO` e `primeiraRecusa`, sem `switch`). Módulo `src/modules/centros-de-custo/`: `CentrosDeCustoController`; `CentrosDeCustoService` (deps `{ banco, centros, conferencia, mapper, auditor }`; uma transação `comTenant` por ação; o fluxo comum `escreverSobTrava` trava a árvore, lê, acha o alvo (404), confere a versão (409) e a situação (409 `transicao_invalida`), devolve sem gravar quando nada muda, confere as regras (422) e o código (409), grava e audita; as quatro escritas sobre `:id` são uma tabela de `EscritaDoCentro`, sem `ExecutorDeTransicao`, porque a tabela não está em `TABELAS_COM_ESTADO`); `retratos-do-centro-de-custo.ts` e `conflitos-do-centro-de-custo.ts` (`traduzindoConflitosDoCentro`: `centros_custo_codigo_uk` → 409, via `restricaoDaUnicidade`); `CentrosDeCustoRepository` (SQL cru validado por Zod, sempre com `organizacao_id`: `travarArvore`, `listarDaEmpresa`, `criar`, `atualizar` e `mudarAtivo` com `WHERE versao`); `CentroDeCustoMapper` (puro; recebe o `nivel`; `acoesPermitidas` pela situação); validators `.strict()` `CriarCentroDeCustoValidator`, `AlterarCentroDeCustoValidator`, `MoverCentroDeCustoValidator`, `ListarCentrosDeCustoValidator`, `IdDoCentroDeCustoValidator` e `VersaoDoCentroDeCustoValidator`, com os campos em `campos-do-centro-de-custo.ts`; contrato em `openapi/centros-de-custo.openapi.ts` (`ROTAS_CENTROS_DE_CUSTO`) e `openapi/centros-de-custo.respostas.ts` (`CentroCustoSchema`). Arquivo novo em `src/shared`: `validators/campos-de-cadastro.ts` (`CodigoDeCadastroSchema`, `NomeDeCadastroSchema`, `algumCampoAlemDaVersao`, `FiltroAtivoSchema`, saídos de `plano-de-contas/validators/campos-do-plano.ts`, que os reexporta com os nomes antigos, sem mudar o comportamento; assim um módulo não importa do outro). Composição: `montarCentrosDeCusto` em `src/composicao/centros-de-custo.ts`, ligado no `src/container.ts`; `rotasCentrosDeCusto` (`centros-de-custo.routes.ts`, com `cadeiasDeCadastro`) montado em `/centros-custo` por `rotasDeCadastros()` no `src/app.ts`. Diferenças da tabela acima: entraram a árvore genérica, a conferência no domínio, o mapper, os validators e os arquivos de apoio; nada saiu. Decisão: D49; rotas: `docs/02` §17; pendências: `docs/03` S3.7.

**Como ficou (S6.F4).** Avisos de conta (D88), sem rota nem migration. Em `src/modules/contas-financeiras/`: `eventos/eventos-da-conta.ts`, `eventos/avisar-sobre-conta.destino.ts` (`AvisarSobreConta`, com o texto por tipo de evento num mapa) e `services/avisos-da-conta.service.ts` (`AvisosDaContaService`, que publica no outbox dentro da transação de quem chama); `ContasService.criar` chama `contaCriada`. Composição: `src/composicao/avisos-de-conta.ts` (registrado no worker) e `montarAvisosDaConta`. `nomeNoAviso` saiu de `aprovacoes` para `src/shared/texto/nome-no-aviso.ts`.

**Contrato:** tags `Cadastros: pessoas`, `Cadastros: plano de contas` (`categorias.*`, `dre.estrutura.*`), `Cadastros: centros de custo`, `Contas`; `plataforma.modeloPlanoDeContas.*`.
**Testes:** critérios "Núcleo" (01 §9).

### P11 — Títulos

| Camada | Classes |
| --- | --- |
| Domínio | `Parcelamento` (N parcelas, intervalo, resto na última), `Rateio` (percentual ou valor; `fecha(total)`), `RegraDeEncargos` (multa %, juros % ao mês pró-rata, desconto até data; `calcular(parcela, dataPagamento)`), `LinhaDigitavel` (47/48 dígitos, DV, valor, vencimento, banco — padrão FEBRABAN, D50 d), `titulo.maquina.ts`, `parcela.maquina.ts`, guards `SemBaixasGuard` |
| `titulos` | `TitulosController`, `ParcelasController`; `TitulosService` (criar, editar com `versao`, cancelar, anexos, NF), `DuplicidadeDeTituloService` (RN-07a/b), `ParcelasService` (agendar; `travarParaBaixa(tx, ids)` usado pela P13); `TitulosRepository`, `ParcelasRepository`, `RateiosRepository`, `AnexosRepository`, `NotasFiscaisRepository`; `TituloMapper`, `ParcelaMapper`; validators `CriarTitulo`, `EditarTitulo`, `ListarTitulos`, `ListarParcelas`, `CancelarTitulo`, `AgendarParcela`, `AnexarArquivo`, `RegistrarNotaFiscal`, `LerLinhaDigitavel`; regras `LinhaDigitavelUnica`, `PossivelDuplicidade`, `PessoaAtiva`, `CategoriasAnaliticasAtivas`, `ContaAtiva` |

**Banco — migration 06 `titulos`** (índice único parcial da linha digitável; índices de vencimento e duplicidade; `titulos`/`parcelas` em `TABELAS_COM_ESTADO`).

**Como ficou (S4.1).** Só domínio, sem migration, sem rota e sem contrato. Em `src/domain/titulos/`: `Parcelamento` (`parcelamento.ts`; imutável, `emPartesIguais({ total, quantidade, primeiroVencimento, intervalo })` pela D21 e `manual(parcelas)` ordenando pelo vencimento; `MAXIMO_DE_PARCELAS = 360`) com `intervaloDoParcelamento` (`intervalo-do-parcelamento.ts`: `dias` 1–365 e `meses` 1–12 numa tabela `REGRAS`, sem `switch`; `vencimentoDa(primeiro, indice)` sempre a partir da 1ª); `Rateio` (`rateio.ts`; `porPercentual`, `porValor`, `emPartesIguais`, `total()`, `fecha(total)`; `MAXIMO_DE_LINHAS_DO_RATEIO = 100`); `RegraDeEncargos` (`regra-de-encargos.ts`; `vazia()`, `de(campos)`, `conferir(parcela)` e `calcular(parcela, { principal, data, saldoAntes })` → `{ multa, juros, desconto }`, que confere a regra e a coerência do pagamento antes; o fim de semana numa tabela `DIAS_ATE_A_SEGUNDA`); `LinhaDigitavel` (`linha-digitavel.ts`; `ler(texto, hoje)`, com `tipo`, `banco`, `valor`, `vencimento` e `digitos`, a forma canônica) que escolhe o leitor pelo tamanho num mapa: `leitorBancario` (`leitor-bancario.ts`) e `leitorDeArrecadacao` (`leitor-de-arrecadacao.ts`, identificadores 6 a 9 numa tabela), com a interface `LeitorDeLinha` e `recusarLinha` em `dados-da-linha.ts`, os cálculos `modulo10`, `modulo11Bancario` e `modulo11Arrecadacao` em `digitos-verificadores.ts` e `vencimentoDoFator(fator, hoje)` em `fator-de-vencimento.ts`; as máquinas `maquinaDoTitulo` (`titulo.maquina.ts`) e `maquinaDaParcela` (`parcela.maquina.ts`), o guard `semBaixasGuard` (`sem-baixas.guard.ts`, contexto `{ temBaixas }`) e `situacaoApos` e `estaVencida` (`situacao-da-parcela.ts`). Em `src/domain/valores/`: `calendario.ts` ganhou `diaJuliano` e `camposDoDiaJuliano` (Fliegel e Van Flandern, só inteiros); `DataDeNegocio` ganhou `somarMeses` (limitado ao último dia do mês), `diasAte`, `diaDaSemana` (`DIAS_DA_SEMANA`) e o `somarDias` passou a usar o dia juliano (sem laço dia a dia); `Dinheiro` ganhou `aplicarProRata(percentual, dias, diasDoPeriodo)` (uma rodada meio-para-par). Diferenças da tabela acima: `calcular` recebe o pagamento (`principal`, `data`, `saldoAntes`) e não só a data, por causa do desconto só no pagamento integral e da base no principal quitado (D50 c'); o guard é a constante `semBaixasGuard`, não uma classe; a linha digitável segue o padrão FEBRABAN (o leitor de boletos citado não foi encontrado) e não lê o código de barras de 44 dígitos (P-33); entraram os leitores, os DVs, o fator, o intervalo e `situacaoApos`. `titulos` e `parcelas` entram em `TABELAS_COM_ESTADO` na S4.2. Decisão: D50; máquinas e erros: `docs/02` §8 e §13; pendências: `docs/03` S4.1.

**Como ficou (S4.2).** Só banco e transições, sem rota e sem contrato. Migration `20261217014252_titulos` (06): tabelas `titulos`, `parcelas` e `titulo_rateios` (CHECKs que espelham `STATUS_DO_TITULO`, `STATUS_DA_PARCELA`, `MAXIMO_DE_PARCELAS`, a forma canônica da `LinhaDigitavel`, a `RegraDeEncargos` e `situacaoApos`; único parcial `titulos_linha_digitavel_uk` da RN-07a; `parcelas_duplicidade_ix` da RN-07b sem `pessoa_id`; `parcelas_vencimento_ix`; `titulo_rateios_destino_uk` com `NULLS NOT DISTINCT`; FKs compostas para pessoa, título, categoria, centro e conta prevista; `criado_por` com FK simples para `usuarios`; RLS em que o admin só lê; GRANT sem DELETE e UPDATE por coluna). Migration complementar `20261217021007_titulos_protecoes` (D51): função `titulo_aceita_edicao`, gatilhos `titulos_proteger`, `parcelas_proteger` e `titulo_rateios_proteger` (42501), política `gravar` de `titulos` com `criado_por = app_usuario() OR app_sistema()`, `parcelas_numero_uk` trocado pela exclusion constraint adiável `parcelas_numero_ativo_ex` (+ `parcelas_titulo_ix`) e DELETE restrito do rateio (política `apagar` + GRANT). Models `Titulo`, `Parcela` e `TituloRateio` no `schema.prisma`. `TABELAS_COM_ESTADO` (`src/infra/transicoes/tabelas-com-estado.ts`): `titulos` com `aprovado_em` e `cancelado_motivo`, `parcelas` com `valor_baixado`. Testes de banco em `src/infra/db/__tests__/titulos.int.test.ts` (cenário `cenario-de-titulos.ts`; o `comoApp` de `cenario-de-cadastros.ts` ganhou `usuarioId`) e do executor contra as tabelas reais em `src/infra/transicoes/__tests__/transicoes-de-titulos.int.test.ts` (atende a "Nota para a P11" da P04). Diferenças do previsto: `titulo_anexos` e `notas_fiscais` saíram da migration 06 e entram com a S4.8 (`AnexosRepository` e `NotasFiscaisRepository` também); `recorrencia_id` e `operacao_intragrupo_id` entram nas migrations 10 (S8.2) e 11 (S9.1); a soma das parcelas e do rateio e a coerência entre o status do título e o das parcelas ficam no service (mesma transação). Decisão: D51; tabelas: `docs/02` §4.2; RLS e gatilhos: `docs/02` §5.9; pendências: `docs/03` S4.2.

**Como ficou (S4.3).** Primeira rota dos títulos, `POST /titulos` (`titulos.criar`), sem migration e sem variável nova. Domínio puro em `src/domain/titulos/`: `titulo-novo.ts` (`montarTituloNovo`: parcelamento pelo mapa `MONTADORES_DO_PARCELAMENTO`, `partes_iguais` e `manual`; rateio pelo mapa `MONTADORES_DO_RATEIO` sobre o total; `RegraDeEncargos.de` uma vez e `conferir` em cada parcela, com `detalhes.parcela`; `TIPOS_DO_TITULO`), `coerencia-da-linha.ts` (`divergenciasDaLinha` e `exigirLinhaCoerente`, D52 d), `acoes-do-titulo.ts` (`ACOES_DO_TITULO_NO_PAINEL`, `acoesDoTitulo`) e `modoDoRateio` em `rateio.ts`. Módulo `src/modules/titulos/`: `titulos.routes.ts` (`rotasTitulos`, com `MiddlewaresTitulos` = `MiddlewaresDeCadastro` + `limitarEscritaDeTitulos`), `TitulosController`, `TitulosService` (só `criar`), `DuplicidadeDeTituloService` (`conferirLinha` da RN-07a e `possiveis` da RN-07b, até 20 + `haMais`), `conflitos-do-titulo.ts` (`traduzindoConflitosDoTitulo`: 23505 de `titulos_linha_digitavel_uk` → 409), `retratos-do-titulo.ts` (auditoria), regras `PessoaAtivaRegra`, `CategoriasAnaliticasAtivasRegra`, `CentrosDeCustoAtivosRegra` e `ContaPrevistaAtivaRegra` sobre `ContextoDasReferencias` (num `ConjuntoDeRegras`, na ordem das travas), `TitulosRepository` (`inserir`, `obterCompleto`, `linhaEmUso`), `ParcelasRepository` (`inserirLote`, `possiveisDuplicidades`), `RateiosRepository` (`inserirLote`), `ReferenciasDoTituloRepository` (`travarPessoa`, `categorias`, `centros`, `conta`), `idsEmOrdem` (UUIDv7 ordenados para casar com as linhas), `TituloMapper` (`paraDto`, `existentesParaDetalhes`), validators `CriarTituloValidator` e `campos-do-titulo.ts` (uniões `z.discriminatedUnion('modo', ...)`, que saem como `oneOf` no contrato), `openapi/titulos.openapi.ts` (`ROTAS_TITULOS`) e `openapi/titulos.respostas.ts` (`TituloSchema`). Composição em `src/composicao/titulos.ts` (`montarTitulos`), `container.ts` (`controllers.titulos`), `app.ts` e `src/openapi/contrato.ts`. Diferenças do previsto: as regras `LinhaDigitavelUnica` e `PossivelDuplicidade` viraram o `DuplicidadeDeTituloService` (as duas leem o banco na transação e uma devolve as existentes para a auditoria); `ContaAtiva` virou `ContaPrevistaAtivaRegra` e entrou `CentrosDeCustoAtivosRegra` (D49 d); `ParcelasController` fica para a S4.4/S4.6; entrou o limitador `limitarEscritaDeTitulos` (`src/middlewares/rate-limit.ts`, 30 por minuto por usuário na empresa ativa; achado M1 da segurança); o fuso da empresa passou a um leitor comum, `FusoDaEmpresaRepository` (`src/modules/organizacoes/repositories/fuso-da-empresa.repository.ts`), que o `ContasService` também usa no lugar de `ContasRepository.fusoDaEmpresa`. Decisão: D52; rota: `docs/02` §17 (Títulos); auditoria: §9; erros: §13; pendências: `docs/03` S4.3.

**Como ficou (S4.4).** Leitura dos títulos: `GET /titulos` (`titulos.listar`), `GET /titulos/totais` (`titulos.totais`), `GET /titulos/:id` (`titulos.obter`) e `GET /parcelas` (`parcelas.listar`), todas com `titulos.ver`. Migration só de índice `20261218125953_parcelas_agenda` (`parcelas_agenda_ix (organizacao_id, vencimento, id)`); sem variável e sem dependência nova. Domínio: `src/domain/titulos/janela-da-agenda.ts` (`JANELAS_DA_AGENDA`, `fimDaSemana(hoje)` e o mapa `LIMITES_DAS_JANELAS`, janela → `{ vencimentoMinimo?, vencimentoAntesDe?, previstaAte? }`, sem `switch`); `TIPOS_DO_TITULO`/`TipoDoTitulo` passaram de `titulo-novo.ts` para `titulo.maquina.ts` (sem reexportar). Compartilhado: `CursorTipado<P>` (`src/shared/http/cursor-tipado.ts`; esquema Zod da posição no construtor, `codificar`/`decodificar` → 400 `cursor_invalido`) e `literalDoLike` (`src/shared/sql/literal-do-like.ts`), agora usado também por `PessoasRepository` e `OrganizacoesDaPlataformaRepository`, sem mudar o comportamento. Módulo `src/modules/titulos/`: validators `filtros-dos-titulos.ts` (`CamposDoFiltroDeTitulos`, `SITUACOES_DO_TITULO` + `STATUS_DA_SITUACAO_DO_TITULO`, `exigirOrdem`, `ordemDosPeriodos`), `ListarTitulosValidator`, `TotaisDosTitulosValidator`, `ListarParcelasValidator` (`SITUACOES_DA_PARCELA` + `STATUS_DA_SITUACAO_DA_PARCELA`, D53 j) e `IdDoTituloValidator`; repositórios `filtros-dos-titulos.sql.ts` (`filtrosDosTitulos`, o fragmento único da lista e dos totais), `ListagemDeTitulosRepository` (`listar`, com `LATERAL` por título da página, sem N+1; `totais`, `GROUP BY tipo` com somas em centavos `numeric(38,0)` → `BigInt`) e `AgendaDeParcelasRepository` (`listar`, cursor `(vencimento, id)`); `TitulosRepository.obterCompleto` reaproveitado no detalhe; serviços `ConsultaDeTitulosService` (`listar`, `totais`, `obter`) e `ParcelasService` (`listar`); mappers `ResumoDoTituloMapper` (`paraDto` e `totaisParaDto`) e `ParcelaMapper` (`paraDto(parcela, hoje)`); `TitulosController` ganhou `listar`, `totais` e `obter` e entrou o `ParcelasController`; rotas em `titulos.routes.ts` (`/totais` antes de `/:id`) e `parcelas.routes.ts` (`rotasParcelas`); contrato em `titulos.openapi.ts` (+3), `parcelas.openapi.ts` (`ROTAS_PARCELAS`) e `titulos.respostas.ts` (`ResumoDoTituloSchema`, `TotaisDosTitulosSchema` com padrão de soma sem limite de dígitos, `ParcelaDaAgendaSchema`). Composição: `montarTitulos` e `montarParcelas` (`src/composicao/titulos.ts`), `container.ts` (`controllers.parcelas`), `App.rotasDeTitulos` (`src/app.ts`) e `src/openapi/contrato.ts`. Diferenças do previsto: o cursor tipado ficou num arquivo próprio (`cursor-tipado.ts`), sem mexer no `Cursor` estático; as janelas são o mapa `LIMITES_DAS_JANELAS`; os totais saem do `ResumoDoTituloMapper` (não há mapper próprio); `literalDoLike` virou comum no 3º uso; a leitura ficou no `ConsultaDeTitulosService`, separado do `TitulosService` (escrita, sem mudança); `ParcelasController`, `ParcelasService` e `parcelas.routes.ts` nasceram aqui só com `listar` (o `agendar` e o `travarParaBaixa` entram na S4.6 e na S6). Decisão: D53; rotas: `docs/02` §17 (Títulos); índice: §4.2; cursor: §7; pendências: `docs/03` S4.4.

**Como ficou (S4.5).** `PATCH /titulos/:id` (`titulos.editar`, com `titulos.editar` e `titulos.ver`). Migration 06d `20261218153015_titulos_campos_protegidos` (só `CREATE OR REPLACE` de `titulos_proteger` e `parcelas_proteger`); sem variável e sem dependência nova. Domínio puro em `src/domain/titulos/`: `edicao-do-titulo.ts` (`planejarEdicao(atual, pedido)` → `PlanoDeEdicao` ou `null` sem mudança; parcelas pelo mapa `PLANEJADORES_DAS_PARCELAS`, rateio gravado sobre o total novo pelo mapa `RATEIO_SOBRE_O_TOTAL`, `encargosAtuais`, `rateioDoTotal`, `MAXIMO_DE_PARCELAS_DO_TITULO = 1000`), `montadores-do-titulo.ts` (`montarParcelamento`, `montarRateio`, `regraDosEncargos` e `conferirNaParcela`, extraídos de `titulo-novo.ts` e usados pela criação e pela edição), `statusAceitaEdicao` em `acoes-do-titulo.ts`, `LinhaDigitavel.digitosDe` e `id?` em `ParcelaInformada` e `ParcelaPrevista`. Transições: `ExecutorDeTransicao.executarEmLote` (4 comandos SQL por lote), `EstadoRepository.lerStatusEmLote` e `mudarStatusEmLote`, `Auditor.registrarLote`, `OutboxPublisher.publicarLote`; `mensagemDaRecusa` em `src/infra/sqlstate/recusa-de-permissao.ts`. Módulo `src/modules/titulos/`: `EdicaoDeTituloService` (`services/edicao-de-titulo.service.ts`), `confirmacao-de-duplicidade.ts` (compartilhado com a criação), `referencias-da-edicao.ts` (`contextoDaEdicao`: só os ids novos), `conflitos-do-titulo.ts` (`gravandoSemCorrida` e a lista `RECUSAS_POR_CORRIDA`), `retratos-do-titulo.ts` (`retratoDaEdicao`, mapa `GRUPOS_DA_EDICAO`); `ContextoDasReferencias` ganhou `conferirPessoaAtiva`; `TitulosRepository` ganhou `travar` e `atualizar`, `ParcelasRepository` ganhou `travarDoTitulo`, `atualizarLote` e `conferirNumeroUnico` (e `excetoTituloId` na RN-07b), `RateiosRepository` ganhou `apagarDoTitulo`; `EditarTituloValidator` e os campos comuns em `campos-do-titulo.ts` (`ParcelamentoDaEdicaoSchema`); `TitulosController` recebe `ServicosDeTitulos` (criação, consulta, edição) e ganhou `editar`. Compartilhado: `UuidSchema` normaliza para minúsculas. Composição: `montarExecutorDeTransicao` (`src/composicao/transicoes.ts`, primeiro uso em produção) e `montarTitulos` (`src/composicao/titulos.ts`). Diferenças do previsto: a edição é um service próprio, e não um método do `TitulosService`; as parcelas que saem são canceladas em lote, e não uma a uma; entrou o teto de 1.000 parcelas por título; o `42501` só vira 409 para os textos da lista fechada (RLS e GRANT sobem como erro interno). Decisão: D54; rota: `docs/02` §17 (Títulos); gatilhos: §5.9; executor: §8; auditoria: §9; erros: §13; pendências: `docs/03` S4.5 e P-34 a P-36.

**Como ficou (S4.6).** `PATCH /parcelas/:id/agendamento` (`parcelas.agendar`, com `titulos.editar` e `titulos.ver`). Migration 06e `20261218204342_parcelas_data_programada` (só o índice parcial `parcelas_data_programada_ix`); sem variável, sem dependência nova e sem evento de outbox. Domínio puro em `src/domain/titulos/`: `acoes-da-parcela.ts` (`parcelaAceitaAgendamento`, `acoesDaParcela`, `ACOES_DA_PARCELA_NO_PAINEL = ['agendar']`), `agendamento-da-parcela.ts` (`planejarAgendamento(atual, pedido, hoje)` → `PlanoDeAgendamento` com `dataMudou`/`contaMudou`, ou `null` sem mudança; 422 `data_programada_invalida`) e `janela-da-agenda.ts` reescrito pela D55 h (`LimitesDaJanela` com `pendenteDesde` no lugar de `vencimentoMinimo`; `caiNaJanela` como espelho do SQL). Módulo `src/modules/titulos/`: `AgendamentoDeParcelaService` (`services/agendamento-de-parcela.service.ts`; travas título → parcela → conta, `gravandoSemCorrida`, auditoria `parcela.agendar`), `AgendarParcelaValidator` e `IdDaParcelaValidator`; `TitulosRepository` ganhou `travarDaParcela` e `subirVersao`; `ParcelasRepository` ganhou `travarUma` e `agendar`; `AgendaDeParcelasRepository` ganhou `obter` (o mesmo SELECT da lista, `selecionarDa`) e o filtro das janelas reescrito em dois intervalos (`pendenteAtePrevista`, com os status em literal fixo `SO_PARCELAS_QUE_DEVEM`); `ContaPrevistaAtivaRegra` passou a receber `ContextoDaConta` (base de `ContextoDasReferencias`), para servir sozinha ao agendamento; `ParcelaMapper.paraDto` recebe o ator e devolve `acoesPermitidas`; `ParcelasController` recebe os dois serviços (consulta e agendamento) e ganhou `agendar`; `rotasParcelas` usa `MiddlewaresTitulos` (limite de escritas compartilhado com os títulos). Composição: `montarParcelas` e `montarAgendamento` (`src/composicao/titulos.ts`). Diferenças do previsto: o agendamento é um service próprio, e não um método do `ParcelasService`; a regra da conta é a `ContaPrevistaAtivaRegra` dos títulos (não há `ContaAtiva` separada); entrou um índice que o desenho não previa. Decisão: D55; rota: `docs/02` §17 (Títulos); índice: §4.2; auditoria: §9; erros: §13; pendências: `docs/03` S4.6 e P-37 a P-39.

**Como ficou (S4.7).** `POST /titulos/:id/cancelar` (`titulos.cancelar`, com `titulos.cancelar` e `titulos.ver`). Migration 06g `20261219141534_titulos_cancelamento` (funções e gatilhos próprios `titulos_cancelar_sem_baixa` e `titulos_cancelado_sem_parcela_viva`, este adiável em `titulos` e em `parcelas`; `titulos_proteger` não foi recriada); sem variável e sem dependência nova. Sem domínio novo: usa `maquinaDoTitulo` (`cancelar` com o `semBaixasGuard`) e `maquinaDaParcela` (`cancelar`). Módulo `src/modules/titulos/`: `CancelamentoDeTituloService` (`services/cancelamento-de-titulo.service.ts`; travas título `FOR NO KEY UPDATE` → `versao` → parcelas não canceladas `FOR UPDATE` por id, com `TitulosRepository.travar` e `ParcelasRepository.travarDoTitulo` da S4.5; `executar` no título com `cancelado_motivo` e `executarEmLote` nas parcelas; relê com `obterCompleto` e devolve o `TituloDto`), `CancelarTituloValidator` (`validators/cancelar-titulo.validator.ts`, `{ versao, justificativa }` strict); `TitulosController` ganhou `cancelar` e `ServicosDeTitulos.cancelamento`; `rotasTitulos` passou a montar as escritas com `comLeitura(permissao)` (a mesma cadeia da edição). Compartilhado (`src/shared/validators/`): `justificativa.ts` ganhou `apararJustificativa`, `contarCaracteres` (code points), `semControleNaJustificativa` e `cabeNoTetoDaJustificativa`; o `JustificativaSchema` (`schemas-comuns.ts`) recusa controle e U+2028/U+2029, confere os 500 no texto como fica gravado (com um teto bruto de 4 × 500 antes de normalizar) e publica `maxLength` e `pattern` no contrato, o que muda as 7 rotas com justificativa ou motivo. Composição: `montarTitulos` (`src/composicao/titulos.ts`) usa um executor só para a edição e o cancelamento. Diferenças do previsto: o cancelamento é um service próprio, e não um método do `TitulosService`; a guarda da RN-05 no banco é um gatilho novo, e não um trecho a mais em `titulos_proteger`; a integração com a S5 (cancelar a solicitação pendente) ficou marcada no service. Decisão: D57 (e o ajuste da D20); rota: `docs/02` §17 (Títulos); gatilhos: §5.9; máquina: §8; auditoria: §9; erros: §13; pendências: `docs/03` S4.7.

**Como ficou (S4.8).** `POST /titulos/:id/anexos` (`titulos.anexar`), `DELETE /titulos/:id/anexos/:anexoId` (`titulos.desvincularAnexo`), ambos com `titulos.editar` e `titulos.ver`, e `PUT /titulos/:id/nota-fiscal` (`titulos.registrarNotaFiscal`, `x-modulo: fiscal`, com `exigirModulo('fiscal')`, `fiscal.registrar` e `titulos.ver`). Migration 06h `20261219183838_titulos_anexos` (tabelas `titulo_anexos` e `notas_fiscais`, RLS, GRANTs, funções e gatilhos `titulo_esta_cancelado`, `titulo_anexos_proteger` e `notas_fiscais_proteger`); sem variável e sem dependência nova. Domínio puro em `src/domain/titulos/`: `anexos-do-titulo.ts` (`TIPOS_DE_ANEXO`, `ehTipoDeAnexo`, `MAXIMO_DE_ANEXOS_DO_TITULO = 50`, `exigirEspacoParaAnexo`), `nota-fiscal.ts` (`NotaFiscal`, `FORMATOS_DA_NOTA`, `planejarNota(atual, pedido, hoje)` → `PlanoDaNota` com os `arquivosNovos`, ou `null` sem mudança; 422 `nota_fiscal_data_invalida`) e `acoes-do-titulo.ts` (`aceitaDocumentos`; `ACOES_DO_TITULO_NO_PAINEL` ganhou `anexar` e `registrar_nota_fiscal`; os critérios fora da máquina viraram o mapa `FORA_DA_MAQUINA`). Módulo `src/modules/titulos/`: `TransacaoDeDocumentos` (`services/documentos-do-titulo.ts`; `comTenant` → `TitulosRepository.travar` → 404/422 `titulo_cancelado` → hoje da empresa → a escrita → `obterCompleto` e `TituloMapper`), `AnexosDoTituloService` (`services/anexos-do-titulo.service.ts`; anexar e desvincular, auditoria `titulo.anexar`/`titulo.desvincular_anexo`), `NotaFiscalDoTituloService` (`services/nota-fiscal-do-titulo.service.ts`; versão da nota, `planejarNota`, arquivos que mudaram, INSERT ou UPDATE, auditoria `titulo.registrar_nota_fiscal`), `retratos-dos-documentos.ts`; `AnexosRepository` (`ativoDoArquivo`, `contarAtivos`, `inserir`, `travarAtivo`, `desvincular`) e `NotasFiscaisRepository` (`travar`, `inserir`, `corrigir` com `versao` lida), com as linhas e os tipos comuns em `repositories/documentos-do-titulo.ts` (`DadosDoAnexo`, `DadosDaNotaFiscal`, `LinhaDoAnexo`, `LinhaDaNota`, `COLUNAS_DA_NOTA`); `TitulosRepository.obterCompleto` lê também os anexos ativos (JOIN em `arquivos`, projeção de leitura, sem N+1; precedente `FusoDaEmpresaRepository`) e a nota; `TituloMapper` monta `anexos[]` e `notaFiscal`; validators `AnexarArquivoValidator`, `IdDoAnexoValidator` e `RegistrarNotaFiscalValidator` (link pelo `SEM_CONTROLE` agora exportado de `schemas-comuns.ts`); `CONFLITO_POR_RESTRICAO` (`services/conflitos-do-titulo.ts`) ganhou `titulo_anexos_ativo_uk` → `anexo_ja_vinculado` e `notas_fiscais_titulo_uk` → `estado_alterado`; contrato em `openapi/documentos-do-titulo.openapi.ts` (`ROTAS_DOCUMENTOS_DO_TITULO`) e `AnexoDoTituloSchema`/`NotaFiscalDoTituloSchema` em `titulos.respostas.ts`; `TitulosController` ganhou `anexar`, `desvincularAnexo` e `registrarNotaFiscal`; `rotasTitulos` recebe `exigirModulo` em `MiddlewaresTitulos`. Fronteira com arquivos: `ArquivosService.exigirParaVinculo(tx, { id, organizacaoId, categoria, formato? })` (empresa, confirmação, categoria e mime, na transação de quem liga) e `arquivoParaDto` exportado do `ArquivoMapper`. Composição: `montarServicoDeArquivos` (`src/composicao/arquivos.ts`) monta o `ArquivosService` uma vez no `src/container.ts`, compartilhado por `montarArquivos(servico)` e `montarTitulos(base, arquivos)`, que monta os documentos em `montarDocumentos` (`src/composicao/titulos.ts`). Diferenças do previsto: anexos e nota são services próprios, e não métodos do `TitulosService`; não há módulo `notas-fiscais` (D58 a); a operação do desvínculo é `titulos.desvincularAnexo` (o previsto listava só `titulos.anexar`). Decisão: D58; rotas: `docs/02` §17 (Títulos); tabelas: §4.2; RLS e gatilhos: §5.9; auditoria: §9; erros: §13; pendências: `docs/03` S4.8, P-40 e P-41.

**Como ficou (S4.9).** `POST /titulos/ler-linha-digitavel` (`titulos.lerLinhaDigitavel`, `titulos.ver`, `x-modulo: contas_a_pagar`), sem migration, sem variável e sem dependência nova. Domínio em `src/domain/titulos/`: `codigo-de-barras.ts` (`linhaDoCodigoDeBarras`: 44 dígitos → linha de 47 pelo `linhaBancaria` ou de 48 pelo `linhaDeArrecadacao`, escolhidos pelo 1º dígito no mapa `CONVERSORES`; texto que não é código volta como está), `identificadores-de-arrecadacao.ts` (`IDENTIFICADORES_DE_ARRECADACAO` e `POSICAO_DO_IDENTIFICADOR`, extraídos do `leitor-de-arrecadacao.ts` para o leitor e o conversor usarem a mesma tabela) e `LinhaDigitavel.digitosDe`, que passou a converter o código de barras (por isso a criação, a edição e a leitura aceitam os 44 sem mudar os services delas). Módulo `src/modules/titulos/`: `LeituraDeLinhaService` (`services/leitura-de-linha.service.ts`; uma transação `comTenant`: "hoje" pelo `FusoDaEmpresaRepository` → `LinhaDigitavel.ler` → `TitulosRepository.comALinha` → mapper; sem trava, sem auditoria), `TitulosRepository.comALinha(tx, organizacaoId, digitos)` (o título não cancelado da empresa com a linha, `ResumoDaLinha`, ou `null`; mesma condição de `linhaEmUso`), `LerLinhaDigitavelValidator` (`validators/ler-linha-digitavel.validator.ts`; `LinhaDigitavelSchema` com `FORMATOS_DA_LINHA`, novo em `campos-do-titulo.ts`), `leituraDeLinhaParaDto` (`mappers/leitura-de-linha.mapper.ts`; `LeituraDeLinhaDto` e `TituloComALinhaDto`), `LeituraDeLinhaSchema` em `openapi/titulos.respostas.ts`, `LER_LINHA` em `openapi/titulos.openapi.ts` (`semIdempotencia` com o motivo) e `TitulosController.lerLinhaDigitavel`. Rota em `rotasTitulos` com a cadeia das leituras (`...leitura`), registrada antes de `POST /`; composição em `montarTitulos` (`src/composicao/titulos.ts`, serviço `leitura`). `titulos.lerLinhaDigitavel` entrou em `MUTACOES_SEM_IDEMPOTENCIA` (`src/openapi/__tests__/contrato.test.ts`). Diferenças do previsto: a resposta não traz o nome do banco (P-42) nem o segmento da arrecadação (P-43); a linha já usada volta em `tituloExistente` com 200, e não como erro. Decisão: D59; rotas: `docs/02` §17 (Títulos); erros: §13; pendências: `docs/03` S4.9, P-42 e P-43.

**Contrato:** tag `Títulos` — `titulos.criar`, `titulos.listar`, `titulos.obter`, `titulos.editar`, `titulos.cancelar`, `titulos.anexar`, `titulos.desvincularAnexo`, `titulos.registrarNotaFiscal`, `titulos.lerLinhaDigitavel`, `parcelas.listar`, `parcelas.agendar`. Erros `linha_digitavel_duplicada`, `possivel_duplicidade`, `rateio_nao_fecha`, `titulo_com_baixas`, `titulo_nao_editavel`, `parcela_inexistente`, `titulo_com_parcelas_demais`, `parcela_nao_agendavel`, `data_programada_invalida`, `estado_alterado`, `transicao_invalida`, `justificativa_obrigatoria`, `titulo_cancelado`, `anexo_ja_vinculado`, `titulo_com_anexos_demais`, `arquivo_inexistente`, `arquivo_nao_confirmado`, `arquivo_de_outra_categoria`, `arquivo_de_outro_formato`, `nota_fiscal_data_invalida`.
**Testes:** critérios de pagar/receber sem baixa; RN-07a pelo banco; RN-07b com e sem confirmação; corrida na edição (409).

**Depois da S6.2b.** O banco também confere título × parcelas × rateio × livro; peças na P13, "Como ficou (S6.2b)".

**Como ficou (S6.F6).** Justificativa no desconto dado na edição (D94), sem rota nem migration. Domínio: `descontoCriadoOuAumentado` (`src/domain/titulos/desconto-na-edicao.ts`). `justificativaDaEdicao` saiu do `EdicaoDeTituloService` para `services/justificativa-da-edicao.ts`, que junta os dois motivos (campo sensível de aprovado e desconto a receber). `exigirJustificativa` (`src/shared/validators/justificativa.ts`) não conta caracteres que parecem vazios. Regra: `docs/02` §17.

**Como ficou (S6.F7).** Justificativa ao reduzir o valor na edição de título a receber (D96), sem rota nem migration. Domínio: `valorReduzido` (`src/domain/titulos/reducao-na-edicao.ts`). `justificativaDaEdicao` junta os motivos numa lista (`detalhes.motivos`), no lugar do `motivo` único da S6.F6. Regra: `docs/02` §17.

### P12 — Aprovações

| Camada | Classes |
| --- | --- |
| Domínio (S5.1, pronto) | `MotorDeAprovacao` (`regraPara`, `aprovar`, `rejeitar`, `podeDecidir`), `SelecaoDeRegra`, `OrdemDeRestritividade` (interface) e `OrdemPorExigencia` (D61 b), critérios `TipoCriterio`, `ValorCriterio` e `DestinoCriterio` (categoria e centro juntos, na mesma linha do rateio), `montarRegra`, `montarNiveis`, `Nivel`, `nivelBloqueado` com `CasamentoDeVagas`, `maquinaDaSolicitacaoDeAprovacao`, guards `AprovadorNaoECriadorGuard`, `AprovadorNaoEEditorGuard`, `AprovadorDoNivelGuard` e `AprovadorAindaNaoDecidiuGuard` (RN-08, D61 d; o motor recusa com 403) |
| `aprovacoes` | `RegrasDeAprovacaoController`, `CentralDeAprovacoesController`; `RegrasDeAprovacaoService`, `SolicitacoesService` (`abrir(tx, titulo, motivo)`, `cancelar`, `substituir`, `dispensar` — chamados pelo `TitulosService`), `DecisoesService` (aprovar e rejeitar, pronto na S5.5b), `DecisoesEmLoteService` (pronto na S5.5d), os dois com `ProcessoDaDecisao`, `CentralDeAprovacoesService` (pendentes e histórico, pronto na S5.5c); repositories de regras, níveis, solicitações, decisões, `TituloEmAprovacaoRepository` e `CentralDeAprovacoesRepository`; `SolicitacaoDeAprovacaoMapper` e `HistoricoDeAprovacaoMapper` |
| Integração com P11 | `TitulosService` passa a chamar `SolicitacoesService` ao criar (RN-09), ao editar campo sensível (RN-10, D60 a, c; entrar ou sair de regra, D60 d) (criar na S5.4a e editar na S5.4b, prontos); ao cancelar, já ligado no `CancelamentoDeTituloService` (S5.2); ao reaplicar, `ReaplicacaoDaAprovacaoService` (S5.5d); ao reenviar, `ReenvioDaAprovacaoService` (S5.7) |
| Job | `LembrarAprovacoes` (S5.6e, pronto: diário às 08h, resumo só por e-mail; D66 b) e a tarefa `EnviarLembrete`. Avisos no painel: S5.6b (`AvisarRegraMudou`, pronto), S5.6c (`AvisarAprovacoes`, pronto) e S5.6d (`AvisoDeDesfecho`, pronto; nasceu como `AvisoAoCriador`), sobre a base da S5.6a (P09) |

**Banco — migrations 07 `aprovacoes` e 07b `aprovacoes_protecoes`** (S5.2) **e 07c `aprovacoes_edicao_sensivel`** (S5.4b, `20261222100113_aprovacoes_edicao_sensivel`) **e 07d `aprovacoes_editores_sensiveis`** (S5.5a, `20261222132306_aprovacoes_editores_sensiveis`: `titulos.editores_sensiveis` no lugar de `edicao_sensivel_por`): `20261222021706_aprovacoes` (tabelas, `titulos.edicao_sensivel_por`, CHECKs, únicos, RLS e GRANT) e `20261222021856_aprovacoes_protecoes` (gatilhos). `docs/02` §4.2 e §5.10.
**Contrato:** tag `Aprovações` — `aprovacoes.regras.*`, `aprovacoes.listarPendentes`, `aprovacoes.aprovar`, `aprovacoes.rejeitar`, `aprovacoes.aprovarEmLote`, `titulos.historicoDeAprovacao`, `titulos.reenviarAprovacao`. Mais a rota de reaplicar a regra ao título (D61 g; S5.5d): `titulos.reaplicarAprovacao`, tag `Títulos`. Erros `aprovador_e_criador`, `aprovador_e_editor`, `aprovador_fora_do_nivel`, `aprovador_ja_decidiu`, `regra_de_aprovacao_invalida`, `aprovador_inexistente`, `regras_de_aprovacao_demais`, `justificativa_obrigatoria`, `lote_recusado`, `sem_regra_aplicavel`, `aprovacoes_desligadas`.
**Testes:** critérios "Aprovações".

**Como ficou (S5.1).** Só domínio puro em `src/domain/aprovacoes/`, sem migration, rota nem composição. `regra-de-aprovacao.ts` (`montarRegra`), `montar-niveis.ts`, `nivel.ts` e `regra-invalida.ts` montam a regra válida (422 `regra_de_aprovacao_invalida` com `detalhes.motivo`). `selecao-de-regra.ts` aplica os critérios de `criterios/` (lista `CRITERIOS_DA_REGRA` em `criterios-da-regra.ts`; condição nova = classe nova e uma linha na lista) e ordena com `ordem-por-exigencia.ts`. `motor-de-aprovacao.ts` confere os guards de `guards/` (lista `GUARDS_DA_DECISAO` em `guards-da-decisao.ts`, na ordem em que recusam) e devolve o passo: ação da máquina, nível decidido e nível atual a gravar. Lança `Error` (500) se o nível atual não existe no retrato ou se um nível anterior não foi cumprido (dado corrompido). `nivel-bloqueado.ts` devolve o menor nível que as pessoas disponíveis não conseguem cumprir junto com os anteriores, ou `null` (`casamento-de-vagas.ts` casa pessoas e vagas, uma vaga por pessoa). `solicitacao-em-decisao.ts` e `titulo-para-aprovacao.ts` são o que o service precisa montar (categoria e centro com os ancestrais). Na máquina do título entrou `dispensar_aprovacao`.

**Como ficou (S5.2).** Banco (acima) e o gancho do cancelamento, sem rota. Módulo `src/modules/aprovacoes/` nasce com `SolicitacoesRepository` (`travarPendente`: a pendente do título, `FOR NO KEY UPDATE`) e `SolicitacoesService` (`cancelar(tx, { tituloId, ator, requisicao })`: encerra a pendente pelo `ExecutorDeTransicao`, origem `sistema`; sem pendente, não faz nada). O `CancelamentoDeTituloService` chama o gancho por último (título → parcelas → solicitação). Composição: `montarSolicitacoes(executor)` em `src/composicao/aprovacoes.ts`, usada por `montarTitulos`. `solicitacoes_aprovacao` entrou em `TABELAS_COM_ESTADO` com `nivel_atual`. Modelos do Prisma: `RegraAprovacao`, `RegraNivel`, `SolicitacaoAprovacao` e `AprovacaoDecisao`.

**Como ficou (S5.3).** As quatro rotas `/aprovacoes/regras` (`aprovacoes.regras.listar`, `.obter`, `.criar`, `.alterar`; `docs/02` §17), sem migration. Em `src/modules/aprovacoes/`: `rotasRegrasDeAprovacao`, `RegrasDeAprovacaoController`, `RegrasDeAprovacaoService` (teto, versão, gravação e auditoria), `ReferenciasDasRegrasService` com `exigirReferencias` (categorias, centros e pessoas da empresa, em até três consultas para a lista inteira), `RegrasDeAprovacaoRepository` (regra **e** níveis: não há repository de níveis; `travar` trava a regra e lê em outro comando), `DestinosDaRegraRepository` (nomes de categorias e centros), `RegraDeAprovacaoMapper` e, em `proposta-da-regra.ts`, as funções puras `regraNova`, `regraAlterada`, `camposMudados` e `retratoDaRegra` (o da auditoria, não o da solicitação). Validators com os campos comuns em `campos-da-regra.ts`. No domínio, `avisosDaRegra` (`avisos-da-regra.ts`) usa `nivelBloqueado`, que passou a aceitar `criadorId: null` (ainda não há título). No módulo `equipe`, `VinculosDaEmpresaService.comPermissao(tx, ator, permissao)` diz quem tem vínculo e se a permissão vale para a pessoa hoje; exige `Ator`, que o worker não tem: para ele, `naEmpresa` (S5.6c). `limitarEscritaDeRegras` em `src/middlewares/rate-limit.ts`. Composição: `montarRegrasDeAprovacao(base)` em `src/composicao/aprovacoes.ts` e `montarVinculosDaEmpresa()` em `src/composicao/equipe.ts`.

**Como ficou (S5.4a).** Título a pagar que cai em regra nasce `aguardando_aprovacao`, sem migration nem rota nova. Em `src/modules/aprovacoes/`: `AlcadaService.regraPara(tx, { organizacaoId, titulo, emAprovacao })` devolve a regra travada ou `null` (desde a S5.4b, com a situação; peças: `TravaDoModuloRepository`, `ModulosDaEmpresaService.contratadosNa`, `RegrasDeAprovacaoRepository.travarAtivas`, `AncestraisDosDestinosRepository` e o `MotorDeAprovacao`); `SolicitacoesService.abrir` e `conferirCoerencia`; `retratoDaSolicitacao` e `retratoDosNiveis` em `retrato-da-solicitacao.ts` (o segundo também serve à auditoria da regra). Em `src/modules/titulos/`: o `TitulosService` pergunta a alçada depois da RN-07 e abre a solicitação depois do rateio; `TitulosRepository.obterCompleto` lê a última solicitação (`aprovacao-do-titulo.ts`) e o mapper devolve `aprovacao`. No domínio: `situacaoDaAprovacao` (quando a aprovação ainda vale) e `exigirLiberadoParaBaixa` (422 `aprovacao_pendente`, ainda sem uso, para a S6). Composição: `montarAlcada(base)` em `src/composicao/aprovacoes.ts`, usada por `montarTitulos`. **Direção:** `titulos` → `aprovacoes` → `organizacoes` e `equipe`, nunca o contrário (D64 h).

**Como ficou (S5.4b).** O `PATCH /titulos/:id` passa pela alçada; sem rota nova, com a migration 07c `20261222100113_aprovacoes_edicao_sensivel` (só funções e gatilhos). Domínio puro em `src/domain/titulos/`: `camposSensiveisAlterados` (`campos-sensiveis.ts`, um predicado por campo) e `efeitoDaEdicaoSensivel` (`efeito-da-edicao.ts`, tabela por status); o `PlanoDeEdicao` ganhou `mudouValor`, `mudouVencimento` e `encargosMudaram`. Em `src/modules/titulos/`: `AlcadaDaEdicaoService` (`decidir` → `encerrarPendente` → gravação → `concluir`), chamado pelo `EdicaoDeTituloService`, que separa a confirmação de duplicidade da justificativa da edição; `TitulosRepository.atualizar` zera `aprovado_em` e grava o editor (`edicao_sensivel_por`; a lista `editores_sensiveis` desde a S5.5a) no mesmo `UPDATE`. As recusas do banco sobre a aprovação não são traduzidas (500, `docs/02` §5.10). Em `src/modules/aprovacoes/`: `SolicitacoesService.substituir` e `dispensar`; `AlcadaService.regraPara` passou a devolver `{ situacao, regra }` (`com_regra`, `sem_regra`, `modulo_desligado` ou nula, quando não consulta), que vai para a auditoria. `exigirJustificativa` aceita `detalhes` extras. Composição em `montarTitulos`.

**Como ficou (S5.4c).** A plataforma não tira o módulo `aprovacoes` de empresa com título aguardando; sem migration, rota nem variável nova. Em `src/modules/aprovacoes/`: `RetiradaDoModuloService.protegendo(tx, escopo, escrita)`, `TravaDoModuloRepository.comExclusiva` (2 s por espera, dela e das travas da ação, senão 409 `modulo_em_uso`), `TitulosAguardandoRepository` (contagem por empresa, grupo ou plano) e os textos do contrato em `openapi/retirada-do-modulo.openapi.ts`. Em `src/modules/organizacoes/`: `ModulosDasEmpresasService.comModulo` com `CoberturasDasEmpresasRepository` (módulos contratados de várias empresas em `comAdmin`; a vigência continua com o `ResolvedorDeAssinatura`) e `AprovacoesPendentesRepository`, usado pelo `ModulosDaEmpresaService.ativosDa` para o módulo efetivo (`ModulosAtivos.com`). Chamam `protegendo`: `AssinaturasDaPlataformaService`, `GruposDaPlataformaService` e `PlanosService`. Infra: `convertendoTravaIndisponivel` em `src/infra/sqlstate/trava-indisponivel.ts` (`55P03`). Composição: `montarRetiradaDoModulo()` em `src/composicao/aprovacoes.ts` e `montarModulosDasEmpresas()` em `src/composicao/organizacoes.ts`. **Direção:** `plataforma` e `assinaturas` → `aprovacoes` → `organizacoes`.

**Como ficou (S5.5a).** Todos os editores sensíveis ficam impedidos de decidir (D64 n); sem rota, com a migration 07d `20261222132306_aprovacoes_editores_sensiveis`. Em `src/domain/aprovacoes/`: `SolicitacaoEmDecisao.editoresSensiveisIds` (lista, no lugar de `editorSensivelId`), usada pelo guard `AprovadorNaoEEditorGuard` (código `aprovador_e_editor` mantido), por `nivel-bloqueado.ts` e por `avisos-da-regra.ts` (lista vazia). Em `src/modules/titulos/`: `TitulosRepository.atualizar` recebe `editorSensivel` e calcula a lista no mesmo `UPDATE` que zera `aprovado_em`; o `EdicaoDeTituloService` só mudou o nome do parâmetro. Regra da lista, gatilhos e recusas: `docs/02` §5.10.

**Como ficou (S5.5b).** `POST /aprovacoes/:id/aprovar` e `/rejeitar`; sem migration nem variável nova. Em `src/modules/aprovacoes/`: `rotasCentralDeAprovacoes` (montada em `App` depois de `/aprovacoes/regras`), `CentralDeAprovacoesController`, `DecisoesService` (`travar` → `ler` → `avaliar`, que não grava → `gravar` → `conferirCoerencia`, uma vez, no fim; na S5.5d esses passos foram para o `ProcessoDaDecisao`), `decisao-pretendida.ts` (`aprovacaoPretendida` e `rejeicaoPretendida`: o passo que o motor escolheu, sem `switch`), `DecisoesRepository`, `TituloEmAprovacaoRepository` (trava, lê e resume o título sem importar `modules/titulos`), `SolicitacoesRepository` (`tituloDe`, `travar`, `obter`; por lista de ids desde a S5.5d), `SolicitacaoDeAprovacaoMapper` (`acoesPermitidas` = permissão de agora **e** `podeDecidir`) e os validators `AprovarSolicitacaoValidator`, `RejeitarSolicitacaoValidator` e `IdDaSolicitacaoValidator`. Em `src/modules/equipe/`: `VinculosDaEmpresaService.travarProprio`. O título muda pela `maquinaDoTitulo` do domínio, com origem `sistema`; a auditoria é só a do executor. Limitador `limitarEscritaDeAprovacoes`; composição em `montarCentralDeAprovacoes`. Rotas: `docs/02` §17; travas: §5.10.

**Como ficou (S5.5c).** `GET /aprovacoes` e `GET /titulos/:id/aprovacoes`, só leitura; sem migration nem variável nova. Em `src/modules/aprovacoes/`: `CentralDeAprovacoesService` (`listarPendentes`, `historicoDo`), `CentralDeAprovacoesRepository` (`pendentes`, com `quePodeDecidir` repetindo em SQL os guards do motor, e `historico`; cada leitura num comando só, então solicitação, título e decisões são do mesmo instante), `HistoricoDeAprovacaoMapper`, `situacao-da-solicitacao.ts` (`emDecisao`, `alcadaDe` e `leitorDe`, agora usado também pelo `DecisoesService`), `acoesNaSolicitacao` (as ações do painel, comum aos dois mappers), `ListarAprovacoesValidator`, `IdDoTituloEmAprovacaoValidator` e `openapi/consultas-de-aprovacao.openapi.ts`. O `CentralDeAprovacoesController` recebe `{ consulta, decisoes }`. `rotasHistoricoDeAprovacao` fica em `aprovacoes`, montada sob `/titulos` no `App`: `titulos` depende de `aprovacoes`, nunca o contrário (D64 h). Os nomes das pessoas vêm de `VinculosDaEmpresaService.comPermissao`. Composição em `montarCentralDeAprovacoes`. Rotas: `docs/02` §17; regra repetida: §5.10.

**Como ficou (S5.5d).** `POST /aprovacoes/lote` e `POST /titulos/:id/reaplicar-aprovacao`; sem migration nem variável nova. Em `src/modules/aprovacoes/`: `ProcessoDaDecisao` (`travar`, `ler`, `avaliar`, `gravar`, `conferirCoerencia`, `responder`, extraído do `DecisoesService` e agora usado pelos dois), `DecisoesEmLoteService` (`TIMEOUT_DO_LOTE_MS` de 15 s; só recusa de negócio, `AppError`, vira item, e erro inesperado derruba o lote) e `AprovarEmLoteValidator`; `SolicitacoesRepository`, `TituloEmAprovacaoRepository` e `DecisoesRepository` passaram a ler e travar por lista de ids, em ordem de `id` (`IdsNaEmpresa`); `SolicitacoesService.exigirPendente` ficou público. Em `src/modules/titulos/`: `ReaplicacaoDaAprovacaoService` (usa `AlcadaService.regraPara` com `emAprovacao: true`, `substituir` e `abrir` com motivo `reaplicacao`), `ReaplicarAprovacaoValidator` e `openapi/reaplicar-aprovacao.openapi.ts`. Domínio: ação `reaplicar_aprovacao` em `acoesDoTitulo`, fora da máquina, porque o status não muda. Infra: `Banco.comTenant` aceita `{ timeoutMs }`. Composição: `montarDecisoes` e `montarReaplicacao`. Rotas: `docs/02` §17; travas: §5.10.

**Como ficou (S5.6b).** Aviso aos outros administradores quando uma regra muda (D64 d); sem migration, rota nem variável nova. Em `src/modules/aprovacoes/eventos/` (pasta nova): `eventos-de-aprovacoes.ts` (`EVENTO_REGRA_MUDOU`, `AGREGADO_DA_REGRA`, `ACOES_NA_REGRA`, `PayloadDaRegraMudou`), `AvisarRegraMudou` (`avisar-regra-mudou.destino.ts`, com `TIPO_REGRA_ALTERADA`) e `textoDaRegraMudou` (`texto-da-regra-mudou.ts`: título e corpo por ação, nome da regra limpo). `RegrasDeAprovacaoService` recebe o `outbox` e publica depois de auditar; `acaoNaRegra`, em `proposta-da-regra.ts`, escolhe a ação. Em `src/modules/equipe/`: `VinculosDaEmpresaService.administradoresComSuspensos(tx, organizacaoId)`, sem `Ator`, para o worker, e `VinculoDaEmpresa.suspenso`. Composição: `montarDestinosDeAprovacao` em `src/composicao/avisos-de-aprovacao.ts` (desde a S5.6c), registrado no `montarWorker`. **Direção:** `aprovacoes` → `notificacoes` e `equipe`. Regras: `docs/02` §10; tipo para o painel: §17.

**Como ficou (S5.6c).** Avisos aos aprovadores e administradores (D61 g, D65 f, D66); sem migration, rota nem variável nova. `SolicitacoesService` recebe um objeto de dependências, com o `outbox`, e `abrir` publica `aprovacao.aberta`. Em `src/modules/aprovacoes/eventos/`: `AvisarAprovacoes` (destino dos dois eventos), `gatilhoDo` (`gatilho-do-evento.ts`: do evento à ação), a interface `AvisoDeAprovacao` com `ContextoDoAviso` (`aviso-de-aprovacao.ts`) e uma classe por aviso, pura, sem banco: `AvisoPendente`, `AvisoSemAprovador` e `AvisoDeReaplicacao`; textos com `nomeNoAviso` (`texto-dos-avisos.ts`). **Aviso novo = classe nova e uma linha em `montarAvisosPorAssunto`** (até a S6.4d3, `montarAvisosPorAcao`), sem `switch`. `CentralDeAprovacoesRepository.paraAvisos` lê solicitação, título e decisões num comando só, filtrando a empresa. O `MotorDeAprovacao` não confere vínculo nem permissão: o destino filtra antes, com `VinculosDaEmpresaService.naEmpresa` (`src/modules/equipe/`; sem `Ator`; uma leitura responde a todas as permissões, com `pode(permissao)`, `poderiaSeReativado(permissao)` e `administrador`). `src/shared/texto/nome-no-texto.ts` (`numaLinhaSo`, `cortarTexto`) limpa nomes nos avisos e nas cartas de e-mail. Composição: `src/composicao/avisos-de-aprovacao.ts` (`montarDestinosDeAprovacao`, `montarAvisosPorAssunto`); `montarMotor` passou a ser exportado de `aprovacoes.ts`. Regras: `docs/02` §10; tipos para o painel: §17.

**Como ficou (S5.6d).** Aviso a quem criou o título (D66 a, o): `AvisoAoCriador` (`aviso-ao-criador.ts`), uma classe com o desfecho pelo construtor (`TITULO_APROVADO`, `TITULO_REJEITADO`), e `ContextoDoAviso.criador`. Sem evento, migration nem rota nova. Na S6.4d3, a classe virou `AvisoDeDesfecho` (`aviso-de-desfecho.ts`).

**Como ficou (S5.6e).** Resumo diário e conferência dos níveis (D66 b, m, p); sem migration, rota nem variável nova. Em `src/modules/aprovacoes/jobs/` (pasta nova): `LembrarAprovacoes` (`lembrar-aprovacoes.job.ts`, só coordena e conta falhas), `PedirLembretes` (quem recebe), `ConferirNiveis` (reusa o `AvisoSemAprovador`, com a ação `conferida`), `EnviarLembrete` (`enviar-lembrete.tarefa.ts`) e `pedido-de-lembrete.ts` (`FILA_DE_LEMBRETE`, `PedidoDeLembrete`, `jobDoLembrete`). `CartaDeLembrete` em `emails/`; `LembretesRepository` (`empresasComPendente`, a única consulta entre empresas, só ids; `pendentesDa`; `destinatario`). `CentralDeAprovacoesRepository.resumir` conta com a mesma condição de `pendentes`. **`GravadorDeAvisos`** (`eventos/gravador-de-avisos.ts`) saiu do `AvisarAprovacoes`: lê a solicitação e as pessoas e grava os avisos, para o outbox e para a conferência. `MODULOS_COM_PENDENTE` fica em `situacao-da-solicitacao.ts`. Compartilhado: `nomeDaEmpresaNoEmail` em `src/shared/texto/nome-da-empresa-no-email.ts`, também usado pelas cartas de `auth`. Composição: `src/composicao/lembretes-de-aprovacao.ts` (`montarLembretesDeAprovacao`), `src/composicao/enviador-de-email.ts` (`montarEnviador`, tirado de `emails.ts`) e `montarGravadorDeAvisos`; o `montarWorker` registra o job e a tarefa. Infra: o `AgendadorDeJobs` registra as tarefas antes dos jobs. Regras: `docs/02` §10; e-mail e painel: §17.

**Como ficou (S5.7).** `POST /titulos/:id/reenviar-aprovacao` (D67); sem migration nem variável nova. Em `src/modules/titulos/`: `ReenvioDaAprovacaoService` (trava título → regras → vínculo, só depois recusa; grava a solicitação antes do título), `ReenviarAprovacaoValidator` e `openapi/reenviar-aprovacao.openapi.ts`. `TitulosRepository.relerTravado` relê o título travado e substitui o `reler` repetido na edição, no cancelamento e na reaplicação. Em `src/modules/aprovacoes/`: `DispensaNoReenvioService.regraACumprir` (devolve a regra, `null` = dispensado, ou recusa com 422), `CondicoesDaRejeitadaRepository.daUltima` (a regra da última rejeição, lida do retrato), `AlcadaService.contratada` e `cabeNa`, `SolicitacoesService.registrarDispensa` e `SolicitacoesRepository.inserirDispensada`. `registrarDispensa` só pode ser chamado com o `null` de `regraACumprir`: o banco não confere se há regra aplicável. Composição: `montarDispensaNoReenvio` em `src/composicao/aprovacoes.ts` e `montarAprovacaoDoTitulo` em `src/composicao/titulos.ts` (reaplicação e reenvio). Rota: `docs/02` §17; auditoria: §9.

**Como ficou (S5.F1).** Mover categoria ou centro sob regra de aprovação (D68); sem migration nem variável nova. Domínio: `alcancePerdido` (`src/domain/aprovacoes/alcance-perdido.ts`), que compara as duas árvores e devolve o que a regra cobria e deixa de cobrir, e `nosQueMudam`, o nó movido com as descendentes. Em `src/modules/aprovacoes/`: `AlcanceDasRegrasService.conferirMudanca` (na transação de quem move, antes de gravar: recusa com 422 ou publica o evento), `TitulosNoDestinoRepository` (títulos a pagar aguardando ou rejeitados e o que a regra da última solicitação citava ao abrir, lido do `regra_snapshot`) e o destino `AvisarAlcanceReduzido`. `CategoriasService` e `CentrosDeCustoService` recebem o service em `alcance`: `plano-de-contas` e `centros-de-custo` passam a depender de `aprovacoes`. Composição: `montarAlcanceDasRegras` em `src/composicao/aprovacoes.ts`; o destino entra em `montarDestinosDeAprovacao` (`src/composicao/avisos-de-aprovacao.ts`). Evento: `docs/02` §10; rotas e aviso: §17.

### P13 — Livro de movimentações e baixas

| Camada | Classes |
| --- | --- |
| Domínio | `Baixa` (distribui o valor entre principal, juros, multa e desconto; RN-13), `ToleranciaDeBaixa` (D69), `Estorno`, `Transferencia` (par que soma zero) |
| `baixas` (S6.4; orquestra, e nenhum módulo depende dele) | `BaixasController`; `NucleoDaBaixa` (a transação da baixa, de uma ou várias parcelas; S6.6b) com a `FachadaDaBaixa` de cada rota, `RegistroDeBaixaService` (`POST /titulos/:id/baixas`: o núcleo com um item), `ConferenciaDaBaixa` (a mesma para baixar e para pedir), `GravacaoDaBaixa`, `PedidoDeExcessoService` (S6.4e3); validators `RegistrarBaixa`, `BaixaMultipla` (S6.6), `Estornar` (S6.7); `EstornosService` e `GravacaoDoEstorno` (S6.7); regra `MovimentacaoNaoConciliada` (S7.7, D83 k); composição em `src/composicao/baixas.ts`. Usa `titulos`, `movimentacoes`, `contas-financeiras`, `plano-de-contas`, `aprovacoes` e `organizacoes` |
| Peças da baixa em outros lugares (S6.4a) | `movimentacoes`: `MovimentacoesRepository` (só INSERT; `inserir`, `buscarPorChave`), `AlocacoesRepository`, `ClassificacoesRepository`, `FechamentoDaBaixaRepository`; `titulos`: `titulo-para-baixa.repository.ts` (trava título e parcelas); `plano-de-contas`: `CategoriasPorFuncaoService` e o repository dele; `src/domain/baixas/funcoes-dos-encargos.ts`; `src/shared/http/chave-de-idempotencia.ts`; `src/infra/idempotencia/chave-derivada.ts` |
| `aprovacoes` (S6.4c2 a S6.4e) | S6.4c2 (pronta): `MotivoDaSolicitacao` e `MOTIVOS_DA_SOLICITACAO` (`solicitacoes.repository.ts`, os da abertura mais `excesso_na_baixa`), usados nas leituras, nos mappers, nas respostas do contrato e no payload de `aprovacao.aberta`; `travarPendente`, `condicoes-da-rejeitada`, `titulos-no-destino` e `TitulosRepository.aprovacaoDo` ignoram as linhas com `parcela_id`. S6.4d1 (pronta): ler e decidir o excesso (abaixo). S6.4d2 (pronta): `SolicitacoesService.encerrarExcessos` (abaixo). S6.4d3 (pronta): avisos e lembrete do excesso (abaixo). S6.4e2 (pronta): `PedidosDeExcessoService` (abaixo). S6.4e3 (pronta): `AberturaDeExcessoService` e `RegistroDaAbertura` (abaixo) |
| `avulsas` (S6.8; orquestra, e nenhum módulo depende dele) | `AvulsasController` (`POST /transferencias`, `POST /movimentacoes`); `TransferenciasService`, `AvulsasService`, `LancamentoDeAvulsaService` (S7.7b: `conferir` e `gravar` na transação de quem chama, também usado por `conciliacao`), `ConferenciaDaAvulsa`, `AcessoBancario`, `TransacaoNoLivro`; mappers, validators e openapi próprios; `src/composicao/avulsas.ts`. Usa `movimentacoes`, `contas-financeiras`, `plano-de-contas`, `centros-de-custo`, `aprovacoes`, `organizacoes` e `equipe` |
| `movimentacoes` | O livro: repositories e services (`LivroDaBaixaService`, `LivroDasAvulsasService`, `services/recusas-do-livro.ts`), sem as rotas de lançamento. S6.9 (pronta): `MovimentacoesController` (`GET /movimentacoes`), `ContasExtratoController` (extrato e saldos); `ConsultaDeMovimentacoesService`, `ExtratoService`, `SaldosService`; `ListagemDeMovimentacoesRepository`, `ExtratoRepository`, `SaldosRepository`; `MovimentacaoMapper`, `ExtratoMapper`, `SaldosMapper`. S6.10 (pronta): `ConferenciaDeSaldosRepository` |
| Job (S6.10, pronto) | `ConferirSaldos` (`saldos.conferir`, diário: `saldo_atual` × livro) e `AvisoDeDivergencia` |

**Banco — doze migrations:** 08 `livro_movimentacoes` (S6.2a, pronta: livro só de INSERT e saldo por gatilho); 08b `titulos_sob_baixa` (S6.2b, pronta: coerência entre título, parcela e livro); 08c `titulos_pagos_no_livro` (S6.2b, pronta: "título com baixa" olha também o livro); 08d `aprovacoes_excesso_na_baixa` (S6.4c2: pedido de excesso por parcela, com teto e quem pediu), 08d-2 `aprovacoes_queda_do_teto` (a queda do teto lê antes de escrever) e 08d-3 `aprovacoes_reforco_do_excesso` (trava o título ao editar parcela ou rateio; recusa `NaN`); 08d-4 `aprovacoes_solicitantes_herdados` (S6.4e1: o pedido de excesso herda quem pediu nas parcelas canceladas do título; só função); 08d-5 `aprovacoes_datas_do_banco` e 08d-6 `aprovacoes_datas_do_relogio` (S6.4e3: datas do banco, INSERT por coluna e `array_lower = 1`); 08e `titulos_comprovantes` (S6.4f1, pronta: comprovante ligado à movimentação); 08f `aprovacoes_dados_de_pagamento` (S6.4g1, pronta: versão dos dados de pagamento da pessoa, na decisão e no título); 08g `movimentacoes_por_data` (S6.9a, pronta: índice do livro por data, sem conta).
**Contrato:** tags `Baixas` (`baixas.registrar`, `baixas.pedirExcesso`, `baixas.registrarMultipla`, `movimentacoes.estornar`) `Movimentações` (`movimentacoes.listar`, `movimentacoes.criar`, `transferencias.criar`) e `Contas` (`contas.extrato`, `contas.saldos`). Erros `aprovacao_pendente`, `baixa_acima_do_saldo`, `baixa_acima_do_aprovado`, `parcela_liquidada`, `estorno_existente`, `excesso_desnecessario`, `teto_fora_do_limite`.
**Testes:** critérios de baixa e saldo; **duas baixas simultâneas na mesma parcela: uma passa, outra 409**; estorno duplo recusado; UPDATE/DELETE recusados pelo banco.

**Como ficou (S6.1).** Só domínio puro em `src/domain/baixas/` (D69, D70), sem migration, rota nem composição. `baixa.ts` (`Baixa.registrar`: alocação, novo `valorBaixado` e situação); `tolerancia-de-baixa.ts` (`ToleranciaDeBaixa`: `conferir` devolve previsto, tolerância, limite, informado e excesso; `exigir` recusa; quem chama garante que o título é a pagar e tem `aprovado_em`, e manda só as baixas não estornadas); `estorno.ts` (`Estorno.de` e `Estorno.reabrir`; na transferência, quem lê o livro manda as duas pernas); `transferencia.ts` (`Transferencia.entre`; que as contas são da empresa é o service que confere); `movimentacao.ts` (`Movimentacao`, `SENTIDOS`, `TIPOS_DE_MOVIMENTACAO`, `sentidoInverso`) e `data-efetiva.ts` (`exigirDataEfetiva`). Reusa `RegraDeEncargos` e `situacaoApos` de `src/domain/titulos/`. Ordem das recusas: `docs/02` §8.

**Como ficou (S6.2a).** Migration `20261223165123_livro_movimentacoes`: três tabelas, RLS, GRANT só de SELECT e INSERT e as funções de gatilho `movimentacoes_lancar`, `movimentacao_alocacoes_titulo`, `movimentacoes_par`, `movimentacao_fecha` e `contas_financeiras_saldo`; `categorias_em_uso` recriada para olhar o livro. No código, só `ContasRepository.atualizar` (deixou de gravar `saldo_atual`) e `TIPOS_DE_MOVIMENTACAO` (ganhou `rendimento`). Sem repository, service nem rota do livro ainda. O saldo é do banco: `SaldosRepository` só trava as contas por `id` e lê. Proteções: `docs/02` §5.11.

**Como ficou (S6.2b).** Migration `20261223183000_titulos_sob_baixa`, sem coluna nem tabela nova: funções `parcelas_baixa`, `valor_baixado_do_livro`, `titulo_coerente` e `contas_financeiras_saldo_do_livro`; `titulos_proteger` recriada com `pessoa_id`, `linha_digitavel` e a D71; INSERT por coluna nas três tabelas do livro. A 08c `20261223190000_titulos_pagos_no_livro` cria `titulo_tem_baixa` e `titulo_aceita_parcelas` e recria as funções que perguntam se o título tem baixa. No código, só um texto novo em `RECUSAS_POR_CORRIDA` (`conflitos-do-titulo.ts`). Nos testes, `cenario-de-baixas.ts` grava a baixa pelo livro. Regras e textos: `docs/02` §5.9 e §5.11.

**Como ficou (S6.3).** Nasce o módulo `src/modules/movimentacoes/`, ainda sem rota: `repositories/uso-das-contas.repository.ts` (`UsoDasContasRepository`, implementa a porta `VerificadorDeUsoDaConta` de `contas-financeiras`; ligado em `src/composicao/contas-financeiras.ts`) e `repositories/saldo-fora-do-limite.ts` (`recusandoSaldoForaDoLimite`; nasceu em `services/` e mudou na S6.4a). Em `src/infra/sqlstate/`: `valor-fora-do-limite.ts` (`convertendoForaDoLimite`) e `mensagemDaExclusao`. A trava de várias contas ficou em `ContasRepository.travarVarias`, não num `SaldosRepository`. `gravandoSemCorrida` recebe o `logger` e o id do título. Detalhes: `docs/02` §5.9 e §7.

**Como ficou (S6.4a).** Só peças, ainda sem rota nem composição:

| Onde | Peça |
| --- | --- |
| `src/modules/movimentacoes/repositories/` | `MovimentacoesRepository` (`inserir`, `buscarPorChave`), `AlocacoesRepository` (`inserir`, `naoEstornadasDaParcela`; na S6.4c1 virou `naoEstornadasPorParcela`), `ClassificacoesRepository` (`inserirLote`), `FechamentoDaBaixaRepository` (`conferir`) |
| `src/modules/titulos/repositories/titulo-para-baixa.repository.ts` | `TituloParaBaixaRepository`: `travarTitulo` (`FOR NO KEY UPDATE`) e `travarParcelas` (`FOR UPDATE`, sem as canceladas, com as liquidadas) |
| `src/modules/plano-de-contas/` | `CategoriasPorFuncaoService.travar` e `CategoriasPorFuncaoRepository` |
| `src/modules/baixas/services/recusas-do-livro.ts` | `traduzindoRecusasDoLivro` |
| `src/domain/baixas/funcoes-dos-encargos.ts` | `encargosAClassificar`: função de cada encargo maior que zero, a pagar e a receber |
| `src/infra/idempotencia/chave-derivada.ts` | `chaveDerivada` |
| `src/shared/http/chave-de-idempotencia.ts` | `chaveDeIdempotenciaDa`: lê o header; saiu do middleware `idempotencia.ts`, sem mudar o comportamento |

Regras de uso: `docs/02` §7.

**Como ficou (S6.4b).** `POST /titulos/:id/baixas` (tipo pagar), sem migration. O módulo `baixas` não usa repository de outro módulo: fala com services finos.

| Onde | Peça |
| --- | --- |
| `src/modules/baixas/` | `baixas.routes.ts`, `BaixasController`, `BaixaMapper`, `RegistrarBaixaValidator`, `openapi/`; em `services/`: `RegistroDeBaixaService` (a transação; recusa o limite preparado pelo `LimiteDaBaixaService`), `ConferenciaDaBaixa` (tudo que não depende do limite, separada dele para o pedido de excesso, S6.4e3), `baixaRepetida`, `retratoDaBaixa`, `PedidoDeBaixa` |
| `src/modules/movimentacoes/services/livro-da-baixa.service.ts` | `LivroDaBaixaService`: `buscarPorChave`, `baixasPorParcela`, `lancar`, `conferirFechamento` |
| `src/modules/titulos/services/titulo-sob-baixa.service.ts` | `TituloSobBaixaService`: `travar`, `travarParcelas`, `aplicar`, `reler` |
| `src/modules/contas-financeiras/services/contas-para-lancamento.service.ts` | `ContasParaLancamentoService.travar` |
| `src/modules/equipe/` | `VinculosDaEmpresaService.exigirDoProprio` e `VinculosDaEmpresaRepository.empresaAtiva` |
| `src/domain/` | `ToleranciaDeBaixa.da`; `parcelaAceitaBaixa` em `titulos/acoes-da-parcela.ts` |
| `src/composicao/` | `baixas.ts` (`montarBaixas`, `montarRegistroDeBaixa`) e `movimentacoes.ts` (`montarLivroDaBaixa`) |

Regras de uso: `docs/02` §7 e §17.

**Como ficou (S6.4c1).** Recusa de multa e juros que exigem aprovação (D75), sem migration nem rota nova.

| Onde | Peça |
| --- | --- |
| `src/modules/baixas/services/limite-da-baixa.service.ts` | `LimiteDaBaixaService.preparar`: devolve o limite que vale e as baixas não estornadas da parcela; só trava e lê |
| `src/domain/baixas/` | `LimiteDeEncargos` (porta, com `SEM_LIMITE`; `limite-de-encargos.ts`), `LimiteSemAprovacao`, `baixa-da-parcela.ts` (`BaixaDaParcela`, `encargosDas`); `ToleranciaDeBaixa` implementa a porta |
| `src/domain/aprovacoes/` | `FaixasDeAprovacao` (`proxima` e `naFaixa`); `criterios-da-regra.ts` exporta `CRITERIOS_SEM_VALOR` e `CRITERIO_DE_VALOR` |
| `src/modules/aprovacoes/services/alcada.service.ts` | `AlcadaService.faixasPara`, com as travas de `regraPara` |
| `src/modules/movimentacoes/` | `LivroDaBaixaService.baixasPorParcela` (no lugar de `baixasDaParcela`) e `AlocacoesRepository.naoEstornadasPorParcela` |
| `src/modules/titulos/` | `TituloSobBaixaService.rateioDo` e `TituloParaBaixaRepository.destinosDoRateio` |
| `src/composicao/` | `montarRegistroDeBaixa` usa `montarAlcada` |

**Como ficou (S6.4d1).** Ler e decidir o pedido de excesso, sem migration nem rota nova. `SolicitacaoLida` ganha `excesso` (`ExcessoLido` ou `null`), e o que muda entre os dois tipos vem de um mapa por assunto (`titulo` ou `excesso`).

| Onde | Peça |
| --- | --- |
| `src/domain/aprovacoes/` | novos: `assunto-da-solicitacao.ts` (`AssuntoDaSolicitacao`, `assuntoDe`), `excesso-pedido.ts` (`ExcessoPedido`, `valorDoExcesso`) e `guards/aprovador-nao-e-solicitante.guard.ts` (`AprovadorNaoESolicitanteGuard`); `SolicitacaoEmDecisao.solicitantesIds`, usado também por `nivelBloqueado` |
| `src/modules/aprovacoes/repositories/` | `excesso-lido.ts` (`ExcessoLido`, `LinhaDoExcesso`, `EXCESSO`, `PARCELA_DO_EXCESSO`, `excessoDe`); `solicitacoes.repository.ts` exporta `COLUNAS_DA_SOLICITACAO` e `SOLICITACAO_COM_PARCELA`, usados nas quatro leituras |
| `src/modules/aprovacoes/services/` | `efeito-da-decisao.ts` (`EfeitoDaDecisao`, `EfeitosDaDecisao`), `mover-o-titulo.ts` (`MoverOTitulo`, que saiu do `ProcessoDaDecisao`), `so-a-solicitacao.ts` (`SoASolicitacao`, não muda nada fora da solicitação) e `decisao-aceita.ts` (`Autoria`, `SituacaoTravada`, `DecisaoAceita`) |
| `src/modules/aprovacoes/mappers/` e `openapi/` | `excesso.mapper.ts` (`ExcessoDto`, `excessoDto`) e `excesso.respostas.ts` (`ExcessoSchema`) |
| `src/composicao/aprovacoes.ts` | `efeitos: { titulo: MoverOTitulo, excesso: SoASolicitacao }` |

**Como ficou (S6.4d2).** Encerrar o pedido de excesso e segurar o módulo, sem migration nem rota nova.

| Onde | Peça |
| --- | --- |
| `src/modules/aprovacoes/` | `SolicitacoesRepository.travarExcessosPendentes` (`FOR NO KEY UPDATE`, por `id`); `SolicitacoesService.encerrarExcessos` (`executarEmLote` com `cancelar`), chamado também por `cancelar`; `TitulosAguardandoRepository` conta as solicitações `pendente` (`titulos` distintos e `excessos`), e `RetiradaDoModuloService` devolve os dois |
| `src/modules/titulos/services/` | `AlcadaDaEdicaoService.encerrarPendente`: na edição sensível, encerra os excessos antes de qualquer saída antecipada |
| `src/modules/organizacoes/repositories/` | `AprovacoesPendentesRepository.existem` olha `solicitacoes_aprovacao` `pendente` (mesma condição de `TitulosAguardandoRepository`) |

**Como ficou (S6.4d3).** Avisos e e-mail do pedido de excesso (D76 a, c), sem migration, rota nem mudança no contrato ou no outbox. A escolha entre título e excesso é por assunto (`assuntoDe`), na composição, sem `switch`.

| Onde | Peça |
| --- | --- |
| `src/modules/aprovacoes/eventos/` | novo `textos-da-aprovacao.ts` (`TextosDaAprovacao`, `TEXTOS_DO_TITULO`, `TEXTOS_DO_EXCESSO`), recebido pelo construtor de `AvisoPendente` e `AvisoSemAprovador`; `aviso-ao-criador.ts` virou `aviso-de-desfecho.ts` (`AvisoDeDesfecho`, com `para: 'criador' \| 'solicitante'`; `EXCESSO_APROVADO`, `EXCESSO_REJEITADO`); `ContextoDoAviso` ganha `alvo` e `solicitante`, montados pelo `GravadorDeAvisos`; `AvisarAprovacoes` recebe `AvisosPorAssunto` |
| `src/modules/aprovacoes/jobs/` | `ConferirNiveis` recebe um `AvisoSemAprovador` por assunto; `EnviarLembrete` passa `porAssunto` à carta |
| `src/modules/aprovacoes/repositories/` | `CentralDeAprovacoesRepository.resumir` devolve também `porAssunto` (`PendentesPorAssunto`) |
| `src/modules/aprovacoes/emails/` | `CartaDeLembrete` escreve títulos e pedidos de excesso em separado |
| `src/composicao/` | `montarAvisosPorAssunto` (no lugar de `montarAvisosPorAcao`) e `montarAvisosSemAprovador`, usado também por `montarLembretesDeAprovacao` |

**Como ficou (S6.4e2).** A baixa usa o teto aprovado e encerra o pedido ao liquidar, sem migration nem rota nova.

| Onde | Peça |
| --- | --- |
| `src/domain/baixas/` | novos: `limite-com-teto.ts` (`LimiteComTeto`), `limite-do-aprovado.ts` (`LimiteDoAprovado`) e `encargos-das-outras.ts` (`separarPorTeto`, D77 h). `LimiteDeEncargos.conferir` devolve a violação ou `null`, e `exigirDentroDoLimite` faz a recusa (no lugar de `exigir`); `ToleranciaDeBaixa` deixa de implementar a porta; `LimiteSemAprovacao` recebe `EncargosDasOutras` |
| `src/modules/aprovacoes/` | `PedidosDeExcessoService` (`tetosVigentes`, `travarPendente`, `encerrar`) e `PedidosDeExcessoRepository`; `ExcessoLido.tetoDerrubadoEm` e o mapper; `eventos/aviso-de-excesso-aprovado.ts` (`AvisoDeExcessoAprovado`), `EXCESSO_APROVADO_SEM_TETO` e `ContextoDoAviso.tetoDerrubado` |
| `src/modules/baixas/services/` | `LimiteDaBaixaService` lê os tetos; `RegistroDeBaixaService` trava o pedido quando a baixa liquida e o encerra depois da auditoria |
| `src/modules/titulos/` | `repositories/excesso-da-parcela.ts` (`excessosDoTitulo`), usado por `TitulosRepository`; `ParcelaDto.excesso` |
| `src/composicao/` | `montarPedidosDeExcesso` (`aprovacoes.ts`), usado por `montarRegistroDeBaixa`; `montarAvisosPorAssunto` usa `AvisoDeExcessoAprovado` |

**Como ficou (S6.4e3).** `POST /titulos/:id/baixas/excesso` (`baixas.pedirExcesso`), com as migrations 08d-5 e 08d-6.

| Onde | Peça |
| --- | --- |
| `src/domain/` | novos: `aprovacoes/regra-do-excesso.ts` (`RegraDoExcesso`), `aprovacoes/total-com-pedidos.ts` (`totalComPedidos`), `aprovacoes/mesma-alcada.ts` (`mesmaAlcada`) e `titulos/valor-das-parcelas.ts` (`valorDasParcelas`) |
| `src/modules/aprovacoes/` | `AberturaDeExcessoService` (`preparar`, `abrirOuDevolver`), `RegistroDaAbertura` (auditoria e `aprovacao.aberta`, usado também por `SolicitacoesService.abrir`), `AlcadaService.regraDoExcesso`; `PedidosDeExcessoRepository` ganha `tetosPendentes`, `alcadaDaUltimaAprovacao`, `quemPediu` e `inserir` |
| `src/modules/baixas/` | `PedidoDeExcessoService`, `PedirExcessoValidator`, `campos-do-pagamento.ts` (comum à baixa), `PedidoDeExcessoMapper`, `openapi/pedir-excesso.openapi.ts` e `pedido-de-excesso.respostas.ts`; `PagamentoPretendido` faz `ConferenciaDaBaixa` e `LimiteDaBaixaService` servirem às duas rotas |
| `src/composicao/` | `montarAberturaDeExcesso` e `montarAlcada` com `RegraDoExcesso` (`aprovacoes.ts`); `montarBaixas` monta os dois services sobre as mesmas peças (`baixas.ts`) |

**Como ficou (S6.4f1).** Só banco, sem classe, rota nem contrato. Migration `20261225040203_titulos_comprovantes`: `titulo_anexos.movimentacao_id` opcional (FK composta, `titulo_anexos_comprovante_ck`, índice parcial `titulo_anexos_movimentacao_ix`), gatilho `titulo_anexos_movimentacao`, `titulo_anexos_proteger()` recriada, INSERT por coluna e datas do banco. No `schema.prisma`, `TituloAnexo` ganhou `movimentacaoId` e a relação com `Movimentacao`; `createdAt` e `updatedAt` passaram a `dbgenerated()`. Regras: D78; banco: `docs/02` §5.9.

**Como ficou (S6.4f2).** O comprovante na baixa e depois dela, sem rota nem migration nova.

| Onde | Peça |
| --- | --- |
| `src/domain/titulos/anexos-do-titulo.ts` | `MAXIMO_DE_COMPROVANTES_DA_BAIXA = 5` e `exigirEspacoParaComprovante` |
| `src/modules/titulos/services/` | `VinculoDeAnexo` (`conferir`, `gravar`, `desfazer`: arquivo, INSERT ou desvínculo e auditoria, na transação de quem chama), usado por `AnexosDoTituloService` (que fica com permissão, baixa e teto) e por `ComprovanteDaBaixaService` (`conferir`, `gravar`, `jaLigado`), a fronteira que o módulo `baixas` usa |
| `src/modules/titulos/` | `AnexosRepository` ganha `contarComprovantes`, `pagouOTitulo` e `jaLigado` (`contarAtivos` passa a ignorar os comprovantes de baixa); `movimentacaoId` em `DadosDoAnexo`, `TituloMapper`, `retratoDoAnexo` e no contrato; `AnexarArquivoValidator` exige `tipo` `comprovante` com `movimentacaoId` |
| `src/modules/baixas/` | `RegistrarBaixaValidator.comprovanteArquivoId`; `RegistroDeBaixaService` confere o arquivo antes do limite, grava o anexo logo depois do livro (o gatilho exige a alocação) e, na repetição da chave, confere `jaLigado`; `recusas-do-livro.ts` traduz `titulo_anexos_ativo_uk` |
| `src/composicao/` | `montarComprovanteDaBaixa` (`titulos.ts`); `montarBaixas` e `montarRegistroDeBaixa` recebem o `ArquivosService` do `src/container.ts` |

**Como ficou (S6.4f3).** As baixas no título, sem rota, migration nem composição nova.

| Onde | Peça |
| --- | --- |
| `src/domain/titulos/acoes-da-baixa.ts` | `acoesDaBaixa` e `ACOES_DA_BAIXA_NO_PAINEL` (`anexar_comprovante`) |
| `src/domain/baixas/baixa.ts` | `valorPagoDa(alocacao)` |
| `src/modules/titulos/repositories/` | `baixas-do-titulo.ts` (consulta, linha e `DadosDaBaixaDoTitulo`); `TitulosRepository.obterCompleto` passa a trazer `baixas` |
| `src/modules/titulos/` | `TituloMapper` (`BaixaDoTituloDto`) e `BaixaDoTituloSchema` em `openapi/titulos.respostas.ts` |

**Como ficou (S6.4g1).** Só banco (D79), sem classe, rota nem contrato. Migration `20261225141812_aprovacoes_dados_de_pagamento`: colunas `pessoas.versao_pagamento`, `aprovacao_decisoes.pessoa_versao_pagamento` e `titulos.pessoa_versao_aprovada`, cada uma com o seu gatilho (`docs/02` §5.10). A lista de títulos e a agenda vieram na S6.4g3 (abaixo).

**Como ficou (S6.4g2).** Sem rota, migration nem erro novo (D79).

| Onde | Peça |
| --- | --- |
| `src/domain/titulos/aviso-de-cadastro.ts` | `cadastroAlterado` (título a pagar e `aberto`) e `cadastroAlteradoNaBaixa` (a pagar e não `cancelado`) |
| `src/modules/titulos/repositories/` | `cadastro-alterado.sql.ts` (`DADOS_DE_PAGAMENTO_MUDARAM`), usado em `TitulosRepository.obterCompleto` e em `TituloParaBaixaRepository.dadosDePagamentoMudaram`, comando separado depois da trava do título (um `JOIN` no `FOR NO KEY UPDATE` devolveria a pessoa de antes da espera) |
| `src/modules/titulos/` | `TituloSobBaixaService.cadastroAlterado`, `TituloMapper` e `openapi/titulos.respostas.ts` |
| `src/modules/baixas/` | `RegistroDeBaixaService`, `BaixaAGravar` (`services/retrato-da-baixa.ts`), `BaixaMapper` e `openapi/baixas.respostas.ts` |

**Como ficou (S6.4g3).** Sem rota, migration nem erro novo (D79 d). `DADOS_DE_PAGAMENTO_MUDARAM` entra na consulta que já existia, sem consulta a mais por linha.

| Onde | Peça |
| --- | --- |
| `src/modules/titulos/repositories/` | `ListagemDeTitulosRepository` e `agenda-de-parcelas.repository.ts` trazem `dadosDePagamentoMudaram` |
| `src/modules/titulos/` | `ResumoDoTituloMapper` e `ParcelaMapper` aplicam `cadastroAlterado`; `openapi/titulos.respostas.ts` (`CadastroAlteradoSchema`, o mesmo nas três respostas) |
**Como ficou (S6.5a).** Receber pela mesma rota (D80); sem migration, classe, composição, rota nem erro novo (em `src/composicao/baixas.ts` só mudou o comentário).

| Onde | Peça |
| --- | --- |
| `src/modules/baixas/services/conferencia-da-baixa.ts` | `ConferenciaDaBaixa` deixa de olhar o tipo; `exigirVersaoLida` é exportada |
| `src/modules/baixas/services/pedido-de-excesso.service.ts` | `exigirTituloAPagar`: versão → tipo, antes da conferência da baixa |
| `src/modules/baixas/services/limite-da-baixa.service.ts` | `LimiteDaBaixaService.preparar` sai cedo no título a receber, sem ler baixas, regras nem tetos |
| `src/modules/titulos/services/titulo-sob-baixa.service.ts` | `cadastroAlterado` devolve `false` a receber, sem ler a pessoa |
| `src/domain/titulos/acoes-da-parcela.ts` | `parcelaAceitaBaixa` sem o tipo do título (saiu `SituacaoComTipo`) |

**Como ficou (S6.5b1).** Prévia da baixa com os encargos sugeridos, só leitura; sem migration, permissão nem erro novo.

| Onde | Peça |
| --- | --- |
| `src/domain/baixas/baixa-sugerida.ts` | `encargosSugeridos` (usada também por `retratoDaBaixa`) e `baixaSugerida`: data → saldo → encargos → `Baixa.registrar` |
| `src/domain/baixas/saldo-da-parcela.ts` | `saldoDaParcela` e `exigirDentroDoSaldo`, tirada de `Baixa.conferir` |
| `src/modules/titulos/` | `TituloParaBaixaRepository.lerTitulo` e `lerParcelas` (as consultas de `travar*`, sem a trava); `TituloSobBaixaService.ler` e `lerParcelas` |
| `src/modules/baixas/services/` | `PreviaDaBaixaService`; `titulo-que-aceita-baixa.ts` (`exigirTituloQueAceitaBaixa` e `parcelaDevida`, tiradas de `conferencia-da-baixa.ts`, onde fica `exigirVersaoLida`) |
| `src/modules/baixas/` | `PreviaDaBaixaValidator`, `PreviaDaBaixaMapper`, `openapi/previa-da-baixa.openapi.ts` e `previa-da-baixa.respostas.ts` (operação `baixas.previa`), rota em `baixas.routes.ts` |
| `src/modules/baixas/controllers/baixas.controller.ts` | `previa`; o construtor recebe `{ servicos, validadores }` |
| `src/composicao/baixas.ts` | `montarPrevia` |

**Como ficou (S6.5b2).** O limite de multa e juros na prévia (D81); sem rota, migration, permissão nem erro novo.

| Onde | Peça |
| --- | --- |
| `src/domain/baixas/` | `maximoPara` em `LimiteDeEncargos`, `SEM_LIMITE`, `LimiteDoAprovado`, `LimiteSemAprovacao`, `LimiteComTeto` e `ToleranciaDeBaixa`; em `limite-de-encargos.ts`, `limiteNaPrevia` e `detalhesDoLimite` (usada também por `exigirDentroDoLimite`) |
| `src/modules/baixas/services/limite-da-baixa.service.ts` | `limiteDe` escolhe o limite, com ou sem encargo; `preparar` (baixa e pedido de excesso) sai cedo sem encargo no não aprovado e chama `limiteDe` |
| `src/modules/aprovacoes/services/alcada.service.ts` | `faixasParaConsulta`: as faixas de `faixasPara` sem trava (`RegrasDeAprovacaoRepository.lerCondicoesDasAtivas`); as duas leem só as condições da regra, sem os níveis |
| `src/modules/baixas/` | `PreviaDaBaixaService` recebe `limite`; `PreviaDaBaixaMapper` e `openapi/previa-da-baixa.respostas.ts` ganham `limite` |
| `src/composicao/baixas.ts` | `montarLimiteDaPrevia`: o mesmo serviço com a alçada sem trava; nunca para gravar |

**Como ficou (S6.6a).** Peças em lote para a baixa múltipla (D82), sem rota, migration, contrato nem erro novo; a baixa de um título as usa com um item.

| Onde | Peça |
| --- | --- |
| `src/modules/titulos/repositories/titulo-para-baixa.repository.ts` | `travarTitulos` (no lugar de `travarTitulo`, traz `pessoaId`), `travarParcelas` de vários títulos (`ParcelasPorTitulo`), `destinosDosRateios` (no lugar de `destinosDoRateio`) e `comDadosDePagamentoMudados` (no lugar de `dadosDePagamentoMudaram`) |
| `src/modules/titulos/services/titulo-sob-baixa.service.ts` | `travarVarios`, `travarParcelas` por título, `cadastrosAlterados`, `rateiosDe`; `aplicar` recebe `BaixasNoTitulo` (uma baixa por parcela): liquida o título ou sobe a `versao` uma vez |
| `src/modules/movimentacoes/` | `AlocacoesRepository.inserirLote` (no lugar de `inserir`; um INSERT com `unnest`) e `AlocacaoNaParcela`; `LancamentoDaBaixa` com `valor`, `dataEfetiva` e `alocacoes[]`, e as classificações já somadas por componente |
| `src/modules/aprovacoes/` | `PedidosDeExcessoRepository.travarPendentes` (por `id`) e `tetosVigentes` de vários títulos; `PedidosDeExcessoService.travarPendentes` e `encerrar` de vários (`executarEmLote`); `AlcadaService.faixasDeVarios` (módulo e regras uma vez), de que `faixasPara` é o caso de um |
| `src/modules/baixas/services/` | `RegistroDeBaixaService`, `ConferenciaDaBaixa` e `LimiteDaBaixaService` passam um item às peças; o limite conjunto é da S6.6b |

**Como ficou (S6.6b).** Núcleo único da baixa e limite conjunto (D82 e, f, g, j), sem rota, migration nem contrato novo.

| Onde | Peça |
| --- | --- |
| `src/modules/baixas/services/` | `NucleoDaBaixa` (`nucleo-da-baixa.ts`, com `chaveDoLivro`); `FachadaDaBaixa` e `FachadaDeUmaParcela`; `PedidoDeBaixas` (`pedido-de-baixas.ts`); `itens-da-baixa.ts`; `ConferenciaDaBaixa` para vários títulos; `mesma-pessoa-e-tipo.ts`; `LimiteDaBaixaService` e `limites-do-titulo.ts` (estado final); `GravacaoDaBaixa`; `ComprovanteDoPedido`; `baixaRepetida` e `retratoDaBaixa` por parcela; `LeitorDoFuso` |
| Recusas | `recusas-da-baixa.ts` (`RecusasDaBaixa`, `avaliar`), `RecusaUnica` (o erro original) e `RecusasJuntas` (422 `lote_recusado`, sem rota até a S6.6c) |
| `src/modules/aprovacoes/services/alcada.service.ts` | `faixasDeVarios` e `faixasDeVariosParaConsulta` (no lugar de `faixasPara` e `faixasParaConsulta`) |
| `src/modules/titulos/` | `titulosDasParcelas` no service e no repository (a repetição confere o título de cada parcela) |
| `src/domain/` | `somarEncargos` (`baixas/funcoes-dos-encargos.ts`) e `somarValores` (`valores/somar-valores.ts`) |
| `src/composicao/baixas.ts` | `montarNucleoDaBaixa`, usado por `montarRegistroDeBaixa` |

**Como ficou (S6.6c e S6.6d).** `POST /baixas`, com comprovante, e `titulo.versao` na agenda (D82 b a e, h a k), sem migration.

| Onde | Peça |
| --- | --- |
| `src/modules/baixas/baixas.routes.ts` | `rotasBaixaMultipla`, montada em `/baixas` (`src/app.ts`); a cadeia de escrita é a de `POST /titulos/:id/baixas` |
| `src/modules/baixas/` (entrada e saída) | `BaixaMultiplaValidator` (`MAXIMO_DE_PARCELAS` = 50); `BaixasController.registrarMultipla`; `BaixaMultiplaMapper`; `alocacao.mapper.ts` (`alocacaoParaDto`, usado também pelo `BaixaMapper`); `openapi/baixa-multipla.openapi.ts` e `baixa-multipla.respostas.ts` |
| `src/modules/baixas/services/` | `BaixaMultiplaService`; `FachadaDeVariasParcelas` (`RecusasJuntas`, 15 s); `traduzindoRecusasDoLivro` recebe `tituloIds` |
| `src/modules/titulos/` | `lerTitulos` no repository e `lerVarios` no service (releitura sem trava); `versao` do título em `AgendaDeParcelasRepository`, `ParcelaMapper` e `ParcelaDaAgendaSchema` |
| `src/composicao/baixas.ts` | `montarBaixaMultipla` |

**Como ficou (S6.7).** `POST /movimentacoes/:id/estornar` (D83), só de baixas, e 409 `baixa_estornada` nas duas rotas de baixa; sem migration.

| Onde | Peça |
| --- | --- |
| `src/modules/baixas/` (entrada e saída) | `rotasEstornos` (`baixas.routes.ts`), montada em `/movimentacoes` (`src/app.ts`); `EstornosController`; `EstornarValidator`, `IdDaMovimentacaoValidator`; `EstornoMapper`; `openapi/estornar.openapi.ts` e `estorno.respostas.ts` |
| `src/modules/baixas/services/` | `EstornosService` (a transação, 15 s), `GravacaoDoEstorno`, `retrato-do-estorno.ts` (auditoria); `recusas-do-livro.ts` recebe o mapa de repetidos (`REPETIDOS_DO_LIVRO`, `REPETIDOS_DO_ESTORNO`); `NucleoDaBaixa` recusa a repetição de baixa estornada |
| `src/modules/movimentacoes/` | `buscarPorId` e `inserirEstorno` no repository (`MovimentacaoGravada` com `sentido`, `estornoDeId`, `estornoId`); `buscarPorId` e `lancarEstorno` no `LivroDaBaixaService`; `movimentacoes_valor_baixado` nas conferências antecipadas |
| `src/modules/titulos/` | `desfazer` e `situacoesDasParcelas` (`TituloSobBaixaService`); `subirVersoes` (`TitulosRepository`); `valorDaMovimentacao` e `pagouOutrosTitulos` em `baixas-do-titulo.ts` |
| Domínio | `MovimentacaoGravada.estornoId` (`estorno.ts`, para o 409 levar `detalhes.estornoId`); `acoesDaBaixa` com `estornar` |
| `src/composicao/baixas.ts` | `montarEstornos` |

**Como ficou (S6.8).** `POST /transferencias`, `POST /movimentacoes` e o estorno desses tipos (D84); sem migration. As rotas ficaram em `src/modules/avulsas`, e não em `movimentacoes`, para o livro não depender de seis módulos.

| Onde | Peça |
| --- | --- |
| `src/modules/avulsas/` | as duas rotas (linha `avulsas` acima); `rotasTransferencias` em `/transferencias` e `rotasAvulsas` em `/movimentacoes` |
| `src/modules/baixas/services/` | estorno por tipo: `EstornosService` é a casca; `estorno-por-tipo.ts` (interface), `estorno-de-baixa.ts`, `estorno-de-avulsa.ts`, `gravacao-do-estorno-de-avulsa.ts`, `retrato-do-estorno-de-avulsa.ts`, `chave-do-estorno.ts` |
| `src/modules/movimentacoes/` | `parId` no livro e `buscarPar`; `LivroDasAvulsasService`; `recusas-do-livro.ts` (veio de `baixas`) |
| Outros módulos | `CategoriasParaLancamentoService`, `CentrosParaLancamentoService`, `ContasParaLancamentoService.travarVarias`, `ModulosDaEmpresaService.exigirContratado` |
| Domínio | `avulsa.ts` (`Avulsa.lancar`, tabela por tipo), `acoes-da-movimentacao.ts` |

**Como ficou (S6.9).** Só leitura (D85), com a migration 08g (índice). Domínio: `contas-financeiras/extrato-da-conta.ts` (período efetivo, saldo por dia, recusa `extrato_antes_do_corte`) e `acoesDaMovimentacao` em `baixas/acoes-da-movimentacao.ts` (mapa por tipo; `acoes-da-baixa.ts` passou a usar `podeEstornarBaixa`). Rotas em `movimentacoes.routes.ts`: `rotasMovimentacoes` e `rotasDoLivroNasContas`, esta montada em `/contas` antes de `rotasContas`; composição em `src/composicao/movimentacoes.ts`. O módulo lê títulos, pessoas e categorias por SQL de projeção, sem importar service de `titulos` ou `baixas`. `CentavosSchema` saiu para `src/shared/sql/centavos.ts`, com a variante com sinal. Saldo do extrato somado do livro, nas duas consultas com `retratoUnico`. Rotas: `docs/02` §17.

**Como ficou (S6.10).** Job `saldos.conferir` (D86), sem rota nem migration. `jobs/conferir-saldos.job.ts` coordena (uma transação por empresa; alerta depois do COMMIT) e `jobs/aviso-de-divergencia.ts` monta a chave semanal e a notificação `saldo_divergente`; os admins entram pela porta `AdminsDaPlataforma`, que a composição (`src/composicao/conferencia-de-saldos.ts`) liga ao `CadastroRepository`, e o job entra em `jobs` no `src/composicao/worker.ts`. Detalhe: `docs/02` §10.

**Como ficou (S6.F4, no livro).** A primeira transferência: `UsoDasContasRepository.recebeuTransferencia` (`EXISTS`), exposto pelo `LivroDasAvulsasService`; `TransferenciasService` confere com as contas travadas, antes de lançar, e chama `AvisosDaContaService.primeiraTransferencia`.

**Como ficou (S6.F3).** Pessoa da época (D87), com a migration 08h `20261226150000_movimentacoes_pessoa`; sem rota nem classe nova. Nas baixas, `BaixasConferidas.pessoaId` (`conferencia-da-baixa.ts`) chega a `LivroDaBaixaService` por `gravacao-da-baixa.ts`, e `gravacao-do-estorno.ts` passa `original.pessoaId`. No livro, `MovimentacoesRepository` grava e lê `pessoaId` (nulo nas avulsas e nas pernas da transferência), e `ListagemDeMovimentacoesRepository` junta `pessoas` por `m.pessoa_id` (`TITULOS_E_PESSOA` virou `TITULOS_PAGOS`). Banco: `docs/02` §5.11.

**Como ficou (S6.F5).** Justificativa no desconto ao receber (D89), sem rota nem migration.

| Onde | Peça |
| --- | --- |
| `src/domain/baixas/desconto-ao-receber.ts` | `descontoSemJustificativa` (o sugerido da regra; `null` ao pagar) e `descontoAcimaDoSugerido` |
| `src/modules/baixas/services/` | `justificativa-do-desconto.ts` (`exigirDescontoJustificado`), chamada por `conferirParcelas` (`itens-da-baixa.ts`) depois de `Baixa.registrar`; `justificativa` em `PagamentoDeTitulos` e no `retratoDaBaixa`; `PreviaDaBaixaService` devolve `descontoSemJustificativa` |
| `src/modules/baixas/` (entrada e saída) | `justificativa` em `RegistrarBaixaValidator` e `BaixaMultiplaValidator`; `PreviaDaBaixaMapper` e `openapi/` |

### P14 — Extratos e conciliação

Domínio pronto (S7.1a a S7.1d), migration 09 (S7.2a), leitura do arquivo (S7.3a) importação OFX com prévia (S7.3b), confirmar, descartar e desfazer (S7.4) e modelos de CSV com importação CSV (S7.5); o resto planejado. Fatias e dependências no `docs/03` S7. Regras: D90, D91, D97 a D100.

| Camada | Peças |
| --- | --- |
| `src/domain/extratos/` (pronto) | `textoDoArquivo`; `LeitorDeExtrato` (interface: `ler(texto, contexto)` → `ResultadoDaLeitura`); `ColetorDaLeitura`, `RecusaDoArquivo`; `valorDoOfx`/`valorDoCsv`, `dataDoOfx`/`dataDoCsv`, `compararConta` e `compararNumero`, `conferirSaldoInformado`, `ehLinhaDeSaldo`. Sem `RegistroDeLeitores`: o formato sai do pedido (com mapeamento é CSV) |
| `extratos/ofx/` (pronto) | `LeitorOfx`; `marcasDoOfx`, `MontadorDeBlocos`, `BlocoDoOfx`, `ConferenteDeTextoSolto`, `LeitorDeTransacao`, `escolherConta`, `resumoDoOfx` |
| `extratos/csv/` (pronto) | `LeitorCsv`, `MapeamentoCsv`; `LinhasDoCsv`, `ColunasDoCsv`, `LeitorDeLinhaCsv`, `formaDoValor` (`com_sinal`, `com_dc`, `debito_credito`) |
| Duplicidade e estados (pronto) | `ClassificadorDeLinhas`; `regrasDeCorrespondencia` → `ComCodigoRegra`, `SemCodigoRegra`, `CodigoReaproveitadoRegra`; `IndiceDeGravadas`, `ContadorDeOcorrencias`, `impressaoDigital`, `normalizarDescricao`; `maquinaDaImportacao` |
| `src/domain/conciliacao/` (pronto) | `PontuadorDeConciliacao`; `criteriosDeConciliacao` → `ValorExatoCriterio`, `DataProximaCriterio`, `TextoSemelhanteCriterio` (sem interface comum: cada um atua num momento); `Candidata` → `MovimentacaoCandidata`, `ParcelaCandidata`; `Concorrentes`, `MelhoresDaLinha`, `TextosDasPessoas`, `documentosNoTexto`; `maquinaDaConciliacao` |
| `arquivos` e armazenamento (pronto) | `ler(chave, maximoBytes)` → `LeituraDoArquivo` (`lido`, `ausente`, `grande_demais`) na porta `ArmazenamentoDeArquivos` (`ArmazenamentoVercelBlob`, `ArmazenamentoIndisponivel`, em memória); `bytesAteOLimite`, `diagnosticoDaFalha`; `ArquivosService.lerConteudo`, sem `Ator` (a permissão é a de quem chama: `extratos.importar` no `POST /importacoes`) |
| `extratos` (pronto, S7.3b) | `rotasImportacoes`, `ImportacoesController`; `ImportacoesService` (criar), `PreviaService`, `ProcessamentoDeExtratosService`, `LeituraDoArquivo` (serviço; `LeitoresPorFormato`), `TransicoesDoSistema`, `traduzindoRecusasDaImportacao`, `semConteudoNoErro`; `ImportacoesRepository`, `ImportacaoLinhasRepository`, `ExtratoLinhasRepository`, `linhasDaPrevia`; `ImportacaoMapper`; `CriarImportacaoValidator`, `IdDaImportacaoValidator`, `VerPreviaValidator`; `ImportacaoSchema`, `PreviaSchema`, `ROTAS_IMPORTACOES`; composição em `src/composicao/extratos.ts` |
| fora do módulo (pronto, S7.3b) | `ContasParaExtratoService` (`contas-financeiras`: `travarParaImportar`, `obter`, `travar`); `SemAuditoria`, `ExecutorSemAuditoria` e `montarExecutorSemAuditoria`; `TarefaDaFila.aoEsgotar` (`AgendadorDeJobs`: fila `<fila>.esgotados`); `cortarTexto` (`domain/extratos/cortar-texto.ts`); `avisosGravados`; `contasGravadas`, `descricaoGravada` (`domain/extratos/limites-da-gravacao.ts`); `Resposta.comPagina` |
| `extratos` (pronto, S7.4) | `AcoesDaPessoa` (trava, confere e muda o status com auditoria), `ConfirmacaoDaImportacaoService`, `DesistenciaDaImportacaoService` (descartar e desfazer), `conferirConfirmacao` (`services/regras-da-confirmacao.ts`), `contextoDaImportacao`, `previaDesatualizada`; `LinhasDesfeitasRepository`, `UsoNoExtratoRepository`; `ConfirmarImportacaoValidator`, `DescartarImportacaoValidator`, `DesfazerImportacaoValidator`; `ImportacaoConfirmadaSchema`, `ImportacaoDesfeitaSchema`; `UsoEmQualquerLugar` (`contas-financeiras`) |
| `extratos` (pronto, S7.5) | `rotasMapeamentosCsv`, `MapeamentosCsvController`, `MapeamentosCsvService`, `MapeamentoDaImportacaoService`, `traduzindoConflitosDoMapeamento`, `retratoDoMapeamento`; `MapeamentosCsvRepository`, `MapeamentoCsvMapper`; `ConfigDoMapeamentoSchema`, `CriarMapeamentoCsvValidator`, `AlterarMapeamentoCsvValidator`, `ListarMapeamentosCsvValidator`, `IdDoMapeamentoCsvValidator`; `MapeamentoCsvSchema`, `ModeloGenericoSchema`, `ROTAS_MAPEAMENTOS_CSV`; no domínio, `colunaEmConflito` e `MODELO_GENERICO` (`extratos/csv/`) |
| `conciliacao` (pronto, S7.6) | `rotasConciliacao`, `ConciliacaoController`; `SugestoesService` (calcula na consulta), `DisputasService`, `daMovimentacao`/`daParcela` (`candidatas-da-linha.ts`); `AjusteDasConsultasRepository` (desliga o JIT na transação; desde a S7.9c em `src/infra/db`); `SugestaoMapper`; `ListarSugestoesValidator`; `LinhaComSugestoesSchema`, `ROTAS_CONCILIACAO`; composição em `src/composicao/conciliacao.ts` |
| fora do módulo (pronto, S7.6) | `ContasParaConciliarService` (`contas-financeiras`, `exigirAtiva`); `LinhasPendentesService` e `LinhasPendentesRepository` (`extratos`); `LivroAConciliarService` e `MovimentacoesAConciliarRepository` (`movimentacoes`); `ParcelasAConciliarService` e `ParcelasAConciliarRepository` (`titulos`); no domínio, `AlvoDaConciliacao`, `ContagemPorAlvo`, `linhasQueCabem`/`passaDoLimite` (`limites-das-sugestoes.ts`), `motivosDa` |
| `conciliacao` (pronto, S7.7a) | `ConciliacoesService` (conciliar), `ConferenciaDaConciliacao`, `traduzindoRecusasDaConciliacao`; `ConciliacoesRepository`; `ConciliacaoMapper`; `ConciliarValidator`; `ConciliacaoSchema`, `ROTA_CONCILIAR`; no domínio, `LadoDaConciliacao` e `exigirSomaIgual` (`conciliacao/lado-da-conciliacao.ts`) |
| fora do módulo (pronto, S7.7a) | `MovimentacoesConciliadasService` e `MovimentacoesConciliadasRepository` (`movimentacoes`, usados pelos dois estornos); `ContasParaConciliarService.travarAtiva`; `escolhidas` em `LinhasPendentesService` e `LivroAConciliarService` |
| `conciliacao` (pronto, S7.7b) | `rotasExtratos`, `ExtratosController`; `CriacaoPelaLinhaService`, `LinhaALancarService`, `TransacaoDaCriacao`, `LigacaoDaConciliacao` (miolo tirado de `ConciliacoesService`, usado pelas duas rotas); `CriacaoPelaLinhaMapper`; `CriarPelaLinhaValidator`, `IdDaLinhaValidator`; `ROTA_CRIAR_PELA_LINHA`; no domínio, `avulsaDaLinha` (`conciliacao/avulsa-da-linha.ts`) e `Avulsa.passaPorAprovacao` |
| fora do módulo (pronto, S7.7b) | `LancamentoDeAvulsaService` (`avulsas`; `montarLancamentoDeAvulsa`); `LinhasPendentesService.buscar` (`extratos`); `LivroAConciliarService.criadaPelaLinha` (`movimentacoes`) |
| `conciliacao` (pronto, S7.7c) | `AceiteDeSugestoesService`, `AvaliacaoDasSugestoes` (tirada de `SugestoesService`, usada pelo `GET` e pelo aceite), `ConferenciaDosPares`; `ConferenciaDaConciliacao.exigirLivres`, `LigacaoDaConciliacao.ligarPares`, `ConciliacoesRepository.criarVarias`; `AceitarSugestoesValidator`; `ROTA_ACEITAR_SUGESTOES`; no domínio, `paresQueMudaram` (`conciliacao/pares-da-sugestao.ts`) |
| fora do módulo (pronto, S7.7c) | `LinhasPendentesService.pendentesPorId` (`extratos`); `LivroAConciliarService.estornadas` (`movimentacoes`) |
| `extratos` (pronto, S7.8a) | guard `importacao_com_lancamento` (`importacao.maquina.ts`), conferido por `DesistenciaDaImportacaoService` com a conta travada e por `PreviaService` (tira `desfazer` de `acoesPermitidas`) |
| fora do módulo (pronto, S7.8a) | `LivroAConciliarService.soltasDaImportacao` (`movimentacoes`, o mesmo critério de `criadaPelaLinha`) |
| `conciliacao` (pronto, S7.8b) | `DesfazerConciliacaoService`; `ConciliacoesRepository.contaDa` e `obter`; `ConciliacaoMapper.paraDto`; `DesfazerConciliacaoValidator`, `IdDaConciliacaoValidator`; `ROTA_DESFAZER_CONCILIACAO` |
| fora do módulo (pronto, S7.8b) | `ContasParaConciliarService.travar` (`contas-financeiras`, a conta ativa ou não) |
| `conciliacao` (pronto, S7.9b) | `ExtratosController.listar`; `ConsultaDeExtratosService`; `LinhaDoExtratoMapper`; `ListarExtratosValidator`; `LinhaDoExtratoSchema`, `ROTA_LISTAR_EXTRATOS`; `ConciliacoesRepository.tamanhosDas`; no domínio, `situacaoDaLinha` e `acoesDaLinha` (`conciliacao/acoes-da-linha.ts`) |
| fora do módulo (pronto, S7.9b) | `LinhasDoExtratoService` e `LinhasDoExtratoRepository` (`extratos`); `ContasParaConciliarService.exigirDaEmpresa`; `MovimentacoesConciliadasService.daConciliacao` (`movimentacoes`); `consultarPorConjunto` (`src/infra/db`) |
| `conciliacao` (pronto, S7.9c) | `ConciliacaoController.pendentes` e `pendentesNoLivro`; `PendentesService`; `PendentesMapper`; `PendentesSchema`, `PendentesNoLivroSchema`, `ROTA_PENDENTES`, `ROTA_PENDENTES_NO_LIVRO`; no domínio, `SITUACOES_NA_CONCILIACAO` (`conciliacao/situacao-da-movimentacao.ts`) |
| fora do módulo (pronto, S7.9c) | `PendentesDoExtratoService`, `ContagemDoExtratoRepository`, `PeriodosDoExtratoRepository` (`extratos`); `SituacaoNaConciliacaoService`, `SituacaoNaConciliacaoRepository` (critério único em `situacao-na-conciliacao.sql.ts`) e a porta `PeriodosDoExtrato` (`movimentacoes`); `ContasParaConciliarService.todas`; `AjusteDasConsultasRepository` (`src/infra/db`, agora com prazo no banco, usado também por `GET /movimentacoes`) |
| Job (pronto, S7.3b) | `ProcessarExtrato` (fila `extratos.processar`), criado pelo destino `EnfileirarProcessamento` do evento `importacao.criada`; `EncerrarLeitura` (fila `extratos.encerrar`, `aoEsgotar` do anterior), com `EncerramentoDaLeituraService`. A confirmação é síncrona e não há job de sugestão |

**Banco — migration 09 `extratos`** (`20261227100000_extratos`, S7.2a: `mapeamentos_csv`, `importacoes_extrato`, `importacao_linhas`, `extrato_linhas`; `docs/02` §5.12) e 09b `conciliacoes` (`20261228100000_conciliacoes`, S7.2b; §5.13). Tabelas em `docs/02` §4.
**Ordem das travas.** Importação, linhas e conciliação só são tocadas com a conta em `FOR UPDATE`, o que serializa confirmar, conciliar, desfazer e estornar.
**Contrato:** tags `Extratos` (`importacoes.criar`, `importacoes.obter`, `importacoes.confirmar`, `importacoes.descartar`, `importacoes.desfazer`, `extratos.listar`, `mapeamentosCsv.*`) e `Conciliação` (`conciliacao.sugestoes`, `conciliacao.conciliar`, `extratos.criarMovimentacao` (S7.7b), `conciliacao.aceitarSugestoes` (S7.7c), `conciliacao.desfazer` (S7.8b), `conciliacao.pendentes`, `conciliacao.pendentesNoLivro` (S7.9c)).
**Testes:** exemplos no formato padrão e, para o portão, arquivos reais anonimizados (Sicoob e outro banco); reimportar não duplica; nada entra sem confirmação; critérios "Bancário e conciliação".

### P15 — Recorrências

| Camada | Classes |
| --- | --- |
| Domínio (S8.1) | `Frequencia` (interface: `dataDe`, `indicePerto`) → `FrequenciaEmDias` (semanal = 7) e `FrequenciaEmMeses` (dia 31 → último dia; anual = 12), por `montarFrequencia`; `FimDaRecorrencia` (data ou quantidade); `GeradorDeDatas` (`aPartirDe`, `depoisDe`); `valorVigente`; `recorrencia.maquina.ts` |
| Domínio (S8.3a) | `conferirRecorrenciaNova` (`recorrencia-nova.ts`: início, datas, rateio, encargos); `conferirEncargos` e `encargosAGravar`; competência (`competencia-da-recorrencia.ts`); `valorAtual` |
| Domínio (S8.3b) | `planejarEdicaoDaRecorrencia` (`edicao-da-recorrencia.ts`), `campos-da-edicao.ts`, `valores-da-recorrencia.ts` (`conferirValor`, vigência, limite de 120), `justificativa-da-recorrencia.ts` (`descontoAumentou`, `valorDiminuiu`), `valoresAUsar` |
| `recorrencias` (S8.3a: criar, listar, ver) | `RecorrenciasController`; `RecorrenciasService` (criar); `ConsultaDeRecorrenciasService` (listar, obter); `LeituraDeRecorrencias`; `RecorrenciasRepository`, `RecorrenciaRateiosRepository`, `RecorrenciaValoresRepository`; `RecorrenciaMapper`; `CriarRecorrenciaValidator`, `ListarRecorrenciasValidator`, `IdDaRecorrenciaValidator`; composição em `src/composicao/recorrencias.ts` |
| `recorrencias` (S8.3b: editar, alterar e corrigir valor) | `EdicaoDeRecorrenciaService`; `ValoresDaRecorrenciaService`; `EscritaEmRecorrenciaService` (trava, releitura, auditoria); `conflitos-da-recorrencia.ts`, `justificativa-da-mudanca.ts`, `retratos-da-recorrencia.ts`; `RecorrenciaGeracoesRepository`; `EditarRecorrenciaValidator`, `AlterarValorValidator`, `CorrigirValorValidator`, `IdDoValorValidator` (campos comuns em `campos-da-recorrencia.ts`) |
| Domínio (S8.3c) | `acoesDaRecorrencia` (`acoes-da-recorrencia.ts`); `decisao-da-proxima-data.ts` (`proximaDataAoRetomar`, `dataDoProximoTitulo`, `datasPuladas`, `proximaDataAoPular`, `exigirConfirmavel`) |
| Reuso | `ConferenciaDeReferenciasService` (em `titulos`: pessoa, categorias, centros e conta, D117 c; `conferirTroca` na edição); `src/infra/ids/ids-em-ordem.ts` |
| `recorrencias` (S8.3c: estados, próxima data, títulos gerados) | `EstadosDaRecorrenciaService` (pausar, retomar, cancelar, pelo `ExecutorDeTransicao`); `ProximaDataDaRecorrenciaService` (pular, confirmar duplicidade); `VisaoDeRecorrencias` (o "hoje" da empresa e o ator, para o DTO); `listarTitulos` em `ConsultaDeRecorrenciasService`; `MudarEstadoValidator`, `DecidirDataValidator`, `ListarTitulosGeradosValidator`; `openapi/estados-da-recorrencia.openapi.ts` |
| Domínio (S8.4) | `geracao-do-titulo.ts` (`dataAGerar`, `geraAgora`, `proximaDataAposGerar`, `tituloDaData`); `bloqueio-da-geracao.ts` (`bloqueioDaRecusa`); `competenciaDoTitulo`; `encargosNoVencimento` |
| `recorrencias` (S8.4: geração) | `GeracaoDeTitulosService` (uma transação `comSistema` por data, até 100); `AvisoDeBloqueio`; `PedidoDeGeracao` (chamado pelos services de escrita); `eventos/eventos-da-recorrencia.ts` e `EnfileirarGeracao`; `jobs/gerar-recorrencias.job.ts` (`GerarRecorrencias`, diário) e `jobs/gerar-uma-recorrencia.tarefa.ts` (`GerarUmaRecorrencia`); novos métodos em `RecorrenciasRepository` (`aGerar`, `autoria`, `avancarAposGerar`, `bloquear`) e `RecorrenciaGeracoesRepository.inserir`; composição em `src/composicao/geracao-de-recorrencias.ts`, ligada em `worker.ts` |
| Reuso (S8.4) | `TitulosService.criarDaRecorrencia` (montagem `montarTitulosDoWorker`, com `montarAlcadaDoWorker` e `ModulosDasEmpresasService.contratadosNa`; RN-11); `VinculosDaEmpresaService.empresaAtiva`; `NotificacoesService.notificar`; `ExecutorDeTransicao` (`encerrar`; `ocorrencias_geradas` em `TABELAS_COM_ESTADO`) |
| Atraso longo (S8.F1, D121) | Domínio: `atrasoSemLiberacao` e `MAXIMO_DE_DIAS_DE_ATRASO` (30), `proximaDataAoPularAtrasadas`, `exigirAtrasoAConferir`, `ATRASO_A_CONFERIR`, ações `gerar_atrasadas` e `pular_atrasadas`. Módulo: `ProximaDataDaRecorrenciaService.gerarAtrasadas` e `pularAtrasadas`; `RecorrenciasRepository.liberarAtraso` (e a confirmação de duplicidade libera a data vencida); `GerarAtrasadasValidator`, `PularAtrasadasValidator`; bloqueio na `GeracaoDeTitulosService` e texto em `AvisoDeBloqueio` |

**Banco — migration 10 `recorrencias`** (`20270101233323_recorrencias`; `docs/02` §5.14) e **10b `recorrencias_atraso`** (`20270102150739_recorrencias_atraso`, S8.F1).
**Contrato:** tag `Recorrências` — prontas: `recorrencias.criar`, `recorrencias.listar`, `recorrencias.obter` (S8.3a), `recorrencias.editar`, `recorrencias.alterarValor`, `recorrencias.corrigirValor` (S8.3b), `recorrencias.pausar`, `recorrencias.retomar`, `recorrencias.cancelar`, `recorrencias.pularData`, `recorrencias.confirmarDuplicidade`, `recorrencias.listarTitulos` (S8.3c), `recorrencias.gerarAtrasadas`, `recorrencias.pularAtrasadas` (S8.F1).
**Testes:** critérios "Recorrências"; job rodando duas vezes não duplica (`geracao-do-titulo.test.ts`, `geracao-na-fila.test.ts` e `recorrencias-{geracao,bloqueios,job}.int.test.ts`). Atraso longo e categorias: `recorrencias-atraso.int.test.ts` (módulo e `src/infra/db`) e `recorrencias-categorias.int.test.ts`.

### P16 — Grupos econômicos

| Camada | Classes |
| --- | --- |
| Infra | `Banco.comGrupo(ator, op)` (somente leitura) e `Banco.comIntragrupo(ator, { origem, destino }, op)` |
| Middleware | `contextoGrupo` (grupo da sessão validado contra `grupo_usuarios`) |
| `grupos` | `GruposController` (`trocar-para-grupo`, empresas do grupo), `GruposService`, `PessoasEspelhoService` (cada empresa do grupo vira pessoa nas outras) |
| `intragrupo` | `IntragrupoController`; `TransferenciasIntragrupoService`, `EmprestimosIntragrupoService` (movimentações + títulos espelhados), `EstornoIntragrupoService`; `OperacoesIntragrupoRepository`; regras `MesmoGrupo`, `PermissaoNasDuasEmpresas` (RN-16) |

**Banco — migration 11 `grupos_rls_consolidado`** (políticas de leitura consolidada e escrita intragrupo; `operacoes_intragrupo`; `pessoas.organizacao_espelho_id`).
**Contrato:** tag `Grupo econômico` — `auth.trocarParaGrupo`, `grupos.empresas`, `intragrupo.transferir`, `intragrupo.emprestar`, `intragrupo.estornar`, `intragrupo.listar`. Erros `sem_vinculo_grupo`, `sem_permissao_contraparte`, `contas_de_grupos_diferentes`.
**Testes:** critérios "Grupos econômicos"; RLS de grupo (sem vínculo = 0 linhas; `comGrupo` recusa escrita); falha numa ponta = nada gravado.

### P17 — Leituras: fluxo de caixa, DRE e dashboard

| Camada | Classes |
| --- | --- |
| Domínio | `MontadorDeFluxo` (realizado só com movimentações — RN-03; previsto pelas parcelas; vencidos à parte — P-06); `Granularidade` (interface) → `DiariaGranularidade`, `SemanalGranularidade`, `MensalGranularidade`; `Projecao` (7/15/30/90); `MontadorDeDRE` (competência — RN-02; patrimoniais fora) + `LinhaCalculada`; `EliminacaoIntragrupo` e `Consolidador` (RN-15); `Indicador` (interface: `calcular`, `composicao`) → `SaldoDisponivelIndicador`, `TotalAPagarIndicador`, `TotalAReceberIndicador`, `VencidosIndicador`, `ReceitaDoPeriodoIndicador`, `DespesaDoPeriodoIndicador`, `ResultadoOperacionalIndicador`; `RegistroDeIndicadores` |
| `fluxo-de-caixa` | `FluxoDeCaixaController`, `FluxoDeCaixaService` (individual e consolidado), `LeiturasDeFluxoRepository` (`$queryRaw` + Zod) |
| `dre` | `DreController`, `DreService` (+ composição da linha), `LeiturasDeDreRepository` |
| `dashboard` | `DashboardController`, `DashboardService` (usa o `RegistroDeIndicadores`; composição de cada indicador) |

**Banco — migration 12 `indices_leitura`** (só índices).
**Contrato:** tags `Fluxo de caixa` (`fluxo.obter`, `fluxo.projecao`, `fluxo.previstoRealizado`), `DRE` (`dre.obter`, `dre.composicaoDaLinha`), `Dashboard` (`dashboard.obter`, `dashboard.composicao`) e as versões de grupo (`grupo.fluxo`, `grupo.dre`, `grupo.dashboard`, `grupo.comparativo`).
**Testes:** cenários fechados em centavos; competência de março paga em abril; todo indicador = soma da composição; consolidado = soma − intragrupo.

### P18 — Relatórios, exportação e auditoria

| Camada | Classes |
| --- | --- |
| Domínio | `Relatorio<F, L>` (interface: `filtros`, `colunas`, `linhas`, `totais`) e `RegistroDeRelatorios`; uma classe por relatório: `ContasAPagarRelatorio`, `ContasAReceberRelatorio`, `InadimplenciaRelatorio`, `FluxoDeCaixaRelatorio`, `DreRelatorio`, `DreConsolidadaRelatorio`, `DespesasPorCategoriaRelatorio`, `DespesasPorFornecedorRelatorio`, `ReceitasPorClienteRelatorio`, `MovimentacoesBancariasRelatorio`, `ConciliacoesPendentesRelatorio`, `AuditoriaRelatorio` |
| Infra | `Exportador` (porta) → `XlsxExportador`, `CsvExportador`, `PdfExportador`; `RegistroDeExportadores` |
| `relatorios` | `RelatoriosController` (uma rota por relatório, mesmo formato), `RelatoriosService` |
| `exportacoes` | `ExportacoesController`, `ExportacoesService`, `ExportacoesRepository` |
| `auditoria` | `AuditoriaController`, `AuditoriaService` (filtros; histórico padronizado por entidade) |
| Jobs | `GerarExportacaoJob` (+ notificação), `LimparExportacoesJob` |

**Banco — migration 13 `exportacoes`.**
**Contrato:** tags `Relatórios` (`relatorios.<nome>` para os 12), `Exportações` (`exportacoes.criar`, `exportacoes.listar`, `exportacoes.url`), `Auditoria` (`auditoria.listar`, `<entidade>.historico`).
**Testes:** totais da exportação = totais da tela; exportação grande vai para job.

### P19 — Cobrança (Asaas)

| Camada | Classes |
| --- | --- |
| Domínio | Interfaces `ProvedorDeCobranca`, `ProvedorDePagamento`, `ProvedorFiscal` (02 §11) — separadas (D15); `cobranca.maquina.ts` |
| Infra | `ClienteAsaas` (HTTP, tempo limite, erros), `AsaasProvedorDeCobranca` (implementa a porta), `InterpretadorDeEventosAsaas` (valida token, normaliza evento); `RegistroDeProvedores` (escolhe por empresa); segredos com `CifraDeSegredos` |
| `integracoes` | `IntegracoesController`, `ConexoesService` (conectar, testar, desligar; conta gateway) |
| `cobrancas` | `CobrancasController`, `WebhookAsaasController` (só grava a inbox e responde 200); `CobrancasService` (emitir, cancelar, listar), `BaixaPorProvedorService` (baixa bruta + taxa como despesa — RN-21, via `BaixasService` e `MovimentacoesService`); `CobrancasRepository`, `IntegracaoEventosRepository` |
| Jobs | `TriagemDeCobrancasJob` (inbox → baixa, idempotente — RN-22), `ConferirCobrancasJob` (diário) |

**Banco — migration 14 `cobranca_integracoes`.**
**Contrato:** tag `Cobranças` — `integracoes.asaas.*`, `cobrancas.emitir`, `cobrancas.cancelar`, `cobrancas.listar`, `webhooks.asaas` (acesso `publica`, validado por token).
**Testes:** sandbox do Asaas; webhook repetido não gera segunda baixa; webhook perdido recuperado pela conferência.

### P20 — Produção

| Item | Classes / ações |
| --- | --- |
| Cobrança da assinatura | `FaturarMesJob`, `FaturasPlataformaVencidasJob` (do ZGo, adaptados: uma fatura por assinatura vigente — empresa ou grupo) |
| Segurança | `seguranca.int.test.ts` com o checklist de 02 §15 |
| Observabilidade | Alertas: outbox travado, saldo divergente, inbox parada, exportação falhando |
| Deploy | `render.yaml` revisado, variáveis, `npm run db:papeis` no deploy, primeiro teste de restauração (PITR). **Só com sua confirmação** |
| Migração do 1º cliente | `ImportadorDePlanilha` (P-14): pessoas, categorias, títulos em aberto, saldos iniciais, com pré-visualização e conferência de totais |

---

## Parte D — Checklist de saída de cada parte

- [ ] Classes da parte criadas, cada uma com uma responsabilidade, montadas só em `composicao/`
- [ ] Domínio com testes de unidade
- [ ] Migration criada pelo script, completada à mão, `db:verificar` sem diferença
- [ ] Rotas com `exigirModulo` + `exigir` + `idempotencia` (mutação) + validador
- [ ] `openapi/<modulo>.openapi.ts` com `modulo`, `permissao`, `regras`, `erros`; `npm run openapi` e JSON commitado
- [ ] Testes de integração: feliz, 403 papel, 403 módulo, 404 outra empresa, corrida (se houver)
- [ ] Auditoria em toda ação financeira
- [ ] Catálogo de rotas (02 §17) e tabelas (02 §4) atualizados
- [ ] Verificação completa verde; commit; **parar e reportar** (protocolo do 03)
