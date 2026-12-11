---
paths:
  - "prisma/**"
  - "src/infra/db/**"
  - "src/modules/*/repositories/**"
---

# Banco de dados (Prisma 7 + PostgreSQL 16)

Referência: `docs/02-documentacao-tecnica.md` §4 (tabelas), §5 (RLS e grupos), §7 (livro e concorrência). Sequência das migrations: `docs/03` "Sequência de migrations". O `schema.prisma` é a fonte das colunas; as migrations, de tudo que o Prisma não representa.

- **Migration aplicada nunca é editada.** Nova: `schema.prisma` → `npm run db:migrate:criar -- --name <nome>` → SQL manual (RLS, `GRANT`, `CHECK`, trigger, índice parcial, exclusion constraint) dentro de `BEGIN; ... COMMIT;` → `npm run db:migrate:dev` (só local) → `npm run db:verificar` sem diferença. Schema e migration no mesmo commit.
- **Convenções:** tabela no plural em `snake_case` pt-BR (`@@map`), campo `camelCase` com `@map`; `uuid` (UUIDv7 na aplicação); `timestamptz` UTC; datas de negócio em `date`; **dinheiro `numeric(15,2)`** → `Prisma.Decimal` → `Dinheiro`; estados em `text` + `CHECK` espelhando `src/domain/estados`; `versao int` em tabela mutável.
- **Tenant:** `organizacao_id` + política RLS (`app_org()`, `app_admin()`, `app_sistema()`) em toda tabela de empresa; FK composta `(organizacao_id, x_id)`; `GRANT` para `zflow_app` **sem DELETE**.
- **Grupo:** leitura consolidada só com `app_grupo()` + `app_usuario_no_grupo()`; escrita intragrupo só com `app_org_contraparte()` + `app_mesmo_grupo()`; `app_somente_leitura()` recusa escrita. Funções `SECURITY DEFINER` com `search_path` fixo.
- **Imutáveis (trigger recusa UPDATE e DELETE):** `movimentacoes`, `aprovacao_decisoes`, `auditoria_logs`. Correção é estorno.
- **Integridade financeira no banco:** índice único parcial da linha digitável (RN-07a); `estorno_de_id` único; `chave_idempotencia` única por empresa; `(conta_id, fitid)` e `(conta_id, impressao_digital)` únicos; `recorrencia_geracoes (recorrencia_id, data_referencia)` único; exclusion constraint de vigência em `assinaturas_plataforma`.
- **Repository:** sempre recebe `tx`; não decide permissão nem estado; `select` explícito; paginação por cursor; lock de conta e parcela com `SELECT ... FOR UPDATE` em ordem fixa (por `id`).
- **SQL cru** só com `$queryRaw`/`$executeRaw` e `Prisma.sql`/`Prisma.join`; nome dinâmico por `identificador()` de lista fechada; resultado validado por Zod. `$queryRawUnsafe`/`$executeRawUnsafe` proibidos.
- **Índices:** toda listagem, leitura de relatório ou varredura de job nova tem índice que a cubra, com `organizacao_id` à frente; pendentes com índice parcial.
- **Nunca:** `migrate dev`/`reset` fora da máquina local; migration com o usuário da aplicação; seed fora do banco local; conectar em banco remoto.
