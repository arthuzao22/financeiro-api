# openapi/

Gera o contrato OpenAPI 3.1 a partir das rotas documentadas de cada módulo (`modules/*/openapi/*.openapi.ts`)
e dos mesmos schemas Zod da validação.

- `contrato.ts`: lista de rotas (`ROTAS_DOCUMENTADAS`). Módulo novo entra aqui.
- `gerador-openapi.ts`: monta o documento (`z.toJSONSchema`, envelope `{ dados }`, erros, segurança e as
  extensões `x-permissao`, `x-modulo`, `x-idempotente`, `x-regras`, `x-somente-admin-plataforma`).
- `gerar.ts`: `npm run openapi` grava `contrato/openapi.json`; `npm run openapi:verificar` só confere (CI).

## Convenções da `RotaDocumentada`

- `sucesso`: status da resposta de sucesso, `StatusHttp.OK` (padrão) ou `StatusHttp.CRIADO` (criação).
- `respostasComDados`: status fora de 2xx que a rota devolve com o envelope `{ dados }` (ex.: o 500 da
  saúde com `status: 'degradado'`). O contrato descreve esses status como `oneOf` do envelope e do `Erro`,
  porque uma exceção na mesma rota ainda responde no formato `Erro`.
- `operationId` e o par método + caminho são únicos: o gerador lança erro se houver repetição.
- Caminhos no formato do Express com parâmetros simples (`/titulos/:id`). Caminhos opcionais
  (`{/:x}`) e curingas (`*splat`) do Express 5 **não são suportados** pelo gerador.
