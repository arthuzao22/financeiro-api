import type { AlcadaService } from '../modules/aprovacoes/services/alcada.service.js';
import type { ExecutorDeTransicao } from '../infra/transicoes/executor-de-transicao.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { ParcelasController } from '../modules/titulos/controllers/parcelas.controller.js';
import {
  TitulosController,
  type ServicosDeTitulos,
} from '../modules/titulos/controllers/titulos.controller.js';
import { ParcelaMapper } from '../modules/titulos/mappers/parcela.mapper.js';
import { ResumoDoTituloMapper } from '../modules/titulos/mappers/resumo-do-titulo.mapper.js';
import { TituloMapper } from '../modules/titulos/mappers/titulo.mapper.js';
import { AnexosRepository } from '../modules/titulos/repositories/anexos.repository.js';
import { NotasFiscaisRepository } from '../modules/titulos/repositories/notas-fiscais.repository.js';
import { AgendaDeParcelasRepository } from '../modules/titulos/repositories/agenda-de-parcelas.repository.js';
import { ListagemDeTitulosRepository } from '../modules/titulos/repositories/listagem-de-titulos.repository.js';
import { ParcelasAConciliarRepository } from '../modules/titulos/repositories/parcelas-a-conciliar.repository.js';
import { ParcelasRepository } from '../modules/titulos/repositories/parcelas.repository.js';
import { RateiosRepository } from '../modules/titulos/repositories/rateios.repository.js';
import { ReferenciasDoTituloRepository } from '../modules/titulos/repositories/referencias-do-titulo.repository.js';
import { TituloParaBaixaRepository } from '../modules/titulos/repositories/titulo-para-baixa.repository.js';
import { TitulosRepository } from '../modules/titulos/repositories/titulos.repository.js';
import { CategoriasAnaliticasAtivasRegra } from '../modules/titulos/regras/categorias-analiticas-ativas.regra.js';
import { CentrosDeCustoAtivosRegra } from '../modules/titulos/regras/centros-de-custo-ativos.regra.js';
import { ContaPrevistaAtivaRegra } from '../modules/titulos/regras/conta-prevista-ativa.regra.js';
import type { ContextoDasReferencias } from '../modules/titulos/regras/contexto-das-referencias.js';
import { PessoaAtivaRegra } from '../modules/titulos/regras/pessoa-ativa.regra.js';
import type { ArquivosService } from '../modules/arquivos/services/arquivos.service.js';
import { AnexosDoTituloService } from '../modules/titulos/services/anexos-do-titulo.service.js';
import { ComprovanteDaBaixaService } from '../modules/titulos/services/comprovante-da-baixa.service.js';
import { TransacaoDeDocumentos } from '../modules/titulos/services/documentos-do-titulo.js';
import { NotaFiscalDoTituloService } from '../modules/titulos/services/nota-fiscal-do-titulo.service.js';
import { AlcadaDaEdicaoService } from '../modules/titulos/services/alcada-da-edicao.service.js';
import { AgendamentoDeParcelaService } from '../modules/titulos/services/agendamento-de-parcela.service.js';
import { CancelamentoDeTituloService } from '../modules/titulos/services/cancelamento-de-titulo.service.js';
import { ConferenciaDeReferenciasService } from '../modules/titulos/services/conferencia-de-referencias.service.js';
import { ConsultaDeTitulosService } from '../modules/titulos/services/consulta-de-titulos.service.js';
import { DuplicidadeDeTituloService } from '../modules/titulos/services/duplicidade-de-titulo.service.js';
import { EdicaoDeTituloService } from '../modules/titulos/services/edicao-de-titulo.service.js';
import { LeituraDeLinhaService } from '../modules/titulos/services/leitura-de-linha.service.js';
import {
  ReaplicacaoDaAprovacaoService,
  type DependenciasDaReaplicacao,
} from '../modules/titulos/services/reaplicacao-da-aprovacao.service.js';
import { ReenvioDaAprovacaoService } from '../modules/titulos/services/reenvio-da-aprovacao.service.js';
import { ParcelasAConciliarService } from '../modules/titulos/services/parcelas-a-conciliar.service.js';
import { ParcelasService } from '../modules/titulos/services/parcelas.service.js';
import { TituloSobBaixaService } from '../modules/titulos/services/titulo-sob-baixa.service.js';
import { TitulosService, type DependenciasTitulos } from '../modules/titulos/services/titulos.service.js';
import { VinculoDeAnexo } from '../modules/titulos/services/vinculo-de-anexo.js';
import { IdDoAnexoValidator } from '../modules/titulos/validators/id-do-anexo.validator.js';
import { IdDaParcelaValidator } from '../modules/titulos/validators/id-da-parcela.validator.js';
import { IdDoTituloValidator } from '../modules/titulos/validators/id-do-titulo.validator.js';
import { ListarParcelasValidator } from '../modules/titulos/validators/listar-parcelas.validator.js';
import { ListarTitulosValidator } from '../modules/titulos/validators/listar-titulos.validator.js';
import { TotaisDosTitulosValidator } from '../modules/titulos/validators/totais-dos-titulos.validator.js';
import { ConjuntoDeRegras } from '../shared/validators/conjunto-de-regras.js';
import {
  montarAlcada,
  montarAlcadaDoWorker,
  montarDispensaNoReenvio,
  montarSolicitacoes,
} from './aprovacoes.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarExecutorDeTransicao } from './transicoes.js';

