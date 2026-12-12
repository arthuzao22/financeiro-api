const MESES_NO_ANO = 12;
const FEVEREIRO = 2;
const DIAS_FEVEREIRO_BISSEXTO = 29;
const CICLO_BISSEXTO = 4;
const CICLO_SECULAR = 100;
const CICLO_QUADRISSECULAR = 400;
const DIAS_FEVEREIRO = 28;
const DIAS_MES_CURTO = 30;
const DIAS_MES_LONGO = 31;
const ABRIL = 4;
const JUNHO = 6;
const SETEMBRO = 9;
const NOVEMBRO = 11;
const MESES_DE_30_DIAS: ReadonlySet<number> = new Set([ABRIL, JUNHO, SETEMBRO, NOVEMBRO]);

/** Calendário gregoriano em inteiros, sem `Date` (não sofre com fuso nem com anos < 100). */
export function ehBissexto(ano: number): boolean {
  if (ano % CICLO_QUADRISSECULAR === 0) return true;
  return ano % CICLO_BISSEXTO === 0 && ano % CICLO_SECULAR !== 0;
}

/** Dias do mês (1 a 12); 0 para mês fora da faixa. */
export function diasNoMes(ano: number, mes: number): number {
  if (!ehMesValido(mes)) return 0;
  if (mes === FEVEREIRO) return ehBissexto(ano) ? DIAS_FEVEREIRO_BISSEXTO : DIAS_FEVEREIRO;
  return MESES_DE_30_DIAS.has(mes) ? DIAS_MES_CURTO : DIAS_MES_LONGO;
}

export function ehMesValido(mes: number): boolean {
  return Number.isInteger(mes) && mes >= 1 && mes <= MESES_NO_ANO;
}

export { MESES_NO_ANO };
