import { Router, type RequestHandler } from 'express';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { TitulosController } from './controllers/titulos.controller.js';
import { CancelarTituloValidator } from './validators/cancelar-titulo.validator.js';
import { CriarTituloValidator } from './validators/criar-titulo.validator.js';
import { EditarTituloValidator } from './validators/editar-titulo.validator.js';

export interface MiddlewaresTitulos extends MiddlewaresDeCadastro {
  /** 30 escritas por minuto por usuário na empresa ativa (depois do `exigir`, antes da idempotência). */
  readonly limitarEscritaDeTitulos: readonly RequestHandler[];
}

/**
 * /titulos: sem `exigirModulo` (`contas_a_pagar` e `contas_a_receber` são sempre ativos). Leitura
 * `autenticar → csrf → contextoOrg → exigir('titulos.ver')` (S4.4; `/totais` antes de `/:id`);
 * criação `... → exigir('titulos.criar') → limite → idempotencia` (S4.3); edição igual com
 * `titulos.editar` e também `titulos.ver`, porque devolve o título completo (S4.5; o limite de
 * escritas é o mesmo, compartilhado); cancelamento igual com `titulos.cancelar` e `titulos.ver` (S4.7).
 */
export function rotasTitulos(c: TitulosController, m: MiddlewaresTitulos): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  const leitura = [...base, m.exigir('titulos.ver')];
  const escrita = [...m.limitarEscritaDeTitulos, m.idempotencia];
  const comLeitura = (permissao: PermissaoDaEmpresa): RequestHandler[] => [
    ...base,
    m.exigir(permissao),
    m.exigir('titulos.ver'),
    ...escrita,
  ];
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/totais', ...leitura, c.totais)
    .get('/:id', ...leitura, c.obter)
    .post('/', ...base, m.exigir('titulos.criar'), ...escrita, comCorpo(new CriarTituloValidator(), c.criar))
    .patch('/:id', ...comLeitura('titulos.editar'), comCorpo(new EditarTituloValidator(), c.editar))
    .post(
      '/:id/cancelar',
      ...comLeitura('titulos.cancelar'),
      comCorpo(new CancelarTituloValidator(), c.cancelar),
    );
}
