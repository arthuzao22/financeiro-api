---
name: implementar-funcionalidade
description: Fluxo para uma mudança que NÃO está no plano do ZFlow (docs/03) — funcionalidade nova, ajuste de regra pedido pelo usuário, correção de bug — registrando primeiro a regra no docs/01 e a tarefa no docs/03, e depois executando pelo mesmo protocolo de uma tarefa por vez. Use quando o usuário pedir algo novo ou diferente do plano. Para tarefas que já estão no plano, use /executar-tarefa.
argument-hint: "<descrição da funcionalidade, ajuste ou bug>"
---

# Implementar algo fora do plano

Pedido: **$ARGUMENTS**

O plano (`docs/03-plano-de-desenvolvimento.md`) é a fila de trabalho. Algo fora dele entra **primeiro no plano** e depois é executado como qualquer tarefa.

## 1. Entender

1. Reescreva o pedido em 2 ou 3 linhas: quem (papel) faz o quê, a partir de qual estado, com qual resultado, e o que muda em dinheiro (saldo, DRE, fluxo).
2. Procure a regra no `docs/01-especificacao-produto.md` (§5, §6, §8). Conflita com uma `RN-xx` ou `D-xx`? Aponte o conflito ao usuário.
3. Lacuna de regra (valor, prazo, quem pode, o que acontece no erro, efeito em competência ou caixa): pergunte ao usuário com opções concretas. Peça ao `finance-analyst` os cenários se a regra mexe com dinheiro.

## 2. Registrar (com OK do usuário)

- Bug: descreva o comportamento esperado × observado e a regra violada; vira tarefa `S<n>.F<k>` (correção) na sprint aberta.
- Novo ou ajuste: regra nova ou alterada no 01 (próximo `RN-xx`, ou nova versão da regra, com data); tarefa no 03 na sprint certa (ou em "Depois do MVP"); se cria classes, a parte do 04 é atualizada.
- O `api-documenter` faz esses registros.

## 3. Executar

Pelo `/executar-tarefa <id>`: mesma equipe, mesma ordem, mesma verificação, mesmo "parar e reportar".

## Atalho

Mudança de poucas linhas, sem banco, sem contrato e sem regra financeira (ex.: texto de mensagem de erro): faça você mesmo, peça a `/revisar-codigo` e reporte. Ainda assim, nada de commit sem OK.
