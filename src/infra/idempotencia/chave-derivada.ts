import { createHash } from 'node:crypto';

export interface PartesDaChave {
  readonly usuarioId: string;
  /** O `operationId` da rota, ex.: `baixas.registrar`. */
  readonly operacao: string;
  /** A `Idempotency-Key` do cliente. */
  readonly chave: string;
  /** Qual das movimentações da operação (a transferência grava duas). */
  readonly perna: string;
}

/**
 * A `chave_idempotencia` do livro: SHA-256 em hexadecimal. O livro é único por empresa e a chave do cliente é
 * por usuário: sem derivar, duas pessoas com a mesma chave colidiriam. O JSON separa as partes sem ambiguidade
 * (`["a|b","c"]` não é `["a","b|c"]`). Mudar o formato faz uma repetição pagar de novo.
 */
export function chaveDerivada({ usuarioId, operacao, chave, perna }: PartesDaChave): string {
  return createHash('sha256')
    .update(JSON.stringify([usuarioId, operacao, chave, perna]))
    .digest('hex');
}
