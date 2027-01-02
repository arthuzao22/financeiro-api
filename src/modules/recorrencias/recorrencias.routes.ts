import { type RequestHandler, Router } from 'express';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { RecorrenciasController } from './controllers/recorrencias.controller.js';
import { AlterarValorValidator } from './validators/alterar-valor.validator.js';
import { CorrigirValorValidator } from './validators/corrigir-valor.validator.js';
import { CriarRecorrenciaValidator } from './validators/criar-recorrencia.validator.js';
import { DecidirDataValidator } from './validators/decidir-data.validator.js';
import { EditarRecorrenciaValidator } from './validators/editar-recorrencia.validator.js';
import { GerarAtrasadasValidator } from './validators/gerar-atrasadas.validator.js';
import { MudarEstadoValidator } from './validators/mudar-estado.validator.js';
import { PularAtrasadasValidator } from './validators/pular-atrasadas.validator.js';

export interface MiddlewaresDasRecorrencias extends MiddlewaresDeCadastro {
  readonly limitarEscritaDeTitulos: readonly RequestHandler[];
}

/**
 * /recorrencias (S8.3, D117 a): leitura com `titulos.ver`, escrita com `recorrencias.gerenciar`. Mudar uma
 * recorrência pede as duas, porque a resposta a mostra (D118 a); confirmar duplicidade, também a do título
 * (D119 a). Sem `exigirModulo` (contas a pagar e a receber são sempre ativos); o limite de escritas é o dos
 * títulos, compartilhado.
 */
export function rotasRecorrencias(c: RecorrenciasController, m: MiddlewaresDasRecorrencias): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  const leitura = [...base, m.exigir('titulos.ver')];
  const escrita = [...m.limitarEscritaDeTitulos, m.idempotencia];
  const criacao = [...base, m.exigir('recorrencias.gerenciar'), ...escrita];
  const gerenciarVendo = [...base, m.exigir('recorrencias.gerenciar'), m.exigir('titulos.ver')];
  const comLeitura = [...gerenciarVendo, ...escrita];
  const confirmacao = [...gerenciarVendo, m.exigir('titulos.confirmar_duplicidade'), ...escrita];
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/:id', ...leitura, c.obter)
    .get('/:id/titulos', ...leitura, c.listarTitulos)
    .post('/', ...criacao, comCorpo(new CriarRecorrenciaValidator(), c.criar))
    .patch('/:id', ...comLeitura, comCorpo(new EditarRecorrenciaValidator(), c.editar))
    .post('/:id/valores', ...comLeitura, comCorpo(new AlterarValorValidator(), c.alterarValor))
    .patch('/:id/valores/:valorId', ...comLeitura, comCorpo(new CorrigirValorValidator(), c.corrigirValor))
    .post('/:id/pausar', ...comLeitura, comCorpo(new MudarEstadoValidator(), c.pausar))
    .post('/:id/retomar', ...comLeitura, comCorpo(new MudarEstadoValidator(), c.retomar))
    .post('/:id/cancelar', ...comLeitura, comCorpo(new MudarEstadoValidator(), c.cancelar))
    .post('/:id/pular', ...comLeitura, comCorpo(new DecidirDataValidator(), c.pular))
    .post('/:id/gerar-atrasadas', ...comLeitura, comCorpo(new GerarAtrasadasValidator(), c.gerarAtrasadas))
    .post('/:id/pular-atrasadas', ...comLeitura, comCorpo(new PularAtrasadasValidator(), c.pularAtrasadas))
    .post(
      '/:id/confirmar-duplicidade',
      ...confirmacao,
      comCorpo(new DecidirDataValidator(), c.confirmarDuplicidade),
    );
}
