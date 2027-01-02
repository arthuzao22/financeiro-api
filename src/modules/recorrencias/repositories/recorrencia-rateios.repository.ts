import { z } from 'zod';
import type { LinhaPorPercentual } from '../../../domain/titulos/rateio.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import type { Tx } from '../../../infra/db/banco.js';
import { idsEmOrdem } from '../../../infra/ids/ids-em-ordem.js';
import type { ChaveDaRecorrencia } from './recorrencias.repository.js';

export interface LinhaDoRateioGravada extends LinhaPorPercentual {
  /** Natureza da categoria (livre × tipo do título, só auditada: D52 c). */
  readonly natureza: string;
}

const LinhasDoRateio = z.array(
  z.object({
    categoria_id: z.uuid(),
    centro_custo_id: z.uuid().nullable(),
    percentual: z.string(),
    natureza: z.string(),
  }),
);

/** O rateio do modelo, sempre em percentual (D116 a). */
export class RecorrenciaRateiosRepository {
  /** Um INSERT para todas (unnest); ids crescentes guardam a ordem do corpo. */
  async inserirLote(
    tx: Tx,
    { organizacaoId, id }: ChaveDaRecorrencia,
    linhas: readonly LinhaPorPercentual[],
  ): Promise<void> {
    const ids = idsEmOrdem(linhas.length);
    const categorias = linhas.map((linha) => linha.categoriaId);
    const centros = linhas.map((linha) => linha.centroDeCustoId);
    const percentuais = linhas.map((linha) => linha.percentual.paraDecimal());
    await tx.$executeRaw`
      INSERT INTO recorrencia_rateios (id, organizacao_id, recorrencia_id, categoria_id, centro_custo_id,
                                       percentual)
      SELECT x.id, ${organizacaoId}::uuid, ${id}::uuid, x.categoria_id, x.centro_custo_id, x.percentual
        FROM unnest(${ids}::uuid[], ${categorias}::uuid[], ${centros}::uuid[], ${percentuais}::numeric[])
          AS x(id, categoria_id, centro_custo_id, percentual)`;
  }

  /** A edição troca o rateio inteiro: apaga e insere. */
  async apagarDa(tx: Tx, { organizacaoId, id }: ChaveDaRecorrencia): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM recorrencia_rateios
       WHERE organizacao_id = ${organizacaoId}::uuid AND recorrencia_id = ${id}::uuid`;
  }

  /** Na ordem do corpo. */
  async da(tx: Tx, { organizacaoId, id }: ChaveDaRecorrencia): Promise<LinhaDoRateioGravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT x.categoria_id, x.centro_custo_id, x.percentual::text AS percentual, c.natureza
        FROM recorrencia_rateios x
        JOIN categorias c ON c.id = x.categoria_id AND (c.organizacao_id = x.organizacao_id) IS TRUE
       WHERE x.organizacao_id = ${organizacaoId}::uuid AND x.recorrencia_id = ${id}::uuid
       ORDER BY x.id`;
    return LinhasDoRateio.parse(linhas).map((linha) => ({
      categoriaId: linha.categoria_id,
      centroDeCustoId: linha.centro_custo_id,
      percentual: Percentual.deTexto(linha.percentual),
      natureza: linha.natureza,
    }));
  }
}
