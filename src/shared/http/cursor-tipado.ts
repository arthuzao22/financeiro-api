import type { z } from 'zod';
import { ErroValidacao } from '../errors/index.js';

/**
 * Cursor opaco com a posição própria de cada listagem (ex.: `{ id }` dos títulos, `{ vencimento,
 * id }` da agenda). A posição é JSON simples (texto, número): o esquema confere o que volta do
 * cliente e qualquer desvio vira 400 `cursor_invalido`.
 */
export class CursorTipado<P> {
  constructor(private readonly esquema: z.ZodType<P>) {}

  codificar(posicao: P): string {
    return Buffer.from(JSON.stringify(posicao)).toString('base64url');
  }

  decodificar(cursor: string): P {
    try {
      return this.esquema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    } catch {
      throw new ErroValidacao('cursor_invalido');
    }
  }
}
