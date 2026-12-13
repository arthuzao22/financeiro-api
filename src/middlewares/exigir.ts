import type { RequestHandler } from 'express';
import { ehPermissaoDaEmpresa, type PermissaoDaEmpresa } from '../domain/permissoes/catalogo.js';
import { ErroPermissao } from '../shared/errors/index.js';
import { atorDa } from '../shared/http/contexto-de-acesso.js';
import { registrarPapel, registrarPermissao } from './permissao-da-rota.js';

/**
 * Exige a permissão de empresa no `Ator` da requisição; sem ela, 403 `sem_permissao` com
 * `detalhes.permissao`. Vem depois de `contextoOrg` (e de `exigirModulo`, S2.2); sem ator na
 * requisição é erro de programação e falha fechada (500, nunca passa).
 *
 * Só aceita permissão de empresa: as de grupo (`grupo.*`) vêm do vínculo com o grupo.
 * `grupo.consolidado.ver` é conferida pelo `contextoGrupo` (leitura consolidada). A conferência de
 * `grupo.intragrupo.operar` (vínculo de grupo + `bancario.movimentar` nas duas empresas, RN-16)
 * fica para a S9 e não passa por aqui.
 */
export function exigir(permissao: PermissaoDaEmpresa): RequestHandler {
  // Defesa em tempo de execução: o tipo já barra `grupo.*` e texto fora do catálogo.
  if (!ehPermissaoDaEmpresa(permissao)) throw new Error('exigir aceita só permissão de empresa');
  const exigirPermissao: RequestHandler = (req, _res, next) => {
    if (!atorDa(req).pode(permissao)) throw new ErroPermissao('sem_permissao', { permissao });
    next();
  };
  return registrarPapel(registrarPermissao(exigirPermissao, permissao), 'exigir');
}
