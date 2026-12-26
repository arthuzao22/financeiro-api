/** Meio par UTF-16 (`"\ud800"`): o JSON aceita, mas o Postgres recusa no jsonb e grava trocado no texto. */
const MEIO_CARACTERE = /\p{Cs}/u;

/**
 * `reviver` do `JSON.parse` do corpo: chave ou texto com meio caractere vira `SyntaxError`, e o
 * tratador de erros responde 400 `json_invalido`. Vale para toda rota, sem depender do schema de cada uma.
 */
export function recusarMeioCaractere(chave: string, valor: unknown): unknown {
  if (MEIO_CARACTERE.test(chave) || (typeof valor === 'string' && MEIO_CARACTERE.test(valor))) {
    throw new SyntaxError('Texto com caractere incompleto');
  }
  return valor;
}
