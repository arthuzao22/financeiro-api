import { Router, type RequestHandler } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { PessoasController } from './controllers/pessoas.controller.js';
import { AlterarPessoaValidator } from './validators/alterar-pessoa.validator.js';
import { CriarPessoaValidator } from './validators/criar-pessoa.validator.js';
import { VersaoDaPessoaValidator } from './validators/versao-da-pessoa.validator.js';

export interface MiddlewaresPessoas {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly contextoOrg: RequestHandler;
  readonly exigir: (permissao: PermissaoDaEmpresa) => RequestHandler;
  readonly idempotencia: RequestHandler;
}

/**
 * /pessoas (núcleo, sem `exigirModulo`): leitura com `cadastros.ver`, escrita com
 * `cadastros.gerenciar`. `autenticar → csrf → contextoOrg → exigir → idempotencia (escritas)`.
 */
export function rotasPessoas(c: PessoasController, m: MiddlewaresPessoas): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  const leitura = [...base, m.exigir('cadastros.ver')];
  const escrita = [...base, m.exigir('cadastros.gerenciar'), m.idempotencia];
  const versao = new VersaoDaPessoaValidator();
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/:id', ...leitura, c.obter)
    .post('/', ...escrita, comCorpo(new CriarPessoaValidator(), c.criar))
    .patch('/:id', ...escrita, comCorpo(new AlterarPessoaValidator(), c.alterar))
    .post('/:id/desativar', ...escrita, comCorpo(versao, c.desativar))
    .post('/:id/ativar', ...escrita, comCorpo(versao, c.ativar));
}
