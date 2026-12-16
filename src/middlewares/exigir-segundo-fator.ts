import type { Request, RequestHandler } from 'express';
import { ErroPermissao } from '../shared/errors/index.js';
import type { LeitorDeAdmin } from '../shared/http/leitor-de-admin.js';
import type { LeitorDeSegundoFator } from '../shared/http/leitor-de-segundo-fator.js';
import { sessaoDa } from './autenticar.js';
import { registrarPapel, registrarSegundoFator } from './permissao-da-rota.js';

/** 403 sem cadastro ativo ou com a sessão ainda não confirmada (relido a cada requisição). */
async function conferirSegundoFator(leitor: LeitorDeSegundoFator, req: Request): Promise<void> {
  const situacao = await leitor.situacao(sessaoDa(req));
  if (!situacao.cadastroAtivo) throw new ErroPermissao('segundo_fator_nao_cadastrado');
  if (!situacao.sessaoConfirmada) throw new ErroPermissao('segundo_fator_exigido');
}

/**
 * 2FA do admin da plataforma (S2.4a, P-19, D35 b, D36). Logo depois do `exigirAdminPlataforma`:
 * relê, a cada requisição, o cadastro do usuário e a marca da sessão atual (`segundo_fator_em`).
 * Sem cadastro ativo → 403 `segundo_fator_nao_cadastrado` (o painel leva ao cadastro em
 * /auth/segundo-fator/cadastro); cadastro ativo e sessão não confirmada → 403 `segundo_fator_exigido`
 * (o painel pede o código em /auth/segundo-fator/verificar).
 */
export function exigirSegundoFator(leitor: LeitorDeSegundoFator): RequestHandler {
  const exigir: RequestHandler = async (req, _res, next) => {
    await conferirSegundoFator(leitor, req);
    next();
  };
  return registrarPapel(registrarSegundoFator(exigir), 'contexto');
}

/** O que o `exigirSegundoFatorSeAdmin` lê a cada requisição. */
export interface LeitoresDoSegundoFator {
  readonly admin: LeitorDeAdmin;
  readonly segundoFator: LeitorDeSegundoFator;
}

/**
 * Rotas do próprio usuário que também servem ao admin da plataforma (S2.8: notificações, D36 e
 * P-19): se o usuário da sessão é admin da plataforma ativo (relido no banco), exige o 2FA como no
 * `/plataforma` (mesmos 403); para os demais usuários, não faz nada. Depois do `autenticar` e do
 * `csrf`, antes da idempotência (papel `contexto`).
 */
export function exigirSegundoFatorSeAdmin(leitores: LeitoresDoSegundoFator): RequestHandler {
  const exigir: RequestHandler = async (req, _res, next) => {
    if (await leitores.admin.ehAdminAtivo(sessaoDa(req).usuarioId)) {
      await conferirSegundoFator(leitores.segundoFator, req);
    }
    next();
  };
  return registrarPapel(exigir, 'contexto');
}
