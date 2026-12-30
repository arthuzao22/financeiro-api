import type { MovimentacaoAvulsa } from '../../../domain/baixas/avulsa.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { TransferenciaLancada } from '../../movimentacoes/services/livro-das-avulsas.service.js';
import type { DetalhesDaAvulsa } from '../mappers/avulsa.mapper.js';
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

/** O que só alguns lançamentos têm. */
export interface ExtrasDaAvulsa {
  /** Só no ajuste. */
  readonly justificativa: string | null;
  /** A linha do extrato de que nasceu (S7.7b). */
  readonly extratoLinhaId: string | null;
}

/** `depois` da auditoria; a justificativa do ajuste só existe aqui (D84 e). */
export function retratoDaAvulsa(
  { tipo, sentido, contaId, valor, dataEfetiva }: MovimentacaoAvulsa,
  { descricao, categoriaId, centroDeCustoId }: DetalhesDaAvulsa,
  { justificativa, extratoLinhaId }: ExtrasDaAvulsa,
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
    ...(extratoLinhaId === null ? {} : { origem: 'conciliacao', extratoLinhaId }),
  };
}
