import type { RequestHandler } from 'express';
import { ErroPermissao } from '../shared/errors/index.js';
import type { LeitorDeSegundoFator } from '../shared/http/leitor-de-segundo-fator.js';
import { sessaoDa } from './autenticar.js';
import { registrarPapel, registrarSegundoFator } from './permissao-da-rota.js';

/**
 * 2FA do admin da plataforma (S2.4a, P-19, D35 b, D36). Logo depois do `exigirAdminPlataforma`:
 * relê, a cada requisição, o cadastro do usuário e a marca da sessão atual (`segundo_fator_em`).
 * Sem cadastro ativo → 403 `segundo_fator_nao_cadastrado` (o painel leva ao cadastro em
 * /auth/segundo-fator/cadastro); cadastro ativo e sessão não confirmada → 403 `segundo_fator_exigido`
 * (o painel pede o código em /auth/segundo-fator/verificar).
 */
export function exigirSegundoFator(leitor: LeitorDeSegundoFator): RequestHandler {
  const exigir: RequestHandler = async (req, _res, next) => {
    const situacao = await leitor.situacao(sessaoDa(req));
    if (!situacao.cadastroAtivo) throw new ErroPermissao('segundo_fator_nao_cadastrado');
    if (!situacao.sessaoConfirmada) throw new ErroPermissao('segundo_fator_exigido');
    next();
  };
  return registrarPapel(registrarSegundoFator(exigir), 'contexto');
}
