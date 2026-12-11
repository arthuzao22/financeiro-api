---
name: portao-de-sprint
description: Fecha uma sprint do plano do ZFlow (docs/03) com o resumo do portão para o usuário aprovar — tarefas feitas e pendentes, migrations aplicadas, rotas novas no contrato JSON, o que o painel já pode construir, verificação completa, pendências P-xx que precisam ser decididas antes da próxima sprint e riscos. Use ao terminar a última tarefa de uma sprint ou quando o usuário pedir "fechar a sprint", "portão" ou "resumo da sprint".
argument-hint: "[vazio = sprint aberta | S<n>]"
allowed-tools: Bash(git status *), Bash(git log *)
---

# Portão de sprint

Sprint: **$ARGUMENTS** (vazio = a sprint aberta no `docs/03-plano-de-desenvolvimento.md`).

## Estado agora

!`git status --short --branch || true`

!`git log --oneline -30 || true`

## Passos

1. **Tarefas.** Liste as tarefas da sprint no 03 com `[x]`/`[ ]`. Tarefa sem `[x]` impede o portão, a menos que o usuário aceite adiar (registre onde ela vai).
2. **Verificação completa** (sequência do `CLAUDE.md`) no estado atual da `main`, com resultado real. Peça ao `qa-engineer` (`/testar-projeto completo`) se for longa.
3. **Banco.** Migrations criadas na sprint (pasta e nome) e se `npm run db:verificar` está limpo.
4. **Contrato.** Rotas novas/alteradas no `contrato/openapi.json` desde o início da sprint (`git log --oneline -- contrato/openapi.json` e o diff): operationId, tag, `x-modulo`.
5. **Documentação.** O `api-documenter` atualiza a tabela "Situação por área" do catálogo (02 §17) e confere que toda rota da sprint está no catálogo.
6. **Segurança.** Se a sprint tocou acesso, dinheiro, arquivo ou rota pública e não houve `/auditar-seguranca`, rode agora.
7. **Pendências.** Da tabela "Pendências por sprint" do 03: quais precisam de decisão **antes da próxima sprint**.

## Entrega (para o usuário)

```markdown
## Portão da S<n> — <nome>
**Situação:** pronta para aprovar | com ressalvas | bloqueada

| Tarefa | Situação | Commit |
| --- | --- | --- |

**Banco:** migrations · `db:verificar`.
**Contrato:** rotas novas (operationId · tag · módulo).
**Painel já pode construir:** telas que a sprint desbloqueia (coluna do Roadmap do 03).
**Verificação:** comando → resultado.
**Decisões necessárias antes da S<n+1>:** P-xx → proposta.
**Riscos:** ...

Aprova o portão para abrir a S<n+1>?
```

Com a aprovação, registre no 03 (linha "Portão S<n>: aprovado em DD/MM/AAAA") pelo `api-documenter`. Push ou deploy só se o usuário pedir.
