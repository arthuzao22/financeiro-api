/**
 * A empresa deixou de estar ativa enquanto o título era gravado: lançado para desfazer a transação. Não é falha
 * da geração, que só não tem mais nada a fazer.
 */
export class EmpresaInativaNaGeracao extends Error {
  override readonly name = 'EmpresaInativaNaGeracao';
}
