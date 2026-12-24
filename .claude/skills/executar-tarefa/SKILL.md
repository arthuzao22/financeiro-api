---
name: executar-tarefa
description: Executa UMA tarefa do plano de desenvolvimento do ZFlow (docs/03, IDs como S0.1, S4.3, S6.7) do começo ao fim — lê a tarefa, a parte do docs/04, as regras RN-xx e as pendências; monta a equipe mínima; implementa de dentro para fora; roda a verificação completa; documenta; marca o checkbox; e PARA para o usuário aprovar antes do commit e da próxima tarefa. Use quando o usuário disser "próxima tarefa", "executar S4.3", "continuar o plano" ou "seguir".
argument-hint: "[vazio = próxima tarefa não marcada | S<n>.<m>]"
allowed-tools: Bash(git status *), Bash(git log *)
---

# Executar uma tarefa do plano

Tarefa pedida: **$ARGUMENTS** (vazio = a próxima não marcada da sprint aberta).

Você é o orquestrador (Tech Lead). Siga `.claude/rules/protocolo-de-execucao.md` e delegue por `.claude/rules/equipe-de-agentes.md`.

## Estado agora

Repositório da API:
!`git status --short --branch || true`

Últimos commits:
!`git log --oneline -5 || true`

## 1. Identificar a tarefa

1. Abra `docs/03-plano-de-desenvolvimento.md`.
2. Sem argumento: a primeira `- [ ]` da sprint aberta. Com argumento: a tarefa indicada. **Não pule tarefa** e não abra sprint nova sem o portão aprovado (o 03 registra os portões).
3. Ache a parte correspondente no `docs/04-plano-de-construcao-da-api.md` (tabela "Sumário das partes") e liste as classes e arquivos dela que esta tarefa cobre.

## 2. Ler antes de qualquer código

- Cada `RN-xx` citada (texto completo em `docs/01` §6) e o critério de aceite da área (§9).
- Cada `P-xx` de que a tarefa depende (`docs/01` §8 e a tabela "Pendências por sprint" do 03). **Pendência aberta que muda a tarefa → pare e pergunte ao usuário** com as opções e a proposta registrada.
- O trabalho em andamento no `git status` acima vai no briefing como "não tocar".

## 3. Montar a equipe mínima

| A tarefa tem | Aciona |
| --- | --- |
| Regra financeira (dinheiro, datas, DRE, fluxo, conciliação, aprovação, intragrupo) | `finance-analyst` **antes** (cenários em centavos) |
| Módulo, tabela, máquina, job ou dependência nova | `software-architect` (plano curto) |
| Migration | `database-engineer` (skill `criar-migration`) |
| Classes, rotas, jobs | `backend-developer` (skills `criar-modulo`, `criar-api`) |
| Variável, Docker, CI, deploy | `devops-engineer` |
| Qualquer código | `qa-engineer` → `code-reviewer` + `security-engineer` (paralelo, se tocar acesso/dinheiro/arquivo/rota pública) |
| Rota, tabela, estado, erro ou pendência nova | `api-documenter` (skill `documentar-api`) |
| Regra financeira | `/validar-regras-financeiras` no fim |

### Caminho curto

Vale quando a mudança **não** toca nenhum destes: migration ou `prisma/**`; dinheiro, data financeira ou estado; permissão, sessão, RLS, módulo ou dado pessoal; arquivo, webhook ou rota pública; contrato JSON; dependência. Na dúvida, use o caminho completo.

1. Faça você mesmo, com o teste da mudança.
2. Rode os testes afetados e peça a revisão ao `code-reviewer`.
3. Siga para a etapa 5. O `api-documenter` só entra se houver regra ou pendência nova; o `[x]` você mesmo marca.

A verificação completa antes do commit **não** é dispensada. Mudança só em `docs/**` ou `.claude/**` não roda testes: confira links e, se mexeu em script, execute-o.

### Caminho completo

Briefing (o especialista não vê esta conversa):

```text
Tarefa: S<n>.<m> — <nome> (docs/03) · Parte P<xx> (docs/04)
Objetivo: <o que entregar, só o da tarefa>
Trechos para ler: <arquivo, linhas X a Y; nunca "leia o docs/02">
Regras: <RN-xx com o texto> · Cenários do finance-analyst: <se houver>
Classes e arquivos previstos (docs/04): <lista>
Padrão a copiar: <módulo vizinho no ZFlow ou no ZGo>
Pode alterar: <caminhos>
Não tocar: <arquivos já modificados>
Testes a rodar: <arquivos ou módulos afetados, não a suíte inteira>
Pronto quando: <comportamento>
```

## 4. Executar de dentro para fora

domínio (+ unidade) → migration → repository → validator/regras → service → mapper/controller/rota/composição → contrato (`npm run openapi`) → integração. Achado bloqueante volta ao autor (máx. 2 rodadas; depois, ao usuário).

## 5. Verificar você mesmo

- `git diff --stat`: só os arquivos esperados.
- `git diff contrato/openapi.json`: só as rotas da tarefa.
- Verificação completa uma vez, em segundo plano, com o código final: `node .claude/skills/testar-projeto/verificar.mjs`. Relate o resultado real.

## 6. Documentar e marcar

`api-documenter` atualiza o catálogo (02 §17), tabelas, estados, erros e pendências. Marque `[x]` na tarefa do 03 só com verificação verde (ou ressalva aceita pelo usuário).

## 7. Parar e reportar

Use o modelo "Relatório de fim de tarefa" de `.claude/rules/protocolo-de-execucao.md`, com o commit proposto. **Não commite e não comece a próxima tarefa**: espere o OK. Com o OK: `git add <caminhos>` e `git commit` com a mensagem aprovada. Se era a última tarefa da sprint, sugira `/portao-de-sprint`.
