---
name: criar-migration
description: Cria uma migration do zflow-api (Prisma 7 + PostgreSQL 16) seguindo a sequência do docs/03 — schema.prisma, script do Prisma, SQL manual com RLS por empresa e por grupo, GRANT sem DELETE para zflow_app, CHECK de estados, triggers de imutabilidade e updated_at, índices únicos parciais, exclusion constraints, FKs compostas — aplicada só no banco local e conferida com db:verificar e testes de integração. Use para qualquer mudança de schema.
argument-hint: "<número e nome da sequência, ex.: 06 titulos>"
---

# Criar uma migration

Migration: **$ARGUMENTS**

Modelos de SQL em `.claude/skills/criar-migration/referencia.md`.

## 1. Antes

- Confira a linha da migration na tabela "Sequência de migrations" do `docs/03-plano-de-desenvolvimento.md` e as tabelas em `docs/02-documentacao-tecnica.md` §4 (colunas, índices-chave). Coluna que não está no 02 → combine com o orquestrador antes.
- `git status --short`; leia o `schema.prisma` e as migrations anteriores que tocam as mesmas tabelas.
- Regras: `.claude/rules/banco-de-dados.md` e `.claude/rules/financeiro.md`.

## 2. Modelar no `schema.prisma`

Nomes em pt-BR com `@@map`/`@map`; `organizacao_id` + FK composta `(organizacao_id, x_id)`; dinheiro `@db.Decimal(15, 2)`; datas de negócio `@db.Date`; instantes `@db.Timestamptz(6)`; `versao Int @default(1)` em tabela mutável; estado em `String`.

## 3. Gerar e completar

```bash
npm run db:migrate:criar -- --name <nome>
```

Complete o `migration.sql` gerado, dentro de `BEGIN; ... COMMIT;`, com um comentário curto por bloco:

1. `CHECK` dos estados (espelhando `src/domain/estados/*.maquina.ts`) e de valores (`valor > 0`, soma de rateio verificada no service).
2. `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` + políticas (empresa; leitura consolidada de grupo; escrita intragrupo; sistema; admin).
3. `GRANT SELECT, INSERT, UPDATE ON ... TO zflow_app` (sem DELETE; tabela técnica pode ter).
4. Triggers: `updated_at`; imutabilidade (`movimentacoes`, `aprovacao_decisoes`, `auditoria_logs`); criador ≠ aprovador (07).
5. Índices: únicos parciais (linha digitável, FITID, estorno), cobertura de listagens com `organizacao_id` à frente, parciais para pendentes.
6. Exclusion constraint (vigência de assinatura), quando a tabela pedir.

## 4. Aplicar e provar (só local)

```bash
npm run db:migrate:dev
npm run db:verificar
npm run typecheck
npm run test:int
```

Com o `qa-engineer`: teste de integração que prova RLS (outra empresa = 0 linhas), `GRANT` (DELETE recusado) e imutabilidade (UPDATE/DELETE recusados), quando a migration cria esses itens.

## 5. Relatar

Tabelas e índices criados; trechos manuais e por quê; impacto em produção (trava, backfill, rollback); verificações com resultado real. Tabela com estado nova → avisar o backend-developer para `tabelas-com-estado.ts`.
