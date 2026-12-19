import { Auditor } from '../infra/auditoria/auditor.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { ParcelasController } from '../modules/titulos/controllers/parcelas.controller.js';
import { TitulosController } from '../modules/titulos/controllers/titulos.controller.js';
import { ParcelaMapper } from '../modules/titulos/mappers/parcela.mapper.js';
import { ResumoDoTituloMapper } from '../modules/titulos/mappers/resumo-do-titulo.mapper.js';
import { TituloMapper } from '../modules/titulos/mappers/titulo.mapper.js';
import { AgendaDeParcelasRepository } from '../modules/titulos/repositories/agenda-de-parcelas.repository.js';
import { ListagemDeTitulosRepository } from '../modules/titulos/repositories/listagem-de-titulos.repository.js';
import { ParcelasRepository } from '../modules/titulos/repositories/parcelas.repository.js';
import { RateiosRepository } from '../modules/titulos/repositories/rateios.repository.js';
import { ReferenciasDoTituloRepository } from '../modules/titulos/repositories/referencias-do-titulo.repository.js';
import { TitulosRepository } from '../modules/titulos/repositories/titulos.repository.js';
import { CategoriasAnaliticasAtivasRegra } from '../modules/titulos/regras/categorias-analiticas-ativas.regra.js';
import { CentrosDeCustoAtivosRegra } from '../modules/titulos/regras/centros-de-custo-ativos.regra.js';
import { ContaPrevistaAtivaRegra } from '../modules/titulos/regras/conta-prevista-ativa.regra.js';
import type { ContextoDasReferencias } from '../modules/titulos/regras/contexto-das-referencias.js';
import { PessoaAtivaRegra } from '../modules/titulos/regras/pessoa-ativa.regra.js';
import { AgendamentoDeParcelaService } from '../modules/titulos/services/agendamento-de-parcela.service.js';
import { CancelamentoDeTituloService } from '../modules/titulos/services/cancelamento-de-titulo.service.js';
import { ConsultaDeTitulosService } from '../modules/titulos/services/consulta-de-titulos.service.js';
import { DuplicidadeDeTituloService } from '../modules/titulos/services/duplicidade-de-titulo.service.js';
import { EdicaoDeTituloService } from '../modules/titulos/services/edicao-de-titulo.service.js';
import { ParcelasService } from '../modules/titulos/services/parcelas.service.js';
import { TitulosService, type DependenciasTitulos } from '../modules/titulos/services/titulos.service.js';
import { IdDaParcelaValidator } from '../modules/titulos/validators/id-da-parcela.validator.js';
import { IdDoTituloValidator } from '../modules/titulos/validators/id-do-titulo.validator.js';
import { ListarParcelasValidator } from '../modules/titulos/validators/listar-parcelas.validator.js';
import { ListarTitulosValidator } from '../modules/titulos/validators/listar-titulos.validator.js';
import { TotaisDosTitulosValidator } from '../modules/titulos/validators/totais-dos-titulos.validator.js';
import { ConjuntoDeRegras } from '../shared/validators/conjunto-de-regras.js';
import type { Base } from './base.js';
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

/** O que a criação e a edição compartilham (repositórios, regras, duplicidade). */
function escritaDeTitulos(base: Pick<Base, 'banco'>, titulos: TitulosRepository): DependenciasTitulos {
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

/** /titulos (S4.3 criação; S4.4 consulta; S4.5 edição; S4.7 cancelamento). */
export function montarTitulos(base: Pick<Base, 'banco'>): TitulosController {
  const titulos = new TitulosRepository();
  const escrita = escritaDeTitulos(base, titulos);
  const executor = montarExecutorDeTransicao();
  const servicos = {
    criacao: new TitulosService(escrita),
    consulta: montarConsulta(base, titulos),
    edicao: new EdicaoDeTituloService({ ...escrita, executor }),
    cancelamento: new CancelamentoDeTituloService({ ...escrita, executor }),
  };
  return new TitulosController(servicos, {
    id: new IdDoTituloValidator(),
    listar: new ListarTitulosValidator(),
    totais: new TotaisDosTitulosValidator(),
  });
}

/** D55: agendar a parcela (travas título → parcela → conta). */
function montarAgendamento(
  base: Pick<Base, 'banco'>,
  comum: { agenda: AgendaDeParcelasRepository; mapper: ParcelaMapper },
): AgendamentoDeParcelaService {
  return new AgendamentoDeParcelaService({
    ...comum,
    banco: base.banco,
    titulos: new TitulosRepository(),
    parcelas: new ParcelasRepository(),
    conta: new ContaPrevistaAtivaRegra(new ReferenciasDoTituloRepository()),
    fuso: new FusoDaEmpresaRepository(),
    auditor: new Auditor(),
    agora,
  });
}

/** /parcelas: a agenda por parcela (S4.4) e o agendamento (S4.6). */
export function montarParcelas(base: Pick<Base, 'banco'>): ParcelasController {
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
