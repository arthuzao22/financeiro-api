import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** Um valor do histórico da recorrência: vale a partir de `vigenteDesde`, inclusive, até o seguinte. */
export interface ValorComVigencia {
  readonly valor: Dinheiro;
  readonly vigenteDesde: DataDeNegocio;
}

function maisRecente([primeiro, ...resto]: readonly ValorComVigencia[]): Dinheiro {
  if (primeiro === undefined) throw new Error('Recorrência sem valor vigente na data.');
  return resto.reduce(
    (atual, outro) => (outro.vigenteDesde.maiorQue(atual.vigenteDesde) ? outro : atual),
    primeiro,
  ).valor;
}

/**
 * O valor do título que vence em `vencimento`, em qualquer ordem da lista. O histórico começa no início da
 * recorrência e não repete data (único no banco): sem valor para a data é erro de programação.
 */
export function valorVigente(historico: readonly ValorComVigencia[], vencimento: DataDeNegocio): Dinheiro {
  return maisRecente(historico.filter(({ vigenteDesde }) => !vigenteDesde.maiorQue(vencimento)));
}

/** O valor do próximo título; sem próxima data (cancelada ou encerrada), o último do histórico. */
export function valorAtual(
  historico: readonly ValorComVigencia[],
  proximaData: DataDeNegocio | null,
): Dinheiro {
  return proximaData === null ? maisRecente(historico) : valorVigente(historico, proximaData);
}
