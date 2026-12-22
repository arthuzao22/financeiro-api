import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

export interface BuscaDeDestinos {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

/** Id → nome. */
export type NomesPorId = ReadonlyMap<string, string>;

const LinhasComNome = z.array(z.object({ id: z.uuid(), nome: z.string() }));

function porId(linhas: unknown[]): NomesPorId {
  return new Map(LinhasComNome.parse(linhas).map((linha) => [linha.id, linha.nome] as const));
}

/**
 * Nomes das categorias e dos centros de custo das regras, sempre filtrados pela empresa: o id que não
 * volta não existe nela. Sem trava: os dois nunca são apagados nem trocam de empresa.
 */
export class DestinosDaRegraRepository {
  async categorias(tx: Tx, busca: BuscaDeDestinos): Promise<NomesPorId> {
    if (busca.ids.length === 0) return new Map();
    return porId(
      await tx.$queryRaw<unknown[]>`
        SELECT id, nome FROM categorias
         WHERE organizacao_id = ${busca.organizacaoId}::uuid AND id = ANY(${[...busca.ids]}::uuid[])`,
    );
  }

  async centros(tx: Tx, busca: BuscaDeDestinos): Promise<NomesPorId> {
    if (busca.ids.length === 0) return new Map();
    return porId(
      await tx.$queryRaw<unknown[]>`
        SELECT id, nome FROM centros_custo
         WHERE organizacao_id = ${busca.organizacaoId}::uuid AND id = ANY(${[...busca.ids]}::uuid[])`,
    );
  }
}
