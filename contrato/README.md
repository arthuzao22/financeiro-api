# contrato/

`openapi.json` é o contrato da `zflow-api` (OpenAPI 3.1.0). É gerado a partir das rotas documentadas de cada
módulo (`src/modules/*/openapi/*.openapi.ts`) e dos mesmos schemas Zod que validam a entrada. O painel
(`zflow-web`) gera os tipos e o cliente a partir dele (`openapi-typescript` + `openapi-fetch`). O comportamento
que o JSON não mostra (regra de negócio, quando cada erro acontece, efeitos) está no catálogo de rotas:
[`docs/02-documentacao-tecnica.md`](../docs/02-documentacao-tecnica.md) §17.

## Como atualizar

```bash
npm run openapi            # grava contrato/openapi.json
npm run openapi:verificar  # só confere se o arquivo commitado está em dia (roda no CI)
```

- **Nunca edite à mão.** Mude o `*.openapi.ts` do módulo, rode `npm run openapi` e commite o JSON junto.
- O CI falha se o arquivo estiver desatualizado. O teste `src/openapi/__tests__/contrato.test.ts` também
  confere que toda rota registrada no Express está no contrato, e vice-versa.
- Depois de gerar, confira `git diff contrato/openapi.json`: só as rotas da tarefa podem mudar.
- Como o gerador funciona: [`src/openapi/README.md`](../src/openapi/README.md).

## O que o painel encontra no JSON

**Servidor:** `servers: [{ url: '/api/v1' }]`. Caminhos relativos a esse prefixo (`/saude`, `/titulos/{id}`).
Parâmetros de caminho são `uuid`, salvo quando a rota declara outro formato.

**`operationId`:** `<area>.<acao>` estável (ex.: `saude.verificar`, `titulos.criar`). Único no contrato.

**Envelope de sucesso:**

- `{ dados }` na maioria das rotas.
- `{ dados, meta: { proximoCursor } }` nas listagens paginadas; `proximoCursor` é `string | null` e vai em
  `?cursor=` para a próxima página.
- O status de sucesso é 200, ou 201 nas criações (campo `sucesso` da `RotaDocumentada`).

**Erro:** schema comum `#/components/schemas/Erro`:
`{ erro: { codigo, mensagem, detalhes, requestId } }`. Decida a mensagem e a ação pelo `codigo` (estável, em
snake_case), não pelo texto. Cada operação lista os status de erro possíveis; 500 sempre aparece.

**Status não 2xx com dados:** algumas rotas devolvem `{ dados }` mesmo fora de 2xx (campo `respostasComDados`).
Nesses status o schema é `oneOf` do envelope `{ dados }` e do `Erro`, porque uma exceção na mesma rota ainda
responde como `Erro`. Hoje só o 500 de `saude.verificar` (`status: 'degradado'`).

**Segurança (`components.securitySchemes`):**

| Esquema | Onde | Quando |
| --- | --- | --- |
| `cookieSessao` | cookie `sid` | Toda rota com sessão |
| `csrf` | header `X-CSRF-Token` | Mutações (tudo que não é GET) com sessão |

Rota pública tem `security: []`.

**Idempotência:** mutação com `x-idempotente: true` exige o header `Idempotency-Key` (8 a 100 caracteres).
Repetir a chave com o mesmo corpo devolve a mesma resposta; com corpo diferente, 409 `idempotencia_conflito`.

## Extensões do ZFlow

Só aparecem na operação quando a rota as declara.

| Extensão | Valor | Para o painel |
| --- | --- | --- |
| `x-permissao` | código da permissão (ex.: `titulos.criar`) | Esconder ou desabilitar a ação sem a permissão |
| `x-modulo` | módulo do plano que a rota exige | Esconder a tela quando o módulo está fora do plano |
| `x-idempotente` | `true` | Mandar `Idempotency-Key` (uma chave por ação do usuário) |
| `x-regras` | lista de `RN-xx` | Rastrear a regra em `docs/01` §6 |
| `x-somente-admin-plataforma` | `true` | Rota da área da plataforma (só admin da plataforma) |
