import { ErroRegra } from '../../../shared/errors/index.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { ReferenciasDoTituloRepository } from '../repositories/referencias-do-titulo.repository.js';
import type { ContextoDasReferencias } from './contexto-das-referencias.js';

/**
 * D52 (e): a pessoa é da empresa (senão 422 `pessoa_inexistente`, inclusive de outra empresa) e
 * ativa (422 `pessoa_inativa`). Trava a pessoa (`FOR NO KEY UPDATE`): criações da mesma pessoa
 * entram em fila, e a RN-07b não corre com outra criação. O papel cliente/fornecedor não é conferido.
 * Na edição (D54 h) a pessoa já vinculada é travada mas não recusada por estar inativa.
 */
export class PessoaAtivaRegra implements Regra<ContextoDasReferencias> {
  constructor(private readonly referencias: ReferenciasDoTituloRepository) {}

  async verificar(contexto: ContextoDasReferencias): Promise<void> {
    const { tx, organizacaoId, pessoaId } = contexto;
    const pessoa = await this.referencias.travarPessoa(tx, organizacaoId, pessoaId);
    if (pessoa === null) throw new ErroRegra('pessoa_inexistente', { pessoaId });
    if (contexto.conferirPessoaAtiva && !pessoa.ativo) throw new ErroRegra('pessoa_inativa', { pessoaId });
  }
}
