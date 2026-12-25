import type { Ator } from '../../../domain/permissoes/ator.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { DadosDoPagamento } from '../validators/campos-do-pagamento.js';
import type { EntradaRegistrarBaixa } from '../validators/registrar-baixa.validator.js';

/** O pagamento de uma parcela, para baixar ou para pedir a aprovação do excesso: a conferência é a mesma. */
export interface PagamentoPretendido {
  readonly ator: Ator;
  readonly tituloId: string;
  readonly entrada: DadosDoPagamento;
  readonly origem: OrigemRequisicao;
}

export interface PedidoDeBaixa extends PagamentoPretendido {
  readonly entrada: EntradaRegistrarBaixa;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
}
