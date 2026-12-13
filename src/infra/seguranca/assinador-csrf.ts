import { createHmac, timingSafeEqual } from 'node:crypto';

/** Separa o uso do `COOKIE_SEGREDO`: um HMAC de outro propósito nunca vale como token CSRF. */
const DOMINIO = 'csrf:v1:';

/**
 * CSRF por double submit assinado (como no ZGo): o token é o HMAC de `csrf:v1:<id da sessão>`
 * com o `COOKIE_SEGREDO`. O painel lê o cookie `csrf` (ou o `csrfToken` do login e do /auth/me) e
 * o devolve no header `X-CSRF-Token` em toda mutação com sessão.
 */
export class AssinadorCsrf {
  constructor(private readonly segredo: string) {}

  gerar(sessaoId: string): string {
    return createHmac('sha256', this.segredo).update(`${DOMINIO}${sessaoId}`).digest('base64url');
  }

  confere(sessaoId: string, token: string): boolean {
    const esperado = Buffer.from(this.gerar(sessaoId));
    const recebido = Buffer.from(token);
    return esperado.length === recebido.length && timingSafeEqual(esperado, recebido);
  }
}
