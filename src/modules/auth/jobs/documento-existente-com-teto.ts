import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { CartaPorEndereco } from './enviar-email-por-endereco.tarefa.js';
import type { TetoDeAvisosDeCadastro } from './teto-de-avisos-de-cadastro.js';

/** O aviso de documento existente só sai dentro do teto do endereço (decora a carta). */
export class DocumentoExistenteComTeto {
  constructor(
    private readonly carta: CartaPorEndereco,
    private readonly teto: TetoDeAvisosDeCadastro,
  ) {}

  async montar(email: string): Promise<Email | null> {
    if (!(await this.teto.permiteEndereco(email))) return null;
    return this.carta(email);
  }
}
