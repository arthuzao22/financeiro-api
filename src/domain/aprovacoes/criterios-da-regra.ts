import type { CriterioDaRegra } from './criterio-da-regra.js';
import { DestinoCriterio } from './criterios/destino.criterio.js';
import { TipoCriterio } from './criterios/tipo.criterio.js';
import { ValorCriterio } from './criterios/valor.criterio.js';

/** As condições da RN-09 fora o valor. Condição nova = classe nova em `criterios/` e uma linha aqui. */
export const CRITERIOS_SEM_VALOR: readonly CriterioDaRegra[] = Object.freeze([
  new TipoCriterio(),
  new DestinoCriterio(),
]);

export const CRITERIO_DE_VALOR: CriterioDaRegra = new ValorCriterio();

/** Todas as condições da RN-09. */
export const CRITERIOS_DA_REGRA: readonly CriterioDaRegra[] = Object.freeze([
  ...CRITERIOS_SEM_VALOR,
  CRITERIO_DE_VALOR,
]);
