import { ErroValidacao } from '../../shared/errors/index.js';
import { camposDoDiaJuliano, diaJuliano, diasNoMes, MESES_NO_ANO } from './calendario.js';

const CODIGO_ERRO = 'data_invalida';
const FORMATO = /^(\d{4})-(\d{2})-(\d{2})$/;
const TAMANHO_ANO = 4;
const TAMANHO_MES_DIA = 2;
const ANO_MAXIMO = 9999;
export const MAIOR_DIA = 31;
/** Dias de 0001-01-01 a 9999-12-31: um salto maior sempre sai da faixa. */
const MAXIMO_DE_DIAS_NA_FAIXA = 3_652_058;

/** Fuso usado quando a organização não define outro. */
export const FUSO_PADRAO = 'America/Sao_Paulo';

/** Grafia dos nomes da base tz: cada parte começa em maiúscula (`UTC`, `Etc/GMT+3`, `America/Argentina/Buenos_Aires`). */
const GRAFIA_IANA = /^[A-Z][A-Za-z_]*(?:\/[A-Z][A-Za-z0-9_+-]*)*$/;

/** Um formatador por fuso (criar `Intl.DateTimeFormat` é caro); só fusos válidos entram. */
const FORMATADORES = new Map<string, Intl.DateTimeFormat>();

/** Dias da semana a partir do domingo. */
export const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'] as const;
export type DiaDaSemana = (typeof DIAS_DA_SEMANA)[number];

/**
 * Data de negócio sem hora ("AAAA-MM-DD"): vencimento, competência, data efetiva. Imutável.
 * O texto compara direto (ordem lexicográfica = ordem cronológica). O dia vira à meia-noite do
 * fuso da organização (sem corte operacional).
 */
export class DataDeNegocio {
  private constructor(
    readonly ano: number,
    readonly mes: number,
    readonly dia: number,
  ) {}

  static deTexto(valor: string): DataDeNegocio {
    const [, ano = '', mes = '', dia = ''] = FORMATO.exec(valor) ?? [];
    return DataDeNegocio.deCampos(Number(ano), Number(mes), Number(dia));
  }

  /** Ano de 1 a 9999, mês 1 a 12 e dia existente no mês (29/02 só em ano bissexto). */
  static deCampos(ano: number, mes: number, dia: number): DataDeNegocio {
    if (!DataDeNegocio.camposValidos(ano, mes, dia)) throw new ErroValidacao(CODIGO_ERRO);
    return new DataDeNegocio(ano, mes, dia);
  }

  static ehValida(valor: string): boolean {
    const [, ano = '', mes = '', dia = ''] = FORMATO.exec(valor) ?? [];
    return DataDeNegocio.camposValidos(Number(ano), Number(mes), Number(dia));
  }

  /**
   * O dia de hoje no fuso (IANA) da organização. Fuso inválido → `fuso_invalido` (400).
   * `Date` inválida é erro de programação (o relógio vem do servidor): `Error` simples (500).
   */
  static hoje(agora: Date, fuso: string = FUSO_PADRAO): DataDeNegocio {
    if (Number.isNaN(agora.getTime())) throw new Error('DataDeNegocio.hoje: Date inválida.');
    const partes = DataDeNegocio.formatador(fuso).formatToParts(agora);
    const campo = (tipo: string): number => Number(partes.find((parte) => parte.type === tipo)?.value);
    return DataDeNegocio.deCampos(campo('year'), campo('month'), campo('day'));
  }

