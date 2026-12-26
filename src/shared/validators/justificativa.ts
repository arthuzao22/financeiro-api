import { ErroRegra, type DetalhesErro } from '../errors/index.js';

/**
 * Justificativa das operações críticas (RN-17; mínimo de RN-07b). Decisão do usuário em
 * 2026-12-11: vale para TODA operação da RN-17, contada depois de aparar os espaços.
 * Os dois limites contam code points (um emoji é um caractere) no texto como fica gravado.
 */
export const TAMANHO_MINIMO_JUSTIFICATIVA = 10;
export const TAMANHO_MAXIMO_JUSTIFICATIVA = 500;

/** Caracteres de formatação invisíveis (largura zero, marcas de direção, BOM): não contam. */
const INVISIVEIS = /\p{Cf}/gu;
/**
 * Ficam no texto, mas parecem vazios e não contam no mínimo: o braille em branco e os ignoráveis do Unicode
 * (preenchimentos do coreano U+115F, U+1160, U+3164 e U+FFA0, seletores de variação).
 */
const PARECEM_VAZIOS = /[\p{DI}\u2800]/gu;
/** Quebras de linha aceitas no texto (só elas, entre os caracteres de controle). */
const QUEBRAS_ACEITAS = /[\r\n]/g;
/** Controle (`\p{Cc}`, que inclui o `\u0000` que o Postgres recusa) e separadores de linha e parágrafo. */
const PROIBIDOS = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/**
 * Exige a justificativa de uma operação crítica e devolve o texto aparado. Ausente, vazia ou com
 * menos de 10 caracteres (code points, depois de normalizar em NFC, sem contar os que parecem vazios)
 * recusa com 422 `justificativa_obrigatoria` (é regra, não formato: o teto de 500 e os caracteres
 * de controle já foram conferidos pelo `JustificativaSchema`, 400). O service chama antes de gravar.
 * `detalhes` acompanha o `minimo` no 422 (ex.: os campos que a tornaram obrigatória).
 */
export function exigirJustificativa(texto: string | undefined, detalhes: DetalhesErro = {}): string {
  const aparado = apararJustificativa(texto);
  if (contarCaracteres(aparado.replace(PARECEM_VAZIOS, '').trim()) < TAMANHO_MINIMO_JUSTIFICATIVA) {
    throw new ErroRegra('justificativa_obrigatoria', { minimo: TAMANHO_MINIMO_JUSTIFICATIVA, ...detalhes });
  }
  return aparado;
}

/**
 * O texto como `exigirJustificativa` o guarda (NFC, sem invisíveis, aparado), sem conferir o
 * tamanho; ausente vira vazio. Para gravar a justificativa numa coluna antes de o executor exigi-la.
 */
export function apararJustificativa(texto: string | undefined): string {
  return texto?.normalize('NFC').replace(INVISIVEIS, '').trim() ?? '';
}

/** Quantidade de code points (não de unidades UTF-16): um emoji fora do plano básico conta 1. */
export function contarCaracteres(texto: string): number {
  return Array.from(texto).length;
}

/** Sem caractere de controle (exceto `\n` e `\r`) nem separador de linha ou parágrafo (U+2028/U+2029). */
export function semControleNaJustificativa(texto: string): boolean {
  return !PROIBIDOS.test(texto.replace(QUEBRAS_ACEITAS, ''));
}

/** O texto, como fica gravado (`apararJustificativa`), cabe nos 500 caracteres. */
export function cabeNoTetoDaJustificativa(texto: string): boolean {
  return contarCaracteres(apararJustificativa(texto)) <= TAMANHO_MAXIMO_JUSTIFICATIVA;
}
