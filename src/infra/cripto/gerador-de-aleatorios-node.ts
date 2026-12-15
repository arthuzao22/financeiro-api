import { randomBytes } from 'node:crypto';
import type { GeradorDeAleatorios } from '../../domain/autenticacao/gerador-de-aleatorios.js';

/** Bytes do CSPRNG do Node. */
export class GeradorDeAleatoriosNode implements GeradorDeAleatorios {
  bytes(quantidade: number): Buffer {
    return randomBytes(quantidade);
  }
}
