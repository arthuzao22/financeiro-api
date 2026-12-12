import { Prisma } from './generated/client.js';

/**
 * Nome de tabela ou coluna entre aspas, para SQL cru do Prisma (que só parametriza valores).
 * Só aceita nomes de uma lista fechada do código: um nome fora da lista é erro de programação.
 */
export function identificador<const N extends string>(nome: N, permitidos: readonly N[]): Prisma.Sql {
  if (!permitidos.includes(nome)) throw new Error(`Identificador fora da lista fechada: ${nome}`);
  return Prisma.raw(`"${nome.replaceAll('"', '""')}"`);
}
