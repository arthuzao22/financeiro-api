import type { RequestHandler } from 'express';
import { ehDaPlataforma, ehModulo, type Modulo } from '../domain/permissoes/modulos.js';
import { ErroPermissao } from '../shared/errors/index.js';
import { atorDa } from '../shared/http/contexto-de-acesso.js';
import { registrarModulo, registrarPapel } from './permissao-da-rota.js';

/**
 * Exige o módulo ativo na empresa do `Ator` (`docs/01` §4); desligado, 403 `modulo_inativo` com
 * `detalhes.modulo`. Vem depois de `contextoOrg`/`contextoGrupo` (que leem os módulos da
 * assinatura vigente) e antes de `exigir`. Sem ator na requisição é erro de programação (500).
 *
 * Módulo sempre ativo nunca recusa: as rotas dele só declaram `modulo` no contrato, sem este
 * middleware. Módulo só da plataforma (`assinaturas`) faz a montagem da rota lançar erro: as rotas
 * /plataforma usam `exigirAdminPlataforma`, não o plano.
 */
export function exigirModulo(modulo: Modulo): RequestHandler {
  // Defesa em tempo de execução: o tipo já barra texto fora do catálogo.
  if (!ehModulo(modulo)) throw new Error('exigirModulo aceita só módulo do catálogo');
  if (ehDaPlataforma(modulo)) throw new Error('exigirModulo não aceita módulo só da plataforma');
  const exigirModuloAtivo: RequestHandler = (req, _res, next) => {
    if (!atorDa(req).temModulo(modulo)) throw new ErroPermissao('modulo_inativo', { modulo });
    next();
  };
  return registrarPapel(registrarModulo(exigirModuloAtivo, modulo), 'modulo');
}
