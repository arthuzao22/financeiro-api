import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { PreparadorDeEmail } from './preparador-de-email.js';
import type { TetoDeAvisosDeCadastro } from './teto-de-avisos-de-cadastro.js';

/** O aviso de conta existente só sai dentro do teto do usuário (decora o preparador). */
export class ContaExistenteComTeto implements PreparadorDeEmail {
  constructor(
    private readonly preparador: PreparadorDeEmail,
    private readonly teto: TetoDeAvisosDeCadastro,
  ) {}

  async preparar(usuarioId: string): Promise<Email | null> {
    if (!(await this.teto.permiteUsuario(usuarioId))) return null;
    return this.preparador.preparar(usuarioId);
  }
}
