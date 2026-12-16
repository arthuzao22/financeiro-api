import type { CategoriaDoModelo } from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { categoriaParaGravar } from './categoria-para-gravar.js';

/** Chave da trava da árvore, a mesma do gatilho `categorias_conferir`. */
const TRAVA_DA_ARVORE = 'categorias';

/** As categorias do modelo que vão para uma empresa, pais antes das filhas. */
export interface CopiaDeCategorias {
  readonly organizacaoId: string;
  readonly categoriasEmOrdemTopologica: readonly CategoriaDoModelo[];
  /** Id da linha da DRE da empresa, pelo código. */
  readonly linhas: ReadonlyMap<string, string>;
}

/** `categorias` da empresa (plano de contas). Toda consulta filtra por `organizacao_id`. */
export class CategoriasRepository {
  async existeAlguma(tx: Tx, organizacaoId: string): Promise<boolean> {
    const categoria = await tx.categoria.findFirst({ where: { organizacaoId }, select: { id: true } });
    return categoria !== null;
  }

  /**
   * A trava da árvore da empresa até o fim da transação (`pg_advisory_xact_lock(hashtext('categorias'),
   * hashtext(org))`, a do gatilho), pega antes da primeira gravação: sem ela, duas transações que
   * gravam várias linhas podem se travar uma à outra no meio do lote.
   */
  async travarArvore(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DA_ARVORE}), hashtext(${organizacaoId}::uuid::text))`;
  }

  /** Insere as categorias com ids novos; pai e linha da DRE trocados pelos ids da empresa. */
  async criarCopia(tx: Tx, copia: CopiaDeCategorias): Promise<void> {
    const ordem = copia.categoriasEmOrdemTopologica;
    const ids = {
      linhas: copia.linhas,
      categorias: new Map(ordem.map((categoria) => [categoria.codigo, novoUuidV7()])),
    };
    const data = ordem.map((categoria) => ({
      ...categoriaParaGravar(categoria, ids),
      organizacaoId: copia.organizacaoId,
    }));
    await tx.categoria.createMany({ data });
  }
}
