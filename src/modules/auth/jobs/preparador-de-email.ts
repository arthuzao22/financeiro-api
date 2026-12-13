import type { Email } from '../../../infra/email/enviador-de-email.js';

/** Monta o e-mail de um tipo para o usuário; null quando não há o que enviar (conta inativa, ritmo). */
export interface PreparadorDeEmail {
  preparar(usuarioId: string): Promise<Email | null>;
}
