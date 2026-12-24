import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';

/** Uma baixa não estornada da parcela. */
export interface BaixaDaParcela {
  readonly principal: Dinheiro;
  readonly multa: Dinheiro;
  readonly juros: Dinheiro;
  readonly data: DataDeNegocio;
}

/** Multa e juros somados. O desconto não compensa encargo (D70 e, D75 a). */
export function encargosDas(baixas: readonly BaixaDaParcela[]): Dinheiro {
  return baixas.reduce((total, { multa, juros }) => total.somar(multa).somar(juros), Dinheiro.zero());
}
