import type { CookieOptions, Request, Response } from 'express';
import { PoliticaDeSessao } from '../../../domain/autenticacao/politica-de-sessao.js';
import { sessaoDa } from '../../../middlewares/autenticar.js';
import { cookieDa, type NomesDeCookies } from '../../../shared/http/cookies.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { MeComCsrfDto } from '../mappers/me.mapper.js';
import type { WebAuthService } from '../services/web-auth.service.js';
import type { EntradaLogin } from '../validators/login.validator.js';
import type { EntradaTrocarOrganizacao } from '../validators/trocar-organizacao.validator.js';

export interface OpcoesCookies {
  /** `Secure` só fora de desenvolvimento (localhost é http). */
  readonly seguro: boolean;
  /** `__Host-sid`/`__Host-csrf` com `Secure`; `sid`/`csrf` em desenvolvimento. */
  readonly nomes: NomesDeCookies;
}

/**
 * Rotas /auth da sessão web. Cookie de sessão (HttpOnly, SameSite=Lax, Path=/, Secure e prefixo
 * `__Host-` fora de desenvolvimento) com o token opaco; cookie CSRF (legível pelo painel) com o
 * token do header `X-CSRF-Token`.
 */
export class WebAuthController {
  constructor(
    private readonly auth: WebAuthService,
    private readonly opcoes: OpcoesCookies,
  ) {}

  login: AcaoComCorpo<EntradaLogin> = async (corpo, req, res) => {
    const tokenAnterior = cookieDa(req, this.opcoes.nomes.sessao);
    const { token, me } = await this.auth.login(corpo, { origem: origemDa(req), tokenAnterior });
    res.cookie(this.opcoes.nomes.sessao, token, this.cookie(true));
    this.responderComCsrf(res, me);
  };

  me = async (req: Request, res: Response): Promise<void> => {
    this.responderComCsrf(res, await this.auth.me(sessaoDa(req)));
  };

  trocarOrganizacao: AcaoComCorpo<EntradaTrocarOrganizacao> = async (corpo, req, res) => {
    const pedido = { sessao: sessaoDa(req), organizacaoId: corpo.organizacaoId, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.auth.trocarOrganizacao(pedido)));
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    await this.auth.logout(sessaoDa(req), origemDa(req));
    const { sessao, csrf } = this.opcoes.nomes;
    res.clearCookie(sessao, this.semValidade(true)).clearCookie(csrf, this.semValidade(false));
    res.status(StatusHttp.OK).json(Resposta.ok({ saiu: true }));
  };

  private responderComCsrf(res: Response, me: MeComCsrfDto): void {
    res.cookie(this.opcoes.nomes.csrf, me.csrfToken, this.cookie(false));
    res.status(StatusHttp.OK).json(Resposta.ok(me));
  }

  private cookie(httpOnly: boolean): CookieOptions {
    return { ...this.semValidade(httpOnly), maxAge: PoliticaDeSessao.DURACAO_MAXIMA_MS };
  }

  /** O `clearCookie` do Express 5 recusa `maxAge`: as mesmas opções, sem validade. */
  private semValidade(httpOnly: boolean): CookieOptions {
    return { httpOnly, secure: this.opcoes.seguro, sameSite: 'lax', path: '/' };
  }
}
