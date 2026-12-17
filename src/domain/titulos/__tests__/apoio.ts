import { ErroRegra } from '../../../shared/errors/index.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { Percentual } from '../../valores/percentual.js';

export const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
export const centavos = (valor: number): Dinheiro => Dinheiro.deCentavos(BigInt(valor));
export const pct = (texto: string): Percentual => Percentual.deTexto(texto);

/** Executa e devolve o `ErroRegra` (422) lançado; falha se não lançar ou lançar outro erro. */
export function capturarRegra(acao: () => unknown): ErroRegra {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof ErroRegra) return erro;
    throw erro;
  }
  throw new Error('deveria ter lançado ErroRegra');
}
