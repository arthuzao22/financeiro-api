# Comandos de verificação e armadilhas (zflow-api)

Rode na raiz do repositório (`npm run <script>`).

## Sequência do CI

| # | Comando | Precisa de | Observação |
| --- | --- | --- | --- |
| 1 | `npm run db:verificar` | shadow database (`SHADOW_DATABASE_URL`) | schema.prisma em dia com as migrations |
| 2 | `npm run audit` | rede | falha com vulnerabilidade alta ou crítica em produção |
| 3 | `npm run lint` | — | regras de código limpo e camadas; `eslint-disable` não tem efeito |
| 4 | `npm run typecheck` | `prisma generate` (postinstall) | |
| 5 | `npm run openapi:verificar` | — | falha se alguém esqueceu `npm run openapi` |
| 6 | `npx prettier --check .` | — | ignora `docs`, `contrato`, `*.sql`, migrations |
| 7 | `npm test` | — | unidade (`*.test.ts`) |
| 8 | `npm run test:int` | Postgres do `docker-compose.yml` na 5432 | integração (`*.int.test.ts`), em série, banco de teste recriado |
| 9 | `npm run build` | — | `tsc -p tsconfig.build.json` |

Rápido: 3, 4 e 7. Um arquivo: `npm test -- <arquivo>` ou `npm run test:int -- <arquivo>`.

## Armadilhas

- **Use os scripts**, não `npx vitest`: eles carregam o `.env` e escolhem o projeto do Vitest.
- **Node:** a API exige `>=22`. Erro estranho de runtime → confira `node -v` antes (no ZGo a máquina tinha 20.19.2).
- **Testes dividem o banco:** falha só na suíte inteira costuma ser teste contando linhas globais ou dependendo de outro arquivo.
- **RLS em teste:** consulta pelo client dono (`TEST_DATABASE_URL_MIGRACAO`) ignora o RLS; para provar isolamento, use o usuário da aplicação.
- **Contrato:** `openapi:verificar` falhando por trabalho não commitado de outra pessoa não é regressão da tarefa.
- **Docker parado:** `docker ps` falha. Não suba nem recrie volumes sem pedido; relate.
- **Datas:** testes de vencido e competência fixam o "hoje" e o fuso (`America/Sao_Paulo`); nada de depender do relógio da máquina.