  /**
   * Fuso IANA aceito para gravar, como veio. Duas condições, sem depender do nome que a versão do
   * ICU considera canônico (`Asia/Kolkata` × `Asia/Calcutta`): o nome segue a grafia IANA
   * (`GRAFIA_IANA`: recusa `america/sao_paulo` e `+03:00`) e o `Intl` o reconhece (recusa
   * `Marte/Base`). Não usa o cache dos formatadores (a entrada vem do cliente).
   */
  static ehFusoValido(fuso: string): boolean {
    if (!GRAFIA_IANA.test(fuso)) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone: fuso });
      return true;
    } catch {
      return false;
    }
  }

  private static formatador(fuso: string): Intl.DateTimeFormat {
    const guardado = FORMATADORES.get(fuso);
    if (guardado !== undefined) return guardado;
    const novo = DataDeNegocio.criarFormatador(fuso);
    FORMATADORES.set(fuso, novo);
    return novo;
  }

  private static criarFormatador(fuso: string): Intl.DateTimeFormat {
    try {
      const opcoes = { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' } as const;
      return new Intl.DateTimeFormat('en-US', opcoes);
    } catch {
      throw new ErroValidacao('fuso_invalido');
    }
  }

  private static camposValidos(ano: number, mes: number, dia: number): boolean {
    if (!Number.isInteger(ano) || !Number.isInteger(dia) || ano < 1 || ano > ANO_MAXIMO) return false;
    return dia >= 1 && dia <= diasNoMes(ano, mes);
  }

  /** O último dia do mês desta data (28/29 em fevereiro, 30 ou 31 nos outros). */
  fimDoMes(): DataDeNegocio {
    return new DataDeNegocio(this.ano, this.mes, diasNoMes(this.ano, this.mes));
  }

  /** O dia `dia` deste mês ou, se o mês é mais curto, o último. Fora de 1 a 31 → `data_invalida`. */
  noDia(dia: number): DataDeNegocio {
    if (dia > MAIOR_DIA) throw new ErroValidacao(CODIGO_ERRO);
    return DataDeNegocio.deCampos(this.ano, this.mes, Math.min(dia, diasNoMes(this.ano, this.mes)));
  }

  /**
   * A data `dias` dias depois (negativo: antes), pelo dia juliano em inteiros (sem `Date`, sem laço
   * dia a dia). Fora de 0001-01-01..9999-12-31 → `data_invalida`.
   */
  somarDias(dias: number): DataDeNegocio {
    if (!Number.isSafeInteger(dias) || Math.abs(dias) > MAXIMO_DE_DIAS_NA_FAIXA) {
      throw new ErroValidacao(CODIGO_ERRO);
    }
    const campos = camposDoDiaJuliano(diaJuliano(this) + dias);
    return DataDeNegocio.deCampos(campos.ano, campos.mes, campos.dia);
  }

  /**
   * A data `meses` meses depois (negativo: antes), no mesmo dia, limitado ao último dia do mês de
   * chegada (31/01 + 1 → 28/02). Fora da faixa → `data_invalida`.
   */
  somarMeses(meses: number): DataDeNegocio {
    if (!Number.isSafeInteger(meses)) throw new ErroValidacao(CODIGO_ERRO);
    const indice = this.ano * MESES_NO_ANO + (this.mes - 1) + meses;
    const ano = Math.floor(indice / MESES_NO_ANO);
    const mes = indice - ano * MESES_NO_ANO + 1;
    return DataDeNegocio.deCampos(ano, mes, Math.min(this.dia, diasNoMes(ano, mes)));
  }

  /** Dias corridos desta data até `outra` (negativo se `outra` for antes). */
  diasAte(outra: DataDeNegocio): number {
    return diaJuliano(outra) - diaJuliano(this);
  }

  /** Dia da semana pelo dia juliano (o dia juliano 0 caiu numa segunda-feira). */
  diaDaSemana(): DiaDaSemana {
    return DIAS_DA_SEMANA[(diaJuliano(this) + 1) % DIAS_DA_SEMANA.length] ?? 'domingo';
  }

  igual(outra: DataDeNegocio): boolean {
    return this.paraTexto() === outra.paraTexto();
  }

  maiorQue(outra: DataDeNegocio): boolean {
    return this.paraTexto() > outra.paraTexto();
  }

  menorQue(outra: DataDeNegocio): boolean {
    return this.paraTexto() < outra.paraTexto();
  }

  /** "AAAA-MM-DD" (formato do banco `date` e da API). */
  paraTexto(): string {
    const ano = String(this.ano).padStart(TAMANHO_ANO, '0');
    const mes = String(this.mes).padStart(TAMANHO_MES_DIA, '0');
    return `${ano}-${mes}-${String(this.dia).padStart(TAMANHO_MES_DIA, '0')}`;
  }

  toJSON(): string {
    return this.paraTexto();
  }

  toString(): string {
    return this.paraTexto();
  }
}
