import { valorPagoDa } from '../../../domain/baixas/baixa.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { EstornoNaParcela } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { EstornoGravado } from '../mappers/estorno.mapper.js';

/** Uma parcela que a movimentação pagou: o que ela devolve e o que foi pago nela. */
export interface ParcelaAEstornar extends EstornoNaParcela {
  readonly tituloId: string;
  readonly alocacao: MovimentacaoGravada['alocacoes'][number];
}

/** O que é igual em todas as parcelas da movimentação. */
export interface EstornoAuditado {
  readonly estorno: EstornoGravado;
  readonly justificativa: string;
  readonly quantidadeDeParcelas: number;
}

/** `depois` da auditoria do estorno, um por parcela, com os valores que deixaram de valer (D83 l). */
export function retratoDoEstorno(
  { estorno, justificativa, quantidadeDeParcelas }: EstornoAuditado,
  { tituloId, alocacao }: ParcelaAEstornar,
): Record<string, DadoAuditado> {
  return {
    estornoId: estorno.id,
    justificativa,
    tituloId,
    parcelaId: alocacao.parcelaId,
    contaId: estorno.contaId,
    dataEfetiva: estorno.dataEfetiva.paraTexto(),
    valorPago: valorPagoDa(alocacao).paraDecimal(),
    principal: alocacao.principal.paraDecimal(),
    multa: alocacao.multa.paraDecimal(),
    juros: alocacao.juros.paraDecimal(),
    desconto: alocacao.desconto.paraDecimal(),
    valorDaMovimentacao: estorno.valor.paraDecimal(),
    quantidadeDeParcelas,
  };
}
