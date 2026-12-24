import type { Ator } from '../../../domain/permissoes/ator.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { EntradaRegistrarBaixa } from '../validators/registrar-baixa.validator.js';

export interface PedidoDeBaixa {
  readonly ator: Ator;
  readonly tituloId: string;
  readonly entrada: EntradaRegistrarBaixa;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
  readonly origem: OrigemRequisicao;
}
