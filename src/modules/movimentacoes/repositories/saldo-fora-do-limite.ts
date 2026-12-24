import { convertendoForaDoLimite } from '../../../infra/sqlstate/valor-fora-do-limite.js';
import { ErroRegra } from '../../../shared/errors/index.js';

/**
 * Roda um lançamento no livro e troca o 22003 pelo 422 `saldo_fora_do_limite`: o saldo da conta, somado pelo
 * gatilho `movimentacoes_lancar`, não coube em `numeric(15,2)`. Envolva só o INSERT em `movimentacoes`: o código
 * do erro não diz a coluna, e um estouro em outra tabela seria defeito nosso.
 */
export async function recusandoSaldoForaDoLimite<T>(lancamento: () => Promise<T>): Promise<T> {
  return convertendoForaDoLimite(lancamento, () => new ErroRegra('saldo_fora_do_limite'));
}
