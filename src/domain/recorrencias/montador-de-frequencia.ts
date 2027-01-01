import { ErroRegra } from '../../shared/errors/index.js';
import { MESES_NO_ANO } from '../valores/calendario.js';
import { DIAS_DA_SEMANA, type DataDeNegocio, MAIOR_DIA } from '../valores/data-de-negocio.js';
import { FrequenciaEmDias } from './frequencia-em-dias.js';
import { FrequenciaEmMeses } from './frequencia-em-meses.js';
import type { Frequencia } from './frequencia.js';

export const FREQUENCIAS = ['semanal', 'mensal', 'anual', 'personalizada'] as const;
export type NomeDaFrequencia = (typeof FREQUENCIAS)[number];

export const UNIDADES_DA_RECORRENCIA = ['dias', 'semanas', 'meses'] as const;
export type UnidadeDaRecorrencia = (typeof UNIDADES_DA_RECORRENCIA)[number];

/** "A cada N dias, semanas ou meses": só da personalizada. */
export interface IntervaloDaRecorrencia {
  readonly unidade: UnidadeDaRecorrencia;
  readonly quantidade: number;
}

export interface CamposDaFrequencia {
  readonly frequencia: NomeDaFrequencia;
  /** Obrigatório na personalizada, e só nela. */
  readonly intervalo: IntervaloDaRecorrencia | null;
  /** O 1º vencimento. */
  readonly inicio: DataDeNegocio;
  /**
   * Só em meses: nulo, o dia do `inicio`. Maior que ele só se o `inicio` é o último dia do mês, para voltar a
   * esse dia nos meses mais longos (início em 28/02, referência 31: sempre no fim do mês).
   */
  readonly diaDeReferencia: number | null;
}

const DIAS_NA_SEMANA = DIAS_DA_SEMANA.length;

const FIXAS: Readonly<Record<Exclude<NomeDaFrequencia, 'personalizada'>, IntervaloDaRecorrencia>> = {
  semanal: { unidade: 'semanas', quantidade: 1 },
  mensal: { unidade: 'meses', quantidade: 1 },
  anual: { unidade: 'meses', quantidade: MESES_NO_ANO },
};

/** D114. */
export const MAXIMO_DO_INTERVALO: Readonly<Record<UnidadeDaRecorrencia, number>> = {
  dias: 365,
  semanas: 52,
  meses: 60,
};

function recusar(motivo: string): never {
  throw new ErroRegra('recorrencia_invalida', { motivo });
}

function intervaloDe({ frequencia, intervalo }: CamposDaFrequencia): IntervaloDaRecorrencia {
  if (frequencia === 'personalizada') return intervalo ?? recusar('intervalo_obrigatorio');
  return intervalo === null ? FIXAS[frequencia] : recusar('intervalo_so_na_personalizada');
}

function exigirFaixa({ unidade, quantidade }: IntervaloDaRecorrencia): void {
  const cabe = Number.isSafeInteger(quantidade) && quantidade >= 1;
  if (!cabe || quantidade > MAXIMO_DO_INTERVALO[unidade]) recusar('intervalo_fora_da_faixa');
}

function emDias(dias: number, { diaDeReferencia }: CamposDaFrequencia): Frequencia {
  if (diaDeReferencia !== null) recusar('dia_de_referencia_so_em_meses');
  return new FrequenciaEmDias(dias);
}

function emMeses(meses: number, { inicio, diaDeReferencia }: CamposDaFrequencia): Frequencia {
  const dia = diaDeReferencia ?? inicio.dia;
  if (!Number.isInteger(dia) || dia < 1 || dia > MAIOR_DIA) recusar('dia_de_referencia_fora_da_faixa');
  if (!inicio.noDia(dia).igual(inicio)) recusar('dia_de_referencia_diferente_do_inicio');
  return new FrequenciaEmMeses(meses, dia);
}

const MONTADORES: Readonly<
  Record<UnidadeDaRecorrencia, (quantidade: number, campos: CamposDaFrequencia) => Frequencia>
> = {
  dias: emDias,
  semanas: (quantidade, campos) => emDias(quantidade * DIAS_NA_SEMANA, campos),
  meses: emMeses,
};

/** Combinação incoerente → 422 `recorrencia_invalida`, com `detalhes.motivo`. */
export function montarFrequencia(campos: CamposDaFrequencia): Frequencia {
  const intervalo = intervaloDe(campos);
  exigirFaixa(intervalo);
  return MONTADORES[intervalo.unidade](intervalo.quantidade, campos);
}
