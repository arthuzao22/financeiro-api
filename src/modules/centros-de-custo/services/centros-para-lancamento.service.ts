import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { CentrosDeCustoRepository } from '../repositories/centros-de-custo.repository.js';

export interface CentroDoLancamento {
  readonly organizacaoId: string;
  readonly centroDeCustoId: string;
}

/** O centro de custo que recebe um lançamento no livro, conferido e travado até o COMMIT. */
export class CentrosParaLancamentoService {
  constructor(private readonly centros: Pick<CentrosDeCustoRepository, 'travarParaLancamento'>) {}

  /**
   * `FOR SHARE`, depois da categoria e antes da conta. Recusas (422) com `detalhes.centroDeCustoIds`, como no
   * rateio do título (D52 f): `centro_custo_inexistente` (ou de outra empresa), `centro_custo_inativo`.
   */
  async travar(tx: Tx, { organizacaoId, centroDeCustoId }: CentroDoLancamento): Promise<void> {
    const detalhes = { centroDeCustoIds: [centroDeCustoId] };
    const centro = await this.centros.travarParaLancamento(tx, { organizacaoId, id: centroDeCustoId });
    if (centro === null) throw new ErroRegra('centro_custo_inexistente', detalhes);
    if (!centro.ativo) throw new ErroRegra('centro_custo_inativo', detalhes);
  }
}
