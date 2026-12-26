import { Router } from 'express';
import { cadeiasDeCadastro, type MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { ContasController } from './controllers/contas.controller.js';
import { AlterarContaValidator } from './validators/alterar-conta.validator.js';
import { CriarContaValidator } from './validators/criar-conta.validator.js';
import { VersaoDaContaValidator } from './validators/versao-da-conta.validator.js';

/**
 * /contas (S3.6, núcleo, sem `exigirModulo`): leitura com `cadastros.ver`, escrita com
 * `cadastros.gerenciar`. `autenticar → csrf → contextoOrg → exigir → idempotencia (escritas)`.
 * `/saldos` e `/:id/extrato` (S6.9) ficam em `rotasDoLivroNasContas`, montado antes deste.
 */
export function rotasContas(c: ContasController, m: MiddlewaresDeCadastro): Router {
  const { leitura, escrita } = cadeiasDeCadastro(m);
  const versao = new VersaoDaContaValidator();
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/:id', ...leitura, c.obter)
    .post('/', ...escrita, comCorpo(new CriarContaValidator(), c.criar))
    .patch('/:id', ...escrita, comCorpo(new AlterarContaValidator(), c.alterar))
    .post('/:id/desativar', ...escrita, comCorpo(versao, c.desativar))
    .post('/:id/ativar', ...escrita, comCorpo(versao, c.ativar));
}
