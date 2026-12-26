import type { Ator } from '../../../domain/permissoes/ator.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { EstornoDto } from '../mappers/estorno.mapper.js';
import type { EntradaEstornar } from '../validators/estornar.validator.js';

export interface PedidoDeEstorno {
  readonly ator: Ator;
  readonly movimentacaoId: string;
  readonly entrada: EntradaEstornar;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
  readonly origem: OrigemRequisicao;
}

/** O que todo roteiro recebe pronto. */
export interface EstornoIniciado {
  readonly pedido: PedidoDeEstorno;
  /** Aparada e conferida (RN-17). */
  readonly justificativa: string;
  /** Lida sem trava: serve para escolher o roteiro e o que travar. `estornoId` ainda não é definitivo. */
  readonly original: MovimentacaoGravada;
  readonly hoje: DataDeNegocio;
}

/** Como se desfaz cada tipo de movimentação, na transação de `EstornosService`. */
export interface EstornoPorTipo {
  estornar(tx: Tx, iniciado: EstornoIniciado): Promise<EstornoDto>;
}
