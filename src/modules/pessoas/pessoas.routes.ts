import { Router } from 'express';
import { cadeiasDeCadastro, type MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { PessoasController } from './controllers/pessoas.controller.js';
import { AlterarPessoaValidator } from './validators/alterar-pessoa.validator.js';
import { CriarPessoaValidator } from './validators/criar-pessoa.validator.js';
import { VersaoDaPessoaValidator } from './validators/versao-da-pessoa.validator.js';

/**
 * /pessoas (núcleo, sem `exigirModulo`): leitura com `cadastros.ver`, escrita com
 * `cadastros.gerenciar`. `autenticar → csrf → contextoOrg → exigir → idempotencia (escritas)`.
 */
export function rotasPessoas(c: PessoasController, m: MiddlewaresDeCadastro): Router {
  const { leitura, escrita } = cadeiasDeCadastro(m);
  const versao = new VersaoDaPessoaValidator();
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/:id', ...leitura, c.obter)
    .post('/', ...escrita, comCorpo(new CriarPessoaValidator(), c.criar))
    .patch('/:id', ...escrita, comCorpo(new AlterarPessoaValidator(), c.alterar))
    .post('/:id/desativar', ...escrita, comCorpo(versao, c.desativar))
    .post('/:id/ativar', ...escrita, comCorpo(versao, c.ativar));
}
