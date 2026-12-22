import { Router, type RequestHandler } from 'express';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { TitulosController } from './controllers/titulos.controller.js';
import { AnexarArquivoValidator } from './validators/anexar-arquivo.validator.js';
import { CancelarTituloValidator } from './validators/cancelar-titulo.validator.js';
import { CriarTituloValidator } from './validators/criar-titulo.validator.js';
import { EditarTituloValidator } from './validators/editar-titulo.validator.js';
import { LerLinhaDigitavelValidator } from './validators/ler-linha-digitavel.validator.js';
import { ReaplicarAprovacaoValidator } from './validators/reaplicar-aprovacao.validator.js';
import { RegistrarNotaFiscalValidator } from './validators/registrar-nota-fiscal.validator.js';

export interface MiddlewaresTitulos extends MiddlewaresDeCadastro {
  /** 30 escritas por minuto por usuário na empresa ativa (depois do `exigir`, antes da idempotência). */
  readonly limitarEscritaDeTitulos: readonly RequestHandler[];
  /** A nota fiscal exige o módulo `fiscal` (S4.8, D58 j); reaplicar a regra, `aprovacoes` (S5.5d). */
  readonly exigirModulo: (modulo: Modulo) => RequestHandler;
}

type Cadeia = (permissao: PermissaoDaEmpresa, ...antes: RequestHandler[]) => RequestHandler[];

/** Escrita que devolve o título completo: exige também `titulos.ver`. */
function escritaComLeitura(m: MiddlewaresTitulos): Cadeia {
  return (permissao, ...antes) => [
    m.autenticar,
    m.csrf,
    m.contextoOrg,
    ...antes,
    m.exigir(permissao),
    m.exigir('titulos.ver'),
    ...m.limitarEscritaDeTitulos,
    m.idempotencia,
  ];
}

/**
 * /titulos: sem `exigirModulo` (`contas_a_pagar` e `contas_a_receber` são sempre ativos). Leitura
 * `autenticar → csrf → contextoOrg → exigir('titulos.ver')` (S4.4; `/totais` antes de `/:id`);
 * criação `... → exigir('titulos.criar') → limite → idempotencia` (S4.3); edição igual com
 * `titulos.editar` e também `titulos.ver`, porque devolve o título completo (S4.5; o limite de
 * escritas é o mesmo, compartilhado); cancelamento igual com `titulos.cancelar` e `titulos.ver` (S4.7);
 * anexar e desvincular igual com `titulos.editar` e `titulos.ver`; nota fiscal com
 * `exigirModulo('fiscal') → exigir('fiscal.registrar') → exigir('titulos.ver')` (S4.8, D58 j);
 * reaplicar a regra igual, com `aprovacoes` e `aprovacoes.configurar` (S5.5d); leitura da linha
 * digitável por POST como as leituras (`titulos.ver`), sem o limite de escritas nem idempotência,
 * porque não grava nada (S4.9, D59 c).
 */
export function rotasTitulos(c: TitulosController, m: MiddlewaresTitulos): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  const leitura = [...base, m.exigir('titulos.ver')];
  const escrita = [...m.limitarEscritaDeTitulos, m.idempotencia];
  const comLeitura = escritaComLeitura(m);
  const daNota = comLeitura('fiscal.registrar', m.exigirModulo('fiscal'));
  const daReaplicacao = comLeitura('aprovacoes.configurar', m.exigirModulo('aprovacoes'));
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/totais', ...leitura, c.totais)
    .get('/:id', ...leitura, c.obter)
    .post('/ler-linha-digitavel', ...leitura, comCorpo(new LerLinhaDigitavelValidator(), c.lerLinhaDigitavel))
    .post('/', ...base, m.exigir('titulos.criar'), ...escrita, comCorpo(new CriarTituloValidator(), c.criar))
    .patch('/:id', ...comLeitura('titulos.editar'), comCorpo(new EditarTituloValidator(), c.editar))
    .post(
      '/:id/cancelar',
      ...comLeitura('titulos.cancelar'),
      comCorpo(new CancelarTituloValidator(), c.cancelar),
    )
    .post(
      '/:id/reaplicar-aprovacao',
      ...daReaplicacao,
      comCorpo(new ReaplicarAprovacaoValidator(), c.reaplicarAprovacao),
    )
    .post('/:id/anexos', ...comLeitura('titulos.editar'), comCorpo(new AnexarArquivoValidator(), c.anexar))
    .delete('/:id/anexos/:anexoId', ...comLeitura('titulos.editar'), c.desvincularAnexo)
    .put('/:id/nota-fiscal', ...daNota, comCorpo(new RegistrarNotaFiscalValidator(), c.registrarNotaFiscal));
}
