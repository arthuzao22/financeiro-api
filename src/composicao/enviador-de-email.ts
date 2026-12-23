import type { EnviadorDeEmail } from '../infra/email/enviador-de-email.js';
import { LogEnviadorDeEmail } from '../infra/email/log-enviador-de-email.js';
import { SmtpEnviadorDeEmail } from '../infra/email/smtp-enviador-de-email.js';
import type { Base } from './base.js';

/** SMTP com `SMTP_URL`; sem ela (só fora de produção, o `Env` garante), o log. */
export function montarEnviador({ env, logger }: Pick<Base, 'env' | 'logger'>): EnviadorDeEmail {
  const { SMTP_URL, EMAIL_REMETENTE } = env.valores;
  if (SMTP_URL === undefined) return new LogEnviadorDeEmail(logger);
  return new SmtpEnviadorDeEmail({ url: SMTP_URL, remetente: EMAIL_REMETENTE });
}
