import {
  CRITERIO_DE_VALOR,
  CRITERIOS_DA_REGRA,
  CRITERIOS_SEM_VALOR,
} from '../domain/aprovacoes/criterios-da-regra.js';
import { FaixasDeAprovacao } from '../domain/aprovacoes/faixas-de-aprovacao.js';
import { GUARDS_DA_DECISAO } from '../domain/aprovacoes/guards-da-decisao.js';
import { MotorDeAprovacao } from '../domain/aprovacoes/motor-de-aprovacao.js';
import { OrdemPorExigencia } from '../domain/aprovacoes/ordem-por-exigencia.js';
import { RegraDoExcesso } from '../domain/aprovacoes/regra-do-excesso.js';
import { SelecaoDeRegra } from '../domain/aprovacoes/selecao-de-regra.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import type { ExecutorDeTransicao } from '../infra/transicoes/executor-de-transicao.js';
import {
  CentralDeAprovacoesController,
  type ServicosDaCentral,
} from '../modules/aprovacoes/controllers/central-de-aprovacoes.controller.js';
import { RegrasDeAprovacaoController } from '../modules/aprovacoes/controllers/regras-de-aprovacao.controller.js';
import { RegraDeAprovacaoMapper } from '../modules/aprovacoes/mappers/regra-de-aprovacao.mapper.js';
import { HistoricoDeAprovacaoMapper } from '../modules/aprovacoes/mappers/historico-de-aprovacao.mapper.js';
import { SolicitacaoDeAprovacaoMapper } from '../modules/aprovacoes/mappers/solicitacao-de-aprovacao.mapper.js';
import { AncestraisDosDestinosRepository } from '../modules/aprovacoes/repositories/ancestrais-dos-destinos.repository.js';
import { CentralDeAprovacoesRepository } from '../modules/aprovacoes/repositories/central-de-aprovacoes.repository.js';
import { DecisoesRepository } from '../modules/aprovacoes/repositories/decisoes.repository.js';
import { DestinosDaRegraRepository } from '../modules/aprovacoes/repositories/destinos-da-regra.repository.js';
import { PedidosDeExcessoRepository } from '../modules/aprovacoes/repositories/pedidos-de-excesso.repository.js';
import { RegrasDeAprovacaoRepository } from '../modules/aprovacoes/repositories/regras-de-aprovacao.repository.js';
import { SolicitacoesRepository } from '../modules/aprovacoes/repositories/solicitacoes.repository.js';
import { TituloEmAprovacaoRepository } from '../modules/aprovacoes/repositories/titulo-em-aprovacao.repository.js';
import { TitulosAguardandoRepository } from '../modules/aprovacoes/repositories/titulos-aguardando.repository.js';
import { TravaDoModuloRepository } from '../modules/aprovacoes/repositories/trava-do-modulo.repository.js';
import { TitulosNoDestinoRepository } from '../modules/aprovacoes/repositories/titulos-no-destino.repository.js';
import { AberturaDeExcessoService } from '../modules/aprovacoes/services/abertura-de-excesso.service.js';
import { AlcanceDasRegrasService } from '../modules/aprovacoes/services/alcance-das-regras.service.js';
import { AlcadaService, type DependenciasDaAlcada } from '../modules/aprovacoes/services/alcada.service.js';
import { CondicoesDaRejeitadaRepository } from '../modules/aprovacoes/repositories/condicoes-da-rejeitada.repository.js';
import { DispensaNoReenvioService } from '../modules/aprovacoes/services/dispensa-no-reenvio.service.js';
import {
  CentralDeAprovacoesService,
  type DependenciasDaCentral,
} from '../modules/aprovacoes/services/central-de-aprovacoes.service.js';
import { DecisoesEmLoteService } from '../modules/aprovacoes/services/decisoes-em-lote.service.js';
import { DecisoesService } from '../modules/aprovacoes/services/decisoes.service.js';
import { MoverOTitulo } from '../modules/aprovacoes/services/mover-o-titulo.js';
import { PedidosDeExcessoService } from '../modules/aprovacoes/services/pedidos-de-excesso.service.js';
import { ProcessoDaDecisao } from '../modules/aprovacoes/services/processo-da-decisao.js';
import { ReferenciasDasRegrasService } from '../modules/aprovacoes/services/referencias-das-regras.service.js';
import { RegistroDaAbertura } from '../modules/aprovacoes/services/registro-da-abertura.js';
import { RegrasDeAprovacaoService } from '../modules/aprovacoes/services/regras-de-aprovacao.service.js';
import { RetiradaDoModuloService } from '../modules/aprovacoes/services/retirada-do-modulo.service.js';
import { SoASolicitacao } from '../modules/aprovacoes/services/so-a-solicitacao.js';
import { SolicitacoesService } from '../modules/aprovacoes/services/solicitacoes.service.js';
import { IdDaRegraDeAprovacaoValidator } from '../modules/aprovacoes/validators/id-da-regra-de-aprovacao.validator.js';
import { IdDaSolicitacaoValidator } from '../modules/aprovacoes/validators/id-da-solicitacao.validator.js';
import { IdDoTituloEmAprovacaoValidator } from '../modules/aprovacoes/validators/id-do-titulo-em-aprovacao.validator.js';
import { ListarAprovacoesValidator } from '../modules/aprovacoes/validators/listar-aprovacoes.validator.js';
import { ListarRegrasDeAprovacaoValidator } from '../modules/aprovacoes/validators/listar-regras-de-aprovacao.validator.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarModulosDaEmpresa, montarModulosDasEmpresas } from './organizacoes.js';
import { montarExecutorDeTransicao } from './transicoes.js';

