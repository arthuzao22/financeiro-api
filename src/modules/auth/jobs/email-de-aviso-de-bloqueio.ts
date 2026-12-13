import type { Banco } from '../../../infra/db/banco.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { CartasDeEmail } from '../emails/cartas-de-email.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { PreparadorDeEmail } from './preparador-de-email.js';

/** D28: aviso de conta bloqueada, lido em `comUsuario` (o próprio usuário). Conta inativa: nada. */
export class EmailDeAvisoDeBloqueio implements PreparadorDeEmail {
  constructor(
    private readonly banco: Banco,
    private readonly usuarios: UsuariosRepository,
    private readonly cartas: CartasDeEmail,
  ) {}

  async preparar(usuarioId: string): Promise<Email | null> {
    const contato = await this.banco.comUsuario(usuarioId, async (tx) =>
      this.usuarios.obterContato(tx, usuarioId),
    );
    if (!contato?.ativo) return null;
    return this.cartas.contaBloqueada(contato.email);
  }
}
