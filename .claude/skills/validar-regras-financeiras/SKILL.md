---
name: validar-regras-financeiras
description: Confere se o código e os testes do zflow-api respeitam as regras financeiras do ZFlow (RN-01 a RN-23) — título × movimentação, competência × caixa, centavos e arredondamento, livro imutável e estornos, duplicidade, aprovação e segregação, baixas parciais e encargos, conciliação, intragrupo e consolidação, provedor e idempotência, assinatura — com cenários em centavos e divergências com arquivo:linha. Use antes de fechar qualquer tarefa que mexa com dinheiro, DRE, fluxo de caixa ou relatório, ou quando o usuário pedir para validar uma regra. Não altera arquivos.
argument-hint: "[vazio = mudanças não commitadas | S<n>.<m> | RN-xx | <módulo>]"
allowed-tools: Bash(git status *)
context: fork
agent: finance-analyst
background: false
---

# Validar regras financeiras

Escopo: **$ARGUMENTS**

Você não tem o histórico da conversa. Não edite arquivos.

## Estado agora

!`git status --short --branch || true`

## Passos

1. **Escopo.** Sem argumento: o diff não commitado (`git diff HEAD`). Com tarefa: a tarefa no `docs/03-plano-de-desenvolvimento.md`. Com `RN-xx`: todo código que aplica a regra (`grep` pelo código nos testes e no `x-regras` dos `*.openapi.ts`).
2. **Regras.** Leia o texto de cada `RN-xx` envolvida em `docs/01-especificacao-produto.md` §6 e os critérios de aceite §9 da área.
3. **Checklist.** Aplique `.claude/skills/validar-regras-financeiras/checklist.md` nas seções que o escopo toca.
4. **Cenários.** Para cada regra, monte casos em centavos com resultado exato e procure o teste que os cobre. Rode os testes da área (`npm test -- <arquivo>`, `npm run test:int -- <arquivo>`) se forem baratos.
5. **Divergências.** Só com cenário concreto ("com X, o sistema mostra Y, a regra exige Z"). Lacuna da regra (o 01 não decide) vira pergunta, com proposta.

## Entrega

```markdown
## Parecer
conforme | conforme com ressalvas | não conforme — uma frase.

## Cenários
| Regra | Entrada (centavos, datas) | Esperado | Teste que cobre | Situação |

## Divergências
| Regra | Arquivo:linha | Cenário | Correção | Dono |

## Lacunas de regra (decisão do usuário)
P-xx (existente ou proposta) → pergunta → proposta.
```
