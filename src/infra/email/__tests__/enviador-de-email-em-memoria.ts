import type { Email, EnviadorDeEmail } from '../enviador-de-email.js';

/** Dublê do envio: guarda os e-mails; com `falharCom`, o envio rejeita. */
export class EnviadorDeEmailEmMemoria implements EnviadorDeEmail {
  readonly enviados: Email[] = [];
  falharCom: Error | null = null;

  async enviar(email: Email): Promise<void> {
    await Promise.resolve();
    if (this.falharCom !== null) throw this.falharCom;
    this.enviados.push(email);
  }
}
