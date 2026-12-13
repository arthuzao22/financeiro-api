/** Header do token CSRF nas mutações com sessão (`docs/02` §6). */
export const HEADER_CSRF = 'x-csrf-token';

/** Nomes dos cookies da sessão web; vêm da configuração (`nomesDeCookies`). */
export interface NomesDeCookies {
  readonly sessao: string;
  readonly csrf: string;
}

/**
 * Com `Secure` (fora de desenvolvimento), o prefixo `__Host-`: o navegador só aceita o cookie com
 * `Secure`, `Path=/` e sem `Domain`, e um subdomínio não consegue sobrescrevê-lo. Em
 * desenvolvimento (http://localhost) o prefixo seria recusado: `sid` e `csrf`.
 */
export function nomesDeCookies(seguro: boolean): NomesDeCookies {
  if (seguro) return { sessao: '__Host-sid', csrf: '__Host-csrf' };
  return { sessao: 'sid', csrf: 'csrf' };
}

/** O valor de um cookie como veio (texto); '' se faltar ou não for texto. */
export function cookieDa(req: { cookies?: unknown }, nome: string): string {
  const cookies = req.cookies;
  if (typeof cookies !== 'object' || cookies === null || !(nome in cookies)) return '';
  const valor: unknown = Reflect.get(cookies, nome);
  return typeof valor === 'string' ? valor : '';
}
