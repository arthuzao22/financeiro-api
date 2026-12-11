---
name: analisar-projeto
description: Análise técnica do zflow-api inteiro ou de um módulo ou tema — andamento do plano (docs/03), aderência às partes do docs/04, arquitetura e camadas, banco e RLS, regras financeiras, segurança, testes, contrato e documentação, infraestrutura e dívida técnica — consolidada num relatório priorizado com evidências e próximos passos. Use quando o usuário pedir diagnóstico, visão geral, "como está o projeto" ou "o que falta". Não altera código.
argument-hint: "[tudo | <módulo ou tema>]"
allowed-tools: Bash(git status *), Bash(git log *)
---

# Analisar o projeto

Escopo: **$ARGUMENTS** (vazio = `tudo`).

Esta Skill **não altera código**: o produto é um relatório com evidências.

## Estado agora

!`git status --short --branch || true`

!`git log --oneline -15 || true`

## 1. Retrato rápido (você mesmo)

- Andamento: sprint aberta, tarefas feitas e pendentes, último portão (`docs/03-plano-de-desenvolvimento.md`).
- `package.json` (versões e scripts), CI, README, índice de `docs/`.
- Módulos existentes × módulos previstos (`docs/02` §3.1, `docs/04`); migrations aplicadas × sequência do 03.
- Contrato: quantidade de rotas por tag no `contrato/openapi.json` × catálogo (02 §17).
- Tamanho: arquivos de teste por tipo, maiores arquivos.

## 2. Análises especializadas (em paralelo)

Briefing de todos começa com: **"Modo análise: não altere nenhum arquivo. Entregue achados com evidência `arquivo:linha`, impacto e recomendação."** Inclua o retrato do passo 1.

| Agente | Pergunta | Pule quando |
| --- | --- | --- |
| `software-architect` | Camadas, acoplamento, aderência à anatomia e às partes do 04, duplicação, arquivos grandes | nunca em `tudo` |
| `finance-analyst` | Regras RN-xx implementadas × testadas × faltando; riscos de valor errado | escopo sem dinheiro |
| `database-engineer` | `db:verificar`, RLS/GRANT/triggers em toda tabela, índices das leituras e jobs | escopo sem banco |
| `security-engineer` | Checklist resumido, segredos versionados, `npm run audit` | nunca |
| `qa-engineer` | Inventário de testes e lacunas por risco; rodar lint, typecheck e unidade | escopo só de documentação |
| `api-documenter` | Catálogo × contrato × código; checkboxes × realidade | nunca em `tudo` |

## 3. Consolidar

Junte achados repetidos; confirme você mesmo os críticos; descarte opinião sem evidência e o que contraria decisão registrada; priorize por impacto × esforço e pela sprint atual. Modelo em `.claude/skills/analisar-projeto/modelo-de-relatorio.md`.

## 4. Entregar

Relatório na conversa (arquivo só se o usuário pedir). Termine com até 3 próximos passos, cada um com a Skill que o executa.
