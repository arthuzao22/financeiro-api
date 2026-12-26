import { type RequestHandler, Router } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { BaixasController } from './controllers/baixas.controller.js';
import type { EstornosController } from './controllers/estornos.controller.js';
import { BaixaMultiplaValidator } from './validators/baixa-multipla.validator.js';
import { EstornarValidator } from './validators/estornar.validator.js';
import { PedirExcessoValidator } from './validators/pedir-excesso.validator.js';
import { RegistrarBaixaValidator } from './validators/registrar-baixa.validator.js';

const REGISTRAR = 'baixas.registrar';
const ESTORNAR = 'baixas.estornar';

/** `autenticar → csrf → contextoOrg → exigir(permissao) → exigir('titulos.ver')`. */
const cadeiaDeLeitura = (m: MiddlewaresTitulos, permissao: PermissaoDaEmpresa): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigir(permissao),
  m.exigir('titulos.ver'),
];

/** A de leitura, o limite de escritas dos títulos (cada pedido conta 1) e a `Idempotency-Key`. */
const cadeiaDeEscrita = (m: MiddlewaresTitulos, permissao: PermissaoDaEmpresa): RequestHandler[] => [
  ...cadeiaDeLeitura(m, permissao),
  ...m.limitarEscritaDeTitulos,
  m.idempotencia,
];

/**
 * /titulos/:id/baixas (S6.4b) e /titulos/:id/baixas/excesso (S6.4e3): `autenticar → csrf → contextoOrg →
 * exigir('baixas.registrar') → exigir('titulos.ver') → limite → idempotencia`. Sem `exigirModulo`, como em
 * /titulos (`contas_a_pagar` é sempre ativo). Exige `titulos.ver` porque a baixa devolve o título completo e
 * o pedido, os valores dele; o limite de escritas é o dos títulos, compartilhado. A prévia (S6.5b) só lê: as
 * mesmas permissões, sem o limite de escritas nem a idempotência.
 */
export function rotasBaixas(c: BaixasController, m: MiddlewaresTitulos): Router {
  const cadeia = cadeiaDeEscrita(m, REGISTRAR);
  return Router()
    .get('/:id/baixas/previa', ...cadeiaDeLeitura(m, REGISTRAR), c.previa)
    .post('/:id/baixas', ...cadeia, comCorpo(new RegistrarBaixaValidator(), c.registrar))
    .post('/:id/baixas/excesso', ...cadeia, comCorpo(new PedirExcessoValidator(), c.pedirExcesso));
}

/** /baixas (S6.6c): várias parcelas numa movimentação só, com a cadeia de `POST /titulos/:id/baixas`. */
export function rotasBaixaMultipla(c: BaixasController, m: MiddlewaresTitulos): Router {
  return Router().post(
    '/',
    ...cadeiaDeEscrita(m, REGISTRAR),
    comCorpo(new BaixaMultiplaValidator(), c.registrarMultipla),
  );
}

/**
 * /movimentacoes/:id/estornar (S6.7c, S6.8b): a cadeia da baixa com `baixas.estornar`. Fica aqui, e não em
 * `movimentacoes`, porque desfazer a baixa mexe nos títulos, e aquele módulo não os conhece. Sem
 * `exigirModulo('bancario')`: só o que não é baixa o exige, e quem sabe o tipo é o service (D84 a).
 */
export function rotasEstornos(c: EstornosController, m: MiddlewaresTitulos): Router {
  return Router().post(
    '/:id/estornar',
    ...cadeiaDeEscrita(m, ESTORNAR),
    comCorpo(new EstornarValidator(), c.estornar),
  );
}
