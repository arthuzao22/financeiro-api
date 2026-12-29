import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { QuantasNoAlvo } from '../../../domain/conciliacao/contagem-por-alvo.js';
import type { Tx } from '../../../infra/db/banco.js';
import type {
  ContaDoLivro,
  MovimentacaoAConciliar,
  MovimentacoesAConciliarRepository,
} from '../repositories/movimentacoes-a-conciliar.repository.js';

export type { MovimentacaoAConciliar };

/** O livro como a conciliação o usa, na transação de quem chama. Só leitura. */
export class LivroAConciliarService {
  constructor(private readonly movimentacoes: MovimentacoesAConciliarRepository) {}

  async contar(tx: Tx, conta: ContaDoLivro, alvos: readonly AlvoDaConciliacao[]): Promise<QuantasNoAlvo[]> {
    return alvos.length === 0 ? [] : this.movimentacoes.contar(tx, conta, alvos);
  }

  async dosAlvos(
    tx: Tx,
    conta: ContaDoLivro,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<MovimentacaoAConciliar[]> {
    return alvos.length === 0 ? [] : this.movimentacoes.dosAlvos(tx, conta, alvos);
  }
}
