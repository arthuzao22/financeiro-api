import { PoliticaDaConta } from '../domain/contas-financeiras/politica-da-conta.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import { ContasController } from '../modules/contas-financeiras/controllers/contas.controller.js';
import { ContaMapper } from '../modules/contas-financeiras/mappers/conta.mapper.js';
import { ContasRepository } from '../modules/contas-financeiras/repositories/contas.repository.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { AvisosDaContaService } from '../modules/contas-financeiras/services/avisos-da-conta.service.js';
import { ContasParaConciliarService } from '../modules/contas-financeiras/services/contas-para-conciliar.service.js';
import { ContasParaExtratoService } from '../modules/contas-financeiras/services/contas-para-extrato.service.js';
import { ContasParaLancamentoService } from '../modules/contas-financeiras/services/contas-para-lancamento.service.js';
import { ContasService } from '../modules/contas-financeiras/services/contas.service.js';
import { UsoEmQualquerLugar } from '../modules/contas-financeiras/services/uso-em-qualquer-lugar.js';
import { IdDaContaValidator } from '../modules/contas-financeiras/validators/id-da-conta.validator.js';
import { ListarContasValidator } from '../modules/contas-financeiras/validators/listar-contas.validator.js';
import { UsoNoExtratoRepository } from '../modules/extratos/repositories/uso-no-extrato.repository.js';
import { UsoDasContasRepository } from '../modules/movimentacoes/repositories/uso-das-contas.repository.js';
import type { Base } from './base.js';

/** A conta de um lançamento no livro, conferida e travada (S6.4b). */
export function montarContasParaLancamento(): ContasParaLancamentoService {
  return new ContasParaLancamentoService(new ContasRepository());
}

/** A conta que recebe um extrato do banco (S7.3b). */
export function montarContasParaExtrato(): ContasParaExtratoService {
  return new ContasParaExtratoService(new ContasRepository());
}

/** A conta em que se concilia (S7.6). */
export function montarContasParaConciliar(): ContasParaConciliarService {
  return new ContasParaConciliarService(new ContasRepository());
}

/** Os avisos aos administradores (S6.F4), pelo outbox. */
export function montarAvisosDaConta(): AvisosDaContaService {
  return new AvisosDaContaService(new OutboxPublisher());
}

/**
 * /contas (S3.6). Quem diz se a conta tem uso são o livro (S6.3) e o extrato do banco (S7.4), pela porta
 * `VerificadorDeUsoDaConta`.
 */
export function montarContasFinanceiras(base: Pick<Base, 'banco'>): ContasController {
  const service = new ContasService({
    banco: base.banco,
    contas: new ContasRepository(),
    fuso: new FusoDaEmpresaRepository(),
    verificadorDeUso: new UsoEmQualquerLugar([new UsoDasContasRepository(), new UsoNoExtratoRepository()]),
    politica: new PoliticaDaConta(),
    mapper: new ContaMapper(),
    auditor: new Auditor(),
    avisos: montarAvisosDaConta(),
    agora: () => new Date(),
  });
  return new ContasController(service, { id: new IdDaContaValidator(), listar: new ListarContasValidator() });
}
