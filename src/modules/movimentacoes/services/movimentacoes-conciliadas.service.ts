import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type {
  MovimentacoesConciliadasRepository,
  MovimentacoesDaEmpresa,
} from '../repositories/movimentacoes-conciliadas.repository.js';

/** A movimentação conciliada não se estorna: desconcilie antes (D83 k). */
export class MovimentacoesConciliadasService {
  constructor(private readonly conciliadas: MovimentacoesConciliadasRepository) {}

  /**
   * 422 `movimentacao_conciliada` com a primeira de `ids` que está numa conciliação ativa. Chame com a conta
   * de cada uma travada, em comando separado do da trava: a conciliação que estava em curso já aparece.
   */
  async exigirNenhuma(tx: Tx, movimentacoes: MovimentacoesDaEmpresa): Promise<void> {
    const conciliadas = await this.conciliadas.entre(tx, movimentacoes);
    const porId = new Map(conciliadas.map((conciliada) => [conciliada.movimentacaoId, conciliada]));
    const [primeira] = movimentacoes.ids.flatMap((id) => porId.get(id) ?? []);
    if (primeira === undefined) return;
    const { movimentacaoId, contaId, conciliacaoId } = primeira;
    throw new ErroRegra('movimentacao_conciliada', { movimentacaoId, contaId, conciliacaoId });
  }
}