/** Escolhe a regra (títulos) e confere quem decide (central) e quem é avisado (worker). */
export function montarMotor(): MotorDeAprovacao {
  return new MotorDeAprovacao(
    new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
    GUARDS_DA_DECISAO,
  );
}

function montarRegistroDaAbertura(): RegistroDaAbertura {
  return new RegistroDaAbertura({ auditor: new Auditor(), outbox: new OutboxPublisher() });
}

/** As solicitações, para o módulo de títulos: abrir ao criar (S5.4) e encerrar ao cancelar (S5.2). */
export function montarSolicitacoes(executor: ExecutorDeTransicao): SolicitacoesService {
  return new SolicitacoesService({
    solicitacoes: new SolicitacoesRepository(),
    executor,
    auditor: new Auditor(),
    abertura: montarRegistroDaAbertura(),
  });
}

/** Os pedidos de excesso de multa e juros, para as baixas: o teto que vale e o pedido a encerrar (S6.4e2). */
export function montarPedidosDeExcesso(): PedidosDeExcessoService {
  return new PedidosDeExcessoService({
    pedidos: new PedidosDeExcessoRepository(),
    executor: montarExecutorDeTransicao(),
  });
}

/** Abrir o pedido de excesso de multa e juros, para as baixas (S6.4e3). */
export function montarAberturaDeExcesso(alcada: AlcadaService): AberturaDeExcessoService {
  return new AberturaDeExcessoService({
    alcada,
    pedidos: new PedidosDeExcessoRepository(),
    solicitacoes: new SolicitacoesRepository(),
    executor: montarExecutorDeTransicao(),
    abertura: montarRegistroDaAbertura(),
  });
}

/**
 * A alçada: a regra que o título precisa cumprir (títulos, S5.4), as faixas dele e quem decide o excesso
 * (baixas, D75).
 */
export function montarAlcada(base: Pick<Base, 'banco'>): AlcadaService {
  return montarAlcadaCom(montarModulosDaEmpresa(base));
}

/** Em `comSistema` não há empresa na sessão: a cobertura pelo grupo sai do JOIN, ou o título nasceria sem alçada. */
export function montarAlcadaDoWorker(): AlcadaService {
  return montarAlcadaCom(montarModulosDasEmpresas());
}

function montarAlcadaCom(modulos: DependenciasDaAlcada['modulos']): AlcadaService {
  return new AlcadaService({
    trava: new TravaDoModuloRepository(),
    modulos,
    regras: new RegrasDeAprovacaoRepository(),
    ancestrais: new AncestraisDosDestinosRepository(),
    motor: montarMotor(),
    faixas: new FaixasDeAprovacao(CRITERIOS_SEM_VALOR, CRITERIO_DE_VALOR),
    doExcesso: new RegraDoExcesso(
      new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
      new SelecaoDeRegra(CRITERIOS_SEM_VALOR, new OrdemPorExigencia()),
    ),
  });
}

