---
paths:
  - "**/__tests__/**"
  - "test/**"
---

# Testes

- **API:** unidade em `*.test.ts` e integração em `*.int.test.ts`, no `__tests__/` do módulo. Rode `npm test` e `npm run test:int` (carregam o `.env`), não `npx vitest` direto.
- **Integração:** Postgres real do `docker-compose.yml` (5432), banco de teste recriado. Arquivos rodam em série e dividem o banco: cada teste cria a própria empresa (e grupo, se precisar) ou usa só `IDS_SEED`; nunca conte linhas globais. Nunca rode duas execuções de `test:int` ao mesmo tempo no mesmo banco de teste (a limpeza e o outbox são globais); o `integracao.mjs` da skill `testar-projeto` cria um banco por execução e evita o conflito.
- **Toda rota nova cobre:** caminho feliz · 403 papel sem permissão · 403 `modulo_inativo` · 404 recurso de outra empresa · 400 campo desconhecido · 422 cada regra · replay e conflito de `Idempotency-Key` · DTO sem campo proibido · auditoria gravada (ação, antes/depois).
- **Dinheiro:** cenários em centavos com resultado exato; parcelamento e rateio com resto; baixa parcial, com encargos e acima do saldo.
- **Concorrência:** baixa, estorno, aprovação e conciliação têm teste com duas requisições simultâneas (uma passa, a outra 409).
- **Imutabilidade:** teste de integração prova que o banco recusa UPDATE/DELETE em `movimentacoes`, `aprovacao_decisoes` e `auditoria_logs`.
- **RLS:** empresa A não lê B; sem vínculo de grupo = 0 linhas; `comGrupo` recusa escrita.
- **Domínio (`src/domain`):** cobertura total, incluindo cada transição válida e inválida das máquinas.
- **Nome do teste** cita a regra quando houver (`RN-13: recusa baixa acima do saldo da parcela`).
- **Dublês:** armazenamento, e-mail e provedores em memória (`*-em-memoria.ts`). Integração não usa mock de banco.
- Teste que falha não é "ajustado" para passar: corrija a causa ou relate.
