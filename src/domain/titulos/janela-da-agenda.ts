import { DIAS_DA_SEMANA, type DataDeNegocio } from '../valores/data-de-negocio.js';

/** Recortes prontos da agenda de parcelas (`GET /parcelas?janela=`, D53 i). */
export const JANELAS_DA_AGENDA = ['vencidas', 'hoje', 'semana'] as const;
export type JanelaDaAgenda = (typeof JANELAS_DA_AGENDA)[number];

/**
 * Limites de uma janela, todos inclusivos menos `vencimentoAntesDe`. A data prevista é
 * `COALESCE(data_programada, vencimento)`. Ausente = sem limite.
 */
export interface LimitesDaJanela {
  readonly vencimentoMinimo?: DataDeNegocio;
  readonly vencimentoAntesDe?: DataDeNegocio;
  readonly previstaAte?: DataDeNegocio;
}

const DIAS_NA_SEMANA = DIAS_DA_SEMANA.length;

/** O domingo da semana de `hoje` (semana de segunda a domingo): segunda → +6, domingo → o próprio dia. */
export function fimDaSemana(hoje: DataDeNegocio): DataDeNegocio {
  const indice = DIAS_DA_SEMANA.indexOf(hoje.diaDaSemana());
  return hoje.somarDias((DIAS_NA_SEMANA - indice) % DIAS_NA_SEMANA);
}

/**
 * D53 (i), sempre sobre parcelas aberta ou parcial:
 * - `vencidas`: vencimento antes de hoje;
 * - `hoje`: vencimento a partir de hoje e data prevista até hoje;
 * - `semana`: vencimento a partir de hoje e data prevista até o domingo (contém `hoje`).
 * Vencida nunca cai em `hoje` nem em `semana`.
 */
export const LIMITES_DAS_JANELAS: Readonly<Record<JanelaDaAgenda, (hoje: DataDeNegocio) => LimitesDaJanela>> =
  {
    vencidas: (hoje) => ({ vencimentoAntesDe: hoje }),
    hoje: (hoje) => ({ vencimentoMinimo: hoje, previstaAte: hoje }),
    semana: (hoje) => ({ vencimentoMinimo: hoje, previstaAte: fimDaSemana(hoje) }),
  };
