import type { Request, RequestHandler } from 'express';
import { ErroNaoAutenticado } from '../shared/errors/index.js';
import { cookieDa } from '../shared/http/cookies.js';
import type { SessaoAutenticada } from '../shared/http/requisicao.js';
import type { ValidadorDeSessao } from '../shared/http/validador-de-sessao.js';

/**
 * Exige o cookie de sessão (`sid`, ou `__Host-sid` com `Secure`) com sessão válida e preenche
 * `req.sessao`, `req.solicitante` (`organizacaoId` = empresa ativa da sessão, com vínculo ativo
 * conferido) e `req.vinculoDaSessao` (o vínculo lido nessa conferência, que o `contextoOrg`
 * reaproveita). Sem cookie, 401 `nao_autenticado`; sessão inválida, 401 `sessao_invalida`.
 */
export function autenticar(validador: ValidadorDeSessao, cookieDeSessao: string): RequestHandler {
  return async (req, _res, next) => {
    const token = cookieDa(req, cookieDeSessao);
    if (token === '') throw new ErroNaoAutenticado();
    const { sessao, vinculo } = await validador.validar(token);
    req.sessao = sessao;
    req.vinculoDaSessao = vinculo;
    req.solicitante = { usuarioId: sessao.usuarioId, organizacaoId: sessao.organizacaoAtivaId };
    next();
  };
}

/** Sessão já autenticada, para controllers e middlewares seguintes; sem ela, 401. */
export function sessaoDa(req: Pick<Request, 'sessao'>): SessaoAutenticada {
  if (req.sessao === undefined) throw new ErroNaoAutenticado();
  return req.sessao;
}
