import { Router } from 'express';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import type { ParcelasController } from './controllers/parcelas.controller.js';

/** /parcelas (S4.4): só leitura, `autenticar → csrf → contextoOrg → exigir('titulos.ver')`. */
export function rotasParcelas(c: ParcelasController, m: MiddlewaresDeCadastro): Router {
  return Router().get('/', m.autenticar, m.csrf, m.contextoOrg, m.exigir('titulos.ver'), c.listar);
}
