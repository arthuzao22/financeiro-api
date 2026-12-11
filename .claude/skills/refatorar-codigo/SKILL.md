---
name: refatorar-codigo
description: Refatoração segura no zflow-api — melhora estrutura, legibilidade ou duplicação preservando exatamente o comportamento, os valores calculados, o contrato JSON e o schema, em passos pequenos protegidos por testes e verificados como o CI. Use quando o usuário pedir para refatorar, extrair, simplificar, remover duplicação ou pagar dívida técnica sem mudar funcionalidade.
argument-hint: "<alvo (arquivo, módulo ou padrão)> [objetivo]"
---

# Refatorar com segurança

Alvo e objetivo: **$ARGUMENTS**

Refatorar é **mudar a forma sem mudar o comportamento**. Pedido que mistura funcionalidade nova: primeiro a refatoração, depois `/implementar-funcionalidade`.

## 1. Delimitar

- Objetivo em uma frase e o que **não** muda: `contrato/openapi.json` idêntico, schema, códigos de erro, DTOs, eventos, **valores calculados** (saldo, DRE, fluxo, encargos).
- `git status --short`: não refatore arquivo com trabalho em andamento sem combinar.
- Mudança de padrão ou camada passa pelo `software-architect`.
- Registre como tarefa no `docs/03` (`S<n>.R<k>`) com OK do usuário.

## 2. Proteger com testes

- Liste os testes que exercitam o alvo. Sem cobertura suficiente: `qa-engineer` escreve testes de caracterização **antes**, com valores em centavos, e confirma que passam no código original.

## 3. Passos pequenos

Um tipo de mudança por passo; verificação rápida (lint, typecheck, unidade) a cada passo, completa no fim.

Permitido: extrair método ou classe com responsabilidade clara; renomear para o vocabulário do domínio; mover arquivo para a pasta certa; trocar `switch` por polimorfismo quando já houver o padrão; juntar duplicação com 3 ou mais usos reais.

Não permitido: mudar regra, contrato ou schema "de carona"; abstração para um uso só; reformatar arquivos inteiros; desligar regra de lint.

## 4. Provar que nada mudou

- Suíte verde sem teste alterado para "caber" (alteração precisa de justificativa).
- `npm run openapi:verificar` e `npm run db:verificar` sem diferença.
- `/revisar-codigo` pedindo foco em mudança acidental de comportamento e `/validar-regras-financeiras` se tocou cálculo.
- Parar e reportar (protocolo); commit só com OK.
