import type { Logger } from '../logger.js';
import type { Email, EnviadorDeEmail } from './enviador-de-email.js';

/**
 * Sem `SMTP_URL` (desenvolvimento e testes): o e-mail inteiro, com o link, vai para o log, para
 * quem testa abrir o link. Nunca em produção: lá o `Env` exige `SMTP_URL`. O texto sai no campo
 * `corpo` (fora da lista de campos redigidos, de propósito); o token do link só aparece aqui.
 */
export class LogEnviadorDeEmail implements EnviadorDeEmail {
  constructor(private readonly logger: Logger) {}

  async enviar(email: Email): Promise<void> {
    const { para, assunto, texto } = email;
    this.logger.info({ email: { para, assunto, corpo: texto } }, 'e-mail (desenvolvimento, não enviado)');
    await Promise.resolve();
  }
}
