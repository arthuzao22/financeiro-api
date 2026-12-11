---
paths:
  - "src/domain/**"
  - "src/modules/**"
  - "src/jobs/**"
  - "prisma/**"
---

# Invariantes financeiros (não negociáveis)

Fonte: `docs/01-especificacao-produto.md` §6 (`RN-xx`). Na dúvida, o texto do 01 vence este resumo. Regra que não está no 01 **não existe**: pare e pergunte.

1. **Título ≠ movimentação (RN-01).** Título e parcela são obrigação. Movimentação é dinheiro efetivo numa conta. Saldo só muda por movimentação.
2. **Competência na DRE (RN-02), caixa no fluxo (RN-03).** DRE soma rateios pela competência; juros, multa, desconto e tarifa entram pela data da baixa. Fluxo realizado e saldo usam só movimentações pela data efetiva. Título pendente nunca é dinheiro disponível.
3. **Livro imutável, nada apagado (RN-04, RN-05).** Correção = estorno ligado ao original. Título só é cancelado sem baixas.
4. **Centavos (RN-06).** `Dinheiro` em centavos `bigint`; divisão com `distribuir()` e resto na última parcela/linha; nunca `number` de ponto flutuante, nunca `Prisma.Decimal` virando `number`.
5. **Duplicidade (RN-07a/b/c).** Linha digitável repetida: banco bloqueia. Fornecedor + valor + vencimento: `422 possivel_duplicidade`; seguir só com confirmação + justificativa auditada. Extrato: FITID/impressão digital.
6. **Aprovação (RN-08 a RN-12).** Criador nunca aprova; mesma pessoa não aprova dois níveis; título em aprovação não aceita baixa; recorrência nunca aprova nem paga; rejeição exige justificativa.
7. **Baixa (RN-13).** Principal baixado ≤ valor da parcela; juros e multa somam; desconto abate.
8. **Intragrupo (RN-14 a RN-16).** Sempre espelhado nas duas empresas na mesma transação; eliminado no consolidado; transferências e principal de empréstimo nunca entram na DRE; acesso consolidado só com vínculo e permissão no grupo.
9. **Justificativa e auditoria (RN-17, RN-18).** Operação crítica exige justificativa; auditoria na mesma transação, com antes/depois.
10. **Conciliação (RN-19, RN-20).** Conciliar só liga extrato e livro com soma exata; desconciliar só desliga; diferença vira movimentação classificada antes.
11. **Provedor (RN-21, RN-22).** Pagamento confirmado = recebimento bruto + taxa como despesa + baixa, numa transação; evento repetido não gera nada.
12. **Assinatura (RN-23).** Uma empresa é coberta por exatamente uma assinatura vigente (a do grupo ou a própria).

**Teste:** todo teste que cobre uma regra leva o código no nome (`RN-07a: recusa linha digitável repetida`). Cenário com dinheiro é escrito em centavos com o resultado esperado exato.
