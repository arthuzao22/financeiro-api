import {
  naturezaExigidaPela,
  type FuncaoDaCategoria,
} from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import type { Tx } from '../../../infra/db/banco.js';
import type {
  BuscaPorFuncao,
  CategoriaDaFuncao,
  CategoriasPorFuncaoRepository,
} from '../repositories/categorias-por-funcao.repository.js';

function serve({ ativo, analitica, natureza, funcao }: CategoriaDaFuncao): boolean {
  return ativo && analitica && natureza === naturezaExigidaPela(funcao);
}

/** O id da categoria de cada função pedida, para os lançamentos automáticos (D44 c), já travada. */
export class CategoriasPorFuncaoService {
  constructor(private readonly categorias: Pick<CategoriasPorFuncaoRepository, 'travar'>) {}

  /**
   * Toda função tem uma categoria ativa, analítica e da natureza certa (D47 b). Se não tem, é defeito nosso, e
   * não erro de quem pede: `Error` (500), que o tratador de erros registra com a função e a empresa.
   *
   * Falta também quando a função muda de X para Y (`atribuirFuncao`) enquanto a consulta espera a trava de X:
   * ao soltar, X já não serve e Y não estava na foto do comando. Um segundo comando enxerga Y.
   */
  async travar(tx: Tx, busca: BuscaPorFuncao): Promise<ReadonlyMap<FuncaoDaCategoria, string>> {
    const { organizacaoId, funcoes } = busca;
    if (funcoes.length === 0) return new Map();
    const primeira = await this.idsQueServem(tx, busca);
    if (primeira.size === new Set(funcoes).size) return primeira;
    const ids = await this.idsQueServem(tx, busca);
    const faltam = funcoes.filter((funcao) => !ids.has(funcao));
    if (faltam.length === 0) return ids;
    throw new Error(`Empresa ${organizacaoId} sem categoria válida para: ${faltam.join(', ')}.`);
  }

  private async idsQueServem(tx: Tx, busca: BuscaPorFuncao): Promise<Map<FuncaoDaCategoria, string>> {
    const lidas = await this.categorias.travar(tx, busca);
    return new Map(lidas.filter(serve).map(({ funcao, id }) => [funcao, id]));
  }
}
