---
name: preparar-producao
description: Prepara (sem publicar) uma release do zflow-api para o Render — verificação completa, segurança, migrations pendentes e seu impacto, variáveis de ambiente nos quatro lugares, render.yaml, backup e PITR, contrato e documentação em dia, plano de rollback — e entrega o checklist para o usuário decidir. Use antes do primeiro deploy (P20/S13) e de cada publicação. Nunca faz push, deploy ou migration remota.
argument-hint: "[vazio = estado atual da main | <tag ou commit>]"
allowed-tools: Bash(git status *), Bash(git log *)
---

# Preparar produção

Alvo: **$ARGUMENTS**

**Esta Skill não publica nada.** Push na `main`, deploy e migration remota são do usuário.

## Estado agora

!`git status --short --branch || true`

!`git log --oneline -10 || true`

## Passos

1. **Árvore limpa** e na `main`; nada não commitado.
2. **Verificação completa** (`/testar-projeto completo`).
3. **Segurança** (`/auditar-seguranca tudo` na primeira release; depois, o diff desde a última).
4. **Regras financeiras** (`/validar-regras-financeiras` no diff desde a última release, se tocou dinheiro).
5. **Banco** (`database-engineer`): migrations desde a última release, trava, backfill, rollback; `db:verificar` limpo.
6. **Infra** (`devops-engineer`): `render.yaml`, variáveis nos quatro lugares, pré-deploy (`db:papeis` + `db:migrate`), PITR ativo e último teste de restauração.
7. **Documentação** (`api-documenter`): catálogo, contrato e plano em dia.
8. Checklist em `.claude/skills/preparar-producao/checklist.md`.

## Entrega

```markdown
## Release <versão ou commit>
**Pronta para publicar?** sim | não — motivo.

| Item | Situação | Evidência |

**Migrations:** lista · impacto · rollback.
**Variáveis novas:** nomes (sem valor) · onde configurar.
**Riscos:** ...
**Como publicar (você executa):** passos.
```
