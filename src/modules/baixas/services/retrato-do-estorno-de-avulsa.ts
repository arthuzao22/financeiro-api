import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { EstornoGravado } from '../mappers/estorno.mapper.js';

export interface PernaEstornada {
  readonly original: MovimentacaoGravada;
  readonly estorno: EstornoGravado;
}

/** `depois` da auditoria: um registro por estorno, com as contas e os ids de todas as pernas (D84 j). */
export function retratoDoEstornoDeAvulsa(
  justificativa: string,
  { original, estorno }: PernaEstornada,
  pernas: readonly PernaEstornada[],
): Record<string, DadoAuditado> {
  return {
    justificativa,
    tipo: original.tipo,
    dataEfetiva: estorno.dataEfetiva.paraTexto(),
    valor: estorno.valor.paraDecimal(),
    parId: estorno.parId,
    pernas: pernas.map((perna) => ({
      movimentacaoId: perna.original.id,
      estornoId: perna.estorno.id,
      contaId: perna.estorno.contaId,
      sentido: perna.estorno.sentido,
    })),
  };
}
