/** Controle (Cc), formatação invisível (Cf) e separadores de linha e parágrafo. */
const CONTROLE_OU_INVISIVEL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
const ESPACOS = /\s+/g;
const ASPAS_DUPLAS = /["“”]/g;
const ASPA_SIMPLES = "'";
const RETICENCIAS = '…';
/** Emoji e acento combinado não se partem no corte. */
const GRAFEMAS = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

/**
 * Nome ou descrição que o usuário digitou, para entrar entre aspas duplas num e-mail ou aviso: numa linha
 * só, sem caractere invisível, com espaços colapsados e aspas duplas trocadas por simples.
 */
export function numaLinhaSo(texto: string): string {
  return texto
    .replace(CONTROLE_OU_INVISIVEL, ' ')
    .replace(ESPACOS, ' ')
    .replace(ASPAS_DUPLAS, ASPA_SIMPLES)
    .trim();
}

/** No máximo `maximo` grafemas, contando as reticências de quem foi cortado. */
export function cortarTexto(texto: string, maximo: number): string {
  const letras = Array.from(GRAFEMAS.segment(texto), (pedaco) => pedaco.segment);
  if (letras.length <= maximo) return texto;
  const inicio = letras.slice(0, maximo - 1).join('');
  return `${inicio.trimEnd()}${RETICENCIAS}`;
}
