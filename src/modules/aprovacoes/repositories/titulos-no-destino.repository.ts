import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { BuscaDeDestinos } from './destinos-da-regra.repository.js';

/** Em qual das duas árvores (`docs/02` §5.4). */
export const DESTINOS = ['categoria', 'centro_custo'] as const;
export type Destino = (typeof DESTINOS)[number];

interface Coluna {
  readonly noRateio: Prisma.Sql;
  /** A chave no `regra_snapshot`. */
  readonly noRetrato: string;
}

const COLUNAS: Readonly<Record<Destino, Coluna>> = {
  categoria: { noRateio: Prisma.sql`r.categoria_id`, noRetrato: 'categoriaIds' },
  centro_custo: { noRateio: Prisma.sql`r.centro_custo_id`, noRetrato: 'centroDeCustoIds' },
};

/** Uma categoria ou centro no rateio de título em aprovação ou rejeitado. */
export interface TituloNoDestino {
  readonly destinoId: string;
  /** O que a regra da última solicitação citava ao abrir; vazio = não limitava, ou aguarda sem regra. */
  readonly citadosPelaRegra: readonly string[];
}

const Linhas = z.array(z.object({ destino_id: z.uuid(), citados: z.array(z.uuid()).nullable() }));

/** Os títulos que a mudança de uma categoria ou de um centro pode tirar do alcance das regras (P-49). */
export class TitulosNoDestinoRepository {
  /** Sem trava e sem repetir. Usa o retrato da solicitação: é com ele que o reenvio compara (D67 d). */
  async listar(
    tx: Tx,
    destino: Destino,
    { organizacaoId, ids }: BuscaDeDestinos,
  ): Promise<TituloNoDestino[]> {
    const { noRateio, noRetrato } = COLUNAS[destino];
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT DISTINCT ${noRateio} AS destino_id, s.regra_snapshot -> ${noRetrato}::text AS citados
        FROM titulo_rateios r
        JOIN titulos t ON t.organizacao_id = r.organizacao_id AND t.id = r.titulo_id
        LEFT JOIN LATERAL (
          SELECT u.regra_snapshot FROM solicitacoes_aprovacao u
           WHERE u.organizacao_id = t.organizacao_id AND u.titulo_id = t.id AND u.parcela_id IS NULL
           ORDER BY u.numero DESC LIMIT 1) s ON true
       WHERE r.organizacao_id = ${organizacaoId}::uuid AND ${noRateio} = ANY(${[...ids]}::uuid[])
         AND t.tipo = 'pagar' AND t.status IN ('aguardando_aprovacao', 'rejeitado')`;
    return Linhas.parse(linhas).map((linha) => ({
      destinoId: linha.destino_id,
      citadosPelaRegra: linha.citados ?? [],
    }));
  }
}
