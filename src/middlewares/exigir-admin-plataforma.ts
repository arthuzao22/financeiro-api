import type { RequestHandler } from 'express';
import { ErroPermissao } from '../shared/errors/index.js';
import type { LeitorDeAdmin } from '../shared/http/leitor-de-admin.js';
import { sessaoDa } from './autenticar.js';
import { registrarAdminPlataforma, registrarPapel } from './permissao-da-rota.js';

/**
 * Contexto das rotas /plataforma (S2.3, D35), no lugar do `contextoOrg`: relê no banco, a cada
 * requisição, `usuarios.admin_plataforma AND ativo` do usuário da sessão (sem cache e sem guardar
 * na sessão). Não é admin ativo → 403 `somente_admin_plataforma`. É admin → `req.admin` com o
 * usuário (`adminDa(req)`), e o service abre a transação com `banco.comAdmin`.
 *
 * Cadeia: `autenticar → csrf → exigirAdminPlataforma → idempotencia (escritas) → handler`. Não
 * depende de empresa ativa, nem de permissão de empresa ou módulo do plano.
 *
 * 2FA do admin (P-19, S2.4): o `exigirSegundoFator` entra logo depois deste middleware.
 */
export function exigirAdminPlataforma(leitor: LeitorDeAdmin): RequestHandler {
  const exigirAdmin: RequestHandler = async (req, _res, next) => {
    const { usuarioId } = sessaoDa(req);
    if (!(await leitor.ehAdminAtivo(usuarioId))) throw new ErroPermissao('somente_admin_plataforma');
    req.admin = { usuarioId };
    next();
  };
  return registrarPapel(registrarAdminPlataforma(exigirAdmin), 'contexto');
}
