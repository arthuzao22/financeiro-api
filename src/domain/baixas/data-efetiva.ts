import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';

/**
 * RN-03: o livro só tem dinheiro efetivo. Depois de hoje (fuso da empresa) → 422
 * `data_efetiva_futura` com `detalhes.hoje`; hoje e datas passadas valem.
 */
export function exigirDataEfetiva(data: DataDeNegocio, hoje: DataDeNegocio): void {
  if (data.maiorQue(hoje)) throw new ErroRegra('data_efetiva_futura', { hoje: hoje.paraTexto() });
}
