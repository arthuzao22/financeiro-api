import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';

/** Unidades do intervalo entre parcelas (D50 a). */
export const UNIDADES_DO_INTERVALO = ['dias', 'meses'] as const;
export type UnidadeDoIntervalo = (typeof UNIDADES_DO_INTERVALO)[number];

export interface CamposDoIntervalo {
  readonly unidade: UnidadeDoIntervalo;
  readonly quantidade: number;
}

/** Calcula o vencimento da parcela de índice `indice` (0 = a primeira), sempre a partir da 1ª. */
export interface IntervaloDoParcelamento {
  vencimentoDa(primeiro: DataDeNegocio, indice: number): DataDeNegocio;
}

interface RegraDaUnidade {
  readonly maximo: number;
  avancar(data: DataDeNegocio, passos: number): DataDeNegocio;
}

const MAXIMO_DE_DIAS = 365;
const MAXIMO_DE_MESES = 12;

/**
 * D50 (a): `dias` de 1 a 365 (dias corridos, sem ajuste de fim de semana) ou `meses` de 1 a 12
 * (mesmo dia da 1ª parcela, limitado ao último dia do mês). Tabela no lugar de `switch`.
 */
const REGRAS: Readonly<Record<UnidadeDoIntervalo, RegraDaUnidade>> = {
  dias: { maximo: MAXIMO_DE_DIAS, avancar: (data, passos) => data.somarDias(passos) },
  meses: { maximo: MAXIMO_DE_MESES, avancar: (data, passos) => data.somarMeses(passos) },
};

/** Monta o intervalo; quantidade fora da faixa da unidade → 422 `parcelamento_invalido`. */
export function intervaloDoParcelamento(campos: CamposDoIntervalo): IntervaloDoParcelamento {
  const regra = REGRAS[campos.unidade];
  const { quantidade } = campos;
  if (!Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > regra.maximo) {
    throw new ErroRegra('parcelamento_invalido', { motivo: 'intervalo_fora_da_faixa' });
  }
  return { vencimentoDa: (primeiro, indice) => regra.avancar(primeiro, indice * quantidade) };
}
