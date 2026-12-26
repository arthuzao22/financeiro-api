import { impressaoDigital } from './impressao-digital.js';
import type { Lancamento } from './leitor-de-extrato.js';
import { normalizarDescricao } from './normalizador-de-descricao.js';

/** O lançamento do arquivo com o que serve para compará-lo. */
export interface LinhaLida {
  readonly lancamento: Lancamento;
  /** O código do banco, ou nulo se ele se repete no arquivo: repetido, não identifica ninguém. */
  readonly fitid: string | null;
  readonly impressaoDigital: string;
  /** Data, valor e descrição: o que faz duas linhas do mesmo arquivo serem iguais (01 §5.3). */
  readonly chaveNoArquivo: string;
}

function fitidsRepetidos(lancamentos: readonly Lancamento[]): ReadonlySet<string> {
  const vistos = new Set<string>();
  const repetidos = new Set<string>();
  for (const { fitid } of lancamentos) {
    if (fitid !== null && vistos.has(fitid)) repetidos.add(fitid);
    if (fitid !== null) vistos.add(fitid);
  }
  return repetidos;
}

export const chaveDeDataEValor = ({ data, valor }: Pick<Lancamento, 'data' | 'valor'>): string =>
  `${data.paraTexto()}|${valor.centavos.toString()}`;

export function prepararLinhas(contaId: string, lancamentos: readonly Lancamento[]): readonly LinhaLida[] {
  const repetidos = fitidsRepetidos(lancamentos);
  return lancamentos.map((lancamento) => {
    const { fitid, descricao } = lancamento;
    return {
      lancamento,
      fitid: fitid === null || repetidos.has(fitid) ? null : fitid,
      impressaoDigital: impressaoDigital(contaId, lancamento),
      chaveNoArquivo: `${chaveDeDataEValor(lancamento)}|${normalizarDescricao(descricao)}`,
    };
  });
}
