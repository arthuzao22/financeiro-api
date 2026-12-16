import { Router } from 'express';
import { cadeiasDeCadastro, type MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { CentrosDeCustoController } from './controllers/centros-de-custo.controller.js';
import { AlterarCentroDeCustoValidator } from './validators/alterar-centro-de-custo.validator.js';
import { CriarCentroDeCustoValidator } from './validators/criar-centro-de-custo.validator.js';
import { MoverCentroDeCustoValidator } from './validators/mover-centro-de-custo.validator.js';
import { VersaoDoCentroDeCustoValidator } from './validators/versao-do-centro-de-custo.validator.js';

/**
 * /centros-custo (S3.7, núcleo, sem `exigirModulo`, D49 a): leitura com `cadastros.ver`, escrita com
 * `cadastros.gerenciar`. `autenticar → csrf → contextoOrg → exigir → idempotencia (escritas)`.
 */
export function rotasCentrosDeCusto(c: CentrosDeCustoController, m: MiddlewaresDeCadastro): Router {
  const { leitura, escrita } = cadeiasDeCadastro(m);
  const versao = new VersaoDoCentroDeCustoValidator();
  return Router()
    .get('/', ...leitura, c.listar)
    .post('/', ...escrita, comCorpo(new CriarCentroDeCustoValidator(), c.criar))
    .patch('/:id', ...escrita, comCorpo(new AlterarCentroDeCustoValidator(), c.alterar))
    .post('/:id/mover', ...escrita, comCorpo(new MoverCentroDeCustoValidator(), c.mover))
    .post('/:id/desativar', ...escrita, comCorpo(versao, c.desativar))
    .post('/:id/ativar', ...escrita, comCorpo(versao, c.ativar));
}
