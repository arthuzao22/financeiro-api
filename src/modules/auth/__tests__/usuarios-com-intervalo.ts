import type { Tx } from '../../../infra/db/banco.js';
import { type Credenciais, UsuariosRepository } from '../repositories/usuarios.repository.js';

/**
 * Dublê de corrida: lê as credenciais de verdade e, antes de devolvê-las, roda `entreLeituraEEscrita`
 * (ex.: outra requisição bloqueia a conta). Simula o que acontece entre a leitura do login e a
 * gravação do sucesso ou da falha.
 */
export class UsuariosComIntervalo extends UsuariosRepository {
  constructor(private readonly entreLeituraEEscrita: (credenciais: Credenciais | null) => Promise<void>) {
    super();
  }

  override async obterCredenciais(tx: Tx, email: string): Promise<Credenciais | null> {
    const credenciais = await super.obterCredenciais(tx, email);
    await this.entreLeituraEEscrita(credenciais);
    return credenciais;
  }
}
