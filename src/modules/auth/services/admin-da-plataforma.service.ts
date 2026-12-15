import type { Banco } from '../../../infra/db/banco.js';
import type { LeitorDeAdmin } from '../../../shared/http/leitor-de-admin.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';

/**
 * Implementa a porta do `exigirAdminPlataforma` (S2.3): uma transação `comUsuario` (o RLS de
 * `usuarios` deixa o usuário ler a própria linha) e uma consulta, sem cache.
 */
export class AdminDaPlataformaService implements LeitorDeAdmin {
  constructor(
    private readonly banco: Banco,
    private readonly usuarios: UsuariosRepository,
  ) {}

  async ehAdminAtivo(usuarioId: string): Promise<boolean> {
    return this.banco.comUsuario(usuarioId, async (tx) => this.usuarios.ehAdminAtivo(tx, usuarioId));
  }
}
