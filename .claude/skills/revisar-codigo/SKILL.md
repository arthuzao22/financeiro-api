---
name: revisar-codigo
description: Revisão técnica do zflow-api — dinheiro e regra de negócio, isolamento por empresa e grupo, permissões e módulos, transação, locks e concorrência, contrato JSON, arquitetura OO e camadas, escopo da tarefa, testes, performance e legibilidade — com achados priorizados (bloqueante, importante, sugestão) e veredito. Use ao fim de cada tarefa antes do relatório ao usuário, ou quando o usuário pedir revisão de um diff, commit, intervalo ou caminho. Não altera arquivos.
argument-hint: "[vazio = não commitado | <caminho> | <commit> | <A>..<B>]"
allowed-tools: Bash(git status *)
context: fork
agent: code-reviewer
background: false
---

# Revisão de código

Escopo: **$ARGUMENTS**

Você não tem o histórico da conversa. Não edite arquivos.

## Estado agora

!`git status --short --branch || true`

## 1. Delimitar

| Pedido | Diff |
| --- | --- |
| vazio | `git diff HEAD` + arquivos `??` |
| caminho | `git diff HEAD -- <caminho>` (sem diff: o arquivo inteiro) |
| commit ou `A..B` | `git show <commit>` ou `git diff A..B` |

Se o briefing citar a tarefa (`S<n>.<m>`), leia-a no `docs/03-plano-de-desenvolvimento.md`: o que passa do escopo dela é achado.

## 2. Revisar

1. Leia cada arquivo do escopo inteiro, quem o chama e o módulo vizinho que serve de padrão.
2. Aplique `.claude/skills/revisar-codigo/checklist.md`, na ordem.
3. Lint, tipos e testes vieram no briefing: não repita. Sem eles, rode `npm run lint` e `npm run typecheck`. No máximo um arquivo de teste, para provar um achado. Não rode `npm run openapi`, `--fix` nem `--write`.
4. Cada achado com cenário concreto. Sem cenário, pergunta.

## 3. Entregar

```markdown
## Veredito
aprovar | aprovar com ressalvas | mudanças necessárias — uma frase.

## Achados
| Classe | Arquivo:linha | Problema (cenário) | Correção sugerida |
| --- | --- | --- | --- |

## Verificações
`comando` → resultado.

## Fora do escopo
Arquivos modificados que não são da tarefa (só a lista).
```
