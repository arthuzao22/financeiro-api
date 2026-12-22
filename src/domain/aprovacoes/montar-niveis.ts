import { Nivel, type DadosDoNivel } from './nivel.js';
import { regraInvalida } from './regra-invalida.js';

/**
 * Os níveis da alçada, em ordem crescente: ao menos um e numerados 1..n sem buraco nem repetição.
 * A ordem da lista recebida não importa.
 */
export function montarNiveis(dados: readonly DadosDoNivel[]): readonly Nivel[] {
  if (dados.length === 0) throw regraInvalida('niveis_vazios');
  const niveis = dados.map((nivel) => Nivel.de(nivel)).toSorted((a, b) => a.ordem - b.ordem);
  if (niveis.some((nivel, indice) => nivel.ordem !== indice + 1)) throw regraInvalida('ordem_nao_contigua');
  return niveis;
}
