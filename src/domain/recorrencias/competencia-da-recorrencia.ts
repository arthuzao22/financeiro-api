/** O mês da DRE do título gerado, contado do vencimento (D115 a). */
export const COMPETENCIAS_DA_RECORRENCIA = ['mes_do_vencimento', 'mes_anterior'] as const;
export type CompetenciaDaRecorrencia = (typeof COMPETENCIAS_DA_RECORRENCIA)[number];

/** Como fica no banco: quantos meses somar ao do vencimento. */
export const MESES_DA_COMPETENCIA: Readonly<Record<CompetenciaDaRecorrencia, number>> = {
  mes_do_vencimento: 0,
  mes_anterior: -1,
};

export function competenciaDosMeses(meses: number): CompetenciaDaRecorrencia {
  const achada = COMPETENCIAS_DA_RECORRENCIA.find((nome) => MESES_DA_COMPETENCIA[nome] === meses);
  if (achada === undefined) throw new Error('Competência da recorrência fora do previsto.');
  return achada;
}
