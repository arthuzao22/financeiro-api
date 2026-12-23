import { createTransport, type Transporter } from 'nodemailer';
import type { Email, EnviadorDeEmail } from './enviador-de-email.js';
import { falhaDeEnvio } from './falha-de-envio.js';

export interface ConfiguracaoSmtp {
  /** `SMTP_URL`, ex.: smtps://usuario:senha@smtp.provedor.com:465. */
  readonly url: string;
  /** `EMAIL_REMETENTE`. */
  readonly remetente: string;
}

/** Tetos de rede do nodemailer: um SMTP travado não segura o worker. */
const TIMEOUT_CONEXAO_MS = 10_000;
const TIMEOUT_SAUDACAO_MS = 10_000;
const TIMEOUT_SOCKET_MS = 20_000;

/** Rodapé de todo e-mail: o ZFlow é o produto e a Zanart assina como desenvolvedora. */
const ASSINATURA = '\n\n--\nZFlow · Desenvolvido por Zanart';

/** Envio por SMTP (copiado do ZGo, com tetos de tempo). A falha sai só com os códigos, sem o endereço. */
export class SmtpEnviadorDeEmail implements EnviadorDeEmail {
  private readonly transporte: Transporter;

  constructor(private readonly configuracao: ConfiguracaoSmtp) {
    this.transporte = createTransport({
      url: configuracao.url,
      connectionTimeout: TIMEOUT_CONEXAO_MS,
      greetingTimeout: TIMEOUT_SAUDACAO_MS,
      socketTimeout: TIMEOUT_SOCKET_MS,
    });
  }

  async enviar(email: Email): Promise<void> {
    const envio: Promise<unknown> = this.transporte.sendMail({
      from: this.configuracao.remetente,
      // Objeto de endereço, não texto: uma vírgula no e-mail não vira dois destinatários.
      to: { name: '', address: email.para },
      subject: email.assunto,
      text: `${email.texto}${ASSINATURA}`,
    });
    const falha = await envio.then(() => null, falhaDeEnvio);
    if (falha !== null) throw falha;
  }
}
