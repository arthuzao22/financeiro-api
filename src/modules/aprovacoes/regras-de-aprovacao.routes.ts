import { Router, type RequestHandler } from 'express';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { RegrasDeAprovacaoController } from './controllers/regras-de-aprovacao.controller.js';
import { AlterarRegraDeAprovacaoValidator } from './validators/alterar-regra-de-aprovacao.validator.js';
import { CriarRegraDeAprovacaoValidator } from './validators/criar-regra-de-aprovacao.validator.js';

export interface MiddlewaresRegrasDeAprovacao extends MiddlewaresDeCadastro {
  /** 30 escritas por minuto por usuário na empresa ativa (depois do `exigir`, antes da idempotência). */
  readonly limitarEscritaDeRegras: readonly RequestHandler[];
  readonly exigirModulo: (modulo: Modulo) => RequestHandler;
}

/**
 * /aprovacoes/regras (S5.3): `autenticar → csrf → contextoOrg → exigirModulo('aprovacoes') →
 * exigir('aprovacoes.configurar') → limite → idempotencia (os dois nas escritas)`. Sem DELETE: desativar é `ativo: false`.
 */
export function rotasRegrasDeAprovacao(
  c: RegrasDeAprovacaoController,
  m: MiddlewaresRegrasDeAprovacao,
): Router {
  const leitura = [
    m.autenticar,
    m.csrf,
    m.contextoOrg,
    m.exigirModulo('aprovacoes'),
    m.exigir('aprovacoes.configurar'),
  ];
  const escrita = [...leitura, ...m.limitarEscritaDeRegras, m.idempotencia];
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/:id', ...leitura, c.obter)
    .post('/', ...escrita, comCorpo(new CriarRegraDeAprovacaoValidator(), c.criar))
    .patch('/:id', ...escrita, comCorpo(new AlterarRegraDeAprovacaoValidator(), c.alterar));
}
