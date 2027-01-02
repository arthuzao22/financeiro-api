import { ErroRegra } from '../../shared/errors/index.js';
import { BLOQUEIO_POR_ATRASO, BLOQUEIO_POR_DUPLICIDADE } from './decisao-da-proxima-data.js';

/** D120 (f): pessoa, categoria, centro ou conta que não serve mais. O job tenta de novo todo dia. */
export const BLOQUEIO_POR_CADASTRO = 'cadastro_invalido';
/** O valor, o rateio ou os encargos do modelo não formam um título. O job tenta de novo todo dia. */
export const BLOQUEIO_POR_MODELO = 'modelo_invalido';

export type CodigoDoBloqueio =
  | typeof BLOQUEIO_POR_DUPLICIDADE
  | typeof BLOQUEIO_POR_ATRASO
  | typeof BLOQUEIO_POR_CADASTRO
  | typeof BLOQUEIO_POR_MODELO;

/** O que a pessoa precisa corrigir ou decidir. */
export type PendenciaDoBloqueio =
  'duplicidade' | 'atraso' | 'pessoa' | 'categoria' | 'centro_de_custo' | 'conta' | 'modelo';

export interface MotivoDoBloqueio {
  readonly codigo: CodigoDoBloqueio;
  readonly pendencia: PendenciaDoBloqueio;
  /** O código da recusa do título, ex.: `conta_inativa`; no atraso, o do bloqueio. */
  readonly recusa: string;
}

const CODIGO_DA_PENDENCIA: Readonly<Record<PendenciaDoBloqueio, CodigoDoBloqueio>> = {
  duplicidade: BLOQUEIO_POR_DUPLICIDADE,
  atraso: BLOQUEIO_POR_ATRASO,
  pessoa: BLOQUEIO_POR_CADASTRO,
  categoria: BLOQUEIO_POR_CADASTRO,
  centro_de_custo: BLOQUEIO_POR_CADASTRO,
  conta: BLOQUEIO_POR_CADASTRO,
  modelo: BLOQUEIO_POR_MODELO,
};

/** D121 (a): conferido antes de tentar o título, e não uma recusa dele. */
export const ATRASO_A_CONFERIR: MotivoDoBloqueio = {
  codigo: BLOQUEIO_POR_ATRASO,
  pendencia: 'atraso',
  recusa: BLOQUEIO_POR_ATRASO,
};

/**
 * Lista fechada das recusas do título que bloqueiam. Todas saem das conferências, antes de qualquer gravação: é
 * por isso que o bloqueio pode ser gravado na mesma transação.
 */
const PENDENCIA_DA_RECUSA: ReadonlyMap<string, PendenciaDoBloqueio> = new Map<string, PendenciaDoBloqueio>([
  ['possivel_duplicidade', 'duplicidade'],
  ['pessoa_inexistente', 'pessoa'],
  ['pessoa_inativa', 'pessoa'],
  ['categoria_inexistente', 'categoria'],
  ['categoria_inativa', 'categoria'],
  ['categoria_sintetica', 'categoria'],
  ['centro_custo_inexistente', 'centro_de_custo'],
  ['centro_custo_inativo', 'centro_de_custo'],
  ['conta_inexistente', 'conta'],
  ['conta_inativa', 'conta'],
  ['rateio_nao_fecha', 'modelo'],
  ['rateio_linha_sem_valor', 'modelo'],
  ['rateio_linha_repetida', 'modelo'],
  ['encargos_invalidos', 'modelo'],
]);

/** O bloqueio que a recusa causa; `null` = erro inesperado, que é falha e não bloqueia. */
export function bloqueioDaRecusa(erro: unknown): MotivoDoBloqueio | null {
  if (!(erro instanceof ErroRegra)) return null;
  const { codigo: recusa } = erro;
  const pendencia = PENDENCIA_DA_RECUSA.get(recusa);
  return pendencia === undefined ? null : { codigo: CODIGO_DA_PENDENCIA[pendencia], pendencia, recusa };
}
