import type { Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { ChaveDaConta, ContasRepository } from '../repositories/contas.repository.js';

/** A conta como a conciliação a usa. */
export class ContasParaConciliarService {
  constructor(private readonly contas: Pick<ContasRepository, 'obter' | 'travar'>) {}

  /**
   * `FOR UPDATE` até o COMMIT: conciliar, estornar e desfazer importação entram em fila na conta. 422
   * `conta_inexistente` (ou de outra empresa) e `conta_inativa` (D102), com `detalhes.contaId`.
   */
  async travarAtiva(tx: Tx, chave: ChaveDaConta): Promise<void> {
    const { id: contaId } = chave;
    const conta = await this.contas.travar(tx, chave);
    if (conta === null) throw new ErroRegra('conta_inexistente', { contaId });
    if (!conta.ativo) throw new ErroRegra('conta_inativa', { contaId });
  }

  /** A mesma trava, ativa ou não, para a conta de uma conciliação que já existe (D102). */
  async travar(tx: Tx, chave: ChaveDaConta): Promise<void> {
    const conta = await this.contas.travar(tx, chave);
    if (conta === null) throw new Error('A conta da conciliação não existe na empresa do contexto.');
  }

  /** Para consultar, ativa ou não. Inexistente ou de outra empresa → 404. */
  async exigirDaEmpresa(tx: Tx, chave: ChaveDaConta): Promise<void> {
    const conta = await this.contas.obter(tx, chave);
    if (conta === null) throw new ErroNaoEncontrado('Conta');
  }

  /** Inexistente ou de outra empresa → 404; inativa → 422 `conta_inativa` (D102), com `detalhes.contaId`. */
  async exigirAtiva(tx: Tx, chave: ChaveDaConta): Promise<void> {
    const conta = await this.contas.obter(tx, chave);
    if (conta === null) throw new ErroNaoEncontrado('Conta');
    if (!conta.ativo) throw new ErroRegra('conta_inativa', { contaId: chave.id });
  }
}
