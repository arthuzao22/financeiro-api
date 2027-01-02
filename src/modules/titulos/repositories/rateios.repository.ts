import type { Rateio } from '../../../domain/titulos/rateio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { idsEmOrdem } from '../../../infra/ids/ids-em-ordem.js';
import type { ChaveDoTitulo } from './titulos.repository.js';

export interface LoteDoRateio {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly rateio: Rateio;
}

/** Linhas do rateio do título (`comTenant`); o par categoria + centro não se repete no título. */
export class RateiosRepository {
  /**
   * A edição troca o rateio inteiro (D51 1, D54 e): apaga e insere de novo. O banco só deixa apagar
   * enquanto o título aceita edição (`titulo_aceita_edicao`).
   */
  async apagarDoTitulo(tx: Tx, titulo: ChaveDoTitulo): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM titulo_rateios
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.id}::uuid`;
  }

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
