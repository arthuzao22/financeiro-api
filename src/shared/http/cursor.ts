import { z } from 'zod';
import { ErroValidacao } from '../errors/index.js';
import { UuidSchema } from '../validators/schemas-comuns.js';

/** Posição na listagem: data de criação e id do último item da página anterior. */
export interface PosicaoNaLista {
  readonly criadoEm: Date;
  readonly id: string;
}

const EsquemaPosicao = z.object({ criadoEm: z.iso.datetime(), id: UuidSchema });

/**
 * Cursor opaco das listagens (`?cursor=`). O cliente só repassa o `meta.proximoCursor` que
 * recebeu; nunca monta um. Ordem: mais recentes primeiro, desempate por id.
 */
export class Cursor {
  static codificar(posicao: PosicaoNaLista): string {
    const json = JSON.stringify({ criadoEm: posicao.criadoEm.toISOString(), id: posicao.id });
    return Buffer.from(json).toString('base64url');
  }

  static decodificar(cursor: string): PosicaoNaLista {
    try {
      const { criadoEm, id } = EsquemaPosicao.parse(
        JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
      );
      return { criadoEm: new Date(criadoEm), id };
    } catch {
      throw new ErroValidacao('cursor_invalido');
    }
  }
}

/** Uma página de resultados e o cursor da próxima (null quando acabou). */
export interface Pagina<T> {
  readonly itens: readonly T[];
  readonly proximoCursor: string | null;
}
