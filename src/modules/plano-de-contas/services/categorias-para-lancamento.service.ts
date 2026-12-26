import type { CodigoDeNatureza } from '../../../domain/plano-de-contas/natureza.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { CategoriasRepository } from '../repositories/categorias.repository.js';

export interface CategoriaDoLancamento {
  readonly organizacaoId: string;
  readonly categoriaId: string;
  /** A que o tipo do lançamento exige (D84 c). */
  readonly naturezaExigida: CodigoDeNatureza;
}

/** A categoria que recebe um lançamento no livro, conferida e travada até o COMMIT. */
export class CategoriasParaLancamentoService {
  constructor(private readonly categorias: Pick<CategoriasRepository, 'travarParaLancamento'>) {}

  /**
   * `FOR SHARE`, a primeira trava de quem lança: o banco não confere a natureza por tipo. Recusas (422) com
   * `detalhes.categoriaIds`, como no rateio do título (D52 f), nesta ordem: `categoria_inexistente` (ou de
   * outra empresa), `categoria_inativa`, `categoria_sintetica`, `categoria_natureza_incompativel` (também com
   * `naturezaExigida`).
   */
  async travar(
    tx: Tx,
    { organizacaoId, categoriaId, naturezaExigida }: CategoriaDoLancamento,
  ): Promise<void> {
    const detalhes = { categoriaIds: [categoriaId] };
    const categoria = await this.categorias.travarParaLancamento(tx, { organizacaoId, id: categoriaId });
    if (categoria === null) throw new ErroRegra('categoria_inexistente', detalhes);
    if (!categoria.ativo) throw new ErroRegra('categoria_inativa', detalhes);
    if (!categoria.analitica) throw new ErroRegra('categoria_sintetica', detalhes);
    if (categoria.natureza === naturezaExigida) return;
    throw new ErroRegra('categoria_natureza_incompativel', { ...detalhes, naturezaExigida });
  }
}
