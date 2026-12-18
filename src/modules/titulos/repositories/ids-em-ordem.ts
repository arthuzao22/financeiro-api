import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/**
 * `quantidade` UUIDv7 em ordem crescente: no mesmo milissegundo a parte aleatória não segue a
 * ordem de criação, então os ids são ordenados antes de casar com as linhas. `ORDER BY id` devolve
 * as linhas na ordem em que vieram.
 */
export function idsEmOrdem(quantidade: number): string[] {
  return Array.from({ length: quantidade }, () => novoUuidV7()).sort();
}
