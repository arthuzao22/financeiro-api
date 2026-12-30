import { ErroRegra } from '../../shared/errors/index.js';
import { type DadosDaAvulsa, SENTIDO_FIXO, type TipoDeAvulsa } from '../baixas/avulsa.js';
import { comSinal } from '../baixas/movimentacao.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** O que a linha do extrato já decide sobre o lançamento que nasce dela. */
export interface LinhaALancar {
  readonly id: string;
  readonly contaId: string;
  readonly data: DataDeNegocio;
  /** Com sinal: negativo é saída. */
  readonly valor: Dinheiro;
}

/**
 * Conta, data, valor e sentido são sempre os da linha; a pessoa só escolhe o tipo. Tarifa em linha de entrada ou
 * rendimento em linha de saída → 422 `linha_sentido_incompativel`. O ajuste aceita os dois lados.
 */
export function avulsaDaLinha(tipo: TipoDeAvulsa, linha: LinhaALancar): DadosDaAvulsa {
  const { id: linhaId, contaId, data } = linha;
  const sentido = linha.valor.ehNegativo() ? 'saida' : 'entrada';
  // Trocar o sinal da saída, que no extrato é negativa, dá o valor sem sinal do livro.
  const comum = { contaId, data, valor: comSinal({ sentido, valor: linha.valor }) };
  if (tipo === 'ajuste_saldo') return { ...comum, tipo, sentido };
  if (SENTIDO_FIXO[tipo] !== sentido) {
    throw new ErroRegra('linha_sentido_incompativel', { linhaId, tipo, sentido });
  }
  return { ...comum, tipo };
}
