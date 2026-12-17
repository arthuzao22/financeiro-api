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

/** Campos de uma data do calendário gregoriano. */
export interface CamposDeData {
  readonly ano: number;
  readonly mes: number;
  readonly dia: number;
}

// Fliegel e Van Flandern (1968): número do dia juliano em aritmética inteira, sem `Date`.
const MESES_ANTES_DE_MARCO = 14;
const MES_DE_MARCO = 3;
const ANOS_DE_DESLOCAMENTO = 4800;
const DIAS_EM_5_MESES = 153;
const MESES_POR_CICLO = 5;
const DIAS_NO_ANO = 365;
const DIAS_NO_CICLO_QUADRISSECULAR = 146_097;
const DIAS_NO_CICLO_BISSEXTO = 1461;
const DESLOCAMENTO_JULIANO = 32_045;
const DESLOCAMENTO_INVERSO = 32_044;
const MESES_DO_FIM_DO_ANO = 10;
const AJUSTE_DOS_MESES = 2;

/** Número do dia juliano (inteiro) da data; a diferença entre dois é a distância em dias. */
export function diaJuliano(campos: CamposDeData): number {
  const a = Math.floor((MESES_ANTES_DE_MARCO - campos.mes) / MESES_NO_ANO);
  const y = campos.ano + ANOS_DE_DESLOCAMENTO - a;
  const m = campos.mes + MESES_NO_ANO * a - MES_DE_MARCO;
  const diasDosMeses = Math.floor((DIAS_EM_5_MESES * m + AJUSTE_DOS_MESES) / MESES_POR_CICLO);
  const bissextos =
    Math.floor(y / CICLO_BISSEXTO) - Math.floor(y / CICLO_SECULAR) + Math.floor(y / CICLO_QUADRISSECULAR);
  return campos.dia + diasDosMeses + DIAS_NO_ANO * y + bissextos - DESLOCAMENTO_JULIANO;
}

/** Inverso de `diaJuliano`. Não valida a faixa: quem monta a data confere. */
export function camposDoDiaJuliano(numero: number): CamposDeData {
  const a = numero + DESLOCAMENTO_INVERSO;
  const b = Math.floor((CICLO_BISSEXTO * a + MES_DE_MARCO) / DIAS_NO_CICLO_QUADRISSECULAR);
  const c = a - Math.floor((DIAS_NO_CICLO_QUADRISSECULAR * b) / CICLO_BISSEXTO);
  const d = Math.floor((CICLO_BISSEXTO * c + MES_DE_MARCO) / DIAS_NO_CICLO_BISSEXTO);
  const e = c - Math.floor((DIAS_NO_CICLO_BISSEXTO * d) / CICLO_BISSEXTO);
  const m = Math.floor((MESES_POR_CICLO * e + AJUSTE_DOS_MESES) / DIAS_EM_5_MESES);
  const viraAno = Math.floor(m / MESES_DO_FIM_DO_ANO);
  return {
    ano: CICLO_SECULAR * b + d - ANOS_DE_DESLOCAMENTO + viraAno,
    mes: m + MES_DE_MARCO - MESES_NO_ANO * viraAno,
    dia: e - Math.floor((DIAS_EM_5_MESES * m + AJUSTE_DOS_MESES) / MESES_POR_CICLO) + 1,
  };
}
