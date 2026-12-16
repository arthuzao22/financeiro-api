import { ErroValidacao } from '../../shared/errors/index.js';
import { diasNoMes, MESES_NO_ANO } from './calendario.js';

const CODIGO_ERRO = 'data_invalida';
const FORMATO = /^(\d{4})-(\d{2})-(\d{2})$/;
const TAMANHO_ANO = 4;
const TAMANHO_MES_DIA = 2;
const ANO_MAXIMO = 9999;

/** Fuso usado quando a organização não define outro. */
export const FUSO_PADRAO = 'America/Sao_Paulo';

/** Grafia dos nomes da base tz: cada parte começa em maiúscula (`UTC`, `Etc/GMT+3`, `America/Argentina/Buenos_Aires`). */
const GRAFIA_IANA = /^[A-Z][A-Za-z_]*(?:\/[A-Z][A-Za-z0-9_+-]*)*$/;

/** Um formatador por fuso (criar `Intl.DateTimeFormat` é caro); só fusos válidos entram. */
const FORMATADORES = new Map<string, Intl.DateTimeFormat>();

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

  /**
   * A data `dias` dias depois (negativo: antes), atravessando meses e anos pelo calendário em
   * inteiros (sem `Date`). Fora de 0001-01-01..9999-12-31 → `data_invalida`.
   */
  somarDias(dias: number): DataDeNegocio {
    if (!Number.isInteger(dias)) throw new ErroValidacao(CODIGO_ERRO);
    const passo = (data: DataDeNegocio): DataDeNegocio =>
      dias > 0 ? data.diaSeguinte() : data.diaAnterior();
    return Array.from({ length: Math.abs(dias) }).reduce<DataDeNegocio>(passo, this);
  }

  private diaSeguinte(): DataDeNegocio {
    const ultimo = diasNoMes(this.ano, this.mes);
    if (this.dia < ultimo) return DataDeNegocio.deCampos(this.ano, this.mes, this.dia + 1);
    if (this.mes < MESES_NO_ANO) return DataDeNegocio.deCampos(this.ano, this.mes + 1, 1);
    return DataDeNegocio.deCampos(this.ano + 1, 1, 1);
  }

  private diaAnterior(): DataDeNegocio {
    if (this.dia > 1) return DataDeNegocio.deCampos(this.ano, this.mes, this.dia - 1);
    const anterior = this.mes - 1;
    if (anterior >= 1) return DataDeNegocio.deCampos(this.ano, anterior, diasNoMes(this.ano, anterior));
    return DataDeNegocio.deCampos(this.ano - 1, MESES_NO_ANO, diasNoMes(this.ano - 1, MESES_NO_ANO));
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
