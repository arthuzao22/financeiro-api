# ZFlow — ERP financeiro da Zanart

Converse e documente em português (pt-BR). Esta pasta (`C:\ProjetoFinanceiro\financeiro-api`) é o **repositório Git da API** e também a raiz do projeto: guarda o código da API, os documentos (`docs/`), a configuração do Claude (`.claude/`) e este arquivo (D19). A API se chama `zflow-api` (nome do pacote, do contrato e do serviço no Render). O ZFlow é um produto **separado do ZGo**: banco, tabelas e dados próprios. Do ZGo (`C:\ProjetoMoto`) se reaproveita só código e padrão.

## Repositórios

| Repositório | Stack | Estado | Documentação |
| --- | --- | --- | --- |
| `financeiro-api` (esta pasta; API `zflow-api`) | Node 22+ · TypeScript estrito · Express 5 · Prisma 7 · PostgreSQL 16 com RLS · pg-boss + outbox · Zod 4 · Valkey (efêmero) · Vitest | Em construção (fase atual no `docs/03`) | `docs/01` produto e regras (`RN-xx`, `P-xx`) · `docs/02` técnica + catálogo de rotas (§17) · `docs/03` plano (sprints, tarefas, portões) · `docs/04` construção em partes (classes, arquivos, contrato JSON) |
| `zflow-web` | React 19 + Vite · Tailwind v4 + shadcn/ui (tema Zanart do ZGo) · TanStack Query · openapi-fetch | **Ainda não existe** (repositório separado, local a definir). Começa depois que a API de cada área estiver pronta e documentada | — |

## Princípios que não mudam

- **API primeiro.** O painel é construído lendo o `contrato/openapi.json` (gerado) e o catálogo de rotas (`docs/02` §17).
- **A API é a única dona das regras** (estados, permissões, validação, cálculo). O cliente só formata e mostra `acoesPermitidas`.
- **Dinheiro:** centavos inteiros (`Dinheiro`) no domínio, `numeric(15,2)` no banco, string decimal na API. Nunca ponto flutuante.
- **Título ≠ movimentação; competência ≠ caixa; nada é apagado** (estorno). Ver `.claude/rules/financeiro.md`.
- **Multiempresa:** tenant da sessão, nunca do corpo; consulta só dentro de `banco.comTenant()` (ou `comGrupo`/`comIntragrupo`); o RLS falha fechado.
- **Orientação a objetos** com injeção pelo construtor; `new` só em `src/composicao/`; polimorfismo no lugar de `switch`.
- **Lint sem exceção:** `eslint-disable` não tem efeito. Reestruture.
- **Regra financeira não se inventa:** sem regra em `docs/01`, pare e pergunte. Pendência aberta (`P-xx`) que muda a tarefa → pergunte antes.

## Como o trabalho anda: uma tarefa por vez

O protocolo completo está em `.claude/rules/protocolo-de-execucao.md` e é executado pela Skill `/executar-tarefa`.

1. Pegue a **próxima tarefa não marcada** do `docs/03-plano-de-desenvolvimento.md` (ou a que o usuário indicar, ex.: `S4.3`).
2. Leia a tarefa, a parte correspondente do `docs/04`, as regras `RN-xx` e as pendências `P-xx` citadas.
3. Implemente de dentro para fora (domínio → migration → repository → validator/regra → service → rota → contrato → testes), delegando ao especialista certo.
4. Rode a verificação completa, atualize a documentação e marque `[x]`.
5. **Pare e reporte** ao usuário. Commit só depois do OK dele. A próxima tarefa só começa com novo OK.
6. Fim de sprint → `/portao-de-sprint`. A sprint seguinte só abre com aprovação.

## Comandos (na raiz desta pasta)

Verificação completa, na ordem do CI: `npm run db:verificar` · `npm run audit` · `npm run lint` · `npm run typecheck` · `npm run openapi:verificar` · `npx prettier --check .` · `npm test` · `npm run test:int` · `npm run build`.

- Tudo de uma vez, em paralelo: `node .claude/skills/testar-projeto/verificar.mjs`. Rode uma vez por tarefa, antes do commit; durante a construção, só os testes afetados.
- Local: `docker compose up -d` (Postgres 5432, Valkey 6379) · `npm run dev` (3333) · `npm run worker`.
- Contrato: `npm run openapi` (gera `contrato/openapi.json`; nunca editar à mão).
- Migration nova: `npm run db:migrate:criar -- --name <nome>` → completar o SQL à mão → `npm run db:migrate:dev` (só local) → `npm run db:verificar`.

## Git e publicação

- Antes de editar: `git status --short`. Nunca reverta, sobrescreva, formate ou commite trabalho que você não fez.
- Commit só com OK do usuário: direto na `main`, Conventional Commits em pt-BR citando a tarefa (`feat(titulos): S4.3 ...`), `git add` com caminhos explícitos (nunca `-A` ou `.`).
- **Push e deploy só com confirmação explícita.** `push --force` é bloqueado.

## Segurança (vale para todos os agentes)

- Nunca exponha segredo: não copie valores de `.env*` para respostas, docs, commits ou logs; cite só o nome da variável.
- Só com autorização explícita: migration fora do banco local, `prisma migrate reset`, `docker compose down -v`, `git reset --hard`, `git clean`, apagar dados, deploy, push.
- Seed e scripts de demonstração só no banco local.

## Orquestração: o Claude principal é o Tech Lead

A equipe está em `.claude/agents/`; quem é dono de quê e como delegar, em `.claude/rules/equipe-de-agentes.md`. Visão geral em `.claude/README.md`.

- Tarefa pequena e localizada: faça você mesmo. Delegue quando a especialidade, o volume ou o isolamento de contexto compensarem.
- Skills: `/executar-tarefa` · `/portao-de-sprint` · `/criar-modulo` · `/criar-api` · `/criar-migration` · `/documentar-api` · `/validar-regras-financeiras` · `/revisar-codigo` · `/auditar-seguranca` · `/testar-projeto` · `/implementar-funcionalidade` · `/refatorar-codigo` · `/analisar-projeto` · `/preparar-producao`.
- Decisão de negócio em aberto é do usuário: pergunte com opções concretas.
- Antes de declarar pronto: reexecute as verificações e relate o resultado real, inclusive o que falhou ou não rodou.
