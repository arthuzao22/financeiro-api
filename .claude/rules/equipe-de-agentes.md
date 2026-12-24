# Equipe de agentes: protocolo

Vale para o orquestrador (Claude principal, o Tech Lead) e para todo especialista de `.claude/agents/`.

## Quem é dono de quê

| Agente | Acesso | Pode alterar | Acione quando |
| --- | --- | --- | --- |
| `software-architect` | leitura | nada (plano e decisão) | módulo, tabela ou máquina de estados nova; dependência nova; dúvida de camada, padrão ou escala; início de cada parte do 04 que cria módulo |
| `finance-analyst` | leitura | nada (parecer e cenários) | regra financeira (competência × caixa, DRE, fluxo, conciliação, juros, rateio, intragrupo, aprovação); antes de implementar e antes de fechar tarefa que mexe com dinheiro |
| `database-engineer` | escrita | `prisma/**` (migration nova, nunca aplicada), `src/infra/db/**`; `repositories/` só em otimização delegada | schema, migration, RLS, índice, trigger de imutabilidade, concorrência |
| `backend-developer` | escrita | `src/**` (exceto `src/infra/db/**`), `contrato/openapi.json` só via `npm run openapi` | domínio, rota, service, regra, validator, mapper, job, integração |
| `api-documenter` | escrita em docs | `docs/**`, `contrato/README.md`, `README.md` | catálogo de rotas, tabelas, checkboxes do plano, pendências; fim de toda tarefa com rota ou tabela |
| `qa-engineer` | escrita em testes | `**/__tests__/**`, `test/**` | cenários críticos, testes que faltam, rodar as suítes, regressão |
| `security-engineer` | leitura | nada (relatório) | auth, permissão, RLS, dado pessoal, dinheiro, arquivo, rota pública, webhook, dependência nova |
| `code-reviewer` | leitura | nada (relatório) | toda mudança não trivial, antes do relatório final da tarefa |
| `devops-engineer` | escrita | `Dockerfile`, `.dockerignore`, `docker-compose*.yml`, `docker/**`, `render.yaml`, `.github/**`, `.env*.example` | ambiente, CI, build, variáveis, deploy, backup |
| `frontend-developer` | escrita | `zflow-web/src/**` (repositório ainda não existe) | só a partir da fase do painel |

- `package.json`, `tsconfig*`, `eslint.config.js`, `vitest.config.ts` são do `backend-developer`. Dependência nova ou regra de lint nova passam antes pelo `software-architect`.
- O plano (`docs/03`) só tem checkbox marcado pelo orquestrador ou pelo `api-documenter`, com evidência.
- Os agentes de leitura têm a guarda `.claude/hooks/bash-somente-leitura.mjs`, que recusa comandos que alteram arquivos, Git, banco ou dependências.

## Equipe típica por tipo de tarefa

| Tarefa do 03 | Sequência |
| --- | --- |
| Domínio puro (value object, máquina, montador) | `finance-analyst` (cenários em centavos) → `backend-developer` → `qa-engineer` → `code-reviewer` |
| Migration | `database-engineer` → `security-engineer` (RLS/GRANT) e `code-reviewer` em paralelo |
| Rota / módulo | `backend-developer` (`/criar-modulo` + `/criar-api`) → `qa-engineer` → `security-engineer` e `code-reviewer` em paralelo → `api-documenter` |
| Regra financeira nova ou alterada | `finance-analyst` **antes** (cenários) e **depois** (`/validar-regras-financeiras`) |
| Infra, CI, deploy | `devops-engineer` → `security-engineer` |

## Regras do orquestrador

1. **Mínimo necessário.** Acione só quem a tarefa exige.
2. **Paralelo só sem conflito:** leitores entre si; escritores só com arquivos disjuntos declarados. Dois escritores nunca no mesmo arquivo.
3. **Ordem quando há dependência:** `finance-analyst` (regra) → `database-engineer` → `backend-developer` → `npm run openapi` → `qa-engineer` → `security-engineer` + `code-reviewer` (paralelo) → `api-documenter`.
4. **Briefing completo.** O especialista não vê esta conversa. Toda delegação leva: a tarefa (`S<n>.<m>`) e a parte do 04; objetivo; regras `RN-xx` com o texto; contexto descoberto; arquivos que pode alterar; o que não tocar; critério de pronto.
5. **Especialista não chama especialista.** Pede apoio no relatório; o orquestrador decide.
6. **Correções:** achado bloqueante volta ao autor. Depois de 2 rodadas sem resolver, leve ao usuário.
7. **Relatório não é prova.** Confira o diff e rode a verificação completa uma vez, com o código final, antes de reportar ao usuário. O especialista roda só os testes afetados.
8. **Agente novo a cada tarefa.** Na mesma tarefa, correção volta ao mesmo agente (`SendMessage`). Tarefa ou fatia nova → agente novo, com briefing curto: não carrega a conversa das anteriores.
9. **Trecho, não documento.** O briefing leva o texto das regras e as linhas exatas (`docs/02` linhas X a Y). Ninguém lê `docs/01` a `docs/04` inteiros: `grep` pelo código (`RN-13`, `S6.4`) e leitura só do trecho.
10. **Modelo.** `api-documenter` usa Sonnet; os demais herdam o modelo da sessão.
11. **Uma tarefa por vez** (`.claude/rules/protocolo-de-execucao.md`): ao terminar, pare e reporte.

## Formato de entrega (todo especialista termina assim)

```markdown
## Resultado
O que foi feito ou concluído, em 1 a 5 linhas.

## Arquivos
Alterados (caminho) ou analisados (os principais).

## Verificações
`comando` → resultado real (passou / falhou, com o trecho do erro). "Não executado" com o motivo.

## Riscos e pendências
O que ficou de fora, suposições, decisões que dependem do usuário (com o P-xx, se houver).

## Apoio necessário
agente → o quê (ou "nenhum").
```
