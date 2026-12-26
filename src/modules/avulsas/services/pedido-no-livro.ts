import type { Ator } from '../../../domain/permissoes/ator.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';

export interface PedidoNoLivro<Entrada> {
  readonly ator: Ator;
  readonly entrada: Entrada;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
  readonly origem: OrigemRequisicao;
}
