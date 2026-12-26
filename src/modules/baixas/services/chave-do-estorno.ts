import { chaveDerivada } from '../../../infra/idempotencia/chave-derivada.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { EstornoGravado } from '../mappers/estorno.mapper.js';
import type { PedidoDeEstorno } from './estorno-por-tipo.js';

/**
 * O `operationId` da rota: entra na chave do livro, então mudar faz uma repetição dar `estorno_existente`.
 */
const OPERACAO = 'movimentacoes.estornar';

/** A linha da movimentação pedida e, na transferência, a da outra perna. */
export type PernaDoEstorno = 'estorno' | 'estorno_da_outra_perna';

/** A `chave_idempotencia` do livro: não leva o id, então a mesma chave em outra movimentação é achada. */
export function chaveDoEstorno({ ator, chave }: PedidoDeEstorno, perna: PernaDoEstorno = 'estorno'): string {
  const { usuarioId } = ator.noBanco();
  return chaveDerivada({ usuarioId, operacao: OPERACAO, chave, perna });
}

/** O estorno que a chave gravou, se é o deste pedido; a justificativa não está no livro (D83 i). */
export function exigirMesmoEstorno(
  gravada: MovimentacaoGravada,
  { movimentacaoId, entrada }: PedidoDeEstorno,
): EstornoGravado {
  const mesmo = gravada.estornoDeId === movimentacaoId && gravada.dataEfetiva.igual(entrada.dataEfetiva);
  if (!mesmo) throw new ErroConflito('idempotencia_conflito');
  return { ...gravada, estornoDeId: movimentacaoId };
}
