import { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { CodigoDeErroDeLinha } from './leitor-de-extrato.js';

export type DataLida = DataDeNegocio | CodigoDeErroDeLinha;

export const FORMATOS_DE_DATA = ['dd/mm/aaaa', 'dd/mm/aa', 'dd-mm-aaaa', 'aaaa-mm-dd'] as const;
export type FormatoDeData = (typeof FORMATOS_DE_DATA)[number];

const PRIMEIRO_ANO = 2000;
const SECULO = '20';

/** O resto (hora, fuso) não importa, desde que esteja na mesma linha. */
const DO_OFX = /^(?<ano>\d{4})(?<mes>\d{2})(?<dia>\d{2}).*$/;
const DO_CSV: Readonly<Record<FormatoDeData, RegExp>> = {
  'dd/mm/aaaa': /^(?<dia>\d{2})\/(?<mes>\d{2})\/(?<ano>\d{4})$/,
  'dd/mm/aa': /^(?<dia>\d{2})\/(?<mes>\d{2})\/(?<ano>\d{2})$/,
  'dd-mm-aaaa': /^(?<dia>\d{2})-(?<mes>\d{2})-(?<ano>\d{4})$/,
  'aaaa-mm-dd': /^(?<ano>\d{4})-(?<mes>\d{2})-(?<dia>\d{2})$/,
};

function montar(partes: RegExpExecArray | null): DataLida {
  if (partes === null) return 'data_invalida';
  const { ano = '', mes = '', dia = '' } = { ...partes.groups };
  const texto = `${ano.length === SECULO.length ? SECULO : ''}${ano}-${mes}-${dia}`;
  if (!DataDeNegocio.ehValida(texto)) return 'data_invalida';
  const data = DataDeNegocio.deTexto(texto);
  return data.ano < PRIMEIRO_ANO ? 'data_fora_do_limite' : data;
}

/**
 * `DTPOSTED` e `DTASOF`: os 8 primeiros dígitos, sem converter o fuso. O banco costuma gravar a meia-noite
 * local; converter jogaria a linha para a véspera.
 */
export function dataDoOfx(texto: string): DataLida {
  return montar(DO_OFX.exec(texto));
}

export function dataDoCsv(texto: string, formato: FormatoDeData): DataLida {
  return montar(DO_CSV[formato].exec(texto));
}
