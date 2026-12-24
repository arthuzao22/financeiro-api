# Protocolo de execução: uma tarefa por vez

Vale para o orquestrador e para todo especialista. É o que garante que o ZFlow seja construído "coisa por coisa", com o usuário aprovando cada passo. A Skill `/executar-tarefa` aplica este protocolo.

## Fontes

- **O quê e quando:** `docs/03-plano-de-desenvolvimento.md` (sprints `S0`–`S13`, tarefas `S<n>.<m>`, portões).
- **Com quais peças:** `docs/04-plano-de-construcao-da-api.md` (partes `P01`–`P20`: classes, arquivos, migration, contrato JSON).
- **Regras:** `docs/01-especificacao-produto.md` (`RN-xx`, `D-xx`, pendências `P-xx`, critérios de aceite §9).
- **Arquitetura:** `docs/02-documentacao-tecnica.md` (tabelas §4, RLS §5, permissões §6, estados §8, catálogo de rotas §17).

## Os 7 passos

1. **Escolher.** A próxima tarefa não marcada da sprint aberta, na ordem, ou a que o usuário indicar. Nunca pule uma tarefa nem abra a sprint seguinte sem o portão aprovado.
2. **Ler antes.** A tarefa no 03, a parte no 04, cada `RN-xx` citada e cada `P-xx` de que ela depende. Pendência aberta que muda a tarefa → **parar e perguntar** ao usuário, com opções concretas.
3. **Implementar de dentro para fora:** domínio (+ testes de unidade) → migration → repository → validator e regras → service → mapper, controller, rota e composição → contrato (`*.openapi.ts` + `npm run openapi`) → testes de integração. Só o que a tarefa pede: nada "de carona".
4. **Verificar.** Durante a construção, só os testes afetados. Com código e revisão fechados, a verificação completa do `CLAUDE.md` **uma vez**. Mudou código, teste, migration ou configuração depois dela → rode de novo; mudou só `docs/**` → não precisa. Resultado real, inclusive o que falhou ou não rodou (ex.: Docker fora do ar).
5. **Documentar:** catálogo de rotas (02 §17), tabelas (02 §4) se mudaram, pendência nova (01 §8) se surgiu, e marcar `[x]` no 03.
6. **Parar e reportar** no formato abaixo. Mostrar a mensagem de commit proposta e os arquivos.
7. **Commitar só com o OK do usuário.** A próxima tarefa só começa com novo OK.

## Relatório de fim de tarefa (para o usuário)

```markdown
## Tarefa S<n>.<m> — <nome>
**Situação:** pronta | pronta com ressalvas | bloqueada

**O que foi feito:** 2 a 5 linhas.
**Arquivos:** lista (novos e alterados).
**Banco:** migration criada? qual? (ou "nenhuma")
**Contrato:** rotas novas ou alteradas no openapi.json (operationId) (ou "nenhuma")
**Verificação:** comando → resultado, um por linha.
**Regras cobertas:** RN-xx → teste.
**Pendências ou decisões para você:** ...
**Commit proposto:** `feat(<modulo>): S<n>.<m> <resumo>` — aguardando seu OK.
**Próxima tarefa:** S<n>.<m+1> — <nome>.
```

## Nunca

- Começar a tarefa seguinte sem OK; abrir sprint sem portão aprovado.
- Marcar `[x]` sem a verificação completa verde (ou sem o usuário aceitar a ressalva).
- Inventar regra financeira, valor, prazo ou política.
- Editar migration aplicada, `contrato/openapi.json` à mão ou trabalho alheio não commitado.
