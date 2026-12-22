import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { BuscaDeDestinos } from './destinos-da-regra.repository.js';

/** Id → ele mesmo e todos os pais dele. */
export type AncestraisPorId = ReadonlyMap<string, readonly string[]>;

const Linhas = z.array(z.object({ id: z.uuid(), caminho: z.array(z.uuid()) }));

/** As duas árvores têm a mesma forma (`organizacao_id`, `id`, `pai_id`). */
const CATEGORIAS = Prisma.sql`categorias`;
const CENTROS = Prisma.sql`centros_custo`;

/**
 * Categorias e centros de custo com os ancestrais: a regra num pai cobre as descendentes (D61 a). Sem
 * trava: mover o pai no meio equivale a uma das duas ordens.
 */
export class AncestraisDosDestinosRepository {
  async categorias(tx: Tx, busca: BuscaDeDestinos): Promise<AncestraisPorId> {
    return this.ler(tx, CATEGORIAS, busca);
  }

  async centros(tx: Tx, busca: BuscaDeDestinos): Promise<AncestraisPorId> {
    return this.ler(tx, CENTROS, busca);
  }

  /** `UNION` (sem ALL): termina mesmo se a árvore tivesse um ciclo. */
  private async ler(tx: Tx, arvore: Prisma.Sql, busca: BuscaDeDestinos): Promise<AncestraisPorId> {
    if (busca.ids.length === 0) return new Map();
    const linhas = await tx.$queryRaw<unknown[]>`
      WITH RECURSIVE caminho AS (
        SELECT a.id AS origem, a.id, a.pai_id FROM ${arvore} a
         WHERE a.organizacao_id = ${busca.organizacaoId}::uuid AND a.id = ANY(${[...busca.ids]}::uuid[])
        UNION
        SELECT c.origem, p.id, p.pai_id
          FROM caminho c
          JOIN ${arvore} p ON p.organizacao_id = ${busca.organizacaoId}::uuid AND p.id = c.pai_id)
      SELECT c.origem AS id, array_agg(c.id) AS caminho FROM caminho c GROUP BY c.origem`;
    return new Map(Linhas.parse(linhas).map((linha) => [linha.id, linha.caminho] as const));
  }
}
