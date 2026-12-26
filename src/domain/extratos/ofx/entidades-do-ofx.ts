const PADRAO: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

const ENTIDADE = /&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi;
const MAIOR_CODIGO = 0x10ffff;
/** Controles e metades de par substituto não são texto: o banco de dados recusaria. */
const NAO_E_TEXTO = /[\p{Cc}\p{Cs}]/u;

/** `#67` ou `#x43`. */
function letra(referencia: string): string | null {
  const numero = referencia.slice(1);
  const codigo = Number(numero.startsWith('x') ? `0${numero}` : numero);
  if (codigo > MAIOR_CODIGO) return null;
  const texto = String.fromCodePoint(codigo);
  return NAO_E_TEXTO.test(texto) ? null : texto;
}

/**
 * Troca as 5 entidades padrão e as numéricas, numa passada só (`&amp;lt;` vira `&lt;`). O que não for uma
 * delas fica como está, inclusive o `&` solto. `texto` já vem com o tamanho limitado.
 */
export function decodificarEntidades(texto: string): string {
  return texto.replace(ENTIDADE, (inteira: string, nome: string) => {
    const chave = nome.toLowerCase();
    return PADRAO.get(chave) ?? (chave.startsWith('#') ? letra(chave) : null) ?? inteira;
  });
}
