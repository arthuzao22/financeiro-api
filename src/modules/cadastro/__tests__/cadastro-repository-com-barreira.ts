import type { Tx } from '../../../infra/db/banco.js';
import { CadastroRepository } from '../repositories/cadastro.repository.js';
import { Barreira } from './barreira.js';

/**
 * S2.5 · corrida do autocadastro: os dois pedidos leem "e-mail sem conta" e só então seguem para
 * as inserções, juntos. Sem a barreira, o primeiro pedido costuma terminar antes do segundo ler.
 */
export class CadastroRepositoryComBarreira extends CadastroRepository {
  private readonly barreira: Barreira;

  constructor(participantes: number) {
    super();
    this.barreira = new Barreira(participantes);
  }

  override async contaDoEmail(tx: Tx, email: string): Promise<string | null> {
    const conta = await super.contaDoEmail(tx, email);
    await this.barreira.chegar();
    return conta;
  }
}
