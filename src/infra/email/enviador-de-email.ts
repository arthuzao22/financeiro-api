/** E-mail transacional em texto puro (redefinição de senha, convite, aviso de bloqueio). */
export interface Email {
  readonly para: string;
  readonly assunto: string;
  readonly texto: string;
}

/** Porta de envio. Só o worker envia (depois do COMMIT, a partir do outbox). */
export interface EnviadorDeEmail {
  enviar(email: Email): Promise<void>;
}