/** Referências do título na ordem das travas (D52 j): pessoa, categorias, centros, conta. */
function montarRegras(): ConjuntoDeRegras<ContextoDasReferencias> {
  const referencias = new ReferenciasDoTituloRepository();
  return new ConjuntoDeRegras<ContextoDasReferencias>([
    new PessoaAtivaRegra(referencias),
    new CategoriasAnaliticasAtivasRegra(referencias),
    new CentrosDeCustoAtivosRegra(referencias),
    new ContaPrevistaAtivaRegra(referencias),
  ]);
}

/** As mesmas regras e travas para a recorrência (S8.3). */
export function montarConferenciaDeReferencias(): ConferenciaDeReferenciasService {
  return new ConferenciaDeReferenciasService(montarRegras());
}

const agora = (): Date => new Date();

/** Lista, totais e detalhe (S4.4). */
function montarConsulta(base: Pick<Base, 'banco'>, titulos: TitulosRepository): ConsultaDeTitulosService {
  return new ConsultaDeTitulosService({
    banco: base.banco,
    listagem: new ListagemDeTitulosRepository(),
    titulos,
    fuso: new FusoDaEmpresaRepository(),
    resumo: new ResumoDoTituloMapper(),
    mapper: new TituloMapper(),
    agora,
  });
}

type EscritaDeTitulos = Omit<DependenciasTitulos, 'alcada' | 'solicitacoes'>;

/** O que a criação e a edição compartilham (repositórios, regras, duplicidade). */
function escritaDeTitulos(base: Pick<Base, 'banco'>, titulos: TitulosRepository): EscritaDeTitulos {
  const parcelas = new ParcelasRepository();
  return {
    banco: base.banco,
    titulos,
    parcelas,
    rateios: new RateiosRepository(),
    regras: montarRegras(),
    duplicidade: new DuplicidadeDeTituloService(titulos, parcelas),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new TituloMapper(),
    auditor: new Auditor(),
    agora,
  };
}

function montarVinculoDeAnexo(arquivos: ArquivosService, anexos: AnexosRepository): VinculoDeAnexo {
  return new VinculoDeAnexo({ anexos, arquivos, auditor: new Auditor(), novoId: () => novoUuidV7() });
}

/** Anexos e nota fiscal (S4.8, D58): a mesma transação e a fronteira com o módulo de arquivos. */
function montarDocumentos(
  escrita: EscritaDeTitulos,
  arquivos: ArquivosService,
): Pick<ServicosDeTitulos, 'anexos' | 'notaFiscal'> {
  const transacao = new TransacaoDeDocumentos(escrita);
  const anexos = new AnexosRepository();
  return {
    anexos: new AnexosDoTituloService({
      transacao,
      anexos,
      vinculo: montarVinculoDeAnexo(arquivos, anexos),
    }),
    notaFiscal: new NotaFiscalDoTituloService({
      transacao,
      arquivos,
      auditor: escrita.auditor,
      novoId: () => novoUuidV7(),
      notas: new NotasFiscaisRepository(),
    }),
  };
}

/** O comprovante enviado com o pagamento, como as baixas o usam (S6.4f2). */
export function montarComprovanteDaBaixa(arquivos: ArquivosService): ComprovanteDaBaixaService {
  const anexos = new AnexosRepository();
  return new ComprovanteDaBaixaService({ vinculo: montarVinculoDeAnexo(arquivos, anexos), anexos });
}

