import { ErroNaoAutenticado } from '../errors/index.js';
import type { Solicitante } from './requisicao.js';

export type { Solicitante };

/** O solicitante autenticado; sem ele, 401 (mesma regra do `sessaoDa` do ZGo). */
export function solicitanteDa(req: { solicitante?: Solicitante }): Solicitante {
  if (req.solicitante === undefined) throw new ErroNaoAutenticado();
  return req.solicitante;
}
