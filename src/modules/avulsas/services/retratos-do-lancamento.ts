import type { MovimentacaoAvulsa } from '../../../domain/baixas/avulsa.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { TransferenciaLancada } from '../../movimentacoes/services/livro-das-avulsas.service.js';
import type { EntradaLancarAvulsa } from '../validators/lancar-avulsa.validator.js';
import type { EntradaTransferir } from '../validators/transferir.validator.js';

/** `depois` da auditoria: os dois ids e as duas contas, no formato do estorno de avulsa (D84 j). */
export function retratoDaTransferencia(
  { parId, saidaId, entradaId }: TransferenciaLancada,
  { contaOrigemId, contaDestinoId, valor, dataEfetiva, descricao }: EntradaTransferir,
): Record<string, DadoAuditado> {
  return {
    dataEfetiva: dataEfetiva.paraTexto(),
    valor: valor.paraDecimal(),
    descricao,
    parId,
    pernas: [
      { movimentacaoId: saidaId, contaId: contaOrigemId, sentido: 'saida' },
      { movimentacaoId: entradaId, contaId: contaDestinoId, sentido: 'entrada' },
    ],
  };
}

/** `depois` da auditoria; a justificativa do ajuste só existe aqui (D84 e). */
export function retratoDaAvulsa(
  { tipo, sentido, contaId, valor, dataEfetiva }: MovimentacaoAvulsa,
  { descricao, categoriaId, centroDeCustoId }: EntradaLancarAvulsa,
  justificativa: string | null,
): Record<string, DadoAuditado> {
  return {
    tipo,
    sentido,
    contaId,
    dataEfetiva: dataEfetiva.paraTexto(),
    valor: valor.paraDecimal(),
    descricao,
    categoriaId,
    centroDeCustoId,
    ...(justificativa === null ? {} : { justificativa }),
  };
}
