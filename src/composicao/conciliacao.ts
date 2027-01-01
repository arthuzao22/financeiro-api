import {
  type CriteriosDeConciliacao,
  criteriosDeConciliacao,
} from '../domain/conciliacao/criterios-de-conciliacao.js';
import { PontuadorDeConciliacao } from '../domain/conciliacao/pontuador-de-conciliacao.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import { ConciliacaoController } from '../modules/conciliacao/controllers/conciliacao.controller.js';
import { ExtratosController } from '../modules/conciliacao/controllers/extratos.controller.js';
import { ConciliacaoMapper } from '../modules/conciliacao/mappers/conciliacao.mapper.js';
import { CriacaoPelaLinhaMapper } from '../modules/conciliacao/mappers/criacao-pela-linha.mapper.js';
import { LinhaDoExtratoMapper } from '../modules/conciliacao/mappers/linha-do-extrato.mapper.js';
import { PendentesMapper } from '../modules/conciliacao/mappers/pendentes.mapper.js';
import { SugestaoMapper } from '../modules/conciliacao/mappers/sugestao.mapper.js';
import { AjusteDasConsultasRepository } from '../infra/db/ajuste-das-consultas.repository.js';
import { ConciliacoesRepository } from '../modules/conciliacao/repositories/conciliacoes.repository.js';
import { AceiteDeSugestoesService } from '../modules/conciliacao/services/aceite-de-sugestoes.service.js';
import { AvaliacaoDasSugestoes } from '../modules/conciliacao/services/avaliacao-das-sugestoes.js';
import { ConciliacoesService } from '../modules/conciliacao/services/conciliacoes.service.js';
import { ConferenciaDaConciliacao } from '../modules/conciliacao/services/conferencia-da-conciliacao.js';
import { ConferenciaDosPares } from '../modules/conciliacao/services/conferencia-dos-pares.js';
import { ConsultaDeExtratosService } from '../modules/conciliacao/services/consulta-de-extratos.service.js';
import { CriacaoPelaLinhaService } from '../modules/conciliacao/services/criacao-pela-linha.service.js';
import { DesfazerConciliacaoService } from '../modules/conciliacao/services/desfazer-conciliacao.service.js';
import { DisputasService } from '../modules/conciliacao/services/disputas.service.js';
import { LigacaoDaConciliacao } from '../modules/conciliacao/services/ligacao-da-conciliacao.js';
import { LinhaALancarService } from '../modules/conciliacao/services/linha-a-lancar.service.js';
import { PendentesService } from '../modules/conciliacao/services/pendentes.service.js';
import { SugestoesService } from '../modules/conciliacao/services/sugestoes.service.js';
import { TransacaoDaCriacao } from '../modules/conciliacao/services/transacao-da-criacao.js';
import { IdDaConciliacaoValidator } from '../modules/conciliacao/validators/id-da-conciliacao.validator.js';
import { IdDaLinhaValidator } from '../modules/conciliacao/validators/id-da-linha.validator.js';
import { ListarExtratosValidator } from '../modules/conciliacao/validators/listar-extratos.validator.js';
import { ListarSugestoesValidator } from '../modules/conciliacao/validators/listar-sugestoes.validator.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { montarLancamentoDeAvulsa } from './avulsas.js';
import type { Base } from './base.js';
import { montarContasParaConciliar } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLinhasDoExtrato, montarLinhasPendentes, montarPendentesDoExtrato } from './extratos.js';
import { montarLivroAConciliar, montarSituacaoNaConciliacao } from './movimentacoes.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarParcelasAConciliar } from './titulos.js';
import { montarExecutorDeTransicao } from './transicoes.js';

const montarRepositorio = (): ConciliacoesRepository => new ConciliacoesRepository(() => novoUuidV7());

/** Quem precisa saber se há conciliação pergunta ao livro ou ao extrato, nunca a este módulo. */
function montarLigacao({ banco }: Pick<Base, 'banco'>): LigacaoDaConciliacao {
  const livro = montarLivroAConciliar();
  const conferencia = new ConferenciaDaConciliacao({
    contas: montarContasParaConciliar(),
    extrato: montarLinhasPendentes(),
    livro,
  });
  return new LigacaoDaConciliacao({
    conferencia,
    pares: new ConferenciaDosPares({ conferencia, livro }),
    conciliacoes: montarRepositorio(),
    modulos: montarModulosDaEmpresa({ banco }),
    vinculos: montarVinculosDaEmpresa(),
    auditor: new Auditor(),
    mapper: new ConciliacaoMapper(),
    novoId: () => novoUuidV7(),
  });
}

