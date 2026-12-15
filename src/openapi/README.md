# openapi/

Gera o contrato OpenAPI 3.1 a partir das rotas documentadas de cada módulo (`modules/*/openapi/*.openapi.ts`)
e dos mesmos schemas Zod da validação.

- `contrato.ts`: lista de rotas (`ROTAS_DOCUMENTADAS`). Módulo novo entra aqui.
- `gerador-openapi.ts`: monta o documento (`z.toJSONSchema`, envelope `{ dados }`, erros, segurança e as
  extensões `x-permissao`, `x-modulo`, `x-idempotente`, `x-sem-idempotencia`, `x-regras`,
  `x-somente-admin-plataforma` e, nas respostas de erro, `x-codigos`).
- `gerar.ts`: `npm run openapi` grava `contrato/openapi.json`; `npm run openapi:verificar` só confere (CI).

## Convenções da `RotaDocumentada`

- `sucesso`: status da resposta de sucesso, `StatusHttp.OK` (padrão) ou `StatusHttp.CRIADO` (criação).
- `respostasComDados`: status fora de 2xx que a rota devolve com o envelope `{ dados }` (ex.: o 500 da
  saúde com `status: 'degradado'`). O contrato descreve esses status como `oneOf` do envelope e do `Erro`,
  porque uma exceção na mesma rota ainda responde no formato `Erro`.
- `idempotente: true` em toda mutação (header `Idempotency-Key`, `x-idempotente: true`). A exceção é
  `semIdempotencia: '<motivo>'`: vira `x-idempotente: false` e `x-sem-idempotencia` com o motivo, sem o
  header. As duas juntas fazem o gerador lançar erro. Só para operações da lista fechada do teste do
  catálogo (`__tests__/contrato.test.ts`); hoje `auth.login` (sem sessão antes do login; a resposta traz o
  `csrfToken`) e `auth.trocarOrganizacao` (naturalmente idempotente; a troca muda a empresa que compõe a
  chave).
- `codigos`: os `erro.codigo` de cada status de `erros` (ex.: `{ 401: ['credenciais_invalidas'] }`). Vira
  `x-codigos` na resposta daquele status e entra na descrição. Status fora de `erros` faz o gerador lançar erro.
- `permissao`: vira `x-permissao` e faz o gerador acrescentar o 403 a `erros` e, em `codigos[403]`,
  `sem_organizacao_ativa` e `sem_permissao` (com `grupo.consolidado.ver`, também `sem_vinculo_grupo`).
  A rota precisa ter `exigir(permissao)` (ou o `contextoGrupo`) na cadeia. **Rota com `contextoOrg` e sem
  `permissao`** não ganha nada automático: declare o 403 em `erros` e `sem_organizacao_ativa` em
  `codigos[403]`.
- `modulo` (S2.2, tipo `Modulo` de `domain/permissoes/modulos.ts`): vira `x-modulo`. Fora dos módulos
  sempre ativos (`nucleo`, `contas_a_pagar`, `contas_a_receber`, `relatorios`, `auditoria`), a cadeia tem
  `exigirModulo(modulo)` entre o contexto e o `exigir`, e o gerador acrescenta o 403 com `modulo_inativo` em
  `codigos[403]` (com ou sem `permissao`). Rota de módulo sempre ativo **declara** o `modulo` (ex.:
  `/organizacao` e `/equipe` com `nucleo`), mas não monta o `exigirModulo` (nunca recusaria) e não ganha
  `modulo_inativo`. Rotas de identidade (`/auth/*`) e a saúde não têm módulo.
- `operationId` e o par método + caminho são únicos: o gerador lança erro se houver repetição.
- Caminhos no formato do Express com parâmetros simples (`/titulos/:id`). Caminhos opcionais
  (`{/:x}`) e curingas (`*splat`) do Express 5 **não são suportados** pelo gerador.
