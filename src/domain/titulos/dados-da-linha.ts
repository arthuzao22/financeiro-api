import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';

export const TIPOS_DE_LINHA_DIGITAVEL = ['bancario', 'arrecadacao'] as const;
export type TipoDeLinhaDigitavel = (typeof TIPOS_DE_LINHA_DIGITAVEL)[number];

/** O que se extrai de uma linha digitável válida. */
export interface DadosDaLinha {
  readonly tipo: TipoDeLinhaDigitavel;
  /** Código COMPE (3 dígitos) no bancário; nulo na arrecadação. */
  readonly banco: string | null;
  /** Nulo quando o boleto não traz valor (zero ou identificador de referência). */
  readonly valor: Dinheiro | null;
  /** Nulo na arrecadação e no fator 0000. */
  readonly vencimento: DataDeNegocio | null;
}

/** Um leiaute de linha (bancário, arrecadação): confere os DVs e extrai os dados. */
export interface LeitorDeLinha {
  ler(digitos: string, hoje: DataDeNegocio): DadosDaLinha;
}

/** 422 `linha_digitavel_invalida` com o motivo (nunca a linha). */
export function recusarLinha(motivo: string): never {
  throw new ErroRegra('linha_digitavel_invalida', { motivo });
}
