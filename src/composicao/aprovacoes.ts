import { CRITERIOS_DA_REGRA } from '../domain/aprovacoes/criterios-da-regra.js';
import { GUARDS_DA_DECISAO } from '../domain/aprovacoes/guards-da-decisao.js';
import { MotorDeAprovacao } from '../domain/aprovacoes/motor-de-aprovacao.js';
import { OrdemPorExigencia } from '../domain/aprovacoes/ordem-por-exigencia.js';
import { SelecaoDeRegra } from '../domain/aprovacoes/selecao-de-regra.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import type { ExecutorDeTransicao } from '../infra/transicoes/executor-de-transicao.js';
import { CentralDeAprovacoesController } from '../modules/aprovacoes/controllers/central-de-aprovacoes.controller.js';
import { RegrasDeAprovacaoController } from '../modules/aprovacoes/controllers/regras-de-aprovacao.controller.js';
import { RegraDeAprovacaoMapper } from '../modules/aprovacoes/mappers/regra-de-aprovacao.mapper.js';
import { SolicitacaoDeAprovacaoMapper } from '../modules/aprovacoes/mappers/solicitacao-de-aprovacao.mapper.js';
import { AncestraisDosDestinosRepository } from '../modules/aprovacoes/repositories/ancestrais-dos-destinos.repository.js';
import { DecisoesRepository } from '../modules/aprovacoes/repositories/decisoes.repository.js';
import { DestinosDaRegraRepository } from '../modules/aprovacoes/repositories/destinos-da-regra.repository.js';
import { RegrasDeAprovacaoRepository } from '../modules/aprovacoes/repositories/regras-de-aprovacao.repository.js';
import { SolicitacoesRepository } from '../modules/aprovacoes/repositories/solicitacoes.repository.js';
import { TituloEmAprovacaoRepository } from '../modules/aprovacoes/repositories/titulo-em-aprovacao.repository.js';
import { TitulosAguardandoRepository } from '../modules/aprovacoes/repositories/titulos-aguardando.repository.js';
import { TravaDoModuloRepository } from '../modules/aprovacoes/repositories/trava-do-modulo.repository.js';
import { AlcadaService } from '../modules/aprovacoes/services/alcada.service.js';
import { DecisoesService } from '../modules/aprovacoes/services/decisoes.service.js';
import { ReferenciasDasRegrasService } from '../modules/aprovacoes/services/referencias-das-regras.service.js';
import { RegrasDeAprovacaoService } from '../modules/aprovacoes/services/regras-de-aprovacao.service.js';
import { RetiradaDoModuloService } from '../modules/aprovacoes/services/retirada-do-modulo.service.js';
import { SolicitacoesService } from '../modules/aprovacoes/services/solicitacoes.service.js';
import { IdDaRegraDeAprovacaoValidator } from '../modules/aprovacoes/validators/id-da-regra-de-aprovacao.validator.js';
import { IdDaSolicitacaoValidator } from '../modules/aprovacoes/validators/id-da-solicitacao.validator.js';
import { ListarRegrasDeAprovacaoValidator } from '../modules/aprovacoes/validators/listar-regras-de-aprovacao.validator.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarModulosDaEmpresa, montarModulosDasEmpresas } from './organizacoes.js';
import { montarExecutorDeTransicao } from './transicoes.js';

/** Escolhe a regra (títulos) e confere quem decide (central). */
function montarMotor(): MotorDeAprovacao {
  return new MotorDeAprovacao(
    new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
    GUARDS_DA_DECISAO,
  );
}

/** As solicitações, para o módulo de títulos: abrir ao criar (S5.4) e encerrar ao cancelar (S5.2). */
export function montarSolicitacoes(executor: ExecutorDeTransicao): SolicitacoesService {
  return new SolicitacoesService(new SolicitacoesRepository(), executor, new Auditor());
}

/** A alçada, para o módulo de títulos (S5.4): qual regra o título precisa cumprir. */
export function montarAlcada(base: Pick<Base, 'banco'>): AlcadaService {
  return new AlcadaService({
    trava: new TravaDoModuloRepository(),
    modulos: montarModulosDaEmpresa(base),
    regras: new RegrasDeAprovacaoRepository(),
    ancestrais: new AncestraisDosDestinosRepository(),
    motor: montarMotor(),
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
  });
  return new RegrasDeAprovacaoController(service, {
    id: new IdDaRegraDeAprovacaoValidator(),
    listar: new ListarRegrasDeAprovacaoValidator(),
  });
}

/** /aprovacoes (S5.5b): aprovar e rejeitar as solicitações da empresa ativa. */
export function montarCentralDeAprovacoes(base: Pick<Base, 'banco'>): CentralDeAprovacoesController {
  const motor = montarMotor();
  const decisoes = new DecisoesService({
    banco: base.banco,
    solicitacoes: new SolicitacoesRepository(),
    decisoes: new DecisoesRepository(),
    titulos: new TituloEmAprovacaoRepository(),
    vinculos: montarVinculosDaEmpresa(),
    motor,
    executor: montarExecutorDeTransicao(),
    mapper: new SolicitacaoDeAprovacaoMapper(motor),
    agora: () => new Date(),
  });
  return new CentralDeAprovacoesController(decisoes, { id: new IdDaSolicitacaoValidator() });
}
