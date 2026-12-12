---
paths:
  - "src/**"
  - "test/**"
---

# API: padrões obrigatórios

Referência: `docs/02-documentacao-tecnica.md` (arquitetura) e `docs/04-plano-de-construcao-da-api.md` Parte A (OO, árvore, anatomia, pipeline). Padrão de origem: ZGo (`C:\ProjetoMoto\moto-delivery-api`).

- **Camadas** (o lint barra): `domain` não importa `infra` nem Prisma; `infra` não importa `modules`; controller não fala com repository; um módulo só fala com outro pelo **service** dele.
- **Módulo:** só o `*.routes.ts` na raiz. O resto em `controllers/`, `services/`, `repositories/`, `mappers/`, `validators/`, `regras/`, `openapi/`, `__tests__/`, criando só a pasta que tiver arquivo.
- **Composição:** `new` de service, repository, controller e job só em `src/composicao/<modulo>.ts`, ligado no `src/container.ts` e no `src/app.ts`. Dependências pelo construtor; com mais de 3, um objeto `deps` tipado.
- **OO:** uma responsabilidade por classe; value objects imutáveis que validam na criação; polimorfismo (interface + `Registro*`) no lugar de `switch`; herança só de base abstrata para concreta.
- **Lint:** função ≤ 30 linhas, complexidade ≤ 8, ≤ 3 parâmetros, profundidade ≤ 2, sem `as` (só `as const`), sem `!`, sem `any`, sem número mágico, uma classe por arquivo, sem `export default`, sem `console` (pino). Guard clause no lugar de `else`.
- **Rota:** `autenticar → csrf → contextoOrg (ou contextoGrupo) → exigirModulo('<modulo>') → exigir('<permissao>')`, mais `idempotencia` em toda mutação, e `comCorpo(new XValidator(), c.acao)`. Validator nunca consulta o banco; service nunca valida formato.
- **Service:** uma transação por ação (`banco.comTenant`; `comGrupo` só leitura consolidada; `comIntragrupo` só operação intragrupo; `comSistema` só no worker). Mudança de status só pelo `ExecutorDeTransicao`. Auditoria pelo `Auditor` na mesma transação. Efeito externo (socket, e-mail, notificação, job) só depois do COMMIT (outbox).
- **Idempotência** (`src/middlewares/idempotencia.ts`, S0.9): monte depois de `exigir`/`exigirModulo` (nunca guardar 403); a rota idempotente responde com `res.json` (só ele conclui a reserva; `res.end`/204 deixa a chave presa 48 h); 5xx libera a chave, então toda escrita de dinheiro tem também chave natural única no banco (`docs/02` §7); rota que devolve segredo no corpo (token, convite, chave) não usa `idempotencia`.
- **Auditoria e erros** (S0.9): o `Auditor` mascara as chaves de `CAMPOS_SENSIVEIS`; não grave dado sensível com outro nome de chave. Erro inesperado vai ao `RastreadorDeErros` só com ids e o molde da rota; nunca ponha corpo, documento ou valor no contexto.
- **Erros:** classes de `src/shared/errors` com código `snake_case`: `ErroValidacao` 400, `ErroPermissao` 403 (inclui `modulo_inativo`), `ErroNaoEncontrado` 404 (também recurso de outra empresa), `ErroConflito` 409, `ErroRegra` 422.
- **DTO por papel** no mapper; dados bancários/Pix de pessoas só com `cadastros.gerenciar`; toda entidade com estado devolve `acoesPermitidas`.
- **Contrato:** toda rota em `modules/<m>/openapi/<m>.openapi.ts` (`RotaDocumentada` com `modulo`, `permissao`, `regras`, `erros`), resposta em `*.respostas.ts` com `satisfies z.ZodType<Dto>`, registrada em `src/openapi/contrato.ts`; corpo `.strict()`; mutação com `idempotente: true`. Depois, `npm run openapi` e confira o diff do JSON.
- **Dinheiro:** `DinheiroSchema` na entrada (string decimal), `Dinheiro` no domínio, `.paraDecimal()` na saída. Nunca `number`.
- `npx prettier --write` pode quebrar um `if` e violar `curly`: rode `npm run lint:fix` depois.
