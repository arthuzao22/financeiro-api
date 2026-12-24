---
name: testar-projeto
description: Executa as verificações e testes do zflow-api como o CI (db:verificar, audit, lint, typecheck, contrato JSON, testes de unidade e de integração com Postgres real, build) e diagnostica falhas, regressões e problemas de ambiente. Use quando o usuário pedir para rodar os testes, validar uma tarefa, checar regressão ou entender por que algo quebrou.
argument-hint: "[rapido | completo] [arquivo ou módulo]"
allowed-tools: Bash(node -v), Bash(docker ps), Bash(git status *)
context: fork
agent: qa-engineer
background: false
---

# Testar o projeto

Pedido: **$ARGUMENTS** (vazio = `completo`).

- `rapido`: lint, typecheck e testes de unidade.
- `completo`: a sequência inteira do CI, com `node .claude/skills/testar-projeto/verificar.mjs`.
- Com arquivo ou módulo: só os testes dele.

Você não tem o histórico da conversa. Não altere código de produção.

## Ambiente agora

Node: !`node -v || true`

Containers:
!`docker ps || echo "Docker indisponível"`

Alterações:
!`git status --short || true`

## Passos

1. Leia `.claude/skills/testar-projeto/comandos.md` (comandos e armadilhas).
2. Confira o ambiente antes da integração: Postgres do `docker-compose.yml` na 5432. Sem ele, não suba nada por conta própria: rode o resto e relate "integração não executada: Postgres fora do ar".
3. Rode e **não pare no primeiro erro** de etapas independentes (o `verificar.mjs` já faz isso).
4. Para cada falha: reproduza isolada, leia teste e código, classifique: **regressão**, **teste frágil**, **ambiente** ou **contrato desatualizado**.
5. Corrija só teste comprovadamente errado (diga por quê); bug de produção vai para o relatório com reprodução e dono.

## Entrega

```markdown
## Resultado
Verde / vermelho em uma linha.

## Execução
| Etapa | Comando | Resultado (contagens, duração) |

## Falhas
| Teste ou etapa | Classificação | Causa provável (arquivo:linha) | Reprodução | Dono |

## Não executado
Etapa → motivo.
```
