import { AjusteDasConsultasRepository } from '../infra/db/ajuste-das-consultas.repository.js';
import { PeriodosDoExtratoRepository } from '../modules/extratos/repositories/periodos-do-extrato.repository.js';
import { ContasExtratoController } from '../modules/movimentacoes/controllers/contas-extrato.controller.js';
import { MovimentacoesController } from '../modules/movimentacoes/controllers/movimentacoes.controller.js';
import { ExtratoMapper } from '../modules/movimentacoes/mappers/extrato.mapper.js';
import { MovimentacaoMapper } from '../modules/movimentacoes/mappers/movimentacao.mapper.js';
import { SaldosMapper } from '../modules/movimentacoes/mappers/saldos.mapper.js';
import { AlocacoesRepository } from '../modules/movimentacoes/repositories/alocacoes.repository.js';
import { ClassificacoesRepository } from '../modules/movimentacoes/repositories/classificacoes.repository.js';
import { ExtratoRepository } from '../modules/movimentacoes/repositories/extrato.repository.js';
import { FechamentoDaBaixaRepository } from '../modules/movimentacoes/repositories/fechamento-da-baixa.repository.js';
import { ListagemDeMovimentacoesRepository } from '../modules/movimentacoes/repositories/listagem-de-movimentacoes.repository.js';
import { MovimentacoesAConciliarRepository } from '../modules/movimentacoes/repositories/movimentacoes-a-conciliar.repository.js';
import { MovimentacoesConciliadasRepository } from '../modules/movimentacoes/repositories/movimentacoes-conciliadas.repository.js';
import { MovimentacoesRepository } from '../modules/movimentacoes/repositories/movimentacoes.repository.js';
import { SaldosRepository } from '../modules/movimentacoes/repositories/saldos.repository.js';
import { SituacaoNaConciliacaoRepository } from '../modules/movimentacoes/repositories/situacao-na-conciliacao.repository.js';
import { UsoDasContasRepository } from '../modules/movimentacoes/repositories/uso-das-contas.repository.js';
import { ConsultaDeMovimentacoesService } from '../modules/movimentacoes/services/consulta-de-movimentacoes.service.js';
import { ExtratoService } from '../modules/movimentacoes/services/extrato.service.js';
import { LivroAConciliarService } from '../modules/movimentacoes/services/livro-a-conciliar.service.js';
import { LivroDaBaixaService } from '../modules/movimentacoes/services/livro-da-baixa.service.js';
import { LivroDasAvulsasService } from '../modules/movimentacoes/services/livro-das-avulsas.service.js';
import { MovimentacoesConciliadasService } from '../modules/movimentacoes/services/movimentacoes-conciliadas.service.js';
import { SaldosService } from '../modules/movimentacoes/services/saldos.service.js';
import { SituacaoNaConciliacaoService } from '../modules/movimentacoes/services/situacao-na-conciliacao.service.js';
import { ExtratoDaContaValidator } from '../modules/movimentacoes/validators/extrato-da-conta.validator.js';
import { ListarMovimentacoesValidator } from '../modules/movimentacoes/validators/listar-movimentacoes.validator.js';
import { IdDaContaValidator } from '../modules/contas-financeiras/validators/id-da-conta.validator.js';
import type { Base } from './base.js';

/** O livro como as baixas o usam (S6.4b). */
export function montarLivroDaBaixa(): LivroDaBaixaService {
  return new LivroDaBaixaService({
    movimentacoes: new MovimentacoesRepository(),
    alocacoes: new AlocacoesRepository(),
    classificacoes: new ClassificacoesRepository(),
    fechamento: new FechamentoDaBaixaRepository(),
  });
}

/** O livro como a transferência, a tarifa, o rendimento e o ajuste o usam (S6.8). */
export function montarLivroDasAvulsas(): LivroDasAvulsasService {
  return new LivroDasAvulsasService({
    uso: new UsoDasContasRepository(),
    movimentacoes: new MovimentacoesRepository(),
    classificacoes: new ClassificacoesRepository(),
    fechamento: new FechamentoDaBaixaRepository(),
  });
}

/** O livro como a conciliação o usa (S7.6). */
export function montarLivroAConciliar(): LivroAConciliarService {
  return new LivroAConciliarService(new MovimentacoesAConciliarRepository());
}

/** O que os estornos perguntam antes de gravar (S7.7a) e o livro mostra (S7.9a). */
export function montarMovimentacoesConciliadas(): MovimentacoesConciliadasService {
  return new MovimentacoesConciliadasService(new MovimentacoesConciliadasRepository());
}

/** O que falta conciliar no livro (S7.9c). O período vem do extrato, pela porta `PeriodosDoExtrato`. */
export function montarSituacaoNaConciliacao(): SituacaoNaConciliacaoService {
  return new SituacaoNaConciliacaoService(
    new SituacaoNaConciliacaoRepository(),
    new PeriodosDoExtratoRepository(),
  );
}

/** GET /movimentacoes (S6.9b). */
export function montarMovimentacoes({ banco }: Pick<Base, 'banco'>): MovimentacoesController {
  const consulta = new ConsultaDeMovimentacoesService({
    banco,
    ajuste: new AjusteDasConsultasRepository(),
    listagem: new ListagemDeMovimentacoesRepository(),
    conciliadas: montarMovimentacoesConciliadas(),
    situacoes: montarSituacaoNaConciliacao(),
    mapper: new MovimentacaoMapper(),
  });
  return new MovimentacoesController(consulta, new ListarMovimentacoesValidator());
}

/** GET /contas/:id/extrato (S6.9c) e GET /contas/saldos (S6.9d). */
export function montarLivroNasContas({ banco }: Pick<Base, 'banco'>): ContasExtratoController {
  const servicos = {
    extrato: new ExtratoService({ banco, extrato: new ExtratoRepository(), mapper: new ExtratoMapper() }),
    saldos: new SaldosService({ banco, saldos: new SaldosRepository(), mapper: new SaldosMapper() }),
  };
  return new ContasExtratoController(servicos, {
    id: new IdDaContaValidator(),
    extrato: new ExtratoDaContaValidator(),
  });
}
