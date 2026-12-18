import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import type { Percentual } from '../valores/percentual.js';
import type { CamposDoIntervalo } from './intervalo-do-parcelamento.js';
import { Parcelamento, type ParcelaInformada, type ParcelaPrevista } from './parcelamento.js';
import { Rateio, type LinhaPorPercentual, type LinhaPorValor } from './rateio.js';
import { RegraDeEncargos } from './regra-de-encargos.js';

/** Os dois modos de informar as parcelas (D52 b). */
export const MODOS_DO_PARCELAMENTO = ['partes_iguais', 'manual'] as const;

/** Campos de cada modo do parcelamento. */
interface CamposDoParcelamento {
  readonly partes_iguais: {
    readonly valorTotal: Dinheiro;
    readonly quantidade: number;
    readonly primeiroVencimento: DataDeNegocio;
    readonly intervalo: CamposDoIntervalo;
  };
  /** Na edição (S4.5, D54 c) cada parcela pode trazer o `id` da parcela que altera. */
  readonly manual: { readonly parcelas: readonly ParcelaInformada[] };
}

export type ModoDoParcelamento = keyof CamposDoParcelamento;

/** O parcelamento pedido: o `modo` escolhe os campos. */
export type PedidoDoParcelamento<M extends ModoDoParcelamento = ModoDoParcelamento> = {
  readonly [K in M]: { readonly modo: K } & CamposDoParcelamento[K];
}[M];

/** Linhas de cada modo do rateio. */
interface LinhasDoRateio {
  readonly percentual: readonly LinhaPorPercentual[];
  readonly valor: readonly LinhaPorValor[];
}

type ModoDoRateioPedido = keyof LinhasDoRateio;

/** O rateio pedido: o `modo` escolhe o formato das linhas. */
export type PedidoDoRateio<M extends ModoDoRateioPedido = ModoDoRateioPedido> = {
  readonly [K in M]: { readonly modo: K; readonly linhas: LinhasDoRateio[K] };
}[M];

/** Encargos do título, iguais para todas as parcelas (D52 i). */
export interface EncargosPedidos {
  readonly multa: Percentual;
  readonly jurosAoMes: Percentual;
  readonly desconto?: Dinheiro | undefined;
  readonly descontoAte?: DataDeNegocio | undefined;
}

/** Um montador por modo do parcelamento (tabela no lugar de `switch`). */
const MONTADORES_DO_PARCELAMENTO: {
  readonly [K in ModoDoParcelamento]: (pedido: PedidoDoParcelamento<K>) => Parcelamento;
} = {
  partes_iguais: (pedido) =>
    Parcelamento.emPartesIguais({
      total: pedido.valorTotal,
      quantidade: pedido.quantidade,
      primeiroVencimento: pedido.primeiroVencimento,
      intervalo: pedido.intervalo,
    }),
  manual: (pedido) => Parcelamento.manual(pedido.parcelas),
};

/** Um montador por modo do rateio, sempre sobre o total do parcelamento. */
const MONTADORES_DO_RATEIO: {
  readonly [K in ModoDoRateioPedido]: (total: Dinheiro, pedido: PedidoDoRateio<K>) => Rateio;
} = {
  percentual: (total, pedido) => Rateio.porPercentual(total, pedido.linhas),
  valor: (total, pedido) => Rateio.porValor(total, pedido.linhas),
};

export function montarParcelamento<K extends ModoDoParcelamento>(
  pedido: PedidoDoParcelamento<K>,
): Parcelamento {
  const montador: (pedido: PedidoDoParcelamento<K>) => Parcelamento = MONTADORES_DO_PARCELAMENTO[pedido.modo];
  return montador(pedido);
}

export function montarRateio<K extends ModoDoRateioPedido>(
  total: Dinheiro,
  pedido: PedidoDoRateio<K>,
): Rateio {
  const montador: (total: Dinheiro, pedido: PedidoDoRateio<K>) => Rateio = MONTADORES_DO_RATEIO[pedido.modo];
  return montador(total, pedido);
}

/** Ausente ou nulo: regra vazia (tudo zero). */
export function regraDosEncargos(encargos: EncargosPedidos | null | undefined): RegraDeEncargos {
  if (encargos === null || encargos === undefined) return RegraDeEncargos.vazia();
  return RegraDeEncargos.de({
    multa: encargos.multa,
    jurosAoMes: encargos.jurosAoMes,
    desconto: encargos.desconto ?? Dinheiro.zero(),
    descontoAte: encargos.descontoAte ?? null,
  });
}

/** A recusa da regra contra a parcela leva o número dela (`detalhes.parcela`). */
export function conferirNaParcela(regra: RegraDeEncargos, parcela: ParcelaPrevista): void {
  try {
    regra.conferir(parcela);
  } catch (erro) {
    if (!(erro instanceof ErroRegra)) throw erro;
    throw new ErroRegra(erro.codigo, { ...erro.detalhes, parcela: parcela.numero });
  }
}
