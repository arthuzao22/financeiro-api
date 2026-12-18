import { DIAS_DA_SEMANA, type DataDeNegocio } from '../valores/data-de-negocio.js';

/** Recortes prontos da agenda de parcelas (`GET /parcelas?janela=`, D53 i, D55 h). */
export const JANELAS_DA_AGENDA = ['vencidas', 'hoje', 'semana'] as const;
export type JanelaDaAgenda = (typeof JANELAS_DA_AGENDA)[number];

/**
 * Limites de uma janela, todos inclusivos menos `vencimentoAntesDe`. A data prevista é
 * `COALESCE(data_programada, vencimento)`. Ausente = sem limite. `pendenteDesde` vale para o
 * vencimento **ou** a data programada (basta um dos dois a partir da data).
 */
export interface LimitesDaJanela {
  readonly vencimentoAntesDe?: DataDeNegocio;
  readonly pendenteDesde?: DataDeNegocio;
  readonly previstaAte?: DataDeNegocio;
}

/** O que a janela olha numa parcela aberta ou parcial. */
export interface DatasDaParcela {
  readonly vencimento: DataDeNegocio;
  readonly dataProgramada: DataDeNegocio | null;
}

const DIAS_NA_SEMANA = DIAS_DA_SEMANA.length;

/** O domingo da semana de `hoje` (semana de segunda a domingo): segunda → +6, domingo → o próprio dia. */
export function fimDaSemana(hoje: DataDeNegocio): DataDeNegocio {
  const indice = DIAS_DA_SEMANA.indexOf(hoje.diaDaSemana());
  return hoje.somarDias((DIAS_NA_SEMANA - indice) % DIAS_NA_SEMANA);
}

/**
 * D55 (h), que altera D53 (i), sempre sobre parcelas aberta ou parcial:
 * - `vencidas`: vencimento antes de hoje;
 * - `hoje`: (vencimento ou data programada a partir de hoje) e data prevista até hoje;
 * - `semana`: idem com a data prevista até o domingo (contém `hoje`).
 * A vencida agendada para hoje ou para a semana aparece em `vencidas` e também em `hoje`/`semana`.
 * O mesmo critério, em SQL, está em `porJanela` (`agenda-de-parcelas.repository.ts`).
 */
export const LIMITES_DAS_JANELAS: Readonly<Record<JanelaDaAgenda, (hoje: DataDeNegocio) => LimitesDaJanela>> =
  {
    vencidas: (hoje) => ({ vencimentoAntesDe: hoje }),
    hoje: (hoje) => ({ pendenteDesde: hoje, previstaAte: hoje }),
    semana: (hoje) => ({ pendenteDesde: hoje, previstaAte: fimDaSemana(hoje) }),
  };

const naoAntesDe = (data: DataDeNegocio, limite: DataDeNegocio): boolean => !data.menorQue(limite);

function pendente(parcela: DatasDaParcela, desde: DataDeNegocio): boolean {
  const { vencimento, dataProgramada } = parcela;
  return naoAntesDe(vencimento, desde) || (dataProgramada !== null && naoAntesDe(dataProgramada, desde));
}

/** A parcela (aberta ou parcial) cai na janela? Espelho do `porJanela` do repositório. */
export function caiNaJanela(limites: LimitesDaJanela, parcela: DatasDaParcela): boolean {
  const { vencimentoAntesDe, pendenteDesde, previstaAte } = limites;
  if (vencimentoAntesDe !== undefined && !parcela.vencimento.menorQue(vencimentoAntesDe)) return false;
  if (pendenteDesde !== undefined && !pendente(parcela, pendenteDesde)) return false;
  const prevista = parcela.dataProgramada ?? parcela.vencimento;
  return previstaAte === undefined || !prevista.maiorQue(previstaAte);
}