/** O mesmo cálculo serve ao `GET` das sugestões e ao aceite delas. */
function montarAvaliacao(criterios: CriteriosDeConciliacao): AvaliacaoDasSugestoes {
  const disputas = new DisputasService({
    extrato: montarLinhasPendentes(),
    livro: montarLivroAConciliar(),
    parcelas: montarParcelasAConciliar(),
  });
  return new AvaliacaoDasSugestoes(disputas, new PontuadorDeConciliacao(criterios));
}

function montarDesfazer({ banco }: Pick<Base, 'banco'>): DesfazerConciliacaoService {
  return new DesfazerConciliacaoService({
    banco,
    conciliacoes: montarRepositorio(),
    contas: montarContasParaConciliar(),
    modulos: montarModulosDaEmpresa({ banco }),
    vinculos: montarVinculosDaEmpresa(),
    executor: montarExecutorDeTransicao(),
    mapper: new ConciliacaoMapper(),
  });
}

function montarPendentes({ banco }: Pick<Base, 'banco'>): PendentesService {
  return new PendentesService({
    banco,
    ajuste: new AjusteDasConsultasRepository(),
    contas: montarContasParaConciliar(),
    extrato: montarPendentesDoExtrato(),
    livro: montarSituacaoNaConciliacao(),
    mapper: new PendentesMapper(),
  });
}

/** /conciliacao (S7.6, S7.7a, S7.7c, S7.8b, S7.9c). */
export function montarConciliacao({ banco }: Pick<Base, 'banco'>): ConciliacaoController {
  const criterios = criteriosDeConciliacao();
  const leitura = {
    banco,
    ajuste: new AjusteDasConsultasRepository(),
    contas: montarContasParaConciliar(),
    extrato: montarLinhasPendentes(),
    avaliacao: montarAvaliacao(criterios),
  };
  const escrita = { banco, ligacao: montarLigacao({ banco }), conciliacoes: montarRepositorio() };
  const servicos = {
    sugestoes: new SugestoesService({ ...leitura, mapper: new SugestaoMapper(criterios) }),
    pendentes: montarPendentes({ banco }),
    conciliacoes: new ConciliacoesService(escrita),
    aceite: new AceiteDeSugestoesService({ ...leitura, ...escrita }),
    desistencia: montarDesfazer({ banco }),
  };
  return new ConciliacaoController(servicos, new ListarSugestoesValidator(), new IdDaConciliacaoValidator());
}

function montarConsultaDeExtratos({ banco }: Pick<Base, 'banco'>): ConsultaDeExtratosService {
  return new ConsultaDeExtratosService({
    banco,
    ajuste: new AjusteDasConsultasRepository(),
    contas: montarContasParaConciliar(),
    extrato: montarLinhasDoExtrato(),
    conciliacoes: montarRepositorio(),
    mapper: new LinhaDoExtratoMapper(),
  });
}

/** /extratos: ver as linhas (S7.9b), e lançar e conciliar a partir de uma (S7.7b). */
export function montarExtratos({ banco, logger }: Pick<Base, 'banco' | 'logger'>): ExtratosController {
  const fuso = new FusoDaEmpresaRepository();
  const criacao = new CriacaoPelaLinhaService({
    transacao: new TransacaoDaCriacao({ banco, logger, fuso, agora: () => new Date() }),
    linhas: new LinhaALancarService({ extrato: montarLinhasPendentes(), livro: montarLivroAConciliar() }),
    lancamento: montarLancamentoDeAvulsa({ banco }),
    ligacao: montarLigacao({ banco }),
    conciliacoes: montarRepositorio(),
    mapper: new CriacaoPelaLinhaMapper(),
  });
  const servicos = { consulta: montarConsultaDeExtratos({ banco }), criacao };
  return new ExtratosController(servicos, new ListarExtratosValidator(), new IdDaLinhaValidator());
}
