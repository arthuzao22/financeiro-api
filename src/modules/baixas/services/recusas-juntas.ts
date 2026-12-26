import { exigirDataEfetiva } from '../../../domain/baixas/data-efetiva.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { RecusaDoItem, RecusasDaBaixa } from './recusas-da-baixa.js';

/** O que o cliente lê em `detalhes.recusados`: o item, o código e os `detalhes` do erro original. */
function recusadoDe({ tituloId, parcelaId, erro }: RecusaDoItem): Readonly<Record<string, unknown>> {
  const item = parcelaId === undefined ? { tituloId } : { tituloId, parcelaId };
  return { ...erro.detalhes, ...item, codigo: erro.codigo };
}

/** A baixa múltipla (D82 e): tudo ou nada, 422 `lote_recusado` com todas as recusas da etapa. */
export class RecusasJuntas implements RecusasDaBaixa {
  /** Direta e uma vez só: conferida nos itens, sairia repetida em todos. */
  exigirDataDoPedido(data: DataDeNegocio, hoje: DataDeNegocio): void {
    exigirDataEfetiva(data, hoje);
  }

  exigirNenhuma(recusas: readonly RecusaDoItem[]): void {
    if (recusas.length > 0) throw new ErroRegra('lote_recusado', { recusados: recusas.map(recusadoDe) });
  }
}
