---
name: criar-api
description: Padrão para criar ou alterar um endpoint no zflow-api — validator Zod estrito, regra de negócio, repository com tx, service com comTenant/ExecutorDeTransicao/Auditor/outbox, mapper com DTO por papel e acoesPermitidas, controller, rota com exigirModulo + exigir + idempotência, composição, contrato JSON (RotaDocumentada com modulo, permissao, regras e erros) e testes de integração. Use ao adicionar ou mudar qualquer rota da API.
argument-hint: "<método e caminho, ex.: POST /titulos/:id/cancelar>"
---

# Criar ou alterar um endpoint

Endpoint: **$ARGUMENTS**

Esqueletos de código (adaptados do ZGo ao domínio financeiro) em `.claude/skills/criar-api/referencia.md`.

## 1. Decida antes de codar

- **Rota:** mudança de estado é ação nomeada (`POST /titulos/:id/cancelar`), nunca `PATCH status`. Prefixos em `docs/02-documentacao-tecnica.md` §3.1.
- **Módulo do plano** (`x-modulo`) e **permissão** (`x-permissao`) do catálogo (02 §6.1). Permissão nova é decisão do usuário com o `software-architect`.
- **Regras** (`x-regras`): os `RN-xx` que a rota aplica.
- **Contexto de banco:** `comTenant` (padrão), `comGrupo` (leitura consolidada), `comIntragrupo` (escrita nas duas empresas), `comAdmin` (plataforma).
- **Entrada, saída e erros:** corpo/consulta, DTO por papel, códigos (02 §13), idempotência (toda mutação), efeitos (auditoria, outbox, notificação).
- **Banco:** coluna ou tabela nova vem antes (`database-engineer`).

## 2. Arquivos, nesta ordem

| # | Arquivo | O que garantir |
| --- | --- | --- |
| 1 | `validators/<acao>.validator.ts` | `extends ValidadorEntrada`; `.strict()`; `DinheiroSchema`, `CompetenciaSchema`, `JustificativaSchema` de `shared/validators/schemas-comuns.ts`; limites como constantes; exporta `Entrada<Acao>` |
| 2 | `regras/<nome>.regra.ts` | só se consultar o banco; `implements Regra<Contexto>`; `ErroRegra('codigo', detalhes)`; num `ConjuntoDeRegras` |
| 3 | `repositories/<m>.repository.ts` | recebe `tx`; `select` explícito; filtra por `organizacaoId`; lock `FOR UPDATE` em ordem fixa quando mexe em saldo/parcela |
| 4 | `mappers/<m>.mapper.ts` | DTO por papel; `Dinheiro` → string decimal; `acoesPermitidas` da máquina |
| 5 | `services/<m>.service.ts` | uma transação; regras; `executor.executar` para status; `auditor.registrar` (antes/depois, justificativa) e `outbox.publicar` na mesma transação |
| 6 | `controllers/<m>.controller.ts` | `atorDa(req)`; params e query por validators; `Resposta`; sem `if` de regra |
| 7 | `<m>.routes.ts` | `autenticar, csrf, contextoOrg, exigirModulo(...), exigir(...)`, `idempotencia` em mutação, `comCorpo(new XValidator(), c.acao)` |
| 8 | `src/composicao/<m>.ts` · `src/container.ts` · `src/app.ts` | único lugar com `new` |
| 9 | `openapi/<m>.openapi.ts` · `openapi/<m>.respostas.ts` | `RotaDocumentada` com `operacao`, `tag`, `modulo`, `permissao`, `regras`, `idempotente`, `erros`; resposta `satisfies z.ZodType<Dto>` |
| 10 | `src/openapi/contrato.ts` | registrar `ROTAS_<M>` |
| 11 | `__tests__/*.int.test.ts` · `*.test.ts` | passo 3 |

## 3. Testes mínimos

Caminho feliz · 403 papel sem permissão · 403 `modulo_inativo` · 404 recurso de outra empresa · 400 campo desconhecido · 422 cada regra (nome com o `RN-xx`) · replay e conflito de `Idempotency-Key` · DTO sem campo proibido · auditoria gravada · corrida (dois pedidos simultâneos) quando mexe em dinheiro ou estado.

## 4. Fechar

```bash
npm run lint && npm run typecheck && npm test
npm run test:int
npm run openapi && npm run openapi:verificar
npx prettier --check .
npm run build
```

- `git diff contrato/openapi.json`: só esta rota.
- Avise o orquestrador para o `api-documenter` registrar a rota no catálogo (02 §17).
