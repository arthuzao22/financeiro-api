/**
 * Controles, separadores de linha e de parágrafo e caracteres de formato: os que não aparecem na tela e os que
 * invertem a ordem do texto, com que um arquivo mostraria uma descrição trocada. A quebra de linha fica: o CSV a traz dentro das aspas.
 */
const INVISIVEIS = /(?:(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}])+/gu;

/**
 * Cada sequência vira um espaço, como em `normalizarDescricao`: a descrição gravada continua igual à do arquivo
 * quando as duas são comparadas.
 */
export const textoVisivel = (texto: string): string => texto.replace(INVISIVEIS, ' ').trim();
