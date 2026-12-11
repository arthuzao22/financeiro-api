---
name: auditar-seguranca
description: Auditoria de segurança do zflow-api — isolamento por empresa (RLS), leitura consolidada e escrita intragrupo, autenticação e sessão (cookie + CSRF, 2FA), autorização por permissão e por módulo do plano, integridade do dinheiro (livro imutável, aprovação, duplicidade, idempotência), dados sensíveis e segredos de provedor, uploads de extrato e anexos, webhooks, auto-cadastro público, exportações, headers, rate limit, logs e dependências. Use ao fim de tarefa que toca acesso, dinheiro, arquivo ou rota pública, antes de publicar, ou quando o usuário pedir. Não altera arquivos.
argument-hint: "[vazio = mudanças não commitadas | tudo | <módulo ou caminho>]"
allowed-tools: Bash(git status *)
context: fork
agent: security-engineer
background: false
---

# Auditoria de segurança

Escopo: **$ARGUMENTS** (vazio = o que está alterado; `tudo` = o repositório inteiro).

Você não tem o histórico da conversa. Não edite arquivos e nunca imprima o valor de um segredo (mascare `abc***`).

## Estado agora

!`git status --short --branch || true`

## Passos

1. **Superfície.** Rotas, middlewares, migrations e jobs no escopo. Inventário de rotas: `src/openapi/contrato.ts` e `contrato/openapi.json`.
2. **Checklist.** `.claude/skills/auditar-seguranca/checklist.md`, só as seções que o escopo toca (em `tudo`, todas).
3. **Dependências.** `npm run audit` na raiz: pacote, severidade, alcançável?
4. **Segredos.** `git grep -nIE` pelos padrões do checklist; `.env*` (exceto `.example`) fora de `git ls-files`.
5. **Confirmação.** Siga o caminho inteiro (rota → middleware → service → repository → política RLS na migration). Sem confirmação, "a verificar".

## Entrega

```markdown
## Resumo
Postura geral e os itens mais graves.

## Achados
| Severidade | Título | Referência | Evidência (arquivo:linha) | Cenário de exploração | Correção | Dono |

## Dependências
| Pacote | Severidade | Alcançável? | Ação |

## Não verificado
O que ficou de fora e por quê.
```

Severidade: **Crítica** (acesso entre empresas ou grupos, adulteração de valor ou do livro, segredo exposto), **Alta** (escalada de permissão, burla de aprovação ou de módulo, dado bancário para papel errado, webhook sem validação), **Média** (sem rate limit, validação frouxa, dependência alcançável), **Baixa** (endurecimento).
