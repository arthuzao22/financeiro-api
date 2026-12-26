import { z } from 'zod';
import {
  COMPONENTES_DOS_ENCARGOS,
  type ComponenteDosEncargos,
} from '../../../domain/baixas/funcoes-dos-encargos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/** Um encargo da baixa na categoria dele, sem centro de custo (S6.4a). */
export interface ClassificacaoDoEncargo {
  readonly componente: ComponenteDosEncargos;
  readonly categoriaId: string;
  readonly valor: Dinheiro;
}

/** O valor inteiro da tarifa, do rendimento ou do ajuste: uma categoria só, sem rateio (D84 c). */
export interface ClassificacaoDoValor {
  readonly componente: 'valor';
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
  readonly valor: Dinheiro;
}

/** Como está no livro. */
export interface ClassificacaoGravada {
  readonly componente: 'valor' | ComponenteDosEncargos;
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
  readonly valor: Dinheiro;
}

export interface MovimentacaoClassificada {
  readonly organizacaoId: string;
  readonly movimentacaoId: string;
}

export interface LoteDeClassificacoes {
  readonly organizacaoId: string;
  readonly movimentacaoId: string;
  readonly classificacoes: readonly (ClassificacaoDoEncargo | ClassificacaoDoValor)[];
}

const LinhasDaClassificacao = z.array(
  z.object({
    componente: z.enum(['valor', ...COMPONENTES_DOS_ENCARGOS]),
    categoria_id: z.uuid(),
    centro_custo_id: z.uuid().nullable(),
    valor: z.string(),
  }),
);

/**
 * Em que categoria entra cada encargo ou o valor da avulsa (`movimentacao_classificacoes`). Só insere e lê.
 */
export class ClassificacoesRepository {
  /** Um INSERT para todas (unnest). Sem nenhuma, não grava nada. */
  async inserirLote(tx: Tx, lote: LoteDeClassificacoes): Promise<void> {
    const { classificacoes } = lote;
    if (classificacoes.length === 0) return;
    const ids = classificacoes.map(() => novoUuidV7());
    const componentes = classificacoes.map(({ componente }) => componente);
    const categorias = classificacoes.map(({ categoriaId }) => categoriaId);
    const centros = classificacoes.map((c) => ('centroDeCustoId' in c ? c.centroDeCustoId : null));
    const valores = classificacoes.map(({ valor }) => valor.paraDecimal());
    await tx.$executeRaw`
      INSERT INTO movimentacao_classificacoes (id, organizacao_id, movimentacao_id, componente, categoria_id,
                                               centro_custo_id, valor)
      SELECT c.id, ${lote.organizacaoId}::uuid, ${lote.movimentacaoId}::uuid, c.componente, c.categoria_id,
             c.centro_custo_id, c.valor
        FROM unnest(${ids}::uuid[], ${componentes}::text[], ${categorias}::uuid[], ${centros}::uuid[],
                    ${valores}::numeric[])
             AS c(id, componente, categoria_id, centro_custo_id, valor)`;
  }

  /**
   * Para comparar com o pedido que repete a chave. Vazia na transferência, no estorno e na baixa sem
   * encargos.
   */
  async daMovimentacao(
    tx: Tx,
    { organizacaoId, movimentacaoId }: MovimentacaoClassificada,
  ): Promise<ClassificacaoGravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT componente, categoria_id, centro_custo_id, valor::text AS valor
        FROM movimentacao_classificacoes
       WHERE organizacao_id = ${organizacaoId}::uuid AND movimentacao_id = ${movimentacaoId}::uuid
       ORDER BY id`;
    return LinhasDaClassificacao.parse(linhas).map((linha) => ({
      componente: linha.componente,
      categoriaId: linha.categoria_id,
      centroDeCustoId: linha.centro_custo_id,
      valor: Dinheiro.deTexto(linha.valor),
    }));
  }
}
