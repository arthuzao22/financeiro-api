import type { Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { ChaveDaConta, ContasRepository } from '../repositories/contas.repository.js';

/** A conta como a conciliação a usa. */
export class ContasParaConciliarService {
  constructor(private readonly contas: Pick<ContasRepository, 'obter'>) {}

  /** Inexistente ou de outra empresa → 404; inativa → 422 `conta_inativa` (D102), com `detalhes.contaId`. */
  async exigirAtiva(tx: Tx, chave: ChaveDaConta): Promise<void> {
    const conta = await this.contas.obter(tx, chave);
    if (conta === null) throw new ErroNaoEncontrado('Conta');
    if (!conta.ativo) throw new ErroRegra('conta_inativa', { contaId: chave.id });
  }
}
