---
paths:
  - "zflow-web/**"
---

# Painel web (zflow-web) — fase futura

O repositório ainda não existe. Quando for criado, segue o `moto-delivery-web` do ZGo e `docs/02-documentacao-tecnica.md` §14.

- **Tipos e chamadas** só do contrato: `npm run gerar:api` lê `../financeiro-api/contrato/openapi.json` → `src/api/schema.d.ts`; `openapi-fetch`. Sem `as`, sem `any`.
- **Tela só para rota pronta** no catálogo (`docs/02` §17). Rota faltando → pedir à API, nunca simular no cliente.
- **Botões** só por `acoesPermitidas`; menu por permissão e por `x-modulo`.
- **Visual:** tokens Zanart do ZGo (`globals.css`), dark padrão, um CTA laranja por área; status sem verde de sucesso; **negativo com sinal ou parênteses, nunca vermelho**; `tabular-nums` e valores à direita.
- **Dinheiro** chega como string: formate; nunca some nem calcule saldo no cliente.
- Estados de carregando, vazio e erro em toda tela; funciona abaixo de 768 px.
