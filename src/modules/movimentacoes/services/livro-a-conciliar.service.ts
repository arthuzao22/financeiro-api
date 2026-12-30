import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { QuantasNoAlvo } from '../../../domain/conciliacao/contagem-por-alvo.js';
import type { ItemAConciliar } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import type {
  ContaDoLivro,
  ImportacaoNoLivro,
  LancamentosSoltos,
  LinhaNoLivro,
  MovimentacaoAConciliar,
  MovimentacoesAConciliarRepository,
} from '../repositories/movimentacoes-a-conciliar.repository.js';

export type { LancamentosSoltos, MovimentacaoAConciliar };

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

  /** Pelos ids, conciliadas ou não. A que não é desta conta não vem. */
  async escolhidas(tx: Tx, conta: ContaDoLivro, ids: readonly string[]): Promise<ItemAConciliar[]> {
    return this.movimentacoes.escolhidas(tx, conta, ids);
  }

  /** Destas, as que já têm estorno. */
  async estornadas(tx: Tx, organizacaoId: string, ids: readonly string[]): Promise<string[]> {
    return this.movimentacoes.estornadas(tx, organizacaoId, ids);
  }

  /** A criada de uma linha do extrato que esteve com esta numa conciliação desfeita e ainda vale; ou `null`. */
  async criadaPelaLinha(tx: Tx, linha: LinhaNoLivro): Promise<string | null> {
    return this.movimentacoes.criadaPelaLinha(tx, linha);
  }

  /** As que `criadaPelaLinha` acharia para qualquer linha da importação: o total e até 100 ids. */
  async soltasDaImportacao(tx: Tx, importacao: ImportacaoNoLivro): Promise<LancamentosSoltos> {
    return this.movimentacoes.soltasDaImportacao(tx, importacao);
  }
}
