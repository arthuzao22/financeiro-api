import type { Rateio } from '../../../domain/titulos/rateio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { idsEmOrdem } from './ids-em-ordem.js';

export interface LoteDoRateio {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly rateio: Rateio;
}

/** Linhas do rateio do título (`comTenant`); o par categoria + centro não se repete no título. */
export class RateiosRepository {
  /** Um INSERT para todas (unnest); ids crescentes guardam a ordem do corpo. */
  async inserirLote(tx: Tx, lote: LoteDoRateio): Promise<void> {
    const { linhas } = lote.rateio;
    const ids = idsEmOrdem(linhas.length);
    const categorias = linhas.map((linha) => linha.categoriaId);
    const centros = linhas.map((linha) => linha.centroDeCustoId);
    const valores = linhas.map((linha) => linha.valor.paraDecimal());
    const percentuais = linhas.map((linha) => linha.percentual?.paraDecimal() ?? null);
    await tx.$executeRaw`
      INSERT INTO titulo_rateios (id, organizacao_id, titulo_id, categoria_id, centro_custo_id, valor, percentual)
      SELECT r.id, ${lote.organizacaoId}::uuid, ${lote.tituloId}::uuid, r.categoria_id, r.centro_custo_id,
             r.valor, r.percentual
        FROM unnest(${ids}::uuid[], ${categorias}::uuid[], ${centros}::uuid[], ${valores}::numeric[],
                    ${percentuais}::numeric[]) AS r(id, categoria_id, centro_custo_id, valor, percentual)`;
  }
}
