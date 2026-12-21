import { modulo10 } from './digitos-verificadores.js';
import {
  IDENTIFICADORES_DE_ARRECADACAO,
  POSICAO_DO_IDENTIFICADOR,
} from './identificadores-de-arrecadacao.js';

/** Código de barras de boleto ou arrecadação: 44 dígitos, sem separadores. */
const CODIGO_DE_BARRAS = /^\d{44}$/;
const PRODUTO_ARRECADACAO = '8';

/** Posições do código bancário: banco + moeda, DV geral, fator + valor, campo livre. */
const FIM_DA_MOEDA = 4;
const DV_GERAL_BANCARIO = 4;
const INICIO_DO_FATOR = 5;
const INICIO_DO_LIVRE = 19;
/** Cortes do campo livre (25 dígitos): campo 1 leva [0, 5), campo 2 [5, 15), campo 3 [15, 25). */
const FIM_DO_LIVRE_NO_CAMPO_1 = 5;
const FIM_DO_LIVRE_NO_CAMPO_2 = 15;

const BLOCOS_DA_ARRECADACAO = 4;
const DADOS_DO_BLOCO = 11;

type Conversor = (codigo: string) => string;

const comDv = (dados: string, calculo: (digitos: string) => number): string =>
  `${dados}${String(calculo(dados))}`;

/** Bancário → 47: campos 1 a 3 com DV módulo 10, DV geral e campo 5 (fator + valor). */
const linhaBancaria: Conversor = (codigo) => {
  const livre = codigo.slice(INICIO_DO_LIVRE);
  return [
    comDv(`${codigo.slice(0, FIM_DA_MOEDA)}${livre.slice(0, FIM_DO_LIVRE_NO_CAMPO_1)}`, modulo10),
    comDv(livre.slice(FIM_DO_LIVRE_NO_CAMPO_1, FIM_DO_LIVRE_NO_CAMPO_2), modulo10),
    comDv(livre.slice(FIM_DO_LIVRE_NO_CAMPO_2), modulo10),
    codigo.charAt(DV_GERAL_BANCARIO),
    codigo.slice(INICIO_DO_FATOR, INICIO_DO_LIVRE),
  ].join('');
};

/**
 * Arrecadação → 48: 4 blocos de 11 com o DV pela regra do 3º dígito. Identificador desconhecido
 * devolve os 44 crus (a leitura recusa com `tamanho`).
 */
const linhaDeArrecadacao: Conversor = (codigo) => {
  const identificador = IDENTIFICADORES_DE_ARRECADACAO[codigo.charAt(POSICAO_DO_IDENTIFICADOR)];
  if (identificador === undefined) return codigo;
  return Array.from({ length: BLOCOS_DA_ARRECADACAO }, (_, indice) =>
    comDv(codigo.slice(indice * DADOS_DO_BLOCO, (indice + 1) * DADOS_DO_BLOCO), identificador.calculo),
  ).join('');
};

/**
 * O leiaute pelo 1º dígito (D59 a): 8 é arrecadação; os demais, bancário. Premissa: 1º dígito 8 =
 * arrecadação (produto 8, D50 d); um banco COMPE 8xx seria lido como arrecadação e recusado por DV
 * ou identificador.
 */
const CONVERSORES: ReadonlyMap<string, Conversor> = new Map([[PRODUTO_ARRECADACAO, linhaDeArrecadacao]]);

/**
 * A linha digitável (47 ou 48 dígitos) de um código de barras de 44 dígitos (D59 a, P-33). Só
 * reorganiza e calcula os DVs dos campos ou blocos: o DV geral, a moeda e o fator seguem como vieram
 * e são conferidos na leitura. Texto que não é um código de 44 dígitos volta como está.
 */
export function linhaDoCodigoDeBarras(codigo: string): string {
  if (!CODIGO_DE_BARRAS.test(codigo)) return codigo;
  const converter = CONVERSORES.get(codigo.charAt(0)) ?? linhaBancaria;
  return converter(codigo);
}
