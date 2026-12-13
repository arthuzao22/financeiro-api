import type {
  FinalidadeTokenSenha,
  PoliticaDeTokenSenha,
} from '../../../domain/autenticacao/politica-de-token-senha.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { TokenOpaco } from '../../../infra/seguranca/token-opaco.js';
import type { TokensSenhaRepository } from '../repositories/tokens-senha.repository.js';

export interface PedidoDeToken {
  readonly usuarioId: string;
  readonly finalidade: FinalidadeTokenSenha;
  /** Só no convite. */
  readonly organizacaoId: string | null;
}

/**
 * Gera o token do link (redefinição de senha e, na S1.7, convite): 32 bytes aleatórios, só o
 * sha256 no banco, validade da `PoliticaDeTokenSenha`. Anula os pendentes da mesma finalidade:
 * só o último link funciona. Devolve o token em claro, que vai só para o e-mail.
 */
export class EmissorDeTokenSenha {
  constructor(
    private readonly tokens: TokensSenhaRepository,
    private readonly politica: PoliticaDeTokenSenha,
  ) {}

  async emitir(tx: Tx, pedido: PedidoDeToken): Promise<string> {
    const { token, hash } = TokenOpaco.gerar();
    const { usuarioId, finalidade, organizacaoId } = pedido;
    await this.tokens.anularPendentes(tx, { usuarioId, finalidade, organizacaoId });
    const expiraEm = this.politica.expiraEm(finalidade, new Date());
    await this.tokens.criar(tx, {
      id: novoUuidV7(),
      usuarioId,
      organizacaoId,
      finalidade,
      tokenHash: hash,
      expiraEm,
    });
    return token;
  }
}
