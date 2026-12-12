import { ErroValidacao } from '../../shared/errors/index.js';
import { diasNoMes, ehMesValido, MESES_NO_ANO } from './calendario.js';
import { DataDeNegocio } from './data-de-negocio.js';

const CODIGO_ERRO = 'competencia_invalida';
/** "AAAA-MM" com mês 01 a 12 (o ano mínimo é conferido à parte). */
export const FORMATO_COMPETENCIA = /^(\d{4})-(0[1-9]|1[0-2])$/;
const TAMANHO_MES = 2;
const PRIMEIRO_DIA = 1;

/** Primeiro ano aceito (proposta do finance-analyst, a confirmar com a P-14). */
export const ANO_MINIMO_COMPETENCIA = 2000;
const ANO_MAXIMO = 9999;

/** Mês de competência ("AAAA-MM"), base da DRE (RN-02). Imutável. */
export class Competencia {
  private constructor(
    readonly ano: number,
    readonly mes: number,
  ) {}

  static deTexto(valor: string): Competencia {
    const [, ano = '', mes = ''] = FORMATO_COMPETENCIA.exec(valor) ?? [];
    return Competencia.deCampos(Number(ano), Number(mes));
  }

  static deCampos(ano: number, mes: number): Competencia {
    if (!Competencia.camposValidos(ano, mes)) throw new ErroValidacao(CODIGO_ERRO);
    return new Competencia(ano, mes);
  }

  /** A competência a que a data pertence (2027-03-31 → 2027-03). */
  static deData(data: DataDeNegocio): Competencia {
    return Competencia.deCampos(data.ano, data.mes);
  }

  static ehValida(valor: string): boolean {
    const [, ano = '', mes = ''] = FORMATO_COMPETENCIA.exec(valor) ?? [];
    return Competencia.camposValidos(Number(ano), Number(mes));
  }

  private static camposValidos(ano: number, mes: number): boolean {
    if (!Number.isInteger(ano) || ano < ANO_MINIMO_COMPETENCIA || ano > ANO_MAXIMO) return false;
    return ehMesValido(mes);
  }

  proxima(): Competencia {
    if (this.mes === MESES_NO_ANO) return Competencia.deCampos(this.ano + 1, 1);
    return Competencia.deCampos(this.ano, this.mes + 1);
  }

  anterior(): Competencia {
    if (this.mes === 1) return Competencia.deCampos(this.ano - 1, MESES_NO_ANO);
    return Competencia.deCampos(this.ano, this.mes - 1);
  }

  primeiroDia(): DataDeNegocio {
    return DataDeNegocio.deCampos(this.ano, this.mes, PRIMEIRO_DIA);
  }

  ultimoDia(): DataDeNegocio {
    return DataDeNegocio.deCampos(this.ano, this.mes, diasNoMes(this.ano, this.mes));
  }

  igual(outra: Competencia): boolean {
    return this.paraTexto() === outra.paraTexto();
  }

  maiorQue(outra: Competencia): boolean {
    return this.paraTexto() > outra.paraTexto();
  }

  menorQue(outra: Competencia): boolean {
    return this.paraTexto() < outra.paraTexto();
  }

  /** "AAAA-MM". */
  paraTexto(): string {
    return `${String(this.ano)}-${String(this.mes).padStart(TAMANHO_MES, '0')}`;
  }

  toJSON(): string {
    return this.paraTexto();
  }

  toString(): string {
    return this.paraTexto();
  }
}
