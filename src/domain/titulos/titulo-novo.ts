import {
  conferirNaParcela,
  montarParcelamento,
  montarRateio,
  regraDosEncargos,
  type EncargosPedidos,
  type PedidoDoParcelamento,
  type PedidoDoRateio,
} from './montadores-do-titulo.js';
import type { Parcelamento } from './parcelamento.js';
import type { Rateio } from './rateio.js';
import type { RegraDeEncargos } from './regra-de-encargos.js';

export interface PedidoDeTituloNovo {
  readonly parcelamento: PedidoDoParcelamento;
  readonly rateio: PedidoDoRateio;
  readonly encargos?: EncargosPedidos | null | undefined;
}

/** Parcelas, rateio e encargos de um título novo, já conferidos entre si (RN-06, RN-17). */
export interface TituloNovo {
  readonly parcelamento: Parcelamento;
  readonly rateio: Rateio;
  readonly encargos: RegraDeEncargos;
}

/**
 * Monta e confere o título novo (D52 b, i; RN-06): parcelas pelo modo, rateio sobre o total das
 * parcelas e encargos conferidos contra cada parcela (o desconto precisa caber em todas). Puro:
 * nada de banco. Recusas são 422 do próprio domínio (`parcelamento_invalido`, `rateio_*`,
 * `encargos_invalidos` com `detalhes.parcela`).
 */
export function montarTituloNovo(pedido: PedidoDeTituloNovo): TituloNovo {
  const parcelamento = montarParcelamento(pedido.parcelamento);
  const rateio = montarRateio(parcelamento.total, pedido.rateio);
  const encargos = regraDosEncargos(pedido.encargos);
  for (const parcela of parcelamento.parcelas) conferirNaParcela(encargos, parcela);
  return { parcelamento, rateio, encargos };
}
