import type { MapeamentoCsv } from './mapeamento-csv.js';
import { formaDoValor } from './valor-do-csv.js';

/**
 * A primeira coluna usada em dois papéis que se contradizem, ou `null`. Data, valor, letra, débito e crédito
 * são cada um de uma coluna só. O documento pode repetir uma da descrição: há banco que o escreve nela.
 *
 * Separador e decimal iguais (vírgula) não entram aqui: o valor pode vir entre aspas, e o leitor recusa o que
 * vier sem elas.
 */
export function colunaEmConflito(mapeamento: MapeamentoCsv): string | null {
  const { colunaDaData, colunasDaDescricao, colunaDoDocumento, valor } = mapeamento;
  const exclusivas = [colunaDaData, ...formaDoValor(valor).colunas];
  const usadas = [...exclusivas, ...colunasDaDescricao];
  const repetida = usadas.find((coluna, indice) => usadas.indexOf(coluna) !== indice);
  if (repetida !== undefined) return repetida;
  return exclusivas.find((coluna) => coluna === colunaDoDocumento) ?? null;
}