/** S5.7: o rejeitado que é reenviado volta à aprovação ou é dispensado dela. */
export function montarDispensaNoReenvio(alcada: AlcadaService): DispensaNoReenvioService {
  return new DispensaNoReenvioService({ alcada, rejeitadas: new CondicoesDaRejeitadaRepository() });
}

/** P-49: para o plano de contas e os centros de custo, ao mover. */
export function montarAlcanceDasRegras(): AlcanceDasRegrasService {
  return new AlcanceDasRegrasService({
    regras: new RegrasDeAprovacaoRepository(),
    titulos: new TitulosNoDestinoRepository(),
    outbox: new OutboxPublisher(),
  });
}

/** Para a plataforma (planos, grupos, assinaturas): não tirar o módulo de quem tem título aguardando (D64). */
export function montarRetiradaDoModulo(): RetiradaDoModuloService {
  return new RetiradaDoModuloService({
    trava: new TravaDoModuloRepository(),
    aguardando: new TitulosAguardandoRepository(),
    modulos: montarModulosDasEmpresas(),
  });
}

/** /aprovacoes/regras (S5.3): a alçada da empresa ativa. */
export function montarRegrasDeAprovacao(base: Pick<Base, 'banco'>): RegrasDeAprovacaoController {
  const service = new RegrasDeAprovacaoService({
    banco: base.banco,
    regras: new RegrasDeAprovacaoRepository(),
    referencias: new ReferenciasDasRegrasService(new DestinosDaRegraRepository(), montarVinculosDaEmpresa()),
    mapper: new RegraDeAprovacaoMapper(),
    auditor: new Auditor(),
    outbox: new OutboxPublisher(),
  });
  return new RegrasDeAprovacaoController(service, {
    id: new IdDaRegraDeAprovacaoValidator(),
    listar: new ListarRegrasDeAprovacaoValidator(),
  });
}

type PecasDaCentral = Omit<DependenciasDaCentral, 'central' | 'historico'>;

/** Decidir uma (S5.5b) ou várias (S5.5d). */
function montarDecisoes(
  { banco, titulos, vinculos, mapper }: PecasDaCentral,
  motor: MotorDeAprovacao,
): Pick<ServicosDaCentral, 'decisoes' | 'lote'> {
  const executor = montarExecutorDeTransicao();
  const processo = new ProcessoDaDecisao({
    solicitacoes: new SolicitacoesRepository(),
    decisoes: new DecisoesRepository(),
    titulos,
    motor,
    executor,
    mapper,
    efeitos: { titulo: new MoverOTitulo(executor, () => new Date()), excesso: new SoASolicitacao() },
  });
  const pecas = { banco, processo, vinculos };
  return { decisoes: new DecisoesService(pecas), lote: new DecisoesEmLoteService(pecas) };
}

/** /aprovacoes e /titulos/:id/aprovacoes (S5.5b a S5.5d): ver e decidir as solicitações da empresa ativa. */
export function montarCentralDeAprovacoes(base: Pick<Base, 'banco'>): CentralDeAprovacoesController {
  const { banco } = base;
  const motor = montarMotor();
  const pecas = {
    banco,
    titulos: new TituloEmAprovacaoRepository(),
    vinculos: montarVinculosDaEmpresa(),
    mapper: new SolicitacaoDeAprovacaoMapper(motor),
  };
  const consulta = new CentralDeAprovacoesService({
    ...pecas,
    central: new CentralDeAprovacoesRepository(),
    historico: new HistoricoDeAprovacaoMapper(motor),
  });
  const validadores = {
    id: new IdDaSolicitacaoValidator(),
    titulo: new IdDoTituloEmAprovacaoValidator(),
    listar: new ListarAprovacoesValidator(),
  };
  return new CentralDeAprovacoesController({ consulta, ...montarDecisoes(pecas, motor) }, validadores);
}
