---
name: criar-modulo
description: Cria um módulo novo no zflow-api com a anatomia OO do ZGo — pastas por papel, rotas, controller, service, repository, mapper, validators, regras, contrato (RotaDocumentada + respostas), composição em src/composicao, registro no container, no app e no contrato, e esqueleto de teste — a partir da lista de classes da parte correspondente do docs/04. Use ao começar uma parte que traz módulo novo (pessoas, titulos, aprovacoes, baixas, conciliacao, intragrupo, cobrancas...).
argument-hint: "<nome-do-modulo> [parte do docs/04, ex.: P11]"
---

# Criar um módulo

Módulo: **$ARGUMENTS**

## 1. Antes

- Leia a parte no `docs/04-plano-de-construcao-da-api.md`: a lista de classes do módulo é o contrato desta Skill. Não crie classe que a parte não pede.
- Confira o nome em `docs/02-documentacao-tecnica.md` §3.1 (módulos e prefixos de rota) e o módulo do plano (`domain/permissoes/modulos.ts`).
- Módulo-modelo: `src/modules/saude` (o menor) e o módulo vizinho mais parecido. No começo, o ZGo em `C:\ProjetoMoto\moto-delivery-api\src\modules\faturas`.
- Se a parte cria tabela, a migration vem antes (`database-engineer`, `/criar-migration`).

## 2. Estrutura (só a pasta que tiver arquivo)

```text
src/modules/<modulo>/
├── <modulo>.routes.ts          function rotas<Modulo>(c, m): Router
├── controllers/<modulo>.controller.ts
├── services/<modulo>.service.ts
├── repositories/<modulo>.repository.ts
├── mappers/<entidade>.mapper.ts
├── validators/<acao>.validator.ts      (um por ação)
├── regras/<nome>.regra.ts              (só regra que consulta o banco)
├── openapi/<modulo>.openapi.ts · <modulo>.respostas.ts
└── __tests__/<modulo>.int.test.ts · *.test.ts
```

Fluxos diferentes no mesmo módulo usam prefixo no arquivo (`regras-de-aprovacao.controller.ts`, `central-de-aprovacoes.controller.ts`).

## 3. Ligações (o único lugar com `new`)

1. `src/composicao/<modulo>.ts`: `montar<Modulo>(base)` cria repositories → regras (`ConjuntoDeRegras`) → service (com `deps`) → controller.
2. `src/container.ts`: chama a montagem e expõe o controller (e o service, se outro módulo usar).
3. `src/app.ts`: monta o roteador em `/api/v1` com os middlewares (`autenticar`, `csrf`, `contextoOrg`, `exigirModulo`, `idempotencia`).
4. `src/openapi/contrato.ts`: registra `ROTAS_<MODULO>` (rota sem registro reprova o teste do catálogo).
5. Tabelas com estado: acrescente em `src/infra/transicoes/tabelas-com-estado.ts`.

Dependência de outro módulo entra pelo **service** dele no `deps` (nunca o repository).

## 4. Primeira rota e teste

Implemente a primeira rota pela `/criar-api` e o teste de integração do caminho feliz + 403 + 404 entre empresas. O módulo só está criado quando essa rota passa.

## 5. Fechar

`npm run lint` · `npm run typecheck` · `npm test` · `npm run test:int` · `npm run openapi && npm run openapi:verificar` · `npm run build`. Reporte as classes criadas comparadas com a lista do docs/04 (criada / adiada para outra tarefa).
