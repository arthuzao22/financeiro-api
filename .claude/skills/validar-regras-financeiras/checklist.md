# Checklist de regras financeiras

Fonte: `docs/01-especificacao-produto.md` §6. Cada item cita a regra.

## Valores (RN-06)
- [ ] Todo valor é `Dinheiro` (centavos `bigint`) no domínio; nenhum `number` de ponto flutuante; `Prisma.Decimal` convertido por `Dinheiro`, nunca por `Number()`.
- [ ] Divisões (parcelamento, rateio por percentual, taxa) usam `distribuir()`: a soma das partes é exatamente o total; o resto vai para a última.
- [ ] Entrada como string decimal; saída como string decimal com 2 casas.

## Título × movimentação (RN-01, RN-03)
- [ ] Nenhum saldo de conta muda sem movimentação; nenhuma movimentação nasce sem conta e data efetiva.
- [ ] Título pendente não aparece em saldo nem em fluxo realizado.

## Competência × caixa (RN-02, RN-03)
- [ ] DRE soma rateios pela `competencia` do título (independe de pago).
- [ ] Juros, multa, desconto e tarifas entram na DRE pela data da baixa, em categoria financeira.
- [ ] Fluxo realizado usa `data_efetiva` das movimentações; previsto usa data programada ou vencimento das parcelas abertas.
- [ ] Categorias patrimoniais (transferência, empréstimo, aporte, aplicação) fora da DRE.
- [ ] Transferência entre contas da mesma empresa soma zero na visão da empresa.
- [ ] "Vencido" é calculado (`vencimento < hoje` no fuso da empresa, status aberta/parcial), não estado gravado.

## Imutabilidade e estorno (RN-04, RN-05, RN-17, RN-18)
- [ ] Nenhum UPDATE/DELETE em movimentação; correção é estorno ligado (`estorno_de_id` único).
- [ ] Estorno devolve alocações, reabre a parcela e ajusta o saldo na mesma transação.
- [ ] Título com baixa não é cancelado sem estornar as baixas.
- [ ] Operação crítica exige justificativa e grava auditoria com antes/depois na mesma transação.

## Duplicidade (RN-07a/b/c)
- [ ] Linha digitável: índice único parcial no banco + mensagem `linha_digitavel_duplicada`.
- [ ] Fornecedor + valor + vencimento: `422 possivel_duplicidade` com `detalhes.existentes`; confirmação exige justificativa e sempre audita.
- [ ] Extrato: FITID ou impressão digital; reimportar não cria linha.

## Aprovação (RN-08 a RN-12)
- [ ] Criador não aprova em nenhum nível (service **e** trigger); mesma pessoa não aprova dois níveis.
- [ ] Título em `aguardando_aprovacao` recusa baixa (`aprovacao_pendente`).
- [ ] Edição de campo sensível (P-07) volta para aprovação; cancelar cancela a solicitação.
- [ ] Recorrência gera título que passa pela aprovação; nunca aprova nem paga.
- [ ] Rejeição exige justificativa.

## Baixa (RN-13, P-05, P-09)
- [ ] Principal baixado ≤ valor da parcela; juros e multa somam ao pago; desconto abate.
- [ ] Encargos sugeridos pela regra do título; ajuste manual auditado.
- [ ] Baixa acima do aprovado além da tolerância abre nova solicitação.
- [ ] Duas baixas simultâneas na mesma parcela: uma passa, outra 409 (lock em ordem fixa).

## Conciliação (RN-19, RN-20)
- [ ] Conciliar exige soma exata entre linhas do extrato e movimentações.
- [ ] Desconciliar só desliga (com justificativa); movimentação criada pela conciliação continua e só sai por estorno.
- [ ] Movimentação conciliada não é estornada sem desconciliar antes.

## Grupo econômico (RN-14 a RN-16)
- [ ] Intragrupo grava as duas pontas na mesma transação, com `par_id`, contraparte e `intragrupo = true`.
- [ ] Empréstimo cria títulos espelhados (receber na credora, pagar na devedora) em categorias patrimoniais.
- [ ] Consolidado elimina movimentações e rateios intragrupo; nunca soma saldos como "conta do grupo".
- [ ] Acesso consolidado só com vínculo + `grupo.consolidado.ver`; operação intragrupo exige permissão nas duas empresas.

## Provedor (RN-21, RN-22)
- [ ] Pagamento confirmado: recebimento bruto na conta gateway + taxa como despesa financeira + baixa, numa transação.
- [ ] Evento repetido (mesmo `evento_id`) não gera nada; conferência diária pega o perdido.

## Assinatura (RN-23)
- [ ] Empresa coberta por exatamente uma assinatura vigente (grupo ou própria); módulos vêm do plano dela.
