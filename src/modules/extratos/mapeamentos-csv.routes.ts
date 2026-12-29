import { type RequestHandler, Router } from 'express';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MapeamentosCsvController } from './controllers/mapeamentos-csv.controller.js';
import { AlterarMapeamentoCsvValidator } from './validators/alterar-mapeamento-csv.validator.js';
import { CriarMapeamentoCsvValidator } from './validators/criar-mapeamento-csv.validator.js';

export interface MiddlewaresDosMapeamentosCsv extends MiddlewaresDeCadastro {
  readonly exigirModulo: (modulo: Modulo) => RequestHandler;
}

/**
 * /mapeamentos-csv (S7.5): `autenticar → csrf → contextoOrg → exigirModulo('bancario') →
 * exigir('extratos.importar') → idempotencia (escritas)`. `/generico` vem antes de `/:id`.
 */
export function rotasMapeamentosCsv(c: MapeamentosCsvController, m: MiddlewaresDosMapeamentosCsv): Router {
  const cadeia = [
    m.autenticar,
    m.csrf,
    m.contextoOrg,
    m.exigirModulo('bancario'),
    m.exigir('extratos.importar'),
  ];
  return Router()
    .get('/', ...cadeia, c.listar)
    .get('/generico', ...cadeia, c.generico)
    .get('/:id', ...cadeia, c.obter)
    .post('/', ...cadeia, m.idempotencia, comCorpo(new CriarMapeamentoCsvValidator(), c.criar))
    .patch('/:id', ...cadeia, m.idempotencia, comCorpo(new AlterarMapeamentoCsvValidator(), c.alterar));
}
