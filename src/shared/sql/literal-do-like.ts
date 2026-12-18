/** Curingas do LIKE (e o próprio escape) que viram texto comum. */
const CURINGAS_DO_LIKE = /[\\%_]/g;

/**
 * Padrão de LIKE/ILIKE "contém" com o texto literal: `%`, `_` e `\` escapados com `\` (o escape
 * padrão do PostgreSQL). Vai sempre como parâmetro (`${...}`), nunca concatenado no SQL.
 */
export function literalDoLike(texto: string): string {
  return `%${texto.replace(CURINGAS_DO_LIKE, (curinga) => `\\${curinga}`)}%`;
}
