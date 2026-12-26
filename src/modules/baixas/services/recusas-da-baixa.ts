import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { AppError } from '../../../shared/errors/index.js';

/** De que linha do pedido se fala; sem `parcelaId`, do título inteiro. */
export interface ItemDoPedido {
  readonly tituloId: string;
  readonly parcelaId?: string;
}

export interface RecusaDoItem extends ItemDoPedido {
  /** O erro que a baixa só deste item daria. */
  readonly erro: AppError;
}

/** Como cada rota lança as recusas: a de uma parcela, a própria; a de várias, todas da mesma etapa juntas. */
export interface RecusasDaBaixa {
  /** O que é do pedido inteiro e sai antes de conferir os itens. */
  exigirDataDoPedido(data: DataDeNegocio, hoje: DataDeNegocio): void;
  /** As de uma etapa, na ordem do corpo. Com alguma, SEMPRE lança; vazia, não faz nada. */
  exigirNenhuma(recusas: readonly RecusaDoItem[]): void;
}

export type Avaliado<T> = { readonly aceito: T } | { readonly recusa: RecusaDoItem };

/** Só a recusa de negócio vira item; erro inesperado derruba o pedido. */
export function avaliar<T>(item: ItemDoPedido, conferir: () => T): Avaliado<T> {
  try {
    return { aceito: conferir() };
  } catch (erro) {
    if (!(erro instanceof AppError)) throw erro;
    return { recusa: { ...item, erro } };
  }
}

export const aceitosDe = <T>(avaliados: readonly Avaliado<T>[]): T[] =>
  avaliados.flatMap((avaliado) => ('aceito' in avaliado ? [avaliado.aceito] : []));

export const recusasDe = (avaliados: readonly Avaliado<unknown>[]): RecusaDoItem[] =>
  avaliados.flatMap((avaliado) => ('recusa' in avaliado ? [avaliado.recusa] : []));
