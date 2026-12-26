/**
 * O texto que se compara: sem acento, em maiúsculas, o que não é letra nem número vira um espaço só; os
 * dígitos ficam. Mudar esta função muda a comparação com tudo o que já foi importado.
 */
export function normalizarDescricao(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}
