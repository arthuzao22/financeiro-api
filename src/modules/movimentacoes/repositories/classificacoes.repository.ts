import type { ComponenteDosEncargos } from '../../../domain/baixas/funcoes-dos-encargos.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/** Um encargo da baixa na categoria dele, sem centro de custo (S6.4a). */
export interface ClassificacaoDoEncargo {
  readonly componente: ComponenteDosEncargos;
  readonly categoriaId: string;
  readonly valor: Dinheiro;
}

export interface LoteDeClassificacoes {
  readonly organizacaoId: string;
  readonly movimentacaoId: string;
  readonly classificacoes: readonly ClassificacaoDoEncargo[];
}

/** Em que categoria entra cada encargo (`movimentacao_classificacoes`). Só insere. */
export class ClassificacoesRepository {
  /** Um INSERT para todas (unnest). Sem encargos, não grava nada. */
  async inserirLote(tx: Tx, lote: LoteDeClassificacoes): Promise<void> {
    const { classificacoes } = lote;
    if (classificacoes.length === 0) return;
    const ids = classificacoes.map(() => novoUuidV7());
    const componentes = classificacoes.map(({ componente }) => componente);
    const categorias = classificacoes.map(({ categoriaId }) => categoriaId);
    const valores = classificacoes.map(({ valor }) => valor.paraDecimal());
    await tx.$executeRaw`
      INSERT INTO movimentacao_classificacoes (id, organizacao_id, movimentacao_id, componente, categoria_id,
                                               valor)
      SELECT c.id, ${lote.organizacaoId}::uuid, ${lote.movimentacaoId}::uuid, c.componente, c.categoria_id,
             c.valor
        FROM unnest(${ids}::uuid[], ${componentes}::text[], ${categorias}::uuid[], ${valores}::numeric[])
             AS c(id, componente, categoria_id, valor)`;
  }
}
