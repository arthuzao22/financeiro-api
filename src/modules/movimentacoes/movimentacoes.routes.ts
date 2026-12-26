import { type RequestHandler, Router } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import type { ContasExtratoController } from './controllers/contas-extrato.controller.js';
import type { MovimentacoesController } from './controllers/movimentacoes.controller.js';

export interface MiddlewaresDoLivro extends Omit<MiddlewaresDeCadastro, 'idempotencia'> {
  readonly exigirModulo: (modulo: Modulo) => RequestHandler;
}

/** `autenticar → csrf → contextoOrg → exigirModulo('bancario') → exigir(...)` (D85 a, b). Só leitura. */
const cadeia = (m: MiddlewaresDoLivro, ...permissoes: PermissaoDaEmpresa[]): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  ...permissoes.map((permissao) => m.exigir(permissao)),
];

/**
 * GET /movimentacoes (S6.9b). No mesmo prefixo ficam `rotasAvulsas` (`POST /`) e `rotasEstornos`
 * (`POST /:id/estornar`): os caminhos não se cruzam.
 */
export function rotasMovimentacoes(c: MovimentacoesController, m: MiddlewaresDoLivro): Router {
  return Router().get('/', ...cadeia(m, 'titulos.ver', 'cadastros.ver'), c.listar);
}

/**
 * GET /contas/saldos (S6.9d) e GET /contas/:id/extrato (S6.9c). Monte em `/contas` antes de `rotasContas`:
 * lá, `saldos` cairia no `/:id`. O saldo pede o mesmo que `GET /contas`, onde ele já aparece.
 */
export function rotasDoLivroNasContas(c: ContasExtratoController, m: MiddlewaresDoLivro): Router {
  return Router()
    .get('/saldos', ...cadeia(m, 'cadastros.ver'), c.saldos)
    .get('/:id/extrato', ...cadeia(m, 'titulos.ver', 'cadastros.ver'), c.extrato);
}