/** Reaplicar a regra ao que aguarda (S5.5d) e reenviar o rejeitado (S5.7). */
function montarAprovacaoDoTitulo(
  escrita: EscritaDeTitulos,
  aprovacao: Pick<DependenciasDaReaplicacao, 'solicitacoes'> & {
    readonly alcada: AlcadaService;
    readonly executor: ExecutorDeTransicao;
  },
): Pick<ServicosDeTitulos, 'reaplicacao' | 'reenvio'> {
  const comum = { ...escrita, ...aprovacao, vinculos: montarVinculosDaEmpresa() };
  return {
    reaplicacao: new ReaplicacaoDaAprovacaoService(comum),
    reenvio: new ReenvioDaAprovacaoService({ ...comum, dispensa: montarDispensaNoReenvio(comum.alcada) }),
  };
}

/**
 * /titulos (S4.3 criação; S4.4 consulta; S4.5 edição; S4.7 cancelamento; S4.8 anexos e NF; S4.9
 * leitura da linha digitável; S5.5d reaplicar a regra; S5.7 reenvio). O serviço de arquivos é o mesmo do
 * /arquivos (fronteira entre os módulos).
 */
export function montarTitulos(
  base: Pick<Base, 'banco' | 'logger'>,
  arquivos: ArquivosService,
): TitulosController {
  const titulos = new TitulosRepository();
  const escrita = escritaDeTitulos(base, titulos);
  const executor = montarExecutorDeTransicao();
  const solicitacoes = montarSolicitacoes(executor);
  const alcada = montarAlcada(base);
  const servicos = {
    criacao: new TitulosService({ ...escrita, alcada, solicitacoes }),
    consulta: montarConsulta(base, titulos),
    edicao: new EdicaoDeTituloService({
      ...escrita,
      executor,
      logger: base.logger,
      alcada: new AlcadaDaEdicaoService({ alcada, solicitacoes, executor }),
    }),
    cancelamento: new CancelamentoDeTituloService({ ...escrita, executor, solicitacoes }),
    ...montarAprovacaoDoTitulo(escrita, { alcada, solicitacoes, executor }),
    ...montarDocumentos(escrita, arquivos),
    leitura: new LeituraDeLinhaService({ banco: base.banco, fuso: escrita.fuso, titulos, agora }),
  };
  return new TitulosController(servicos, {
    id: new IdDoTituloValidator(),
    anexo: new IdDoAnexoValidator(),
    listar: new ListarTitulosValidator(),
    totais: new TotaisDosTitulosValidator(),
  });
}

/** Só `criarDaRecorrencia` (S8.4), em `comSistema`. */
export function montarTitulosDoWorker(base: Pick<Base, 'banco'>, relogio: () => Date): TitulosService {
  return new TitulosService({
    ...escritaDeTitulos(base, new TitulosRepository()),
    alcada: montarAlcadaDoWorker(),
    solicitacoes: montarSolicitacoes(montarExecutorDeTransicao()),
    agora: relogio,
  });
}

/** As parcelas como a conciliação as usa (S7.6). */
export function montarParcelasAConciliar(): ParcelasAConciliarService {
  return new ParcelasAConciliarService(new ParcelasAConciliarRepository());
}

/** O título e as parcelas como as baixas os usam (S6.4b). */
export function montarTituloSobBaixa(): TituloSobBaixaService {
  return new TituloSobBaixaService({
    paraBaixa: new TituloParaBaixaRepository(),
    titulos: new TitulosRepository(),
    executor: montarExecutorDeTransicao(),
    mapper: new TituloMapper(),
  });
}

/** D55: agendar a parcela (travas título → parcela → conta). */
function montarAgendamento(
  base: Pick<Base, 'banco' | 'logger'>,
  comum: { agenda: AgendaDeParcelasRepository; mapper: ParcelaMapper },
): AgendamentoDeParcelaService {
  return new AgendamentoDeParcelaService({
    ...comum,
    banco: base.banco,
    logger: base.logger,
    titulos: new TitulosRepository(),
    parcelas: new ParcelasRepository(),
    conta: new ContaPrevistaAtivaRegra(new ReferenciasDoTituloRepository()),
    fuso: new FusoDaEmpresaRepository(),
    auditor: new Auditor(),
    agora,
  });
}

/** /parcelas: a agenda por parcela (S4.4) e o agendamento (S4.6). */
export function montarParcelas(base: Pick<Base, 'banco' | 'logger'>): ParcelasController {
  const comum = { agenda: new AgendaDeParcelasRepository(), mapper: new ParcelaMapper() };
  const consulta = new ParcelasService({
    ...comum,
    banco: base.banco,
    fuso: new FusoDaEmpresaRepository(),
    agora,
  });
  const servicos = { consulta, agendamento: montarAgendamento(base, comum) };
  return new ParcelasController(servicos, {
    id: new IdDaParcelaValidator(),
    listar: new ListarParcelasValidator(),
  });
}
