import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { ContasRepository } from '../repositories/contas.repository.js';

export interface ContaDoLancamento {
  readonly organizacaoId: string;
  readonly contaId: string;
  /** Data efetiva do lançamento. */
  readonly data: DataDeNegocio;
}

/** A conta que recebe um lançamento no livro, conferida e travada até o COMMIT. */
export class ContasParaLancamentoService {
  constructor(private readonly contas: Pick<ContasRepository, 'travarVarias'>) {}

  /**
   * `FOR UPDATE`, depois de títulos, parcelas e categorias (só o próprio vínculo vem depois). Recusas (422), nesta ordem: `conta_inexistente` (ou de outra
   * empresa), `conta_inativa`, `movimentacao_antes_do_corte` com `detalhes.dataSaldoInicial` (D48 b).
   */
  async travar(tx: Tx, { organizacaoId, contaId, data }: ContaDoLancamento): Promise<void> {
    const [conta] = await this.contas.travarVarias(tx, { organizacaoId, ids: [contaId] });
    if (conta === undefined) throw new ErroRegra('conta_inexistente', { contaId });
    if (!conta.ativo) throw new ErroRegra('conta_inativa', { contaId });
    const { dataSaldoInicial } = conta.campos;
    if (data.menorQue(dataSaldoInicial)) {
      throw new ErroRegra('movimentacao_antes_do_corte', { dataSaldoInicial: dataSaldoInicial.paraTexto() });
    }
  }
}
