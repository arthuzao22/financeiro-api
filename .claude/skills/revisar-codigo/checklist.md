# Checklist de revisão (em ordem de importância)

## 1. Dinheiro e regra de negócio
- O código faz o que o `docs/01-especificacao-produto.md` diz (RN-xx da tarefa)? Estados, valores, datas e exceções conferem?
- `Dinheiro` em centavos; `distribuir()` nas divisões; nenhum `number` de ponto flutuante; `Prisma.Decimal` nunca vira `number`.
- Competência × caixa no lugar certo; vencido calculado no fuso da empresa; encargos pela data da baixa.
- Nenhum UPDATE/DELETE em movimentação; correção por estorno.
- Casos de borda: lista vazia, `null`, último item, resto de centavos, dia 31, baixa parcial, estorno de parcial.

## 2. Isolamento e permissão
- Consulta dentro de `comTenant` (ou `comGrupo` só leitura, `comIntragrupo` só intragrupo, `comSistema` só no worker); nada de client global.
- Tenant e grupo da sessão (`atorDa(req)`), nunca do corpo; corpo `.strict()`.
- Rota com `exigirModulo` e `exigir` certos; recurso de outra empresa → 404.
- Aprovação: criador nunca aprova; permissão nas duas empresas no intragrupo.
- DTO por papel: dados bancários/Pix só com `cadastros.gerenciar`; `acoesPermitidas` coerente com estado e permissão.

## 3. Transação e concorrência
- Uma transação por ação; status só pelo `ExecutorDeTransicao` (`WHERE status`, `versao`).
- Lock de conta e parcela com `FOR UPDATE` em ordem fixa; saldo atualizado na mesma transação.
- Auditoria e outbox na mesma transação; efeito externo depois do COMMIT.
- Idempotência: `Idempotency-Key` + chave natural única (movimentação, extrato, recorrência, evento do provedor). Job e consumidor de outbox idempotentes.

## 4. Contrato JSON
- `RotaDocumentada` com `operacao` estável, `tag`, `modulo`, `permissao`, `regras`, `idempotente` (mutação), `erros` completos; resposta `satisfies z.ZodType<Dto>`; registrada em `src/openapi/contrato.ts`.
- `contrato/openapi.json` regenerado e só com as rotas da tarefa.
- Mudança que quebra contrato existente tem decisão registrada.

## 5. Arquitetura OO e camadas
- Estrutura de pastas do módulo; `new` só em `src/composicao`; dependências pelo construtor (`deps` com mais de 3).
- Controller sem regra; validator sem banco; service sem SQL; repository sem permissão nem estado; módulo fala com outro só pelo service.
- Polimorfismo (interface + registro) no lugar de `switch`; nenhuma abstração com um uso só; nenhuma dependência nova sem aval.
- Banco: migration nova (nunca editar aplicada); RLS, GRANT, CHECK, triggers presentes; `db:verificar` limpo.
- **Escopo:** nada além da tarefa (`docs/03`).

## 6. Testes
- Cenários de `.claude/rules/testes.md` para o que mudou (403, 403 módulo, 404, 400, 422 com RN-xx, idempotência, DTO, auditoria, corrida).
- O teste falharia se o código estivesse errado? Valores esperados exatos em centavos.
- Integração cria a própria empresa ou usa `IDS_SEED`; nada de contar linhas globais.

## 7. Performance
- Consulta nova de listagem, relatório ou job tem índice com `organizacao_id` à frente; sem N+1; `select` explícito; cursor; lote com limite.
- Leituras de fluxo/DRE/dashboard agregam no banco (`$queryRaw` validado por Zod), não em laço no Node.

## 8. Legibilidade
- Nomes de domínio em português com o papel no sufixo; métodos com verbo.
- Comentário explica o porquê; nada de código morto ou `TODO` sem dono.
