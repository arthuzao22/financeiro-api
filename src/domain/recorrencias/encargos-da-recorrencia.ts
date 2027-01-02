import {
  type EncargosPedidos as EncargosDoTitulo,
  regraDosEncargos,
} from '../titulos/montadores-do-titulo.js';
import type { ParcelaDosEncargos } from '../titulos/regra-de-encargos.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { Percentual } from '../valores/percentual.js';

/** D116 (b). */
export const MAXIMO_DE_DIAS_DO_DESCONTO = 365;

export interface EncargosPedidos {
  readonly multa: Percentual;
  readonly jurosAoMes: Percentual;
  readonly desconto?: Dinheiro | undefined;
  /** Dias antes do vencimento em que o desconto acaba; 0 = no vencimento. Com desconto, e só com ele. */
  readonly descontoDias?: number | undefined;
}

/** Os encargos como ficam gravados: sem desconto, zero e prazo nulo. */
export interface EncargosDaRecorrencia {
  readonly multa: Percentual;
  readonly jurosAoMes: Percentual;
  readonly desconto: Dinheiro;
  readonly descontoDias: number | null;
}

/** Os encargos do título que vence nesta data: o prazo do desconto vira data. */
export function encargosNoVencimento(
  { descontoDias, ...resto }: EncargosPedidos,
  vencimento: DataDeNegocio,
): EncargosDoTitulo {
  const descontoAte = descontoDias === undefined ? undefined : vencimento.somarDias(-descontoDias);
  return { ...resto, descontoAte };
}

/** Os mesmos limites dos encargos do título. */
export function conferirEncargos(pedidos: EncargosPedidos | null, parcela: ParcelaDosEncargos): void {
  if (pedidos === null) return;
  regraDosEncargos(encargosNoVencimento(pedidos, parcela.vencimento)).conferir(parcela);
}

export function encargosAGravar(pedidos: EncargosPedidos | null): EncargosDaRecorrencia {
  const zero = Percentual.deTexto('0');
  const { multa, jurosAoMes, desconto, descontoDias } = pedidos ?? { multa: zero, jurosAoMes: zero };
  return { multa, jurosAoMes, desconto: desconto ?? Dinheiro.zero(), descontoDias: descontoDias ?? null };
}

/** Os gravados de volta à forma do pedido, para conferir de novo contra outro valor. */
export function encargosDoPedido({ descontoDias, ...resto }: EncargosDaRecorrencia): EncargosPedidos {
  return { ...resto, descontoDias: descontoDias ?? undefined };
}

export function semEncargos({ multa, jurosAoMes, desconto }: EncargosDaRecorrencia): boolean {
  return multa.ehZero() && jurosAoMes.ehZero() && desconto.ehZero();
}
