---
name: documentar-api
description: Atualiza a documentação do ZFlow a partir do que mudou no zflow-api — catálogo de rotas para o painel (docs/02 §17) conferido contra o contrato/openapi.json gerado, tabelas (§4), estados (§8), erros (§13), decisões e pendências (docs/01), checkboxes e portões (docs/03) e partes (docs/04) — sem duplicar conteúdo nem expor segredos. Use ao fim de toda tarefa com rota, tabela, estado, erro ou pendência nova, no portão de sprint, ou para registrar uma decisão do usuário.
argument-hint: "[vazio = o que mudou e não foi commitado | S<n>.<m> | <decisão ou tema>]"
allowed-tools: Bash(git status *), Bash(git diff *)
---

# Documentar a API

Tema: **$ARGUMENTS**

## O que mudou

!`git status --short || true`

!`git diff HEAD --stat || true`

## 1. Levantar

- Rotas: `src/modules/*/openapi/*.openapi.ts` alterados e o diff de `contrato/openapi.json` (operationId, `x-modulo`, `x-permissao`, `x-regras`, erros).
- Tabelas e estados: `prisma/schema.prisma`, migrations novas, `src/domain/estados/*.maquina.ts`.
- Erros: códigos novos em `ErroRegra`/`ErroConflito`/`ErroPermissao`.
- Decisões do usuário nesta conversa (com data) e pendências novas.

## 2. Escrever no lugar certo

Mapa em `.claude/skills/documentar-api/mapa-da-documentacao.md`. Regras em `.claude/rules/contrato-e-documentacao.md`.

**Linha do catálogo (02 §17), uma por rota:**

| Método e rota | Permissão · módulo | Corpo / consulta | Resposta | Erros | Tarefa |
| --- | --- | --- | --- | --- | --- |
| `POST /titulos/:id/cancelar` | `titulos.cancelar` · contas_a_pagar | `motivo` (≥ 10) | `TituloDto` + `acoesPermitidas` | 404 · 409 `estado_alterado` · 422 `titulo_com_baixas` | S4.7 |

Abaixo da tabela da área, quando a rota tiver comportamento que o JSON não mostra: regra (RN-xx), efeitos (auditoria, notificação, outbox), exemplo de erro com `detalhes`.

## 3. Conferir

- Toda rota do diff do contrato está no catálogo; nenhuma rota no catálogo que não exista no código.
- Caminhos, nomes de classe e comandos citados existem.
- Checkbox `[x]` no 03 só com verificação verde informada.
- Nada de segredo ou valor real de variável.

## 4. Entregar

Resumo por arquivo do que foi atualizado. Não commite (o commit é da tarefa, com OK do usuário).
