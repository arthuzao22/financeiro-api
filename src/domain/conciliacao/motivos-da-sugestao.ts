import type { LinhaPendente } from './candidata.js';
import type { CriteriosDeConciliacao } from './criterios-de-conciliacao.js';
import type { Sugestao } from './pontuador-de-conciliacao.js';

/** De onde vieram os pontos; a soma dos três é `Sugestao.pontos`. */
export interface MotivosDaSugestao {
  readonly valor: number;
  readonly data: number;
  readonly texto: number;
}

export function motivosDa(
  { candidata, pontos }: Pick<Sugestao, 'candidata' | 'pontos'>,
  { data: daLinha }: Pick<LinhaPendente, 'data'>,
  criterios: Pick<CriteriosDeConciliacao, 'valor' | 'data'>,
): MotivosDaSugestao {
  const valor = criterios.valor.pontos;
  const data = criterios.data.pontuar(daLinha, candidata) ?? 0;
  return { valor, data, texto: pontos - valor - data };
}
