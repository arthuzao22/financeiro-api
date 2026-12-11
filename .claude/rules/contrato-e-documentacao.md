---
paths:
  - "docs/**"
  - "contrato/**"
  - "src/openapi/**"
  - "src/modules/*/openapi/**"
---

# Contrato JSON e documentação

O painel (`zflow-web`) será construído **só** a partir do `contrato/openapi.json` e do catálogo de rotas (`docs/02` §17). Documentação incompleta é API incompleta.

## Contrato (`contrato/openapi.json`, OpenAPI 3.1.0)

- **Gerado, nunca editado à mão:** `npm run openapi`; o CI roda `npm run openapi:verificar`.
- Cada rota é uma `RotaDocumentada` em `modules/<m>/openapi/<m>.openapi.ts`, com: `operacao` estável `<area>.<acao>` (camelCase), `tag` em pt-BR (lista em `docs/04` B.2), `acesso`, `modulo` (→ `x-modulo`), `permissao` (→ `x-permissao`), `regras` com os `RN-xx` (→ `x-regras`), `idempotente` em mutação (→ `x-idempotente`), `corpo`/`consulta` vindos de `validator.paraOpenApi()`, `resposta` de `*.respostas.ts` com `satisfies z.ZodType<Dto>`, e `erros` com todos os status possíveis.
- Dinheiro como string decimal; datas `date` ou `date-time`; competência `AAAA-MM`; estados e `acoesPermitidas` como `enum` vindos das máquinas.
- Depois de `npm run openapi`, confira `git diff contrato/openapi.json`: só as rotas da tarefa podem mudar.
- Mudança que quebra o contrato (campo removido, tipo trocado) precisa de decisão registrada antes.

## Documentação (`docs/`)

- **01** regras e decisões (`RN-xx`, `D-xx`, `P-xx`, critérios §9) · **02** arquitetura, tabelas §4, RLS §5, permissões §6, estados §8, erros §13, catálogo de rotas §17 · **03** sprints, tarefas e portões · **04** construção em partes.
- Cada informação mora em **um** lugar; nos outros, link.
- Catálogo de rotas (§17): uma linha por rota implementada — método e caminho · permissão e módulo · corpo/consulta · resposta · erros com códigos · tarefa. A tabela "Situação por área" muda de "Planejada" para "Em construção" e "Pronta" nos portões.
- Decisão nova do usuário entra no 01 com data (`Decidido em DD/MM/AAAA`). Pendência nova recebe o próximo `P-xx`.
- Checkbox `[x]` no 03 só com evidência (verificação verde).
- Português do Brasil, frases curtas, sem segredo nem valor real de variável.
